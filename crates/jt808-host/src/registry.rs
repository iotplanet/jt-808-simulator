use crate::{HostCall, HostedBatchExecution, ReferenceRuntime, stateless_call, storage::*};
use jt808_client::{
    ClientMetrics, OperationObserver, StructuredOperation, TerminalControl, TerminalEvent,
};
use jt808_protocol::*;
use jt808_scenario::*;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, VecDeque},
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::sync::{Mutex as AsyncMutex, mpsc, watch};

#[derive(Debug, Clone)]
pub struct HostLimits {
    pub active_tasks: usize,
    pub terminals: u64,
    pub upload_bytes: usize,
    pub event_retention: usize,
    pub event_queue: usize,
    /// Upper bound per active project, independently of its disk budget.
    pub event_bytes: u64,
    pub event_max_age: Duration,
    pub storage_bytes: u64,
    pub history_max_age: Duration,
    pub maintenance_interval: Duration,
    pub replay_retention: usize,
    pub task_retention: usize,
}
impl Default for HostLimits {
    fn default() -> Self {
        Self {
            active_tasks: 8,
            terminals: 1000,
            upload_bytes: 10 * 1024 * 1024,
            event_retention: 2000,
            event_queue: 1024,
            event_bytes: 16 * 1024 * 1024,
            event_max_age: Duration::from_secs(300),
            storage_bytes: 4 * 1024 * 1024 * 1024,
            history_max_age: Duration::from_secs(90 * 24 * 60 * 60),
            maintenance_interval: Duration::from_secs(30),
            replay_retention: 8,
            task_retention: 10_000,
        }
    }
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskKind {
    Batch,
    Scenario,
    Terminal,
}
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum StartMode {
    #[default]
    Continuous,
    Step,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartRequest {
    pub request_id: String,
    pub kind: TaskKind,
    pub profile: Profile,
    #[serde(default)]
    pub scenario: Option<Scenario>,
    #[serde(default)]
    pub mode: StartMode,
    #[serde(default)]
    pub resources: BTreeMap<String, String>,
    #[serde(default)]
    pub resource_base: String,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskState {
    Running,
    Passed,
    Failed,
    Cancelled,
    Interrupted,
}
impl From<RunOutcome> for TaskState {
    fn from(value: RunOutcome) -> Self {
        match value {
            RunOutcome::Passed => Self::Passed,
            RunOutcome::Failed => Self::Failed,
            RunOutcome::Cancelled => Self::Cancelled,
            RunOutcome::Interrupted => Self::Interrupted,
        }
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskSummary {
    pub id: String,
    pub request_id: String,
    pub kind: TaskKind,
    pub state: TaskState,
    pub created_at: String,
    pub updated_at: String,
    pub target: String,
    pub terminal_count: u64,
    pub snapshot: Value,
    pub history_gap: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TimelineEntry {
    pub id: String,
    pub task_id: String,
    pub source: String,
    pub terminal_id: Option<String>,
    pub message_id: Option<u16>,
    pub direction: String,
    pub status: String,
    pub timestamp: String,
    pub request_id: Option<String>,
    pub detail: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub format_version: FormatVersion,
    pub cursor: String,
    pub tasks: Vec<TaskSummary>,
    pub events: Vec<TimelineEntry>,
    pub dropped_events: u64,
    #[serde(default = "default_event_retention")]
    pub event_retention: usize,
    pub updated_at: String,
}
fn default_event_retention() -> usize {
    HostLimits::default().event_retention
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostEvent {
    pub cursor: String,
    #[serde(rename = "type")]
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<WorkspaceSnapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub events_delta: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedTask {
    format_version: FormatVersion,
    summary: TaskSummary,
    input: StartRequest,
    frozen_scenarios: BTreeMap<String, Scenario>,
    report: Option<Value>,
    last_saved_at: String,
}
struct Task {
    saved: SavedTask,
    run: Option<HostedBatchExecution>,
    observation: Option<Arc<TaskObservation>>,
    stop_requested: bool,
    reservations: Vec<(String, String)>,
    #[cfg(feature = "xtream")]
    references: BTreeMap<String, TaskReferenceObservation>,
}
#[cfg(feature = "xtream")]
struct TaskReferenceObservation {
    handle: crate::ObservationHandle,
    sequence: u64,
}
struct State {
    generation: String,
    sequence: u64,
    tasks: BTreeMap<String, Task>,
    requests: BTreeMap<String, String>,
    events: VecDeque<TimelineEntry>,
    dropped_events: u64,
    replay: VecDeque<HostEvent>,
    updated_at: String,
    shutting_down: bool,
    published_event: Option<String>,
}
impl State {
    fn cursor(&self) -> String {
        format!("{}:{}", self.generation, self.sequence)
    }
    fn snapshot(&self, full: bool, event_retention: usize) -> WorkspaceSnapshot {
        WorkspaceSnapshot {
            format_version: FormatVersion,
            cursor: self.cursor(),
            tasks: self.tasks.values().map(|t| t.summary(full)).collect(),
            events: self
                .events
                .iter()
                .map(|entry| {
                    if full {
                        entry.clone()
                    } else {
                        compact_event(entry)
                    }
                })
                .collect(),
            dropped_events: self.dropped_events,
            event_retention,
            updated_at: self.updated_at.clone(),
        }
    }
}

impl Task {
    fn summary(&self, full: bool) -> TaskSummary {
        let source = &self.saved.summary;
        let snapshot = if full {
            match (&self.observation, &self.run) {
                (Some(observation), Some(run)) => {
                    observation.snapshot(run.control().snapshot(), true)
                }
                _ => source.snapshot.clone(),
            }
        } else {
            compact_task_snapshot(&source.snapshot)
        };
        TaskSummary {
            id: source.id.clone(),
            request_id: source.request_id.clone(),
            kind: source.kind,
            state: source.state,
            created_at: source.created_at.clone(),
            updated_at: source.updated_at.clone(),
            target: source.target.clone(),
            terminal_count: source.terminal_count,
            snapshot,
            history_gap: source.history_gap,
        }
    }
}

fn compact_task_snapshot(source: &Value) -> Value {
    let mut output = serde_json::Map::new();
    for key in [
        "batch",
        "terminals",
        "metrics",
        "stopRequested",
        "error",
        "recovery",
        "persistenceError",
        "referenceObservations",
    ] {
        if let Some(value) = source.get(key) {
            output.insert(key.into(), value.clone());
        }
    }
    if let Some(scenarios) = source.get("scenarios").and_then(Value::as_object) {
        output.insert(
            "scenarios".into(),
            Value::Object(
                scenarios
                    .iter()
                    .map(|(id, scene)| (id.clone(), compact_scenario_snapshot(scene)))
                    .collect(),
            ),
        );
    }
    Value::Object(output)
}

fn compact_scenario_snapshot(scene: &Value) -> Value {
    let mut progress = serde_json::Map::new();
    for key in [
        "scenarioName",
        "waitingStep",
        "activeSteps",
        "completedSteps",
        "failedSteps",
        "droppedSteps",
        "retainedSteps",
        "retainedRequests",
        "finished",
        "outcome",
    ] {
        if let Some(value) = scene.get(key) {
            progress.insert(key.into(), value.clone());
        }
    }
    for (source, target) in [("steps", "retainedSteps"), ("requests", "retainedRequests")] {
        if let Some(items) = scene.get(source).and_then(Value::as_array) {
            progress.insert(target.into(), json!(items.len()));
        }
    }
    Value::Object(progress)
}

fn compact_event(entry: &TimelineEntry) -> TimelineEntry {
    TimelineEntry {
        id: entry.id.clone(),
        task_id: entry.task_id.clone(),
        source: entry.source.clone(),
        terminal_id: entry.terminal_id.clone(),
        message_id: entry.message_id,
        direction: entry.direction.clone(),
        status: entry.status.clone(),
        timestamp: entry.timestamp.clone(),
        request_id: entry.request_id.clone(),
        detail: Value::Null,
    }
}
struct Inner {
    state: AsyncMutex<State>,
    persistence: AsyncMutex<()>,
    storage: Storage,
    limits: HostLimits,
    reference: Mutex<ReferenceRuntime>,
    updates: watch::Sender<String>,
    events: mpsc::Sender<TimelineEntry>,
    queue_drops: Arc<AtomicU64>,
}
/// A native process owns this registry. Views own subscriptions only. Workers keep
/// their registry alive until endpoint cleanup and report persistence complete.
#[derive(Clone)]
pub struct HostRegistry(Arc<Inner>);

pub(crate) struct TaskObservation {
    task_id: String,
    terminals: Mutex<TerminalObservations>,
    scenarios: Mutex<BTreeMap<String, ScenarioControl>>,
    events: mpsc::Sender<TimelineEntry>,
    drops: Arc<AtomicU64>,
    journal: Option<crate::packet_journal::PacketJournal>,
}
#[derive(Default)]
struct TerminalObservations {
    controls: BTreeMap<String, TerminalControl>,
    retired_metrics: ClientMetrics,
    retired_by_phone: BTreeMap<String, ClientMetrics>,
}
impl std::fmt::Debug for TaskObservation {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TaskObservation")
            .field("task_id", &self.task_id)
            .finish_non_exhaustive()
    }
}
impl ScenarioObserver for TaskObservation {
    fn started(&self, id: &str, control: ScenarioControl) {
        self.scenarios
            .lock()
            .expect("scenario observations")
            .insert(id.into(), control);
    }
    fn step_finished(&self, id: &str, result: &StepResult) {
        if result.outcome != StepOutcome::Failed {
            return;
        }
        let Ok(slot) = self.events.try_reserve() else {
            self.drops.fetch_add(1, Ordering::Relaxed);
            return;
        };
        let entry = TimelineEntry {
            id: identity(),
            task_id: self.task_id.clone(),
            source: "scenario".into(),
            terminal_id: Some(id.into()),
            message_id: None,
            direction: "state".into(),
            status: "stepFailed".into(),
            timestamp: timestamp(),
            request_id: result.request_id.clone(),
            detail: json!({"stepId":result.step_id,"stepPath":result.step_path,"error":result.error}),
        };
        if let Some(journal) = &self.journal {
            journal.append(entry.clone());
        }
        slot.send(entry);
    }
}
impl OperationObserver for TaskObservation {
    fn sent(&self, _: StructuredOperation<'_>) {}
    fn attached(&self, control: TerminalControl) {
        let mut terminals = self.terminals.lock().expect("terminal observations");
        let key = canonical_phone(&control.snapshot().phone_number);
        if let Some(previous) = terminals.controls.insert(key.clone(), control) {
            terminals.retired_metrics.merge(&previous.metrics());
            terminals
                .retired_by_phone
                .entry(key)
                .or_default()
                .merge(&previous.metrics());
        }
    }
    fn event(&self, terminal_id: &str, event: &TerminalEvent) {
        // Reserve before projecting. Protocol workers never wait for disk, a page,
        // or the host queue. Oversized payloads retain an explicit omission marker.
        let Ok(slot) = self.events.try_reserve() else {
            self.drops.fetch_add(1, Ordering::Relaxed);
            return;
        };
        let (direction, status, request_id, message_id, detail) = project_event(event);
        let entry = TimelineEntry {
            id: identity(),
            task_id: self.task_id.clone(),
            source: "terminal".into(),
            terminal_id: Some(if self.journal.is_some() {
                project_terminal_id(terminal_id).into()
            } else {
                terminal_id.into()
            }),
            message_id,
            direction: direction.into(),
            status,
            request_id,
            timestamp: timestamp(),
            detail,
        };
        if let Some(journal) = &self.journal {
            journal.append(entry.clone());
        }
        slot.send(entry);
    }
}
impl TaskObservation {
    /// Home dashboard reads counters/states only, without scenarios or packet history.
    pub(crate) fn dashboard_metrics(&self) -> (jt808_client::TrafficCounts, u64, u64, u64) {
        use jt808_client::TerminalState;
        let terminals = self.terminals.lock().expect("terminal observations");
        let mut traffic = terminals.retired_metrics.total.traffic.clone();
        let (mut online, mut reconnecting, mut failed) = (0, 0, 0);
        for control in terminals.controls.values() {
            traffic.merge(&control.metrics().total.traffic);
            match control.snapshot().state {
                TerminalState::Online => online += 1,
                TerminalState::WaitingReconnect => reconnecting += 1,
                TerminalState::Failed => failed += 1,
                _ => {}
            }
        }
        (traffic, online, reconnecting, failed)
    }
    pub(crate) fn traffic(&self) -> BTreeMap<String, Value> {
        let terminals = self.terminals.lock().expect("terminal observations");
        terminals
            .controls
            .iter()
            .map(|(phone, control)| {
                let id = control.snapshot().id;
                let mut metrics = terminals
                    .retired_by_phone
                    .get(phone)
                    .cloned()
                    .unwrap_or_default();
                metrics.merge(&control.metrics());
                (
                    project_terminal_id(&id).to_owned(),
                    json!(metrics.total.traffic),
                )
            })
            .collect()
    }
    pub(crate) fn terminal_control(&self, id: &str) -> Result<TerminalControl> {
        self.terminals
            .lock()
            .expect("terminal observations")
            .controls
            .values()
            .find(|control| {
                let snapshot = control.snapshot();
                snapshot.id == id
                    || (self.journal.is_some() && project_terminal_id(&snapshot.id) == id)
            })
            .cloned()
            .ok_or_else(crate::projects::not_found)
    }
    pub(crate) fn advance(&self, id: &str, path: &str) -> Result<()> {
        self.scenarios
            .lock()
            .expect("scenario observations")
            .get(id)
            .ok_or_else(crate::projects::not_found)?
            .advance(path)
    }
    pub(crate) fn scenario_page(&self, id: &str, offset: usize, limit: usize) -> Result<Value> {
        let controls = self.scenarios.lock().expect("scenario observations");
        let control = controls.get(id).ok_or_else(crate::projects::not_found)?;
        Ok(control.step_page(offset, limit))
    }
    pub(crate) fn new(
        task_id: String,
        events: mpsc::Sender<TimelineEntry>,
        drops: Arc<AtomicU64>,
        journal: Option<crate::packet_journal::PacketJournal>,
    ) -> Self {
        Self {
            task_id,
            terminals: Mutex::new(TerminalObservations::default()),
            scenarios: Mutex::new(BTreeMap::new()),
            events,
            drops,
            journal,
        }
    }
    pub(crate) fn snapshot(&self, batch: BatchSnapshot, full: bool) -> Value {
        let terminals = self.terminals.lock().expect("terminal observations");
        let mut metrics = terminals.retired_metrics.clone();
        let states: Vec<_> = terminals
            .controls
            .values()
            .map(|control| {
                metrics.merge(&control.metrics());
                let mut snapshot = control.snapshot();
                if self.journal.is_some() {
                    snapshot.id = project_terminal_id(&snapshot.id).into();
                }
                snapshot
            })
            .collect();
        let scenarios: BTreeMap<_, _> = self
            .scenarios
            .lock()
            .expect("scenario observations")
            .iter()
            .map(|(id, c)| {
                (
                    id.clone(),
                    if full {
                        json!(c.snapshot())
                    } else {
                        c.overview()
                    },
                )
            })
            .collect();
        json!({"batch":batch,"terminals":states,"scenarios":scenarios,"metrics":metrics})
    }
}
fn project_terminal_id(id: &str) -> &str {
    match id.rsplit_once(":session") {
        Some((base, number))
            if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) =>
        {
            base
        }
        _ => id,
    }
}
fn project_event(
    event: &TerminalEvent,
) -> (&'static str, String, Option<String>, Option<u16>, Value) {
    match event {
        TerminalEvent::StateChanged(state) => (
            "state",
            format!("{:?}", state.state),
            None,
            None,
            json!(state),
        ),
        TerminalEvent::Diagnostic(error) => {
            ("state", "diagnostic".into(), None, None, json!(error))
        }
        TerminalEvent::Sent {
            request_id,
            serial,
            generation,
            frames,
            receipt,
        } => {
            let bytes: usize = frames.iter().map(|f| f.as_bytes().len()).sum();
            (
                "send",
                "sent".into(),
                Some(request_id.clone()),
                frames
                    .first()
                    .and_then(|frame| decode_frame(frame.as_bytes(), DecodeOptions::default()).ok())
                    .map(|frame| frame.header.header.message_id),
                json!({"serial":serial,"generation":generation,"frames":if bytes<=32*1024 {json!(frames)} else {Value::Null},"payloadOmitted":bytes>32*1024,"wireBytes":bytes,"frameCount":receipt.buffers_written}),
            )
        }
        TerminalEvent::Received { message, body } => {
            let bytes = message.body.as_bytes().len();
            (
                "receive",
                "received".into(),
                None,
                Some(message.header.message_id),
                if bytes <= 32 * 1024 && message.frames.len() <= 64 {
                    json!({"message":message,"body":body})
                } else {
                    json!({"header":message.header,"payloadOmitted":true,"bodyBytes":bytes})
                },
            )
        }
        TerminalEvent::RequestFinished {
            request_id,
            outcome,
            response,
            error,
        } => (
            "state",
            format!("{outcome:?}").to_lowercase(),
            Some(request_id.clone()),
            response.as_ref().map(|r| r.original_message_id),
            json!({"outcome":outcome,"error":error,"elapsedMicros":response.as_ref().map(|r|r.elapsed_micros),"responseHeader":response.as_ref().map(|r|&r.message.header)}),
        ),
        TerminalEvent::RequestRetried {
            request_id,
            attempt,
        } => (
            "state",
            "retry".into(),
            Some(request_id.clone()),
            None,
            json!({"attempt":attempt}),
        ),
        TerminalEvent::ReconnectScheduled {
            attempt,
            delay_millis,
        } => (
            "state",
            "reconnect".into(),
            None,
            None,
            json!({"attempt":attempt,"delayMillis":delay_millis}),
        ),
        TerminalEvent::UnmatchedResponse { classification } => (
            "receive",
            format!("{classification:?}").to_lowercase(),
            None,
            None,
            Value::Null,
        ),
    }
}

impl HostRegistry {
    pub async fn preference(&self, key: &str) -> Result<Option<String>> {
        let _guard = self.0.state.lock().await;
        Ok(self.0.storage.preferences()?.get(key).cloned())
    }
    pub async fn set_preference(&self, key: &str, value: &str) -> Result<()> {
        if key.is_empty()
            || key.len() > 80
            || !key
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            || value.len() > self.0.limits.upload_bytes
        {
            return Err(invalid(
                "invalid preference key or oversized value",
                "preference",
            ));
        }
        let _guard = self.0.state.lock().await;
        let mut preferences = self.0.storage.preferences()?;
        if value.is_empty() {
            preferences.remove(key);
        } else {
            preferences.insert(key.into(), value.into());
        }
        self.0.storage.save_preferences(&preferences)
    }
    pub fn open(
        root: impl AsRef<Path>,
        reference: ReferenceRuntime,
        limits: HostLimits,
    ) -> Result<Self> {
        if limits.active_tasks == 0
            || limits.terminals == 0
            || limits.event_queue == 0
            || limits.event_retention == 0
            || limits.replay_retention == 0
            || limits.upload_bytes == 0
            || limits.task_retention == 0
        {
            return Err(invalid("host capacities must be positive", "limits"));
        }
        let runtime = tokio::runtime::Handle::try_current().map_err(io_error)?;
        let storage = Storage::open(root.as_ref(), limits.upload_bytes)?;
        if std::fs::symlink_metadata(storage.root.join("workspace.sqlite3")).is_ok() {
            return Err(SimulatorError::new(
                ErrorCategory::UnsupportedFormat,
                "this workspace uses SQLite projects; the legacy global registry cannot open it; use the project host or restore a matching pre-upgrade backup",
            ));
        }
        let mut tasks = BTreeMap::new();
        let mut requests = BTreeMap::new();
        for mut saved in storage.load_tasks::<SavedTask>()? {
            if saved.summary.state == TaskState::Running {
                saved.summary.state = TaskState::Interrupted;
                saved.summary.history_gap = true;
                saved.summary.snapshot["recovery"] = json!({"status":"interrupted","lastSavedAt":saved.last_saved_at,"historyGap":true,"reason":"process ended while task was active; no endpoints were resumed"});
                saved.summary.updated_at = timestamp();
                saved.report = Some(interrupted_report(&saved)?);
                storage.save_task(&saved.summary.id, &saved)?;
            }
            if requests
                .insert(saved.input.request_id.clone(), saved.summary.id.clone())
                .is_some()
            {
                return Err(invalid("duplicate persisted request identity", "tasks"));
            }
            tasks.insert(
                saved.summary.id.clone(),
                Task {
                    saved,
                    run: None,
                    observation: None,
                    stop_requested: false,
                    reservations: Vec::new(),
                    #[cfg(feature = "xtream")]
                    references: BTreeMap::new(),
                },
            );
        }
        let generation = identity();
        let (updates, _) = watch::channel(format!("{generation}:0"));
        let (events, receiver) = mpsc::channel(limits.event_queue);
        let registry = Self(Arc::new(Inner {
            state: AsyncMutex::new(State {
                generation,
                sequence: 0,
                tasks,
                requests,
                events: VecDeque::new(),
                dropped_events: 0,
                replay: VecDeque::new(),
                updated_at: timestamp(),
                shutting_down: false,
                published_event: None,
            }),
            storage,
            persistence: AsyncMutex::new(()),
            limits,
            reference: Mutex::new(reference),
            updates,
            events,
            queue_drops: Arc::new(AtomicU64::new(0)),
        }));
        let weak = Arc::downgrade(&registry.0);
        runtime.spawn(async move {
            let mut receiver = receiver;
            let mut timer = tokio::time::interval(Duration::from_millis(250));
            timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            let mut tick = 0u8;
            loop {
                timer.tick().await;
                let Some(inner) = weak.upgrade() else {
                    break;
                };
                let registry = HostRegistry(inner);
                tick = tick.wrapping_add(1);
                registry
                    .refresh(&mut receiver, tick.is_multiple_of(4))
                    .await;
            }
        });
        Ok(registry)
    }
    pub fn data_dir(&self) -> PathBuf {
        self.0.storage.root.clone()
    }
    pub fn updates(&self) -> watch::Receiver<String> {
        self.0.updates.subscribe()
    }
    pub async fn snapshot(&self) -> WorkspaceSnapshot {
        self.0
            .state
            .lock()
            .await
            .snapshot(true, self.0.limits.event_retention)
    }
    pub async fn overview(&self) -> WorkspaceSnapshot {
        self.0
            .state
            .lock()
            .await
            .snapshot(false, self.0.limits.event_retention)
    }
    pub async fn task(&self, id: &str) -> Result<TaskSummary> {
        self.0
            .state
            .lock()
            .await
            .tasks
            .get(id)
            .map(|t| t.summary(true))
            .ok_or_else(|| invalid("unknown task", "taskId"))
    }
    fn publish(&self, state: &mut State) {
        state.sequence += 1;
        state.updated_at = timestamp();
        let mut snapshot = state.snapshot(false, self.0.limits.event_retention);
        let delta_from = state
            .published_event
            .as_ref()
            .and_then(|id| snapshot.events.iter().position(|entry| &entry.id == id));
        let events_delta = delta_from.is_some();
        if let Some(index) = delta_from {
            snapshot.events.drain(..=index);
        }
        state.published_event = state.events.back().map(|entry| entry.id.clone());
        let event = HostEvent {
            cursor: state.cursor(),
            kind: "update".into(),
            snapshot: Some(snapshot),
            reason: None,
            events_delta,
        };
        state.replay.push_back(event);
        while state.replay.len() > self.0.limits.replay_retention {
            state.replay.pop_front();
        }
        self.0.updates.send_replace(state.cursor());
    }
    pub async fn events_since(&self, cursor: &str) -> Vec<HostEvent> {
        let state = self.0.state.lock().await;
        if cursor == state.cursor() {
            return Vec::new();
        }
        if let Some((generation, sequence)) = cursor.rsplit_once(':')
            && generation == state.generation
            && let Ok(sequence) = sequence.parse::<u64>()
            && sequence < state.sequence
            && state.replay.front().is_some_and(|e| {
                e.cursor
                    .rsplit_once(':')
                    .and_then(|(_, s)| s.parse::<u64>().ok())
                    .is_some_and(|first| sequence.saturating_add(1) >= first)
            })
        {
            return state
                .replay
                .iter()
                .filter(|e| {
                    e.cursor
                        .rsplit_once(':')
                        .and_then(|(_, s)| s.parse::<u64>().ok())
                        .is_some_and(|s| s > sequence)
                })
                .cloned()
                .collect();
        }
        vec![HostEvent{cursor:state.cursor(),kind:if cursor.is_empty(){"snapshot"}else{"resync"}.into(),snapshot:Some(state.snapshot(false, self.0.limits.event_retention)),reason:(!cursor.is_empty()).then(||"event cursor expired or process generation changed; detailed history may have a gap".into()),events_delta:false}]
    }
    fn prepare(&self, request: &StartRequest) -> Result<PreparedRun> {
        let mut profile = request.profile.clone();
        // Use exactly the spelling on which host reservations are based for DNS
        // and endpoint creation too; brackets, whitespace and DNS case normalize.
        profile.server = profile.server.normalized()?;
        for group in &mut profile.groups {
            let resolved = group.server(&profile.server).normalized()?;
            if let Some(overrides) = &mut group.server
                && overrides.host.is_some()
            {
                overrides.host = Some(resolved.host);
            }
        }
        let mut resources = BTreeMap::new();
        if request.kind == TaskKind::Terminal {
            profile.scenario = "host:manual".into();
            for group in &mut profile.groups {
                group.scenario = None;
            }
            resources.insert(
                profile.scenario.clone(),
                Scenario {
                    format_version: FormatVersion,
                    name: "手动终端".into(),
                    variables: BTreeMap::new(),
                    steps: vec![
                        Step {
                            id: "connect".into(),
                            alias: String::new(),
                            action: StepAction::Connect,
                        },
                        Step {
                            id: "hold".into(),
                            alias: String::new(),
                            action: StepAction::Delay {
                                duration: profile.duration.clone(),
                            },
                        },
                    ],
                },
            );
        } else if let Some(scenario) = &request.scenario {
            profile.scenario = "host:inline".into();
            for group in &mut profile.groups {
                group.scenario = None;
            }
            resources.insert(profile.scenario.clone(), scenario.clone());
        }
        for group in &profile.groups {
            let name = group.scenario.as_ref().unwrap_or(&profile.scenario);
            if name.starts_with("builtin:") || resources.contains_key(name) {
                continue;
            }
            // Validate even in-memory names: browser paths never become host paths.
            let resolved = self
                .0
                .storage
                .resolve_resource(&request.resource_base, name)?;
            let text = match request.resources.get(name) {
                Some(text) => text.clone(),
                None => self.0.storage.read(&resolved)?.content,
            };
            if text.len() > self.0.limits.upload_bytes {
                return Err(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "scenario resource exceeds upload limit",
                )
                .at(name));
            }
            resources.insert(
                name.clone(),
                read_document::<Scenario>(&text).map_err(|e| e.at(name))?,
            );
        }
        let effective = EffectiveProfile {
            profile,
            origins: BTreeMap::from([(
                "hostInput".into(),
                ValueOrigin::File {
                    path: "workspace input snapshot".into(),
                },
            )]),
            scenarios: Vec::new(),
        };
        prepare_run_with_resources(
            effective,
            PlanLimits {
                max_terminals: self.0.limits.terminals,
            },
            &BuiltinScenarioOptions::default(),
            &resources,
        )
    }
    pub async fn start(&self, request: StartRequest) -> Result<TaskSummary> {
        if request.request_id.is_empty() || request.request_id.len() > 128 {
            return Err(invalid("requestId must contain 1..128 bytes", "requestId"));
        }
        if serde_json::to_vec(&request).map_err(io_error)?.len() > self.0.limits.upload_bytes {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "start input exceeds upload limit",
            ));
        }
        let mut state = self.0.state.lock().await;
        if let Some(id) = state.requests.get(&request.request_id) {
            let task = &state.tasks[id];
            if task.saved.input == request {
                return Ok(task.saved.summary.clone());
            }
            return Err(SimulatorError::new(
                ErrorCategory::Conflict,
                format!("requestId already belongs to task {id} with different input"),
            )
            .at("requestId"));
        }
        if state.shutting_down {
            return Err(SimulatorError::new(
                ErrorCategory::Interrupted,
                "host is shutting down",
            ));
        }
        let prepared = self.prepare(&request)?;
        let targets: std::collections::BTreeSet<_> = prepared
            .plan
            .groups
            .iter()
            .map(|group| {
                group
                    .server
                    .as_ref()
                    .expect("prepared group has a target")
                    .target()
            })
            .collect();
        let target = targets.into_iter().collect::<Vec<_>>().join(" · ");
        let active: Vec<_> = state
            .tasks
            .values()
            .filter(|t| t.saved.summary.state == TaskState::Running)
            .collect();
        let used: u64 = active.iter().map(|t| t.saved.summary.terminal_count).sum();
        if active.len() >= self.0.limits.active_tasks
            || used + prepared.plan.total_terminals > self.0.limits.terminals
            || state.tasks.len() >= self.0.limits.task_retention
        {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                format!(
                    "host capacity exceeded: {} active tasks, {used}/{} terminals, {} stored tasks",
                    active.len(),
                    self.0.limits.terminals,
                    state.tasks.len()
                ),
            ));
        }
        let reservations: Vec<_> = prepared
            .plan
            .groups
            .iter()
            .flat_map(|g| {
                g.phones()
                    .map(|phone| {
                        (
                            g.server
                                .as_ref()
                                .expect("prepared group has a target")
                                .target(),
                            canonical_phone(&phone),
                        )
                    })
                    .collect::<Vec<_>>()
            })
            .collect();
        for task in &active {
            if let Some((target, phone)) = reservations
                .iter()
                .find(|reservation| task.reservations.contains(reservation))
            {
                return Err(SimulatorError::new(
                    ErrorCategory::Conflict,
                    format!(
                        "phone {phone} reserved by task {} at {target}",
                        task.saved.summary.id
                    ),
                )
                .at("groups"));
            }
        }
        let id = run_identity()?;
        let now = timestamp();
        let summary = TaskSummary {
            id: id.clone(),
            request_id: request.request_id.clone(),
            kind: request.kind,
            state: TaskState::Running,
            created_at: now.clone(),
            updated_at: now.clone(),
            target,
            terminal_count: prepared.plan.total_terminals,
            snapshot: json!({"plan":prepared.plan,"phase":"accepted"}),
            history_gap: false,
        };
        let saved = SavedTask {
            format_version: FormatVersion,
            summary: summary.clone(),
            input: request.clone(),
            frozen_scenarios: prepared
                .groups
                .iter()
                .map(|g| (g.allocation.name.clone(), g.scenario.clone()))
                .collect(),
            report: None,
            last_saved_at: now,
        };
        // Durable acceptance and reservation occur under one lock, before spawning
        // DNS resolution, connecting sockets, or sampling reference requests.
        self.0.storage.save_task(&id, &saved)?;
        state.requests.insert(request.request_id, id.clone());
        let observation = Arc::new(TaskObservation {
            task_id: id.clone(),
            terminals: Mutex::new(TerminalObservations::default()),
            scenarios: Mutex::new(BTreeMap::new()),
            events: self.0.events.clone(),
            drops: self.0.queue_drops.clone(),
            journal: None,
        });
        let reference = self.0.reference.lock().expect("reference runtime").clone();
        let result = HostedBatchExecution::start_configured(
            prepared,
            &reference,
            BatchOptions {
                operation_observer: Some(observation.clone()),
                scenario_observer: Some(observation.clone()),
                mode: if request.mode == StartMode::Step {
                    ExecutionMode::Step
                } else {
                    ExecutionMode::Continuous
                },
                manual: request.kind == TaskKind::Terminal,
                ..Default::default()
            },
        );
        let mut task = Task {
            saved,
            run: None,
            observation: Some(observation),
            stop_requested: false,
            reservations,
            #[cfg(feature = "xtream")]
            references: BTreeMap::new(),
        };
        match result {
            Ok(run) => {
                task.run = Some(run.clone());
                state.tasks.insert(id.clone(), task);
                self.publish(&mut state);
                let owner = self.clone();
                tokio::spawn(async move {
                    let result = run.finished().await;
                    owner.complete(&id, result).await;
                });
                Ok(summary)
            }
            Err(error) => {
                task.saved.summary.state = TaskState::Failed;
                task.saved.summary.snapshot = json!({"error":error});
                task.reservations.clear();
                self.0.storage.save_task(&id, &task.saved)?;
                let summary = task.saved.summary.clone();
                state.tasks.insert(id, task);
                self.publish(&mut state);
                Ok(summary)
            }
        }
    }
    async fn complete(&self, id: &str, result: Result<Arc<RunReport>>) {
        // A periodic checkpoint must never overwrite a newer final report.
        let _persistence = self.0.persistence.lock().await;
        let mut state = self.0.state.lock().await;
        let Some(task) = state.tasks.get_mut(id) else {
            return;
        };
        if let Some(observation) = &task.observation
            && let Some(run) = &task.run
        {
            task.saved.summary.snapshot = observation.snapshot(run.control().snapshot(), true);
        }
        #[cfg(feature = "xtream")]
        {
            for reference in task.references.values() {
                reference.handle.stop();
            }
            update_references(task, &self.0.events, &self.0.queue_drops);
            task.references.clear();
        }
        match result {
            Ok(report) => {
                let mut report = report.as_ref().clone();
                report.run_id = id.into();
                report.last_saved_at = Some(timestamp());
                task.saved.summary.state = report.outcome.into();
                task.saved.summary.history_gap = report.history_gap;
                task.saved.report = Some(serde_json::to_value(report).expect("run report JSON"));
            }
            Err(error) => {
                task.saved.summary.state = TaskState::Failed;
                task.saved.summary.snapshot["error"] = json!(error);
            }
        }
        task.saved.summary.updated_at = timestamp();
        task.saved.last_saved_at = timestamp();
        task.reservations.clear();
        task.run = None;
        task.observation = None;
        let inner = self.0.clone();
        let saved = task.saved.clone();
        let saved_id = id.to_owned();
        let result =
            tokio::task::spawn_blocking(move || inner.storage.save_task(&saved_id, &saved))
                .await
                .map_err(io_error)
                .and_then(|result| result);
        if let Err(error) = result {
            task.saved.summary.history_gap = true;
            task.saved.summary.snapshot["persistenceError"] = json!(error);
        }
        self.publish(&mut state);
    }
    async fn refresh(&self, receiver: &mut mpsc::Receiver<TimelineEntry>, persist: bool) {
        let _persistence = if persist {
            Some(self.0.persistence.lock().await)
        } else {
            None
        };
        let mut state = self.0.state.lock().await;
        let mut checkpoints = Vec::new();
        let mut changed = false;
        for _ in 0..self.0.limits.event_queue {
            let Ok(entry) = receiver.try_recv() else {
                break;
            };
            state.events.push_back(entry);
            changed = true;
            while state.events.len() > self.0.limits.event_retention {
                state.events.pop_front();
                state.dropped_events += 1;
            }
        }
        let drops = self.0.queue_drops.swap(0, Ordering::Relaxed);
        state.dropped_events += drops;
        changed |= drops > 0;
        for task in state.tasks.values_mut() {
            if let (Some(run), Some(observation)) = (&task.run, &task.observation) {
                task.saved.summary.snapshot = observation.snapshot(run.control().snapshot(), false);
                #[cfg(feature = "xtream")]
                update_references(task, &self.0.events, &self.0.queue_drops);
                task.saved.summary.updated_at = timestamp();
                changed = true;
                if persist {
                    task.saved.last_saved_at = timestamp();
                    checkpoints.push(task.saved.clone());
                }
            }
        }
        if changed {
            self.publish(&mut state);
        }
        drop(state);
        if !checkpoints.is_empty() {
            let inner = self.0.clone();
            let failures = tokio::task::spawn_blocking(move || {
                checkpoints
                    .into_iter()
                    .filter_map(|saved| {
                        inner
                            .storage
                            .save_task(&saved.summary.id, &saved)
                            .err()
                            .map(|error| (saved.summary.id, error))
                    })
                    .collect::<Vec<_>>()
            })
            .await;
            if let Ok(failures) = failures
                && !failures.is_empty()
            {
                let mut state = self.0.state.lock().await;
                for (id, error) in failures {
                    if let Some(task) = state.tasks.get_mut(&id) {
                        task.saved.summary.history_gap = true;
                        task.saved.summary.snapshot["persistenceError"] = json!(error);
                    }
                }
                self.publish(&mut state);
            }
        }
    }
    pub async fn stop(&self, id: &str) -> Result<TaskSummary> {
        let mut state = self.0.state.lock().await;
        let task = state
            .tasks
            .get_mut(id)
            .ok_or_else(|| invalid("unknown task", "taskId"))?;
        if !task.stop_requested
            && let Some(run) = &task.run
        {
            run.control().cancel();
            task.stop_requested = true;
            task.saved.summary.snapshot["stopRequested"] = json!(true);
        }
        let summary = task.saved.summary.clone();
        self.publish(&mut state);
        Ok(summary)
    }
    pub async fn advance(
        &self,
        id: &str,
        terminal_id: &str,
        expected_path: &str,
    ) -> Result<TaskSummary> {
        let state = self.0.state.lock().await;
        let task = state
            .tasks
            .get(id)
            .ok_or_else(|| invalid("unknown task", "taskId"))?;
        let observation = task
            .observation
            .as_ref()
            .ok_or_else(|| invalid("task is not active", "taskId"))?;
        let controls = observation.scenarios.lock().expect("scenario observations");
        let control = controls
            .get(terminal_id)
            .ok_or_else(|| invalid("unknown scenario terminal", "terminalId"))?;
        control.advance(expected_path)?;
        Ok(task.saved.summary.clone())
    }
    pub async fn send(
        &self,
        id: &str,
        terminal_id: &str,
        body: Option<MessageBody>,
        raw: Option<HexBytes>,
    ) -> Result<Value> {
        if body.is_some() == raw.is_some() {
            return Err(invalid("provide exactly one of body or rawHex", "body"));
        }
        let control = {
            let state = self.0.state.lock().await;
            let task = state
                .tasks
                .get(id)
                .ok_or_else(|| invalid("unknown task", "taskId"))?;
            let observation = task
                .observation
                .as_ref()
                .ok_or_else(|| invalid("task is not active", "taskId"))?;
            observation
                .terminals
                .lock()
                .expect("terminal observations")
                .controls
                .values()
                .find(|control| control.snapshot().id == terminal_id)
                .cloned()
                .ok_or_else(|| invalid("unknown terminal", "terminalId"))?
        };
        if let Some(body) = body {
            let request = control.send(body).await?;
            let id = request.id.clone();
            tokio::spawn(async move {
                let _ = request.wait().await;
            });
            Ok(json!({"requestId":id}))
        } else {
            control.send_raw(raw.expect("raw selected")).await?;
            Ok(json!({"requestId":format!("raw:{}",identity())}))
        }
    }
    pub async fn report(&self, id: &str) -> Result<Value> {
        self.0
            .state
            .lock()
            .await
            .tasks
            .get(id)
            .ok_or_else(|| invalid("unknown task", "taskId"))?
            .saved
            .report
            .clone()
            .ok_or_else(|| {
                SimulatorError::new(ErrorCategory::Conflict, "final report is not yet available")
            })
    }
    #[cfg(feature = "xtream")]
    fn reference_target(task: &Task, terminal_id: &str) -> Result<crate::ObservationTarget> {
        let observation = task
            .observation
            .as_ref()
            .ok_or_else(|| invalid("task is not active", "taskId"))?;
        let terminals = observation.terminals.lock().expect("terminal observations");
        let terminal = terminals
            .controls
            .values()
            .map(TerminalControl::snapshot)
            .find(|terminal| terminal.id == terminal_id)
            .ok_or_else(|| invalid("unknown terminal", "terminalId"))?;
        Ok(crate::ObservationTarget {
            terminal_id: terminal.id,
            phone: terminal.phone_number,
            version: terminal.version,
        })
    }
    #[cfg(feature = "xtream")]
    async fn reference_observe(&self, input: Value) -> Result<Value> {
        let id = task_id(&input)?;
        let terminal = string_field(&input, "terminalId")?;
        let enabled = input
            .get("enabled")
            .and_then(Value::as_bool)
            .ok_or_else(|| invalid("required boolean", "enabled"))?;
        let mut state = self.0.state.lock().await;
        let runtime = self.0.reference.lock().expect("reference runtime").clone();
        let count: usize = state.tasks.values().map(|task| task.references.len()).sum();
        let task = state
            .tasks
            .get_mut(&id)
            .ok_or_else(|| invalid("unknown task", "taskId"))?;
        if !enabled {
            if let Some(reference) = task.references.remove(terminal) {
                reference.handle.stop();
            }
        } else if !task.references.contains_key(terminal) {
            if count >= runtime.observation_limit() {
                return Err(SimulatorError::new(
                    ErrorCategory::Capacity,
                    "reference observation connection capacity reached",
                ));
            }
            let target = Self::reference_target(task, terminal)?;
            let handle = runtime.observe(
                target,
                crate::ObservationOptions {
                    retention: 64,
                    max_event_bytes: 32 * 1024,
                    ..Default::default()
                },
            )?;
            task.references.insert(
                terminal.into(),
                TaskReferenceObservation {
                    handle,
                    sequence: 0,
                },
            );
        }
        update_references(task, &self.0.events, &self.0.queue_drops);
        let output = task.saved.summary.snapshot["referenceObservations"].clone();
        self.publish(&mut state);
        Ok(output)
    }
    #[cfg(feature = "xtream")]
    async fn reference_sessions(&self, input: Value) -> Result<Value> {
        let target = {
            let state = self.0.state.lock().await;
            let task = state
                .tasks
                .get(&task_id(&input)?)
                .ok_or_else(|| invalid("unknown task", "taskId"))?;
            Self::reference_target(task, string_field(&input, "terminalId")?)?
        };
        let runtime = self.0.reference.lock().expect("reference runtime").clone();
        let value = runtime.sessions(&target, 1, 20).await?;
        Ok(
            json!({"source":"xtreamSessions","executionLocation":runtime.availability().execution_location,"target":target,"result":value}),
        )
    }
    pub async fn shutdown(&self) -> Result<()> {
        let runs = {
            let mut state = self.0.state.lock().await;
            state.shutting_down = true;
            state
                .tasks
                .values()
                .filter_map(|t| t.run.clone())
                .collect::<Vec<_>>()
        };
        for run in &runs {
            run.control().interrupt();
        }
        for run in runs {
            let _ = run.finished().await;
        }
        // Completion workers persist reports before this barrier returns.
        loop {
            if self
                .0
                .state
                .lock()
                .await
                .tasks
                .values()
                .all(|t| t.run.is_none())
            {
                break;
            }
            tokio::task::yield_now().await;
        }
        Ok(())
    }
    pub async fn is_shutting_down(&self) -> bool {
        self.0.state.lock().await.shutting_down
    }
    pub async fn call(&self, request: HostCall) -> Result<Value> {
        match request {
            HostCall::Stateful { operation, input } => match operation.as_str() {
                "snapshot" => serialize(self.snapshot().await),
                "overview" => serialize(self.overview().await),
                "scenarioPage" => {
                    #[derive(Deserialize)]
                    #[serde(rename_all = "camelCase")]
                    struct Input {
                        task_id: String,
                        terminal_id: String,
                        offset: usize,
                        limit: usize,
                    }
                    let input: Input = parse(input)?;
                    if !(1..=100).contains(&input.limit) {
                        return Err(invalid("page limit must be between 1 and 100", "limit"));
                    }
                    let state = self.0.state.lock().await;
                    let task = state
                        .tasks
                        .get(&input.task_id)
                        .ok_or_else(|| invalid("unknown task", "taskId"))?;
                    if let Some(observation) = &task.observation {
                        let controls = observation.scenarios.lock().expect("scenario observations");
                        let control = controls
                            .get(&input.terminal_id)
                            .ok_or_else(|| invalid("unknown scenario terminal", "terminalId"))?;
                        return Ok(control.step_page(input.offset, input.limit));
                    }
                    let scene = task
                        .saved
                        .summary
                        .snapshot
                        .get("scenarios")
                        .and_then(|value| value.get(&input.terminal_id))
                        .ok_or_else(|| invalid("unknown scenario terminal", "terminalId"))?;
                    let steps = scene.get("steps").and_then(Value::as_array);
                    let total = steps.map_or(0, Vec::len);
                    let page: Vec<_> = steps
                        .into_iter()
                        .flatten()
                        .skip(input.offset)
                        .take(input.limit)
                        .collect();
                    let progress = compact_scenario_snapshot(scene);
                    Ok(json!({"progress":progress,"steps":page,"total":total,
                        "offset":input.offset,"dropped":scene.get("droppedSteps").unwrap_or(&Value::Null),
                        "historyGap":task.saved.summary.history_gap || steps.is_none()}))
                }
                "event" => {
                    let state = self.0.state.lock().await;
                    let id = string_field(&input, "eventId")?;
                    serialize(
                        state
                            .events
                            .iter()
                            .find(|entry| entry.id == id)
                            .ok_or_else(|| {
                                invalid("event detail has expired from retained history", "eventId")
                            })?,
                    )
                }
                "plan" => {
                    #[derive(Deserialize)]
                    #[serde(rename_all = "camelCase")]
                    struct Input {
                        profile: Profile,
                        #[serde(default)]
                        resources: BTreeMap<String, String>,
                        #[serde(default)]
                        resource_base: String,
                    }
                    let input: Input = parse(input)?;
                    serialize(
                        self.prepare(&StartRequest {
                            request_id: "preview".into(),
                            kind: TaskKind::Batch,
                            profile: input.profile,
                            resources: input.resources,
                            resource_base: input.resource_base,
                            scenario: None,
                            mode: StartMode::Continuous,
                        })?
                        .preview(),
                    )
                }
                "start" => serialize(self.start(parse(input)?).await?),
                "task" => serialize(self.task(&task_id(&input)?).await?),
                "stop" => serialize(self.stop(&task_id(&input)?).await?),
                "report" => self.report(&task_id(&input)?).await,
                "referenceObserve" | "referenceSessions" => {
                    #[cfg(feature = "xtream")]
                    {
                        if operation == "referenceObserve" {
                            self.reference_observe(input).await
                        } else {
                            self.reference_sessions(input).await
                        }
                    }
                    #[cfg(not(feature = "xtream"))]
                    {
                        Err(SimulatorError::new(
                            ErrorCategory::UnsupportedMessage,
                            "xtream integration is not included in this build",
                        ))
                    }
                }
                "advance" => {
                    #[derive(Deserialize)]
                    #[serde(rename_all = "camelCase")]
                    struct Input {
                        task_id: String,
                        terminal_id: String,
                        expected_path: String,
                    }
                    let input: Input = parse(input)?;
                    serialize(
                        self.advance(&input.task_id, &input.terminal_id, &input.expected_path)
                            .await?,
                    )
                }
                "send" => {
                    #[derive(Deserialize)]
                    #[serde(rename_all = "camelCase")]
                    struct Input {
                        task_id: String,
                        terminal_id: String,
                        body: Option<MessageBody>,
                        raw_hex: Option<HexBytes>,
                    }
                    let input: Input = parse(input)?;
                    self.send(
                        &input.task_id,
                        &input.terminal_id,
                        input.body,
                        input.raw_hex,
                    )
                    .await
                }
                "resources" => serialize(self.0.storage.list()?),
                "resourceRead" => serialize(self.0.storage.read(string_field(&input, "name")?)?),
                "resourceSave" => serialize(self.0.storage.save(
                    string_field(&input, "name")?,
                    string_field(&input, "content")?,
                )?),
                _ => Err(SimulatorError::new(
                    ErrorCategory::UnsupportedMessage,
                    format!("unknown host operation: {operation}"),
                )),
            },
            HostCall::ReferenceConfigure { settings } => {
                let location = self
                    .0
                    .reference
                    .lock()
                    .expect("reference runtime")
                    .availability()
                    .execution_location;
                let bearer = std::env::var("JT808_XTREAM_BEARER").ok();
                let runtime = ReferenceRuntime::new(settings, bearer.as_deref(), location)?;
                let result = serialize(runtime.availability());
                *self.0.reference.lock().expect("reference runtime") = runtime;
                result
            }
            request => {
                let reference = self.0.reference.lock().expect("reference runtime").clone();
                stateless_call(request, &reference).await
            }
        }
    }
}
fn parse<T: serde::de::DeserializeOwned>(input: Value) -> Result<T> {
    serde_json::from_value(input).map_err(|e| invalid(e.to_string(), "input"))
}
#[cfg(feature = "xtream")]
fn update_references(task: &mut Task, events: &mpsc::Sender<TimelineEntry>, drops: &AtomicU64) {
    let mut summaries = BTreeMap::new();
    for (terminal, reference) in &mut task.references {
        let snapshot = reference.handle.snapshot();
        if let Some(first) = snapshot.events.front()
            && first.sequence > reference.sequence.saturating_add(1)
        {
            drops.fetch_add(first.sequence - reference.sequence - 1, Ordering::Relaxed);
        }
        for event in snapshot
            .events
            .iter()
            .filter(|event| event.sequence > reference.sequence)
        {
            let entry = TimelineEntry {
                id: identity(),
                task_id: task.saved.summary.id.clone(),
                source: event.source.clone(),
                terminal_id: Some(terminal.clone()),
                message_id: None,
                direction: "state".into(),
                status: format!("reference:{}", event.event_code),
                timestamp: event.received_at.clone(),
                request_id: None,
                detail: json!(event),
            };
            if events.try_send(entry).is_err() {
                drops.fetch_add(1, Ordering::Relaxed);
            }
        }
        reference.sequence = snapshot.received;
        let mut summary = serde_json::to_value(snapshot).expect("reference snapshot JSON");
        summary
            .as_object_mut()
            .expect("reference object")
            .remove("events");
        summaries.insert(terminal.clone(), summary);
    }
    task.saved.summary.snapshot["referenceObservations"] = json!(summaries);
}
fn serialize(value: impl Serialize) -> Result<Value> {
    serde_json::to_value(value).map_err(io_error)
}
fn string_field<'a>(value: &'a Value, key: &str) -> Result<&'a str> {
    value
        .get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| invalid("required string", key))
}
fn task_id(value: &Value) -> Result<String> {
    Ok(string_field(value, "taskId")?.into())
}
pub fn normalized_target(server: &ServerAddress) -> Result<String> {
    Ok(server.normalized()?.target())
}
fn canonical_phone(phone: &PhoneNumber) -> String {
    let phone = phone.as_str().trim_start_matches('0');
    if phone.is_empty() {
        "0".into()
    } else {
        phone.into()
    }
}
fn interrupted_report(saved: &SavedTask) -> Result<Value> {
    let mut report = json!({"formatVersion":1,"runId":saved.summary.id,"startedAt":saved.summary.created_at,"endedAt":saved.summary.updated_at,"outcome":"interrupted","effectiveConfig":saved.input.profile,"groupPlan":[],"environment":{"executionLocation":"recovered-native-host"},"metrics":jt808_client::TrafficCounts::default(),"terminals":[],"failures":[],"droppedEvents":0,"droppedFailureSamples":0,"lastSavedAt":saved.last_saved_at,"historyGap":true,"scenarios":saved.frozen_scenarios});
    if let Some(metrics) = saved.summary.snapshot.pointer("/metrics/total/traffic") {
        report["metrics"] = metrics.clone();
    }
    let _: RunReport = serde_json::from_value(report.clone()).map_err(io_error)?;
    Ok(report)
}
