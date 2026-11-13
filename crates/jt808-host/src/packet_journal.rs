//! Bounded, per-run packet writer. Protocol actors only use try_send; filesystem
//! work runs on a dedicated thread and SQLite retains metadata, never bodies.
use crate::{AuthenticatedUser, RetentionPolicy, TimelineEntry, WorkspaceDatabase};
use crate::{
    projects::not_found,
    storage::{identity, invalid, io_error, timestamp},
};
use jt808_protocol::Result;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs::{File, OpenOptions},
    io::{Read, Seek, SeekFrom, Write},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::{mpsc, watch};

const MAGIC: &[u8; 8] = b"JT808PK1";
const SEGMENT_BYTES: u64 = 1024 * 1024;
const RECORD_BYTES: u32 = 256 * 1024;
const SEGMENT_RECORDS: usize = 256;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketPersistenceHealth {
    pub dropped_events: u64,
    pub pending_events: usize,
    pub last_persisted_at: Option<String>,
    pub last_error: Option<String>,
    pub first_lost_at: Option<String>,
    pub last_lost_at: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PacketQuery {
    pub terminal_id: Option<String>,
    pub from: Option<String>,
    pub until: Option<String>,
    /// Exclusive descending (timestamp,eventId) cursor.
    pub before: Option<PacketCursor>,
    pub limit: u32,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PacketCursor {
    pub timestamp: String,
    pub event_id: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketGap {
    pub reason: String,
    pub first_at: String,
    pub last_at: String,
    pub affected_events: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PacketPage {
    pub entries: Vec<TimelineEntry>,
    pub next: Option<PacketCursor>,
    pub gaps: Vec<PacketGap>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum PacketBody {
    Available { entry: TimelineEntry },
    Gap { reason: String },
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Header {
    segment_id: String,
    owner: String,
    project: String,
    run: String,
}
#[derive(Clone)]
struct Record {
    event: TimelineEntry,
    offset: u64,
    length: u32,
    checksum: String,
}
struct Segment {
    header: Header,
    file: File,
    open: PathBuf,
    size: u64,
    records: Vec<Record>,
}
struct Published {
    header: Header,
    path: PathBuf,
    size: u64,
    checksum: String,
    records: Vec<Record>,
    gap: Option<String>,
}

#[derive(Clone)]
pub(crate) struct PacketJournal {
    sender: mpsc::Sender<TimelineEntry>,
    closing: watch::Sender<bool>,
    done: watch::Receiver<Option<Result<()>>>,
    dropped: Arc<AtomicU64>,
    health: Arc<Mutex<PacketPersistenceHealth>>,
}
impl PacketJournal {
    pub fn open(
        db: WorkspaceDatabase,
        owner: String,
        project: String,
        run: String,
        retention: RetentionPolicy,
    ) -> Result<Self> {
        let (sender, mut events) = mpsc::channel::<TimelineEntry>(64);
        let (closing, mut close) = watch::channel(false);
        let (finished, done) = watch::channel(None);
        let health = Arc::new(Mutex::new(PacketPersistenceHealth::default()));
        let state = health.clone();
        let dropped = Arc::new(AtomicU64::new(0));
        let losses = dropped.clone();
        std::thread::Builder::new()
            .name("jt808-packet-writer".into())
            .spawn(move || {
                let result = (|| {
                    let runtime = tokio::runtime::Builder::new_current_thread()
                        .enable_time()
                        .build()
                        .map_err(io_error)?;
                    runtime.block_on(async {
                        let mut writer = Writer {
                            db,
                            owner,
                            project,
                            run,
                            capture: crate::anomalies::Capture::new(&retention),
                            retention,
                            segment: None,
                            pending: None,
                            persisted_at: None,
                        };
                        let mut tick = tokio::time::interval(Duration::from_secs(1));
                        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                        let mut ending = false;
                        loop {
                            let result = tokio::select! {
                                biased;
                                changed=close.changed(),if !ending=> {
                                    let _=changed; ending=true;events.close();Ok(())
                                },
                                _=tick.tick(),if !ending=>writer.flush().await,
                                event=events.recv()=>match event {
                                    Some(event)=> {
                                        let event_at=event.timestamp.clone();
                                        let result=writer.append(event).await;
                                        if result.is_err() {
                                            losses.fetch_add(1,Ordering::Relaxed);
                                            note_loss(&state,&event_at);
                                        }
                                        result
                                    },
                                    None=>break,
                                },
                            };
                            let mut health = state.lock().expect("packet health");
                            match result {
                                Ok(()) => health.last_persisted_at = writer.last_persisted_at(),
                                Err(error) => health.last_error = Some(error.to_string()),
                            }
                        }
                        let packet_result = writer.flush().await;
                        let anomaly_result = writer
                            .capture
                            .flush(
                                &writer.db,
                                &writer.owner,
                                &writer.project,
                                &writer.run,
                                &writer.retention,
                                true,
                            )
                            .await;
                        let result = packet_result.and(anomaly_result);
                        let lost = losses.load(Ordering::Relaxed);
                        if lost > 0 {
                            let health = state.lock().expect("packet health").clone();
                            writer
                                .gap(
                                    "writerQueueOrIoLoss",
                                    lost,
                                    &health.first_lost_at.unwrap_or_else(timestamp),
                                    &health.last_lost_at.unwrap_or_else(timestamp),
                                )
                                .await?;
                        }
                        let mut health = state.lock().expect("packet health");
                        health.last_persisted_at = writer.last_persisted_at();
                        if let Err(error) = &result {
                            health.last_error = Some(error.to_string());
                        }
                        result
                    })
                })();
                let _ = finished.send(Some(result));
            })
            .map_err(io_error)?;
        Ok(Self {
            sender,
            closing,
            done,
            dropped,
            health,
        })
    }
    pub fn append(&self, event: TimelineEntry) {
        if let Err(error) = self.sender.try_send(event) {
            self.dropped.fetch_add(1, Ordering::Relaxed);
            note_loss(&self.health, &error.into_inner().timestamp);
        }
    }
    pub fn health(&self) -> PacketPersistenceHealth {
        let mut status = self.health.lock().expect("packet health").clone();
        status.dropped_events = self.dropped.load(Ordering::Relaxed);
        status.pending_events = self.sender.max_capacity() - self.sender.capacity();
        status
    }
    pub async fn close(&self) -> Result<()> {
        self.closing.send_replace(true);
        let mut done = self.done.clone();
        loop {
            if let Some(result) = done.borrow().clone() {
                return result;
            }
            done.changed().await.map_err(io_error)?;
        }
    }
}
fn note_loss(health: &Mutex<PacketPersistenceHealth>, at: &str) {
    let mut health = health.lock().expect("packet health");
    if health.first_lost_at.is_none() {
        health.first_lost_at = Some(at.into());
    }
    health.last_lost_at = Some(at.into());
}

struct Writer {
    db: WorkspaceDatabase,
    owner: String,
    project: String,
    run: String,
    retention: RetentionPolicy,
    segment: Option<Segment>,
    pending: Option<Published>,
    persisted_at: Option<String>,
    capture: crate::anomalies::Capture,
}
impl Writer {
    fn last_persisted_at(&self) -> Option<String> {
        self.persisted_at.clone()
    }
    async fn append(&mut self, event: TimelineEntry) -> Result<()> {
        self.capture.observe(&event);
        if self.pending.is_some() {
            return Err(io_error(
                "packet index unavailable; bounded writer is dropping observations",
            ));
        }
        let body = serde_json::to_vec(&event).map_err(io_error)?;
        if body.len() > RECORD_BYTES as usize {
            self.gap("recordTooLarge", 1, &event.timestamp, &event.timestamp)
                .await?;
            return Err(io_error("packet record exceeded size limit"));
        }
        if self.segment.as_ref().is_some_and(|s| {
            s.size + body.len() as u64 + 36 > SEGMENT_BYTES || s.records.len() >= SEGMENT_RECORDS
        }) {
            self.flush().await?;
        }
        if self.segment.is_none() {
            self.segment = Some(Segment::create(
                self.db.root(),
                Header {
                    segment_id: identity(),
                    owner: self.owner.clone(),
                    project: self.project.clone(),
                    run: self.run.clone(),
                },
            )?);
        }
        let result = self.segment.as_mut().expect("segment").append(event, &body);
        result
    }
    async fn flush(&mut self) -> Result<()> {
        self.capture
            .flush(
                &self.db,
                &self.owner,
                &self.project,
                &self.run,
                &self.retention,
                false,
            )
            .await?;
        if self.pending.is_none()
            && let Some(segment) = self.segment.as_mut()
        {
            if segment.records.is_empty() {
                let open = segment.open.clone();
                std::fs::remove_file(open).map_err(io_error)?;
            } else {
                self.pending = Some(segment.publish()?);
            }
            self.segment.take();
        }
        if let Some(published) = &self.pending {
            index(&self.db, published).await?;
            self.persisted_at = Some(timestamp());
            self.pending.take();
        }
        self.cleanup().await
    }
    async fn gap(&self, reason: &str, count: u64, first: &str, last: &str) -> Result<()> {
        let (owner, project, run) = (self.owner.clone(), self.project.clone(), self.run.clone());
        let (reason, first, last) = (reason.to_owned(), first.to_owned(), last.to_owned());
        self.db
            .transaction(move |tx| {
                record_gap(tx, &owner, &project, &run, &reason, count, &first, &last)
            })
            .await
    }
    async fn cleanup(&self) -> Result<()> {
        let owner = self.owner.clone();
        let run = self.run.clone();
        let budget = self.retention.recent_bytes;
        let cutoff = (chrono::Utc::now()
            - chrono::Duration::seconds(i64::from(self.retention.recent_seconds)))
        .to_rfc3339();
        let removed=self.db.transaction(move |tx| {
            let mut statement=tx.prepare("SELECT id,relative_path,size_bytes,started_at,ended_at FROM artifact_indices WHERE user_id=?1 AND run_id=?2 AND kind='packet' ORDER BY started_at,id").map_err(io_error)?;
            let rows=statement.query_map(params![owner,run],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,u64>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
            drop(statement);
            let mut total=rows.iter().map(|r|r.2).sum::<u64>();let mut removed=Vec::new();
            for (id,path,size,first,last) in rows {
                if total<=budget && last>=cutoff {continue;}
                let (project,count):(String,u64)=tx.query_row("SELECT project_id,(SELECT count(*) FROM packet_entries WHERE user_id=?1 AND segment_id=?2) FROM artifact_indices WHERE user_id=?1 AND id=?2",params![owner,id],|r|Ok((r.get(0)?,r.get(1)?))).map_err(io_error)?;
                record_gap(tx,&owner,&project,&run,"retention",count,&first,&last)?;
                // Keep a durable deletion marker until unlink succeeds. Startup
                // must not resurrect an evicted seal as an unindexed orphan.
                tx.execute("UPDATE artifact_indices SET gap_json='{\"state\":\"retentionDeleting\"}' WHERE user_id=?1 AND id=?2",params![owner,id]).map_err(io_error)?;
                tx.execute("DELETE FROM packet_entries WHERE user_id=?1 AND segment_id=?2",params![owner,id]).map_err(io_error)?;
                total=total.saturating_sub(size);removed.push((id,path));
            }
            Ok(removed)
        }).await?;
        for (id, path) in removed {
            finish_delete(&self.db, id, path).await?;
        }
        Ok(())
    }
}
async fn finish_delete(db: &WorkspaceDatabase, id: String, relative: String) -> Result<()> {
    let _files = db.artifact_files().read_owned().await;
    let path = controlled_path(db.root(), &id, &relative)?;
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(io_error(error)),
    }
    db.transaction(move |tx| {tx.execute("DELETE FROM artifact_indices WHERE id=?1 AND json_extract(gap_json,'$.state')='retentionDeleting'",params![id]).map_err(io_error)?;Ok(())}).await
}

fn folder(root: &Path) -> Result<PathBuf> {
    let folder = root.join("packets");
    if std::fs::symlink_metadata(&folder).is_ok_and(|m| m.file_type().is_symlink()) {
        return Err(io_error("packet directory is not a regular directory"));
    }
    std::fs::create_dir_all(&folder).map_err(io_error)?;
    Ok(folder)
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn controlled_path(root: &Path, id: &str, relative: &str) -> Result<PathBuf> {
    if !valid_id(id) || relative != format!("packets/{id}.seg") {
        return Err(invalid("invalid packet artifact reference", "packet"));
    }
    let path = folder(root)?.join(format!("{id}.seg"));
    if std::fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file() || m.file_type().is_symlink()) {
        return Err(invalid("packet artifact must be a regular file", "packet"));
    }
    Ok(path)
}
fn write_record(file: &mut File, bytes: &[u8]) -> Result<(u64, u32, String)> {
    let offset = file.stream_position().map_err(io_error)?;
    let length = u32::try_from(bytes.len()).map_err(io_error)?;
    let digest = sha256(bytes);
    file.write_all(&length.to_be_bytes()).map_err(io_error)?;
    file.write_all(&digest).map_err(io_error)?;
    file.write_all(bytes).map_err(io_error)?;
    Ok((offset, length, hex(&digest)))
}
fn sha256(bytes: &[u8]) -> [u8; 32] {
    use sha2::Digest;
    sha2::Sha256::digest(bytes).into()
}
fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
impl Segment {
    fn create(root: &Path, header: Header) -> Result<Self> {
        let open = folder(root)?.join(format!("{}.open", header.segment_id));
        let mut file = OpenOptions::new()
            .read(true)
            .write(true)
            .create_new(true)
            .open(&open)
            .map_err(io_error)?;
        let initialized = (|| {
            file.write_all(MAGIC).map_err(io_error)?;
            write_record(&mut file, &serde_json::to_vec(&header).map_err(io_error)?)?;
            file.stream_position().map_err(io_error)
        })();
        let size = match initialized {
            Ok(size) => size,
            Err(error) => {
                drop(file);
                let _ = std::fs::remove_file(&open);
                return Err(error);
            }
        };
        Ok(Self {
            header,
            file,
            open,
            size,
            records: Vec::new(),
        })
    }
    fn append(&mut self, event: TimelineEntry, body: &[u8]) -> Result<()> {
        // Discard any partial record left by a prior IO error before retrying.
        // One failed segment stays owned, rather than creating orphan files on
        // every observation while the disk remains unhealthy.
        self.file.set_len(self.size).map_err(io_error)?;
        self.file
            .seek(SeekFrom::Start(self.size))
            .map_err(io_error)?;
        let (offset, length, checksum) = write_record(&mut self.file, body)?;
        self.size = self.file.stream_position().map_err(io_error)?;
        self.records.push(Record {
            event,
            offset,
            length,
            checksum,
        });
        Ok(())
    }
    fn publish(&mut self) -> Result<Published> {
        self.file.set_len(self.size).map_err(io_error)?;
        self.file.sync_all().map_err(io_error)?;
        self.file.seek(SeekFrom::Start(0)).map_err(io_error)?;
        let mut bytes = Vec::new();
        self.file.read_to_end(&mut bytes).map_err(io_error)?;
        let path = self.open.with_extension("seg");
        if path.exists() && path != self.open {
            return Err(io_error("packet segment already exists"));
        }
        if path != self.open {
            std::fs::rename(&self.open, &path).map_err(io_error)?;
            self.open = path.clone();
        }
        File::open(path.parent().expect("packet folder"))
            .and_then(|f| f.sync_all())
            .map_err(io_error)?;
        Ok(Published {
            header: self.header.clone(),
            path,
            size: self.size,
            checksum: hex(&sha256(&bytes)),
            records: self.records.clone(),
            gap: None,
        })
    }
}
async fn index(db: &WorkspaceDatabase, published: &Published) -> Result<()> {
    let header = published.header.clone();
    let rows = published.records.clone();
    let size = published.size;
    let checksum = published.checksum.clone();
    let gap = published.gap.clone();
    db.transaction(move |tx| {
        // Ownership is checked again even when rebuilding from a file header.
        let exists:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM runs WHERE user_id=?1 AND project_id=?2 AND id=?3)",params![header.owner,header.project,header.run],|r|r.get(0)).map_err(io_error)?;
        if !exists {return Err(not_found());}
        let first=rows.first().map(|r|r.event.timestamp.clone()).unwrap_or_else(timestamp);
        let last=rows.last().map(|r|r.event.timestamp.clone()).unwrap_or_else(timestamp);
        let inserted=tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum,gap_json) VALUES (?1,?2,?3,?4,'packet',?5,?6,?7,?8,?9,?10) ON CONFLICT(id) DO NOTHING",params![header.segment_id,header.owner,header.project,header.run,format!("packets/{}.seg",header.segment_id),first,last,size,checksum,gap.as_ref().map(|s|serde_json::json!({"reason":s}).to_string())]).map_err(io_error)?;
        let mut insert = tx.prepare_cached("INSERT INTO packet_entries(user_id,project_id,run_id,event_id,segment_id,terminal_id,event_at,byte_offset,byte_length,checksum,metadata_json) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11) ON CONFLICT(user_id,run_id,event_id) DO NOTHING").map_err(io_error)?;
        for row in rows {
            let mut metadata=row.event.clone();
            // Keep only bounded provenance in list metadata; packet bodies remain lazy.
            metadata.detail=if row.event.detail["origin"]=="manual" {serde_json::json!({"origin":"manual"})} else {serde_json::Value::Null};
            insert.execute(params![header.owner,header.project,header.run,row.event.id,header.segment_id,row.event.terminal_id,canonical_time(&row.event.timestamp)?,row.offset,row.length,row.checksum,serde_json::to_string(&metadata).map_err(io_error)?]).map_err(io_error)?;
        }
        let _=inserted;
        if let Some(reason)=gap {
            tx.execute("UPDATE artifact_indices SET gap_json=?1 WHERE user_id=?2 AND id=?3",params![serde_json::json!({"reason":reason}).to_string(),header.owner,header.segment_id]).map_err(io_error)?;
            record_gap(tx,&header.owner,&header.project,&header.run,&reason,0,&first,&last)?;
        }
        Ok(())
    }).await
}
pub(crate) fn record_gap(
    c: &rusqlite::Connection,
    owner: &str,
    project: &str,
    run: &str,
    reason: &str,
    count: u64,
    first: &str,
    last: &str,
) -> Result<()> {
    c.execute("INSERT INTO packet_gaps(user_id,project_id,run_id,reason,first_at,last_at,affected_events) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(user_id,run_id,reason) DO UPDATE SET first_at=min(first_at,excluded.first_at),last_at=max(last_at,excluded.last_at),affected_events=affected_events+excluded.affected_events",params![owner,project,run,reason,first,last,count]).map_err(io_error)?;
    Ok(())
}

pub(crate) fn canonical_time(value: &str) -> Result<String> {
    if value.len() > 64 {
        return Err(invalid("packet time must be RFC3339", "time"));
    }
    let parsed = chrono::DateTime::parse_from_rfc3339(value)
        .map_err(|_| invalid("packet time must be RFC3339", "time"))?;
    Ok(parsed
        .with_timezone(&chrono::Utc)
        .to_rfc3339_opts(chrono::SecondsFormat::Nanos, false))
}

// Optional filters must become real index constraints. `? IS NULL OR column=?`
// prevents SQLite from seeking the terminal/time index and makes an idle
// terminal's latest page (or a deep history page) scan the whole run.
fn page_statement(
    owner: &str,
    run: &str,
    query: &PacketQuery,
) -> (String, Vec<rusqlite::types::Value>) {
    let mut sql =
        "SELECT metadata_json FROM packet_entries WHERE user_id=? AND run_id=?".to_owned();
    let mut values = vec![owner.to_owned().into(), run.to_owned().into()];
    if let Some(terminal) = &query.terminal_id {
        sql.push_str(" AND terminal_id=?");
        values.push(terminal.clone().into());
    }
    if let Some(from) = &query.from {
        sql.push_str(" AND event_at>=?");
        values.push(from.clone().into());
    }
    if let Some(until) = &query.until {
        sql.push_str(" AND event_at<=?");
        values.push(until.clone().into());
    }
    if let Some(before) = &query.before {
        sql.push_str(" AND (event_at,event_id)<(?,?)");
        values.push(before.timestamp.clone().into());
        values.push(before.event_id.clone().into());
    }
    sql.push_str(" ORDER BY event_at DESC,event_id DESC LIMIT ?");
    values.push(i64::from(query.limit + 1).into());
    (sql, values)
}

pub(crate) async fn page(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    run: String,
    mut query: PacketQuery,
) -> Result<PacketPage> {
    if !(1..=100).contains(&query.limit) {
        return Err(invalid("packet page limit must be 1..100", "limit"));
    }
    query.from = query.from.as_deref().map(canonical_time).transpose()?;
    query.until = query.until.as_deref().map(canonical_time).transpose()?;
    if let Some(cursor) = &mut query.before {
        cursor.timestamp = canonical_time(&cursor.timestamp)?;
        if cursor.event_id.len() > 128 {
            return Err(invalid("packet cursor is too long", "before"));
        }
    }
    if query
        .from
        .as_ref()
        .zip(query.until.as_ref())
        .is_some_and(|(from, until)| from > until)
    {
        return Err(invalid("packet time range is inverted", "time"));
    }
    let user = user.clone();
    db.call(move |c| {
        user.validate_on(c)?;crate::projects::run_summary(c,user.id(),&run)?;
        let (sql, values) = page_statement(user.id(), &run, &query);
        let mut statement=c.prepare_cached(&sql).map_err(io_error)?;
        let rows=statement.query_map(rusqlite::params_from_iter(values),|r|r.get::<_,String>(0)).map_err(io_error)?;
        let mut entries=rows.map(|r|serde_json::from_str::<TimelineEntry>(&r.map_err(io_error)?).map_err(io_error)).collect::<Result<Vec<_>>>()?;
        let more=entries.len()>query.limit as usize;entries.truncate(query.limit as usize);
        let next=if more {entries.last().map(|e|PacketCursor {timestamp:e.timestamp.clone(),event_id:e.id.clone()})}else{None};
        let mut statement=c.prepare("SELECT reason,first_at,last_at,affected_events FROM packet_gaps WHERE user_id=?1 AND run_id=?2 AND reason NOT LIKE 'anomaly%' AND reason NOT LIKE 'metric%' ORDER BY reason LIMIT 32").map_err(io_error)?;
        let gaps=statement.query_map(params![user.id(),run],|r|Ok(PacketGap {reason:r.get(0)?,first_at:r.get(1)?,last_at:r.get(2)?,affected_events:r.get(3)?})).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        Ok(PacketPage {entries,next,gaps})
    }).await
}

pub(crate) async fn body(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    run: String,
    event: String,
) -> Result<PacketBody> {
    let user = user.clone();
    let selected_run = run.clone();
    let selected_event = event.clone();
    let (segment,relative,offset,length,checksum):(String,String,u64,u32,String)=db.call(move |c| {
        user.validate_on(c)?;crate::projects::run_summary(c,user.id(),&selected_run)?;
        c.query_row("SELECT p.segment_id,a.relative_path,p.byte_offset,p.byte_length,p.checksum FROM packet_entries p JOIN artifact_indices a ON a.user_id=p.user_id AND a.id=p.segment_id WHERE p.user_id=?1 AND p.run_id=?2 AND p.event_id=?3",params![user.id(),selected_run,selected_event],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional().map_err(io_error)?.ok_or_else(not_found)
    }).await?;
    let root = db.root().to_owned();
    tokio::task::spawn_blocking(move || {
        let read = (|| {
            let path = controlled_path(&root, &segment, &relative)?;
            let mut file = File::open(path).map_err(io_error)?;
            if length > RECORD_BYTES || offset > SEGMENT_BYTES + RECORD_BYTES as u64 {
                return Err(io_error("invalid packet record bounds"));
            }
            file.seek(SeekFrom::Start(offset)).map_err(io_error)?;
            let (bytes, _, hash) = read_record(&mut file)?;
            if bytes.len() != length as usize || hex(&hash) != checksum {
                return Err(io_error("packet record checksum mismatch"));
            }
            let entry: TimelineEntry = serde_json::from_slice(&bytes).map_err(io_error)?;
            if entry.task_id != run || entry.id != event {
                return Err(io_error("packet record identity mismatch"));
            }
            Ok(entry)
        })();
        Ok(match read {
            Ok(entry) => PacketBody::Available { entry },
            Err(error) => PacketBody::Gap {
                reason: format!("packet unavailable: {error}"),
            },
        })
    })
    .await
    .map_err(io_error)?
}

fn read_record(file: &mut File) -> Result<(Vec<u8>, u32, [u8; 32])> {
    let mut length = [0; 4];
    file.read_exact(&mut length).map_err(io_error)?;
    let length = u32::from_be_bytes(length);
    if length == 0 || length > RECORD_BYTES {
        return Err(io_error("invalid packet record length"));
    }
    let mut hash = [0; 32];
    file.read_exact(&mut hash).map_err(io_error)?;
    let mut bytes = vec![0; length as usize];
    file.read_exact(&mut bytes).map_err(io_error)?;
    if sha256(&bytes) != hash {
        return Err(io_error("packet record checksum mismatch"));
    }
    Ok((bytes, length, hash))
}

/// Only complete, validated records from a tail are published. Corrupt sealed
/// files remain indexed with an explicit gap and individually readable records.
pub(crate) async fn reconcile(db: &WorkspaceDatabase) -> Result<()> {
    // Publication of a sealed segment and all of its record indices is one
    // transaction. An unchanged seal therefore needs checksum verification,
    // not JSON decoding and thousands of redundant INSERT attempts on startup.
    let mut indexed = db.call(|c| {
        let mut statement = c.prepare("SELECT id,size_bytes,checksum,CASE WHEN json_extract(gap_json,'$.state')='retentionDeleting' THEN relative_path END FROM artifact_indices WHERE kind='packet'").map_err(io_error)?;
        statement.query_map([], |r| Ok((r.get::<_, String>(0)?, (r.get::<_, u64>(1)?, r.get::<_, String>(2)?, r.get::<_, Option<String>>(3)?))))
            .map_err(io_error)?.collect::<std::result::Result<BTreeMap<_, _>, _>>().map_err(io_error)
    }).await?;
    let root = db.root().to_owned();
    let (files, mut scanned) = mpsc::channel(2);
    let scanner = tokio::task::spawn_blocking(move || {
        for entry in std::fs::read_dir(folder(&root)?).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let path = entry.path();
            let Some(id) = path.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if !valid_id(id)
                || !matches!(
                    path.extension().and_then(|s| s.to_str()),
                    Some("open" | "seg")
                )
            {
                continue;
            }
            if !entry.file_type().map_err(io_error)?.is_file() {
                continue;
            }
            if let Some((size, checksum, deleting)) = indexed.remove(id) {
                if let Some(relative) = deleting {
                    if files
                        .blocking_send((id.to_owned(), Some(relative), None))
                        .is_err()
                    {
                        break;
                    }
                    continue;
                }
                if path.extension().is_some_and(|s| s == "seg")
                    && verify_seal(&path, size, &checksum)
                {
                    continue;
                }
            }
            if files
                .blocking_send((id.to_owned(), None, Some(scan_segment(&path, id))))
                .is_err()
            {
                break;
            }
        }
        Ok::<_, jt808_protocol::SimulatorError>(())
    });
    while let Some((id, deleting, result)) = scanned.recv().await {
        if let Some(path) = deleting {
            finish_delete(db, id, path).await?;
            continue;
        }
        let published = match result.expect("non-deleting segment was scanned") {
            Ok(value) => value,
            Err(_) => {
                db.transaction(move |tx| {
                    let known:Option<(String,String,String,String,String)>=tx.query_row("SELECT user_id,project_id,run_id,started_at,ended_at FROM artifact_indices WHERE id=?1 AND kind='packet'",params![id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?,r.get(4)?))).optional().map_err(io_error)?;
                    if let Some((owner,project,run,first,last))=known {record_gap(tx,&owner,&project,&run,"corruptSegment",0,&first,&last)?;}
                    Ok(())
                }).await?;
                continue;
            }
        };
        match index(db, &published).await {
            Ok(()) => {}
            Err(error) if error.category == jt808_protocol::ErrorCategory::NotFound => {
                let _ = std::fs::remove_file(published.path);
            }
            Err(error) => return Err(error),
        }
    }
    scanner.await.map_err(io_error)??;
    let root = db.root().to_owned();
    db.transaction(move |tx| {
        let mut statement=tx.prepare("SELECT id,user_id,project_id,run_id,relative_path,started_at,ended_at FROM artifact_indices WHERE kind='packet'").map_err(io_error)?;
        let rows=statement.query_map([],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,String>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        drop(statement);
        for (id,owner,project,run,path,first,last) in rows {
            if controlled_path(&root,&id,&path).is_err() || !root.join(&path).is_file() {
                record_gap(tx,&owner,&project,&run,"missingOrInvalidSegment",0,&first,&last)?;
            }
        }
        Ok(())
    }).await
}

fn verify_seal(path: &Path, expected_size: u64, expected_checksum: &str) -> bool {
    let verified = (|| {
        if expected_size > SEGMENT_BYTES + RECORD_BYTES as u64 {
            return Err(io_error("oversized packet segment"));
        }
        let file = File::open(path).map_err(io_error)?;
        if file.metadata().map_err(io_error)?.len() != expected_size {
            return Ok(false);
        }
        let mut bytes = Vec::with_capacity(expected_size as usize);
        file.take(expected_size + 1)
            .read_to_end(&mut bytes)
            .map_err(io_error)?;
        Ok(bytes.len() as u64 == expected_size && hex(&sha256(&bytes)) == expected_checksum)
    })();
    verified.unwrap_or(false)
}
fn scan_segment(path: &Path, id: &str) -> Result<Published> {
    let tail = path.extension().is_some_and(|s| s == "open");
    let mut file = OpenOptions::new()
        .read(true)
        .write(tail)
        .open(path)
        .map_err(io_error)?;
    let size = file.metadata().map_err(io_error)?.len();
    if size > SEGMENT_BYTES + RECORD_BYTES as u64 {
        return Err(io_error("oversized packet segment"));
    }
    let mut magic = [0; 8];
    file.read_exact(&mut magic).map_err(io_error)?;
    if &magic != MAGIC {
        return Err(io_error("invalid packet segment signature"));
    }
    let (bytes, _, _) = read_record(&mut file)?;
    let header: Header = serde_json::from_slice(&bytes).map_err(io_error)?;
    if header.segment_id != id {
        return Err(io_error("packet segment identity mismatch"));
    }
    let mut records = Vec::new();
    let mut gap = None;
    let mut valid = file.stream_position().map_err(io_error)?;
    while valid < size {
        let offset = valid;
        let row = (|| {
            let (bytes, length, hash) = read_record(&mut file)?;
            let event: TimelineEntry = serde_json::from_slice(&bytes).map_err(io_error)?;
            if event.task_id != header.run {
                return Err(io_error("packet run identity mismatch"));
            }
            Ok(Record {
                event,
                offset,
                length,
                checksum: hex(&hash),
            })
        })();
        match row {
            Ok(record) => {
                records.push(record);
                valid = file.stream_position().map_err(io_error)?;
            }
            Err(_) => {
                gap = Some(
                    if tail {
                        "incompleteTail"
                    } else {
                        "corruptSegment"
                    }
                    .into(),
                );
                break;
            }
        }
        if records.len() > SEGMENT_RECORDS {
            return Err(io_error("too many packet records"));
        }
    }
    if tail {
        file.set_len(valid).map_err(io_error)?;
        file.sync_all().map_err(io_error)?;
    }
    file.seek(SeekFrom::Start(0)).map_err(io_error)?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(io_error)?;
    let published = path.with_extension("seg");
    if tail {
        if published.exists() {
            return Err(io_error("duplicate packet tail"));
        }
        std::fs::rename(path, &published).map_err(io_error)?;
        File::open(published.parent().expect("packet folder"))
            .and_then(|f| f.sync_all())
            .map_err(io_error)?;
    }
    Ok(Published {
        header,
        path: published,
        size: bytes.len() as u64,
        checksum: hex(&sha256(&bytes)),
        records,
        gap,
    })
}

#[cfg(test)]
#[path = "packet_journal_tests.rs"]
mod tests;
