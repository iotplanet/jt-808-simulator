//! Private cursors and bounded replay. Subscriber refreshes are serialized per
//! user; no other user's changes advance this user's sequence.
use crate::{
    AuthenticatedUser, ProjectSummary, WorkspaceDatabase,
    storage::{identity, invalid, io_error, timestamp},
};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, VecDeque},
    sync::{Arc, Mutex},
    time::Instant,
};
use tokio::sync::{Mutex as AsyncMutex, watch};

#[derive(Debug, Clone)]
pub struct ProjectEventOptions {
    pub user_capacity: usize,
    pub replay_count: usize,
    pub replay_bytes: usize,
}
impl Default for ProjectEventOptions {
    fn default() -> Self {
        Self {
            user_capacity: 128,
            replay_count: 8,
            replay_bytes: 2 * 1024 * 1024,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UserWorkspaceSnapshot {
    pub format_version: u32,
    pub cursor: String,
    pub projects: Vec<ProjectSummary>,
    pub total_projects: u64,
    pub project_page_limit: u32,
    pub updated_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectEvent {
    pub cursor: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub snapshot: Arc<UserWorkspaceSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}
#[derive(Serialize)]
struct Data {
    projects: Vec<ProjectSummary>,
    total: u64,
}
struct UserState {
    generation: String,
    sequence: u64,
    fingerprint: Vec<u8>,
    snapshot: Option<Arc<UserWorkspaceSnapshot>>,
    replay: VecDeque<(ProjectEvent, usize)>,
    replay_bytes: usize,
}
struct Slot {
    state: Arc<AsyncMutex<UserState>>,
    updates: watch::Sender<u64>,
    used: Instant,
}
#[derive(Clone)]
pub(crate) struct ProjectEvents {
    db: WorkspaceDatabase,
    options: ProjectEventOptions,
    users: Arc<Mutex<BTreeMap<String, Slot>>>,
}
/// Holding this pins the user's replay generation while an HTTP/native
/// subscription exists. Dropping a slow consumer never blocks execution.
pub struct ProjectSubscription {
    owner: String,
    state: Arc<AsyncMutex<UserState>>,
    updates: watch::Receiver<u64>,
}
impl ProjectSubscription {
    pub async fn changed(&mut self) -> Result<()> {
        self.updates.changed().await.map_err(io_error)
    }
}
impl ProjectEvents {
    pub fn new(db: WorkspaceDatabase, options: ProjectEventOptions) -> Result<Self> {
        if options.user_capacity == 0 || options.replay_count == 0 || options.replay_bytes == 0 {
            return Err(invalid("private event limits must be positive", "events"));
        }
        Ok(Self {
            db,
            options,
            users: Arc::new(Mutex::new(BTreeMap::new())),
        })
    }
    pub fn notify(&self, owner: &str) {
        if let Some(slot) = self.users.lock().expect("private events").get_mut(owner) {
            slot.used = Instant::now();
            slot.updates.send_modify(|v| *v = v.wrapping_add(1));
        }
    }
    pub async fn subscribe(&self, user: &AuthenticatedUser) -> Result<ProjectSubscription> {
        let checked = user.clone();
        self.db.call(move |c| checked.validate_on(c)).await?;
        let mut users = self.users.lock().expect("private events");
        if !users.contains_key(user.id()) {
            if users.len() >= self.options.user_capacity {
                let evict = users
                    .iter()
                    .filter(|(_, s)| Arc::strong_count(&s.state) == 1)
                    .min_by_key(|(_, s)| s.used)
                    .map(|(id, _)| id.clone());
                if let Some(id) = evict {
                    users.remove(&id);
                } else {
                    return Err(SimulatorError::new(
                        ErrorCategory::Capacity,
                        "private event subscription capacity reached",
                    ));
                }
            }
            let (updates, _) = watch::channel(0);
            users.insert(
                user.id().into(),
                Slot {
                    state: Arc::new(AsyncMutex::new(UserState {
                        generation: identity(),
                        sequence: 0,
                        fingerprint: Vec::new(),
                        snapshot: None,
                        replay: VecDeque::new(),
                        replay_bytes: 0,
                    })),
                    updates,
                    used: Instant::now(),
                },
            );
        }
        let slot = users.get_mut(user.id()).expect("user event slot");
        slot.used = Instant::now();
        Ok(ProjectSubscription {
            owner: user.id().into(),
            state: slot.state.clone(),
            updates: slot.updates.subscribe(),
        })
    }
    async fn refresh(
        &self,
        user: &AuthenticatedUser,
        subscription: &ProjectSubscription,
    ) -> Result<()> {
        if subscription.owner != user.id() {
            return Err(crate::projects::not_found());
        }
        let mut state = subscription.state.lock().await;
        let user = user.clone();
        let data=self.db.call(move |c| {
            let tx=c.transaction().map_err(io_error)?;
            user.validate_on(&tx)?;
            // The current tree page contains all active projects first, then
            // recent edits. Other projects remain accessible through paging.
            let mut statement=tx.prepare("SELECT p.id FROM projects p WHERE p.user_id=?1 ORDER BY EXISTS(SELECT 1 FROM runs r WHERE r.project_id=p.id AND r.endpoints_released=0) DESC,p.updated_at DESC,p.id LIMIT 100").map_err(io_error)?;
            let ids=statement.query_map(params![user.id()],|r|r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
            drop(statement);
            let projects=ids.into_iter().map(|id|crate::projects::summary(&tx,user.id(),&id)).collect::<Result<Vec<_>>>()?;
            let total=tx.query_row("SELECT count(*) FROM projects WHERE user_id=?1",params![user.id()],|r|r.get(0)).map_err(io_error)?;
            tx.commit().map_err(io_error)?;Ok(Data {projects,total})
        }).await?;
        let fingerprint = serde_json::to_vec(&data).map_err(io_error)?;
        if state.snapshot.is_some() && fingerprint == state.fingerprint {
            return Ok(());
        }
        state.sequence = state
            .sequence
            .checked_add(1)
            .ok_or_else(|| io_error("private event sequence exhausted"))?;
        let snapshot = Arc::new(UserWorkspaceSnapshot {
            format_version: 1,
            cursor: format!("{}:{}", state.generation, state.sequence),
            projects: data.projects,
            total_projects: data.total,
            project_page_limit: 100,
            updated_at: timestamp(),
        });
        let event = ProjectEvent {
            cursor: snapshot.cursor.clone(),
            kind: "update".into(),
            snapshot: snapshot.clone(),
            reason: None,
        };
        let size = serde_json::to_vec(&event).map_err(io_error)?.len();
        state.fingerprint = fingerprint;
        state.snapshot = Some(snapshot);
        if size <= self.options.replay_bytes {
            state.replay_bytes = state.replay_bytes.saturating_add(size);
            state.replay.push_back((event, size));
        } else {
            state.replay.clear();
            state.replay_bytes = 0;
        }
        while state.replay.len() > self.options.replay_count
            || state.replay_bytes > self.options.replay_bytes
        {
            if let Some((_, size)) = state.replay.pop_front() {
                state.replay_bytes = state.replay_bytes.saturating_sub(size);
            } else {
                break;
            }
        }
        Ok(())
    }
    pub async fn snapshot(&self, user: &AuthenticatedUser) -> Result<UserWorkspaceSnapshot> {
        let subscription = self.subscribe(user).await?;
        self.refresh(user, &subscription).await?;
        let state = subscription.state.lock().await;
        Ok((**state.snapshot.as_ref().expect("private snapshot")).clone())
    }
    pub async fn since(
        &self,
        user: &AuthenticatedUser,
        subscription: &ProjectSubscription,
        cursor: &str,
    ) -> Result<Vec<ProjectEvent>> {
        if cursor.len() > 256 {
            return Err(invalid("event cursor exceeds 256 bytes", "cursor"));
        }
        self.refresh(user, subscription).await?;
        let state = subscription.state.lock().await;
        let snapshot = state.snapshot.as_ref().expect("private snapshot").clone();
        if cursor == snapshot.cursor {
            return Ok(Vec::new());
        }
        let make = |kind: &str, reason: Option<&str>| {
            vec![ProjectEvent {
                cursor: snapshot.cursor.clone(),
                kind: kind.into(),
                snapshot: snapshot.clone(),
                reason: reason.map(str::to_owned),
            }]
        };
        if cursor.is_empty() {
            return Ok(make("snapshot", None));
        }
        let prior = cursor.rsplit_once(':').and_then(|(generation, sequence)| {
            (generation == state.generation)
                .then(|| sequence.parse::<u64>().ok())
                .flatten()
        });
        if let Some(prior) = prior {
            let oldest = state
                .replay
                .front()
                .and_then(|(e, _)| e.cursor.rsplit_once(':'))
                .and_then(|(_, n)| n.parse::<u64>().ok());
            if prior <= state.sequence && oldest.is_some_and(|n| prior.saturating_add(1) >= n) {
                return Ok(state
                    .replay
                    .iter()
                    .filter(|(e, _)| {
                        e.cursor
                            .rsplit_once(':')
                            .and_then(|(_, n)| n.parse::<u64>().ok())
                            .is_some_and(|n| n > prior)
                    })
                    .map(|(e, _)| e.clone())
                    .collect());
            }
        }
        Ok(make(
            "resync",
            Some("private cursor belongs to another generation or has expired"),
        ))
    }
}

#[cfg(test)]
#[path = "project_events_tests.rs"]
mod tests;
