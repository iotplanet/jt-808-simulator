use crate::{
    FailureStrategy, PreparedScenario, RunOutcome, Scenario, Step, StepAction, StepOutcome,
    StepResult, TerminalReport, preflight, resolve_message,
};
use jt808_client::{
    ReceivedResponse, SentRequest, TIMED_MESSAGE_IDS, Terminal, TerminalConfig, TerminalControl,
    TerminalState, TimingEvent, TimingObserver, TransportProtocol,
};
use jt808_protocol::{ErrorCategory, FormatVersion, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    collections::{BTreeMap, VecDeque},
    future::Future,
    pin::Pin,
    sync::{
        Arc, Mutex,
        atomic::{AtomicU64, AtomicUsize, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{Semaphore, watch},
    task::JoinHandle,
    time::Instant,
};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum ExecutionMode {
    #[default]
    Continuous,
    Step,
}

#[derive(Debug, Clone)]
pub struct ExecutionOptions {
    pub duration: Duration,
    pub deadline_policy: crate::DeadlinePolicy,
    /// Native built-ins can delegate reconnectable registration/authentication
    /// to the client actor. Custom declarative scenes remain explicit by default.
    pub automatic_handshake: bool,
    pub step_timeout: Duration,
    pub shutdown_grace: Duration,
    pub step_retention: usize,
    pub max_periodic_blocks: usize,
    pub mode: ExecutionMode,
    pub group: String,
    pub failure_retention: usize,
    pub observation_budget: Option<Arc<ObservationBudget>>,
    pub failure_budget: Option<Arc<ObservationBudget>>,
    pub operation_observer: Option<Arc<dyn jt808_client::OperationObserver>>,
    pub scenario_observer: Option<Arc<dyn ScenarioObserver>>,
    pub timing_observer: Option<Arc<dyn TimingObserver>>,
}
impl Default for ExecutionOptions {
    fn default() -> Self {
        Self {
            duration: Duration::from_secs(60),
            deadline_policy: crate::DeadlinePolicy::Finite,
            automatic_handshake: false,
            step_timeout: Duration::from_secs(5),
            shutdown_grace: Duration::from_secs(5),
            step_retention: 1000,
            max_periodic_blocks: 32,
            mode: ExecutionMode::Continuous,
            group: "default".into(),
            failure_retention: 1000,
            observation_budget: None,
            failure_budget: None,
            operation_observer: None,
            scenario_observer: None,
            timing_observer: None,
        }
    }
}
/// A run-wide first-record budget shared by all terminal workers; full budgets drop detail
/// without blocking protocol work. Aggregate counters do not use this budget.
#[derive(Debug)]
pub struct ObservationBudget {
    capacity: usize,
    accepted: AtomicUsize,
}
impl ObservationBudget {
    pub fn new(capacity: usize) -> Self {
        Self {
            capacity,
            accepted: AtomicUsize::new(0),
        }
    }
    pub fn accepted(&self) -> usize {
        self.accepted.load(Ordering::Relaxed)
    }
    fn admit(&self) -> bool {
        self.accepted
            .try_update(Ordering::Relaxed, Ordering::Relaxed, |used| {
                (used < self.capacity).then_some(used + 1)
            })
            .is_ok()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioSnapshot {
    pub scenario_name: String,
    pub terminal: Option<jt808_client::TerminalSnapshot>,
    pub variables: BTreeMap<String, Value>,
    pub active_scopes: BTreeMap<String, BTreeMap<String, Value>>,
    pub active_steps: Vec<String>,
    pub waiting_step: Option<String>,
    pub steps: VecDeque<StepResult>,
    pub completed_steps: u64,
    pub failed_steps: u64,
    pub dropped_steps: u64,
    pub successful_requests: u64,
    pub failed_requests: u64,
    pub cancelled_requests: u64,
    pub requests: VecDeque<ScenarioRequestResult>,
    pub dropped_requests: u64,
    pub skipped_ticks: u64,
    pub finished: bool,
    pub outcome: Option<RunOutcome>,
    #[serde(default)]
    pub metrics: jt808_client::ClientMetrics,
    #[serde(default)]
    pub skipped_messages: BTreeMap<String, u64>,
    #[serde(default)]
    pub failure_samples: VecDeque<SimulatorError>,
    #[serde(default)]
    pub failure_observations: u64,
    #[serde(default)]
    pub dropped_failure_samples: u64,
}

impl ScenarioSnapshot {
    /// Progress projection for observers. Histories, response values and variables
    /// stay in the execution and are read only when a detail view requests them.
    pub fn overview(&self) -> Value {
        json!({
            "scenarioName":self.scenario_name,"waitingStep":self.waiting_step,
            "activeSteps":self.active_steps,"completedSteps":self.completed_steps,
            "failedSteps":self.failed_steps,"droppedSteps":self.dropped_steps,
            "retainedSteps":self.steps.len(),"retainedRequests":self.requests.len(),
            "finished":self.finished,"outcome":self.outcome
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioRequestResult {
    pub request_id: String,
    pub step_path: String,
    pub outcome: StepOutcome,
    pub response_id: Option<String>,
    pub error: Option<SimulatorError>,
    pub elapsed_micros: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenarioReport {
    pub format_version: FormatVersion,
    pub scenario: Scenario,
    pub started_at: String,
    pub ended_at: String,
    pub generation: crate::GenerationConfig,
    pub terminal: TerminalReport,
    pub snapshot: ScenarioSnapshot,
    #[serde(default)]
    pub last_saved_at: Option<String>,
    #[serde(default)]
    pub history_gap: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stop {
    Running,
    Deadline,
    Cancelled,
    Interrupted,
    Failed,
    Complete,
}

/// Cloning or dropping an observer never stops the execution it observes.
#[derive(Clone)]
pub struct ScenarioControl {
    state: watch::Sender<ScenarioSnapshot>,
    stop: watch::Sender<Stop>,
    advance: Arc<Semaphore>,
    finished: watch::Receiver<Option<Arc<ScenarioReport>>>,
}
impl ScenarioControl {
    pub fn snapshot(&self) -> ScenarioSnapshot {
        self.state.borrow().clone()
    }
    pub fn overview(&self) -> Value {
        self.state.borrow().overview()
    }
    pub fn step_page(&self, offset: usize, limit: usize) -> Value {
        let state = self.state.borrow();
        let steps: Vec<_> = state.steps.iter().skip(offset).take(limit).collect();
        json!({"progress":state.overview(),"steps":steps,"total":state.steps.len(),
            "offset":offset,"dropped":state.dropped_steps})
    }
    pub fn snapshots(&self) -> watch::Receiver<ScenarioSnapshot> {
        self.state.subscribe()
    }
    pub fn cancel(&self) {
        self.stop.send_if_modified(|stop| {
            if *stop == Stop::Running {
                *stop = Stop::Cancelled;
                true
            } else {
                false
            }
        });
    }
    /// Execution owners use this during process shutdown; browser detachment must not call it.
    pub fn interrupt(&self) {
        self.stop.send_if_modified(|stop| {
            if *stop == Stop::Running {
                *stop = Stop::Interrupted;
                true
            } else {
                false
            }
        });
    }
    /// The expected path prevents a stale/repeated UI command from advancing a later step.
    pub fn advance(&self, expected_path: &str) -> Result<()> {
        let mut accepted = false;
        self.state.send_if_modified(|state| {
            if !state.finished && state.waiting_step.as_deref() == Some(expected_path) {
                state.waiting_step = None;
                accepted = true;
                true
            } else {
                false
            }
        });
        if accepted {
            self.advance.add_permits(1);
            Ok(())
        } else {
            Err(SimulatorError::new(
                ErrorCategory::Conflict,
                "execution is not waiting at that step",
            )
            .at(expected_path))
        }
    }
    pub async fn finished(&self) -> Result<Arc<ScenarioReport>> {
        let mut receiver = self.finished.clone();
        loop {
            if let Some(report) = receiver.borrow_and_update().clone() {
                return Ok(report);
            }
            receiver.changed().await.map_err(|_| {
                SimulatorError::new(
                    ErrorCategory::Interrupted,
                    "scenario worker ended without a report",
                )
            })?;
        }
    }
}

pub struct ScenarioExecution {
    control: ScenarioControl,
}
pub trait ScenarioObserver: std::fmt::Debug + Send + Sync {
    fn started(&self, terminal_id: &str, control: ScenarioControl);
    /// Synchronous observers must never wait for IO. Delivered independently of
    /// the scenario's retained detail budget so failures remain observable.
    fn step_finished(&self, _terminal_id: &str, _result: &StepResult) {}
}
impl ScenarioExecution {
    /// Preflighted data is fixed for this run; no sockets open until a connect step executes.
    pub fn start(
        mut prepared: PreparedScenario,
        mut config: TerminalConfig,
        mut options: ExecutionOptions,
    ) -> Result<Self> {
        if prepared.version() != config.version {
            return Err(SimulatorError::new(
                ErrorCategory::VersionConflict,
                "scenario and terminal versions differ",
            ));
        }
        config.initial_handshake = options.automatic_handshake;
        if config.transport.protocol != TransportProtocol::Tcp {
            options.timing_observer = None;
        }
        config.limits.shutdown_grace = options.shutdown_grace;
        config.validate()?;
        let generation = crate::generation::generation_variables(&prepared.variables)?;
        for (key, value) in crate::terminal_variables(&config, &generation)? {
            if prepared
                .variables
                .get(&key)
                .is_some_and(|previous| previous != &value)
            {
                return Err(
                    configuration("prepared built-in differs from terminal configuration")
                        .at(format!("variables.{key}")),
                );
            }
            prepared.variables.insert(key, value);
        }
        let started = Instant::now();
        let deadline = options
            .deadline_policy
            .deadline(started, options.duration)?;
        if options.step_timeout.is_zero()
            || options.shutdown_grace.is_zero()
            || options.step_retention == 0
            || options.max_periodic_blocks == 0
            || started.checked_add(options.shutdown_grace).is_none()
            || started.checked_add(options.step_timeout).is_none()
        {
            return Err(configuration(
                "scenario durations and capacities must be positive",
            ));
        }
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|error| configuration(error.to_string()))?;
        let snapshot = ScenarioSnapshot {
            scenario_name: prepared.source.name.clone(),
            terminal: None,
            variables: prepared.variables.clone(),
            active_scopes: BTreeMap::new(),
            active_steps: Vec::new(),
            waiting_step: None,
            steps: VecDeque::new(),
            completed_steps: 0,
            failed_steps: 0,
            dropped_steps: 0,
            successful_requests: 0,
            failed_requests: 0,
            cancelled_requests: 0,
            requests: VecDeque::new(),
            dropped_requests: 0,
            skipped_ticks: 0,
            metrics: jt808_client::ClientMetrics::default(),
            skipped_messages: BTreeMap::new(),
            failure_samples: VecDeque::new(),
            failure_observations: 0,
            dropped_failure_samples: 0,
            finished: false,
            outcome: None,
        };
        let (state, _) = watch::channel(snapshot);
        let (stop, _) = watch::channel(Stop::Running);
        let (finished, finished_rx) = watch::channel(None);
        let advance = Arc::new(Semaphore::new(0));
        let control = ScenarioControl {
            state: state.clone(),
            stop: stop.clone(),
            advance: advance.clone(),
            finished: finished_rx,
        };
        if let Some(observer) = &options.scenario_observer {
            observer.started(&config.id, control.clone());
        }
        let shared = Arc::new(Shared {
            config,
            options: options.clone(),
            state,
            stop,
            advance,
            step_gate: tokio::sync::Mutex::new(()),
            sessions: AtomicU64::new(0),
            metrics: Mutex::new(jt808_client::ClientMetrics::default()),
            terminal: tokio::sync::Mutex::new(None),
            endpoint: Mutex::new(None),
            tasks: Mutex::new(Vec::new()),
            periodic_slots: Arc::new(Semaphore::new(options.max_periodic_blocks)),
            started,
            deadline,
            generation: {
                let mut generation = crate::generation::generation_variables(&prepared.variables)?;
                if generation.fixed_time.is_none() {
                    generation.fixed_time = Some(timestamp());
                }
                generation
            },
        });
        runtime.spawn(run(shared, prepared, finished));
        Ok(Self { control })
    }
    pub fn control(&self) -> ScenarioControl {
        self.control.clone()
    }
    pub async fn wait(self) -> Result<Arc<ScenarioReport>> {
        self.control.finished().await
    }
}

#[derive(Clone)]
struct Request {
    id: String,
    result: watch::Receiver<Option<Result<ReceivedResponse>>>,
}
#[derive(Clone)]
struct Scope {
    variables: BTreeMap<String, Value>,
    requests: BTreeMap<String, Request>,
    generators: BTreeMap<String, crate::PositionGenerator>,
}
struct Shared {
    config: TerminalConfig,
    options: ExecutionOptions,
    state: watch::Sender<ScenarioSnapshot>,
    stop: watch::Sender<Stop>,
    advance: Arc<Semaphore>,
    step_gate: tokio::sync::Mutex<()>,
    sessions: AtomicU64,
    terminal: tokio::sync::Mutex<Option<Terminal>>,
    endpoint: Mutex<Option<TerminalControl>>,
    tasks: Mutex<Vec<JoinHandle<()>>>,
    periodic_slots: Arc<Semaphore>,
    started: Instant,
    deadline: Option<Instant>,
    generation: crate::GenerationConfig,
    metrics: Mutex<jt808_client::ClientMetrics>,
}
impl Shared {
    fn stop(&self, reason: Stop) {
        self.stop.send_if_modified(|stop| {
            if *stop == Stop::Running {
                *stop = reason;
                true
            } else {
                false
            }
        });
    }
    async fn guard<T>(&self, future: impl Future<Output = Result<T>>) -> Result<T> {
        let mut stop = self.stop.subscribe();
        tokio::select! {
            biased;
            _ = stop.wait_for(|value| *value != Stop::Running) => Err(cancelled()),
            _ = crate::deadline::wait_deadline(self.deadline) => { self.stop(Stop::Deadline); Err(cancelled()) },
            result = future => result,
        }
    }
    fn spawn(&self, future: impl Future<Output = ()> + Send + 'static) {
        let mut tasks = self.tasks.lock().expect("task registry");
        tasks.retain(|task| !task.is_finished());
        tasks.push(tokio::spawn(future));
    }
    fn control(&self) -> Result<TerminalControl> {
        self.endpoint
            .lock()
            .expect("endpoint")
            .clone()
            .ok_or_else(|| SimulatorError::new(ErrorCategory::Conflict, "no connected terminal"))
    }
    async fn connect(self: &Arc<Self>) -> Result<()> {
        let mut terminal = self.terminal.lock().await;
        let control = if let Some(terminal) = terminal.as_ref() {
            terminal.control()
        } else {
            let mut config = self.config.clone();
            config.id = format!(
                "{}:session{}",
                config.id,
                self.sessions.fetch_add(1, Ordering::Relaxed)
            );
            let terminal_run = Terminal::start_with_observers(
                config,
                self.options.operation_observer.clone(),
                self.options.timing_observer.clone(),
            )?;
            let control = terminal_run.control();
            let mut snapshots = control.snapshots();
            let metrics_control = control.clone();
            let shared = self.clone();
            self.spawn(async move {
                loop {
                    let terminal = snapshots.borrow_and_update().clone();
                    let finished = matches!(
                        terminal.state,
                        TerminalState::Stopped | TerminalState::Failed
                    );
                    let mut metrics = shared.metrics.lock().expect("scenario metrics").clone();
                    if shared
                        .endpoint
                        .lock()
                        .expect("endpoint")
                        .as_ref()
                        .is_some_and(|endpoint| {
                            endpoint.snapshot().id == metrics_control.snapshot().id
                        })
                    {
                        metrics.merge(&metrics_control.metrics());
                    }
                    shared.state.send_modify(|state| {
                        state.terminal = Some(terminal);
                        state.metrics = metrics;
                    });
                    if finished || snapshots.changed().await.is_err() {
                        break;
                    }
                }
            });
            *self.endpoint.lock().expect("endpoint") = Some(control.clone());
            *terminal = Some(terminal_run);
            control
        };
        drop(terminal);
        if !self.options.automatic_handshake
            && matches!(
                control.snapshot().state,
                TerminalState::Registered | TerminalState::Online
            )
        {
            return Ok(());
        }
        if self.config.limits.reconnect_limit.is_some() {
            let mut snapshots = control.snapshots();
            loop {
                let state = snapshots.borrow_and_update().clone();
                let ready = if self.options.automatic_handshake {
                    state.state == TerminalState::Online
                } else {
                    matches!(
                        state.state,
                        TerminalState::EndpointReady
                            | TerminalState::Registered
                            | TerminalState::Online
                    )
                };
                if ready {
                    return Ok(());
                }
                if matches!(state.state, TerminalState::Failed | TerminalState::Stopped) {
                    return Err(state.error.unwrap_or_else(|| {
                        SimulatorError::new(
                            ErrorCategory::Network,
                            "terminal ended before becoming ready",
                        )
                    }));
                }
                snapshots.changed().await.map_err(|_| {
                    SimulatorError::new(ErrorCategory::Interrupted, "terminal state worker ended")
                })?;
            }
        }
        control
            .wait_state(
                TerminalState::EndpointReady,
                self.config.transport.connect_timeout,
            )
            .await?;
        Ok(())
    }
    async fn disconnect(&self) -> Result<()> {
        *self.endpoint.lock().expect("endpoint") = None;
        let terminal = self.terminal.lock().await.take();
        if let Some(mut terminal) = terminal {
            let result = terminal.stop().await;
            let mut metrics = self.metrics.lock().expect("scenario metrics");
            metrics.merge(&terminal.control().metrics());
            self.state
                .send_modify(|state| state.metrics = metrics.clone());
            result?;
        }
        Ok(())
    }
    async fn gate(&self, path: &str) -> Result<()> {
        if self.options.mode == ExecutionMode::Step {
            let _gate = self.step_gate.lock().await;
            self.state
                .send_modify(|state| state.waiting_step = Some(path.into()));
            self.advance
                .acquire()
                .await
                .map_err(|_| cancelled())?
                .forget();
        }
        Ok(())
    }
    fn record(&self, result: StepResult) {
        if let Some(observer) = &self.options.scenario_observer {
            observer.step_finished(&self.config.id, &result);
        }
        self.state.send_modify(|state| {
            state
                .active_steps
                .retain(|path| Some(path) != result.step_path.as_ref());
            state.completed_steps += 1;
            if result.outcome == StepOutcome::Failed {
                state.failed_steps += 1;
                if let Some(error) = &result.error {
                    retain_failure(state, error.clone(), &self.options);
                }
            }
            if self
                .options
                .observation_budget
                .as_ref()
                .is_some_and(|budget| !budget.admit())
            {
                state.dropped_steps += 1;
                return;
            }
            if state.steps.len() == self.options.step_retention {
                state.steps.pop_front();
                state.dropped_steps += 1;
            }
            state.steps.push_back(result);
        });
    }
    fn scope(&self, path: &str, scope: &Scope) {
        self.state.send_modify(|state| {
            if path == "steps" {
                state.variables = scope.variables.clone();
            } else {
                state
                    .active_scopes
                    .insert(path.into(), scope.variables.clone());
            }
        });
    }
    fn request(self: &Arc<Self>, sent: SentRequest, path: &str) -> Request {
        let id = sent.id.clone();
        let request_id = id.clone();
        let path = path.to_owned();
        let (result, receiver) = watch::channel(None);
        let shared = self.clone();
        self.spawn(async move {
            // Await even without a wait step, so successful writes alone cannot pass a run.
            let response = sent.wait().await;
            shared.state.send_modify(|state| {
                let outcome = match &response {
                    Ok(_) => {
                        state.successful_requests += 1;
                        StepOutcome::Passed
                    }
                    Err(error) if error.category == ErrorCategory::Cancelled => {
                        state.cancelled_requests += 1;
                        StepOutcome::Cancelled
                    }
                    Err(_) => {
                        state.failed_requests += 1;
                        StepOutcome::Failed
                    }
                };
                if let Err(error) = &response
                    && error.category != ErrorCategory::Cancelled
                {
                    retain_failure(state, error.clone().at(path.clone()), &shared.options);
                }
                if shared
                    .options
                    .observation_budget
                    .as_ref()
                    .is_some_and(|budget| !budget.admit())
                {
                    state.dropped_requests += 1;
                    return;
                }
                if state.requests.len() == shared.options.step_retention {
                    state.requests.pop_front();
                    state.dropped_requests += 1;
                }
                state.requests.push_back(ScenarioRequestResult {
                    request_id,
                    step_path: path.clone(),
                    outcome,
                    response_id: response.as_ref().ok().map(|response| {
                        format!(
                            "{}:{}",
                            response.generation, response.message.header.serial_number
                        )
                    }),
                    error: response.as_ref().err().map(|error| error.clone().at(path)),
                    elapsed_micros: response
                        .as_ref()
                        .ok()
                        .map(|response| response.elapsed_micros),
                });
            });
            result.send_replace(Some(response));
        });
        Request {
            id,
            result: receiver,
        }
    }
    fn skipped(&self, count: u64) {
        if let Some(observer) = &self.options.timing_observer {
            observer.record(TimingEvent::PeriodicTickSkipped(count));
        }
        self.state.send_modify(|state| state.skipped_ticks += count);
    }
    fn skipped_block(&self, steps: &[Step], count: u64) {
        self.skipped(count);
        let mut messages = BTreeMap::new();
        planned_messages(steps, self.config.version, 1, &mut messages);
        self.state.send_modify(|state| {
            for (id, operations) in &messages {
                *state
                    .skipped_messages
                    .entry(format!("0x{id:04X}"))
                    .or_default() += operations.saturating_mul(count);
            }
        });
    }
}

async fn run(
    shared: Arc<Shared>,
    prepared: PreparedScenario,
    finished: watch::Sender<Option<Arc<ScenarioReport>>>,
) {
    let started_at = timestamp();
    let mut scope = Scope {
        variables: prepared.variables,
        requests: BTreeMap::new(),
        generators: BTreeMap::new(),
    };
    let result = execute_steps(
        shared.clone(),
        &prepared.source.steps,
        &mut scope,
        "steps",
        None,
    )
    .await;
    let root_failed = result
        .as_ref()
        .is_err_and(|error| error.category != ErrorCategory::Cancelled);
    let root_complete = result.is_ok();
    if root_failed {
        shared.stop(Stop::Failed);
    }
    if result.is_ok()
        && (shared.options.deadline_policy == crate::DeadlinePolicy::Continuous
            || (!shared.periodic_slots.is_closed()
                && shared.periodic_slots.available_permits() < shared.options.max_periodic_blocks))
    {
        let _ = shared.guard(std::future::pending::<Result<()>>()).await;
    } else if result.is_ok() {
        shared.stop(Stop::Complete);
    }
    let reason = *shared.stop.borrow();
    // Stop scheduling first, then allow already submitted requests a bounded drain window.
    let shutdown_started = Instant::now();
    let shutdown_deadline = shutdown_started + shared.options.shutdown_grace;
    let drain_until =
        shutdown_started + (shared.options.shutdown_grace - shared.options.shutdown_grace / 5);
    loop {
        let pending = shared
            .control()
            .map_or(0, |control| control.snapshot().pending_requests);
        if pending == 0 || Instant::now() >= drain_until {
            break;
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
    let cleanup_error = match tokio::time::timeout_at(shutdown_deadline, shared.disconnect()).await
    {
        Ok(result) => result.err(),
        Err(_) => Some(SimulatorError::new(
            ErrorCategory::Timeout,
            "scenario shutdown grace expired",
        )),
    };
    let mut history_gap = false;
    loop {
        let tasks = std::mem::take(&mut *shared.tasks.lock().expect("task registry"));
        if tasks.is_empty() {
            break;
        }
        for mut task in tasks {
            if tokio::time::timeout_at(shutdown_deadline, &mut task)
                .await
                .is_err()
            {
                history_gap = true;
                task.abort();
                let _ = task.await;
            }
        }
    }
    let outcome = if reason == Stop::Interrupted {
        RunOutcome::Interrupted
    } else if reason == Stop::Cancelled {
        RunOutcome::Cancelled
    } else if root_failed
        || reason == Stop::Failed
        || cleanup_error.is_some()
        || shared.state.borrow().failed_requests > 0
        || shared.state.borrow().failed_steps > 0
        || (reason == Stop::Deadline && !root_complete)
        || shared
            .state
            .borrow()
            .terminal
            .as_ref()
            .is_some_and(|terminal| terminal.state == TerminalState::Failed)
    {
        RunOutcome::Failed
    } else {
        RunOutcome::Passed
    };
    shared.state.send_modify(|state| {
        state.metrics = shared.metrics.lock().expect("scenario metrics").clone();
        for (id, count) in &state.skipped_messages {
            state.metrics.total.traffic.planned_operations += count;
            state.metrics.total.traffic.skipped += count;
            let traffic = &mut state
                .metrics
                .by_message_id
                .entry(id.clone())
                .or_default()
                .traffic;
            traffic.planned_operations += count;
            traffic.skipped += count;
        }
        state.finished = true;
        state.outcome = Some(outcome);
        state.waiting_step = None;
        state.active_steps.clear();
        state.active_scopes.clear();
    });
    let snapshot = shared.state.borrow().clone();
    let report = Arc::new(ScenarioReport {
        format_version: FormatVersion,
        scenario: prepared.source,
        started_at,
        ended_at: timestamp(),
        generation: shared.generation.clone(),
        terminal: TerminalReport {
            phone_number: shared.config.phone_number.clone(),
            version: shared.config.version,
            group: shared.options.group.clone(),
            outcome,
            steps: snapshot.steps.iter().cloned().collect(),
        },
        snapshot,
        last_saved_at: None,
        history_gap,
    });
    finished.send_replace(Some(report));
}

type StepFuture<'a> = Pin<Box<dyn Future<Output = Result<()>> + Send + 'a>>;
fn execute_steps<'a>(
    shared: Arc<Shared>,
    steps: &'a [Step],
    scope: &'a mut Scope,
    base: &'a str,
    planned: Option<Instant>,
) -> StepFuture<'a> {
    Box::pin(async move {
        shared.scope(base, scope);
        let result = async {
            for (index, step) in steps.iter().enumerate() {
                let path = format!("{base}[{index}]");
                shared.guard(shared.gate(&path)).await?;
                let started_at = timestamp();
                let actual = shared
                    .started
                    .elapsed()
                    .as_micros()
                    .min(u128::from(u64::MAX)) as u64;
                shared
                    .state
                    .send_modify(|state| state.active_steps.push(path.clone()));
                let mut record = StepResult {
                    step_id: step.id.clone(),
                    step_path: Some(path.clone()),
                    started_at: Some(started_at),
                    ended_at: None,
                    planned_at_micros: planned.map(|time| {
                        time.saturating_duration_since(shared.started)
                            .as_micros()
                            .min(u128::from(u64::MAX)) as u64
                    }),
                    actual_at_micros: Some(actual),
                    sent_at_micros: None,
                    outcome: StepOutcome::Passed,
                    request_id: None,
                    response_id: None,
                    expected: None,
                    actual: None,
                    error: None,
                };
                let result = if matches!(step.action, StepAction::Loop { .. }) {
                    action(shared.clone(), step, scope, &path, &mut record).await
                } else {
                    shared
                        .guard(action(shared.clone(), step, scope, &path, &mut record))
                        .await
                };
                record.ended_at = Some(timestamp());
                if let Err(error) = &result {
                    let outcome = if error.category == ErrorCategory::Cancelled {
                        StepOutcome::Cancelled
                    } else if planned.is_some() && error.category == ErrorCategory::Capacity {
                        shared.skipped(1);
                        StepOutcome::Skipped
                    } else {
                        StepOutcome::Failed
                    };
                    record.outcome = outcome;
                    let field = error.path.clone();
                    record.error = Some(error.clone().at(field.map_or_else(
                        || path.clone(),
                        |field| {
                            if field.starts_with(&path) {
                                field
                            } else {
                                format!("{path}.{field}")
                            }
                        },
                    )));
                }
                shared.record(record);
                shared.scope(base, scope);
                result?;
            }
            Ok(())
        }
        .await;
        if base != "steps" {
            shared.state.send_modify(|state| {
                state.active_scopes.remove(base);
            });
        }
        result
    })
}

async fn action(
    shared: Arc<Shared>,
    step: &Step,
    scope: &mut Scope,
    path: &str,
    record: &mut StepResult,
) -> Result<()> {
    match &step.action {
        StepAction::GenerateLocation { variable, config } => {
            if !scope.generators.contains_key(&step.id) {
                scope.generators.insert(
                    step.id.clone(),
                    crate::PositionGenerator::new(
                        config.clone(),
                        shared.config.version,
                        &shared.generation,
                        shared.config.phone_number.as_str(),
                    )?,
                );
            }
            let message = scope
                .generators
                .get_mut(&step.id)
                .expect("generator inserted")
                .next_message()?;
            let data =
                serde_json::to_value(message).expect("message serialization")["data"].clone();
            scope.variables.insert(variable.clone(), data);
            record.actual = Some(json!({"variable":variable,"count":config.count}));
            Ok(())
        }
        StepAction::Connect => shared.connect().await,
        StepAction::Disconnect => shared.disconnect().await,
        StepAction::Send { message, bindings } => {
            let control = shared.control()?;
            let data = control.data().await?;
            scope
                .variables
                .insert("terminal.position".into(), json!(data.position));
            scope
                .variables
                .insert("terminal.parameters".into(), json!(data.parameters));
            scope
                .variables
                .insert("terminal.properties".into(), json!(data.properties));
            let body = resolve_message(
                message,
                bindings,
                &scope.variables,
                shared.config.version,
                path,
            )?;
            if let Some(observer) = &shared.options.timing_observer
                && let Some(planned) = record.planned_at_micros
                && let Some(actual) = record.actual_at_micros
                && TIMED_MESSAGE_IDS.contains(&body.message_id())
            {
                let actual = Duration::from_micros(actual);
                observer.record(TimingEvent::Scheduled {
                    message_id: body.message_id(),
                    delay: actual.saturating_sub(Duration::from_micros(planned)),
                    step_start_to_send: shared.started.elapsed().saturating_sub(actual),
                });
            }
            let sent = control.send(body).await?;
            record.sent_at_micros = Some(offset_micros(&shared, sent.receipt.started_at));
            record.request_id = Some(sent.id.clone());
            record.actual = Some(
                json!({"submitted": true, "serialNumber": sent.serial_number, "generation": sent.generation}),
            );
            if sent.expects_response() {
                scope
                    .requests
                    .insert(step.id.clone(), shared.request(sent, path));
            }
            Ok(())
        }
        StepAction::RawSend { hex, response } => {
            let control = shared.control()?;
            if let Some(identity) = preflight::raw_identity(hex, shared.config.version, *response) {
                let sent = control.send_raw_request(hex.clone(), identity).await?;
                record.sent_at_micros = Some(offset_micros(&shared, sent.receipt.started_at));
                record.request_id = Some(sent.id.clone());
                scope
                    .requests
                    .insert(step.id.clone(), shared.request(sent, path));
            } else {
                let receipt = control.send_raw(hex.clone()).await?;
                record.sent_at_micros = Some(offset_micros(&shared, receipt.started_at));
            }
            Ok(())
        }
        StepAction::Wait { request, timeout } => {
            let response = response(scope, request, timeout.as_duration(), record).await?;
            record.actual = Some(
                json!({"requestId":response.request_id,"messageId":response.message.header.message_id,"serialNumber":response.message.header.serial_number,"generation":response.generation}),
            );
            Ok(())
        }
        StepAction::WaitState { state, timeout } => {
            shared
                .control()?
                .wait_state(preflight::parse_state(state)?, timeout.as_duration())
                .await?;
            Ok(())
        }
        StepAction::Extract {
            request,
            path: field,
            variable,
        } => {
            let response = response(scope, request, shared.options.step_timeout, record).await?;
            let value = serde_json::to_value(response).expect("response serialization");
            let actual = value.pointer(field).ok_or_else(|| {
                SimulatorError::new(ErrorCategory::Assertion, "response field is absent").at(field)
            })?;
            record.actual = Some(actual.clone());
            scope.variables.insert(variable.clone(), actual.clone());
            Ok(())
        }
        StepAction::Assert {
            request,
            path: field,
            equals,
        } => {
            record.expected = Some(equals.clone());
            let response = response(scope, request, shared.options.step_timeout, record).await?;
            let value = serde_json::to_value(response).expect("response serialization");
            record.actual = value.pointer(field).cloned();
            if record.actual.as_ref() != Some(equals) {
                return Err(SimulatorError::new(
                    ErrorCategory::Assertion,
                    "response field differs from expected value",
                )
                .at(field));
            }
            Ok(())
        }
        StepAction::Delay { duration } => {
            tokio::time::sleep(duration.as_duration()).await;
            Ok(())
        }
        StepAction::Loop { count, steps } => {
            for iteration in 0..*count {
                shared.guard(async { Ok(()) }).await?;
                let mut child = scope.clone();
                execute_steps(
                    shared.clone(),
                    steps,
                    &mut child,
                    &format!("{path}#{iteration}.steps"),
                    None,
                )
                .await?;
                tokio::task::yield_now().await;
            }
            Ok(())
        }
        StepAction::Periodic {
            interval,
            steps,
            on_failure,
            resume_after_reconnect,
        } => {
            let permit = shared
                .periodic_slots
                .clone()
                .try_acquire_owned()
                .map_err(|_| {
                    SimulatorError::new(
                        ErrorCategory::Capacity,
                        "active periodic block limit reached",
                    )
                })?;
            let worker = shared.clone();
            let steps = steps.clone();
            let scope = scope.clone();
            let path = path.to_owned();
            let interval = interval.as_duration();
            let strategy = *on_failure;
            let resume = *resume_after_reconnect;
            shared.spawn(async move {
                let _permit = permit;
                periodic(worker, steps, scope, path, interval, strategy, resume).await;
            });
            Ok(())
        }
    }
}

async fn response(
    scope: &Scope,
    request: &str,
    timeout: Duration,
    record: &mut StepResult,
) -> Result<ReceivedResponse> {
    let request = scope
        .requests
        .get(request)
        .ok_or_else(|| configuration("request was not submitted or expects no response"))?;
    record.request_id = Some(request.id.clone());
    let mut receiver = request.result.clone();
    let response = tokio::time::timeout(timeout, async {
        loop {
            if let Some(result) = receiver.borrow_and_update().clone() {
                return result;
            }
            receiver.changed().await.map_err(|_| cancelled())?;
        }
    })
    .await
    .map_err(|_| {
        SimulatorError::new(ErrorCategory::Timeout, "scenario response wait timed out")
    })??;
    record.response_id = Some(format!(
        "{}:{}",
        response.generation, response.message.header.serial_number
    ));
    Ok(response)
}

async fn periodic(
    shared: Arc<Shared>,
    steps: Vec<Step>,
    scope: Scope,
    path: String,
    interval: Duration,
    strategy: FailureStrategy,
    resume: bool,
) {
    let mut next = Instant::now();
    let owns_connection = changes_connection(&steps);
    let mut iteration = 0u64;
    let mut generation = shared.control().ok().map(|control| {
        let snapshot = control.snapshot();
        (snapshot.id, snapshot.generation)
    });
    let mut generators = scope.generators.clone();
    loop {
        if shared
            .guard(async {
                tokio::time::sleep_until(next).await;
                Ok(())
            })
            .await
            .is_err()
        {
            break;
        }
        let mut connection_changed = generation.is_some() && shared.control().is_err();
        let available = shared.control().ok().is_none_or(|control| {
            let snapshot = control.snapshot();
            let identity = (snapshot.id, snapshot.generation);
            if generation.is_none() {
                generation = Some(identity.clone());
            }
            let changed = generation.as_ref() != Some(&identity);
            let reconnecting = matches!(
                snapshot.state,
                TerminalState::Connecting
                    | TerminalState::WaitingReconnect
                    | TerminalState::Registering
                    | TerminalState::Authenticating
            );
            connection_changed = changed || reconnecting;
            if !resume && (changed || reconnecting) {
                return false;
            }
            snapshot.pending_requests < shared.config.limits.max_inflight_requests
                && matches!(
                    snapshot.state,
                    TerminalState::EndpointReady
                        | TerminalState::Registered
                        | TerminalState::Online
                )
        });
        if !resume && connection_changed {
            break;
        }
        if !available {
            shared.skipped_block(&steps, 1);
        } else {
            let mut child = scope.clone();
            child.generators = generators;
            let result = execute_steps(
                shared.clone(),
                &steps,
                &mut child,
                &format!("{path}#{iteration}.steps"),
                Some(next),
            )
            .await;
            generators = child.generators;
            if let Err(error) = result {
                if error.category == ErrorCategory::Cancelled {
                    break;
                }
                if !resume && error.category == ErrorCategory::Network {
                    break;
                }
                if strategy == FailureStrategy::StopTerminal
                    && error.category != ErrorCategory::Capacity
                {
                    shared.stop(Stop::Failed);
                    break;
                }
            } else if owns_connection {
                // Explicit connect/disconnect steps in this block own their new session.
                generation = shared.control().ok().map(|control| {
                    let snapshot = control.snapshot();
                    (snapshot.id, snapshot.generation)
                });
            }
        }
        iteration += 1;
        let Some(next_tick) = next.checked_add(interval) else {
            shared.stop(Stop::Failed);
            break;
        };
        next = next_tick;
        // Always move to a future deadline; elapsed ticks are visible and never replayed in a burst.
        let now = Instant::now();
        if next <= now {
            let missed = (now.duration_since(next).as_nanos() / interval.as_nanos() + 1)
                .min(u128::from(u64::MAX)) as u64;
            shared.skipped_block(&steps, missed);
            iteration = iteration.saturating_add(missed);
            let remainder = now.duration_since(next).as_nanos() % interval.as_nanos();
            let remainder = Duration::new(
                (remainder / 1_000_000_000) as u64,
                (remainder % 1_000_000_000) as u32,
            );
            let Some(next_tick) = now.checked_add(interval - remainder) else {
                shared.stop(Stop::Failed);
                break;
            };
            next = next_tick;
        }
    }
}

fn changes_connection(steps: &[Step]) -> bool {
    steps.iter().any(|step| match &step.action {
        StepAction::Connect | StepAction::Disconnect => true,
        StepAction::Loop { steps, .. } => changes_connection(steps),
        _ => false,
    })
}
fn planned_messages(
    steps: &[Step],
    version: jt808_protocol::ProtocolVersion,
    multiplier: u64,
    output: &mut BTreeMap<u16, u64>,
) {
    for step in steps {
        match &step.action {
            StepAction::Send { message, .. } => {
                if let Some(capability) =
                    jt808_protocol::message_capabilities()
                        .iter()
                        .find(|capability| {
                            message.get("type").and_then(Value::as_str) == Some(capability.name)
                        })
                {
                    *output.entry(capability.message_id).or_default() += multiplier;
                }
            }
            StepAction::RawSend { hex, response } => {
                if let Some(identity) = preflight::raw_identity(hex, version, *response) {
                    *output.entry(identity.message_id).or_default() += multiplier;
                }
            }
            StepAction::Loop { count, steps } => planned_messages(
                steps,
                version,
                multiplier.saturating_mul(u64::from(*count)),
                output,
            ),
            _ => {}
        }
    }
}

fn configuration(message: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message)
}
fn offset_micros(shared: &Shared, time: std::time::Instant) -> u64 {
    time.saturating_duration_since(shared.started.into_std())
        .as_micros()
        .min(u128::from(u64::MAX)) as u64
}
fn cancelled() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Cancelled,
        "scenario stopped or reached its deadline",
    )
}
fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn retain_failure(state: &mut ScenarioSnapshot, error: SimulatorError, options: &ExecutionOptions) {
    state.failure_observations += 1;
    if options.failure_retention == 0
        || options
            .failure_budget
            .as_ref()
            .is_some_and(|budget| !budget.admit())
    {
        state.dropped_failure_samples += 1;
        return;
    }
    if state.failure_samples.len() == options.failure_retention {
        state.failure_samples.pop_front();
        state.dropped_failure_samples += 1;
    }
    state.failure_samples.push_back(error);
}
