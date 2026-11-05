//! An independent, bounded evidence window. One writer owns this capture state;
//! normal packet retention can expire without removing anomaly evidence.
use crate::storage::{atomic_write, identity, invalid, io_error};
use crate::{
    AuthenticatedUser, PacketCursor, PacketGap, PacketQuery, RetentionPolicy, TimelineEntry,
    WorkspaceDatabase,
};
use jt808_protocol::Result;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, VecDeque},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::time::Instant;

const MAX_WINDOWS: usize = 8;
const MAX_EVENTS: usize = 512;
const MEMORY_BYTES: u64 = 8 * 1024 * 1024;
const FILE_BYTES: u64 = MEMORY_BYTES + 64 * 1024;
const DISK_BYTES: u64 = 64 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnomalySummary {
    pub id: String,
    pub terminal_id: Option<String>,
    pub kind: String,
    pub first_at: String,
    pub last_at: String,
    pub occurrences: u64,
    pub retained_events: usize,
    pub omitted_events: u64,
    pub truncated: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnomalyContext {
    pub summary: AnomalySummary,
    pub events: Vec<TimelineEntry>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnomalyPage {
    pub entries: Vec<AnomalySummary>,
    pub next: Option<PacketCursor>,
    pub gaps: Vec<PacketGap>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum AnomalyBody {
    Available { context: AnomalyContext },
    Gap { reason: String },
}

struct Window {
    context: AnomalyContext,
    until: Instant,
    bytes: u64,
}
pub(crate) struct Capture {
    before: Duration,
    after: Duration,
    budget: u64,
    cache: VecDeque<(Instant, TimelineEntry, u64)>,
    cache_bytes: u64,
    windows: BTreeMap<String, Window>,
    ready: VecDeque<Window>,
    window_bytes: u64,
    gaps: BTreeMap<&'static str, (u64, String, String)>,
}
impl Capture {
    pub fn new(retention: &RetentionPolicy) -> Self {
        Self {
            before: Duration::from_secs(u64::from(retention.anomaly_before_seconds)),
            after: Duration::from_secs(u64::from(retention.anomaly_after_seconds)),
            budget: retention.anomaly_bytes.min(MEMORY_BYTES),
            cache: VecDeque::new(),
            cache_bytes: 0,
            windows: BTreeMap::new(),
            ready: VecDeque::new(),
            window_bytes: 0,
            gaps: BTreeMap::new(),
        }
    }
    fn gap(&mut self, reason: &'static str, count: u64, at: &str) {
        let entry = self.gaps.entry(reason).or_insert((0, at.into(), at.into()));
        entry.0 = entry.0.saturating_add(count);
        entry.2 = at.into();
    }
    fn expire(&mut self, all: bool) {
        let now = Instant::now();
        let done = self
            .windows
            .iter()
            .filter(|(_, w)| all || now >= w.until)
            .map(|(key, _)| key.clone())
            .collect::<Vec<_>>();
        for key in done {
            let mut window = self.windows.remove(&key).expect("window");
            if all && now < window.until {
                window.context.summary.truncated = true;
            }
            self.ready.push_back(window);
        }
        while self
            .cache
            .front()
            .is_some_and(|(at, _, _)| now.duration_since(*at) > self.before)
        {
            if let Some((_, _, bytes)) = self.cache.pop_front() {
                self.cache_bytes = self.cache_bytes.saturating_sub(bytes);
            }
        }
    }
    pub fn observe(&mut self, event: &TimelineEntry) {
        self.expire(false);
        let size = serde_json::to_vec(event)
            .map(|v| v.len() as u64)
            .unwrap_or(FILE_BYTES);
        // Every context has its own bounded body, and all contexts share a
        // second total budget. Repeated faults never extend the fixed deadline.
        for window in self
            .windows
            .values_mut()
            .filter(|w| w.context.summary.terminal_id == event.terminal_id)
        {
            if window.context.events.len() < MAX_EVENTS
                && self.window_bytes.saturating_add(size) <= self.budget
            {
                window.context.events.push(event.clone());
                window.bytes += size;
                self.window_bytes += size;
                window.context.summary.retained_events = window.context.events.len();
            } else {
                window.context.summary.truncated = true;
                window.context.summary.omitted_events =
                    window.context.summary.omitted_events.saturating_add(1);
            }
        }
        if let Some(kind) = trigger(event) {
            let key = format!("{}:{kind}", event.terminal_id.as_deref().unwrap_or(""));
            if let Some(window) = self.windows.get_mut(&key) {
                window.context.summary.occurrences =
                    window.context.summary.occurrences.saturating_add(1);
                window.context.summary.last_at = event.timestamp.clone();
            } else if self.windows.len() + self.ready.len() >= MAX_WINDOWS {
                self.gap("anomalyWindowCapacity", 1, &event.timestamp);
            } else if size > self.budget.saturating_sub(self.window_bytes) {
                self.gap("anomalyMemoryBudget", 1, &event.timestamp);
            } else {
                let id = identity();
                let mut context = AnomalyContext {
                    summary: AnomalySummary {
                        id,
                        terminal_id: event.terminal_id.clone(),
                        kind,
                        first_at: event.timestamp.clone(),
                        last_at: event.timestamp.clone(),
                        occurrences: 1,
                        retained_events: 0,
                        omitted_events: 0,
                        truncated: false,
                    },
                    events: Vec::new(),
                };
                let mut bytes = 0u64;
                // Reserve the trigger itself, then use the most recent before
                // events that fit. Stored order is chronological.
                let available = self
                    .budget
                    .saturating_sub(self.window_bytes)
                    .saturating_sub(size);
                for (_, before, weight) in self
                    .cache
                    .iter()
                    .rev()
                    .filter(|(_, e, _)| e.terminal_id == event.terminal_id)
                {
                    if context.events.len() >= MAX_EVENTS - 1
                        || bytes.saturating_add(*weight) > available
                    {
                        context.summary.omitted_events =
                            context.summary.omitted_events.saturating_add(1);
                        context.summary.truncated = true;
                        continue;
                    }
                    context.events.push(before.clone());
                    bytes += weight;
                }
                context.events.reverse();
                context.events.push(event.clone());
                bytes += size;
                context.summary.retained_events = context.events.len();
                self.window_bytes += bytes;
                self.windows.insert(
                    key,
                    Window {
                        context,
                        until: Instant::now() + self.after,
                        bytes,
                    },
                );
            }
        }
        if size <= self.budget {
            while self.cache.len() >= MAX_EVENTS
                || self.cache_bytes.saturating_add(size) > self.budget
            {
                if let Some((_, entry, weight)) = self.cache.pop_front() {
                    self.cache_bytes = self.cache_bytes.saturating_sub(weight);
                    self.gap("anomalyBeforeEviction", 1, &entry.timestamp);
                }
            }
            self.cache.push_back((Instant::now(), event.clone(), size));
            self.cache_bytes += size;
        }
    }
    pub async fn flush(
        &mut self,
        db: &WorkspaceDatabase,
        owner: &str,
        project: &str,
        run: &str,
        retention: &RetentionPolicy,
        all: bool,
    ) -> Result<()> {
        self.expire(all);
        while let Some(window) = self.ready.front() {
            persist(db, owner, project, run, &window.context).await?;
            let window = self.ready.pop_front().expect("ready window");
            self.window_bytes = self.window_bytes.saturating_sub(window.bytes);
            cleanup(db, owner, run, retention.anomaly_bytes.min(DISK_BYTES)).await?;
        }
        for (reason, (count, first, last)) in self.gaps.clone() {
            let (owner, project, run) = (owner.to_owned(), project.to_owned(), run.to_owned());
            db.transaction(move |tx| {
                crate::packet_journal::record_gap(
                    tx, &owner, &project, &run, reason, count, &first, &last,
                )
            })
            .await?;
            self.gaps.remove(reason);
        }
        Ok(())
    }
}
fn trigger(event: &TimelineEntry) -> Option<String> {
    match event.status.as_str() {
        "timeout" => Some("requestTimeout".into()),
        "reconnect" | "Failed" | "WaitingReconnect" => Some("connectionFailure".into()),
        "stepFailed" => Some(format!(
            "stepFailure:{}",
            event
                .detail
                .get("stepPath")
                .and_then(Value::as_str)
                .unwrap_or("")
                .chars()
                .take(128)
                .collect::<String>()
        )),
        "diagnostic"
            if matches!(
                event.detail.get("category").and_then(Value::as_str),
                Some("network" | "timeout" | "io")
            ) =>
        {
            Some("connectionFailure".into())
        }
        "failed" => Some("requestFailure".into()),
        _ => None,
    }
}
fn directory(root: &Path) -> Result<PathBuf> {
    let directory = root.join("anomalies");
    if std::fs::symlink_metadata(&directory)
        .is_ok_and(|m| !m.is_dir() || m.file_type().is_symlink())
    {
        return Err(invalid("invalid anomaly directory", "anomaly"));
    }
    std::fs::create_dir_all(&directory).map_err(io_error)?;
    Ok(directory)
}
fn path(root: &Path, id: &str, relative: &str) -> Result<PathBuf> {
    if id.is_empty()
        || id.len() > 128
        || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || relative != format!("anomalies/{id}.json")
    {
        return Err(invalid("invalid anomaly artifact reference", "anomaly"));
    }
    let path = directory(root)?.join(format!("{id}.json"));
    if std::fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file() || m.file_type().is_symlink()) {
        return Err(invalid(
            "anomaly artifact must be a regular file",
            "anomaly",
        ));
    }
    Ok(path)
}
fn checksum(bytes: &[u8]) -> String {
    use sha2::Digest;
    format!("{:x}", sha2::Sha256::digest(bytes))
}
async fn persist(
    db: &WorkspaceDatabase,
    owner: &str,
    project: &str,
    run: &str,
    context: &AnomalyContext,
) -> Result<()> {
    let content = serde_json::to_vec(context).map_err(io_error)?;
    if content.len() as u64 > FILE_BYTES {
        return Err(io_error("anomaly context exceeded its bounded file limit"));
    }
    let size = content.len() as u64;
    let checksum = checksum(&content);
    let relative = format!("anomalies/{}.json", context.summary.id);
    atomic_write(&path(db.root(), &context.summary.id, &relative)?, &content)?;
    let context = context.summary.clone();
    let (owner, project, run) = (owner.to_owned(), project.to_owned(), run.to_owned());
    db.transaction(move |tx| {
        tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'anomaly',?5,?6,?7,?8,?9)",params![context.id,owner,project,run,relative,context.first_at,context.last_at,size,checksum]).map_err(io_error)?;
        tx.execute("INSERT INTO anomaly_contexts(user_id,project_id,run_id,artifact_id,terminal_id,first_at,last_at,summary_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)",params![owner,project,run,context.id,context.terminal_id,crate::packet_journal::canonical_time(&context.first_at)?,crate::packet_journal::canonical_time(&context.last_at)?,json!(context).to_string()]).map_err(io_error)?;Ok(())
    }).await
}
async fn cleanup(db: &WorkspaceDatabase, owner: &str, run: &str, budget: u64) -> Result<()> {
    let owner = owner.to_owned();
    let run = run.to_owned();
    let removed=db.transaction(move |tx| {
        let mut statement=tx.prepare("SELECT a.id,a.relative_path,a.size_bytes,a.project_id,c.first_at,c.last_at FROM artifact_indices a JOIN anomaly_contexts c ON c.user_id=a.user_id AND c.artifact_id=a.id WHERE a.user_id=?1 AND a.run_id=?2 ORDER BY c.first_at,a.id").map_err(io_error)?;
        let rows=statement.query_map(params![owner,run],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,u64>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        drop(statement);let mut total=rows.iter().map(|r|r.2).sum::<u64>();let mut removed=Vec::new();
        for (id,path,size,project,first,last) in rows {
            if total<=budget {break;}
            crate::packet_journal::record_gap(tx,&owner,&project,&run,"anomalyRetention",1,&first,&last)?;
            tx.execute("UPDATE artifact_indices SET gap_json='{\"state\":\"retentionDeleting\"}' WHERE id=?1",params![id]).map_err(io_error)?;
            tx.execute("DELETE FROM anomaly_contexts WHERE artifact_id=?1",params![id]).map_err(io_error)?;
            total=total.saturating_sub(size);removed.push((id,path));
        }
        Ok(removed)
    }).await?;
    for (id, relative) in removed {
        unlink(db, id, relative).await?;
    }
    Ok(())
}
async fn unlink(db: &WorkspaceDatabase, id: String, relative: String) -> Result<()> {
    let _files = db.artifact_files().read_owned().await;
    let file = path(db.root(), &id, &relative)?;
    match std::fs::remove_file(file) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(io_error(error)),
    }
    db.transaction(move |tx| {tx.execute("DELETE FROM artifact_indices WHERE id=?1 AND json_extract(gap_json,'$.state')='retentionDeleting'",params![id]).map_err(io_error)?;Ok(())}).await
}

pub(crate) async fn page(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    run: String,
    query: PacketQuery,
) -> Result<AnomalyPage> {
    if !(1..=100).contains(&query.limit) {
        return Err(invalid("anomaly page limit must be 1..100", "limit"));
    }
    let from = query
        .from
        .as_deref()
        .map(crate::packet_journal::canonical_time)
        .transpose()?;
    let until = query
        .until
        .as_deref()
        .map(crate::packet_journal::canonical_time)
        .transpose()?;
    let before = query
        .before
        .map(|c| {
            Ok::<_, jt808_protocol::SimulatorError>(PacketCursor {
                timestamp: crate::packet_journal::canonical_time(&c.timestamp)?,
                event_id: c.event_id,
            })
        })
        .transpose()?;
    let user = user.clone();
    db.call(move |c| {
        user.validate_on(c)?;crate::projects::run_summary(c,user.id(),&run)?;
        let mut statement=c.prepare("SELECT summary_json FROM anomaly_contexts WHERE user_id=?1 AND run_id=?2 AND (?3 IS NULL OR terminal_id=?3) AND (?4 IS NULL OR last_at>=?4) AND (?5 IS NULL OR first_at<=?5) AND (?6 IS NULL OR (first_at,artifact_id)<(?6,?7)) ORDER BY first_at DESC,artifact_id DESC LIMIT ?8").map_err(io_error)?;
        let rows=statement.query_map(params![user.id(),run,query.terminal_id,from,until,before.as_ref().map(|c|&c.timestamp),before.as_ref().map(|c|&c.event_id),query.limit+1],|r|r.get::<_,String>(0)).map_err(io_error)?;
        let mut entries=rows.map(|r|serde_json::from_str::<AnomalySummary>(&r.map_err(io_error)?).map_err(io_error)).collect::<Result<Vec<_>>>()?;
        let more=entries.len()>query.limit as usize;entries.truncate(query.limit as usize);
        let next=if more {entries.last().map(|e|PacketCursor {timestamp:e.first_at.clone(),event_id:e.id.clone()})}else{None};
        let mut statement=c.prepare("SELECT reason,first_at,last_at,affected_events FROM packet_gaps WHERE user_id=?1 AND run_id=?2 AND reason LIKE 'anomaly%' ORDER BY reason LIMIT 16").map_err(io_error)?;
        let gaps=statement.query_map(params![user.id(),run],|r|Ok(PacketGap {reason:r.get(0)?,first_at:r.get(1)?,last_at:r.get(2)?,affected_events:r.get(3)?})).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        Ok(AnomalyPage {entries,next,gaps})
    }).await
}
pub(crate) async fn body(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    run: String,
    id: String,
) -> Result<AnomalyBody> {
    let user = user.clone();
    let selected = id.clone();
    let (relative,size,checksum):(String,u64,String)=db.call(move |c| {
        user.validate_on(c)?;crate::projects::run_summary(c,user.id(),&run)?;
        c.query_row("SELECT relative_path,size_bytes,checksum FROM artifact_indices WHERE user_id=?1 AND run_id=?2 AND id=?3 AND kind='anomaly'",params![user.id(),run,selected],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(io_error)?.ok_or_else(crate::projects::not_found)
    }).await?;
    let root = db.root().to_owned();
    tokio::task::spawn_blocking(move || {
        let read = (|| {
            let path = path(&root, &id, &relative)?;
            if size > FILE_BYTES || std::fs::metadata(&path).map_err(io_error)?.len() != size {
                return Err(io_error("anomaly size mismatch"));
            }
            let bytes = std::fs::read(path).map_err(io_error)?;
            if self::checksum(&bytes) != checksum {
                return Err(io_error("anomaly checksum mismatch"));
            }
            let context: AnomalyContext = serde_json::from_slice(&bytes).map_err(io_error)?;
            if context.summary.id != id {
                return Err(io_error("anomaly identity mismatch"));
            }
            Ok(context)
        })();
        Ok(match read {
            Ok(context) => AnomalyBody::Available { context },
            Err(_) => AnomalyBody::Gap {
                reason: "anomaly context missing or corrupt".into(),
            },
        })
    })
    .await
    .map_err(io_error)?
}

pub(crate) async fn reconcile(db: &WorkspaceDatabase) -> Result<()> {
    let root = db.root().to_owned();
    let (files, mut names) = tokio::sync::mpsc::channel(8);
    let scan = tokio::task::spawn_blocking(move || {
        for entry in std::fs::read_dir(directory(&root)?).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            if entry.file_type().map_err(io_error)?.is_file()
                && files
                    .blocking_send(entry.file_name().to_string_lossy().into_owned())
                    .is_err()
            {
                break;
            }
        }
        Ok::<_, jt808_protocol::SimulatorError>(())
    });
    while let Some(name) = names.recv().await {
        let relative = format!("anomalies/{name}");
        let selected = relative.clone();
        let known:Option<(String,bool)>=db.call(move |c|c.query_row("SELECT id,coalesce(json_extract(gap_json,'$.state'),'')='retentionDeleting' FROM artifact_indices WHERE kind='anomaly' AND relative_path=?1",params![selected],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(io_error)).await?;
        match known {
            Some((id, true)) => unlink(db, id, relative).await?,
            None if name.ends_with(".json")
                || (name.starts_with('.') && name.ends_with(".tmp")) =>
            {
                std::fs::remove_file(directory(db.root())?.join(name)).map_err(io_error)?;
            }
            _ => {}
        }
    }
    scan.await.map_err(io_error)??;
    Ok(())
}

#[cfg(test)]
#[path = "anomalies_tests.rs"]
mod tests;
