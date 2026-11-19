use crate::*;
use jt808_protocol::{
    ErrorCategory, FormatVersion, PhoneNumber, ProtocolVersion, Result, SimulatorError,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, sync::Arc, time::Duration};
use tokio::{sync::watch, task::JoinSet, time::Instant};

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BatchTerminalCounts {
    pub prepared: u64,
    pub started: u64,
    pub completed: u64,
    pub passed: u64,
    pub failed: u64,
    pub cancelled: u64,
    pub interrupted: u64,
    pub not_started: u64,
    pub endpoints_ready: u64,
    pub registered: u64,
    pub authenticated: u64,
    pub online: u64,
    pub reconnecting: u64,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RunStatistics {
    pub overall: jt808_client::ClientMetrics,
    pub by_group: BTreeMap<String, jt808_client::ClientMetrics>,
    pub by_version: BTreeMap<String, jt808_client::ClientMetrics>,
    pub by_transport: BTreeMap<String, jt808_client::ClientMetrics>,
}
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase", deny_unknown_fields)]
pub struct RunObservationPolicy {
    pub detail_policy: String,
    pub event_capacity: u32,
    pub failure_capacity: u32,
    pub retained_events: u64,
    pub failure_observations: u64,
}
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RunRequestSample {
    pub phone_number: PhoneNumber,
    pub version: ProtocolVersion,
    pub group: String,
    pub result: ScenarioRequestResult,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalLaunch {
    pub phone_number: PhoneNumber,
    pub version: ProtocolVersion,
    pub group: String,
    pub planned_at_micros: u64,
    pub actual_at_micros: Option<u64>,
    pub started_at: Option<String>,
    pub ended_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchSnapshot {
    pub terminal_counts: BatchTerminalCounts,
    pub finished: bool,
    pub outcome: Option<RunOutcome>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Stop {
    Running,
    Cancelled,
    Interrupted,
}
#[derive(Clone)]
pub struct BatchControl {
    stop: watch::Sender<Stop>,
    state: watch::Receiver<BatchSnapshot>,
    finished: watch::Receiver<Option<Arc<RunReport>>>,
}
impl BatchControl {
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
    pub fn snapshot(&self) -> BatchSnapshot {
        self.state.borrow().clone()
    }
    pub fn snapshots(&self) -> watch::Receiver<BatchSnapshot> {
        self.state.clone()
    }
    pub async fn finished(&self) -> Result<Arc<RunReport>> {
        let mut receiver = self.finished.clone();
        loop {
            if let Some(report) = receiver.borrow_and_update().clone() {
                return Ok(report);
            }
            receiver.changed().await.map_err(|_| {
                SimulatorError::new(
                    ErrorCategory::Interrupted,
                    "batch worker ended without report",
                )
            })?;
        }
    }
}
/// Owned by the native host. Observer detachment does not cancel the run.
pub struct BatchExecution {
    control: BatchControl,
}
#[derive(Debug, Clone, Default)]
pub struct BatchOptions {
    pub operation_observer: Option<Arc<dyn jt808_client::OperationObserver>>,
    pub scenario_observer: Option<Arc<dyn ScenarioObserver>>,
    pub timing_observer: Option<Arc<dyn jt808_client::TimingObserver>>,
    pub mode: ExecutionMode,
    pub manual: bool,
    pub deadline_policy: DeadlinePolicy,
    pub reconnect_limit: Option<jt808_client::ReconnectLimit>,
}
impl BatchExecution {
    pub fn start(prepared: PreparedRun) -> Result<Self> {
        Self::start_observed(prepared, None)
    }
    pub fn start_observed(
        prepared: PreparedRun,
        observer: Option<Arc<dyn jt808_client::OperationObserver>>,
    ) -> Result<Self> {
        Self::start_configured(
            prepared,
            BatchOptions {
                operation_observer: observer,
                ..Default::default()
            },
        )
    }
    pub fn start_configured(prepared: PreparedRun, options: BatchOptions) -> Result<Self> {
        let runtime = tokio::runtime::Handle::try_current()
            .map_err(|e| SimulatorError::new(ErrorCategory::Configuration, e.to_string()))?;
        let counts = BatchTerminalCounts {
            prepared: prepared.plan.total_terminals,
            ..Default::default()
        };
        let (state_tx, state) = watch::channel(BatchSnapshot {
            terminal_counts: counts,
            finished: false,
            outcome: None,
        });
        let (stop, stop_rx) = watch::channel(Stop::Running);
        let (finished_tx, finished) = watch::channel(None);
        options.deadline_policy.deadline(
            Instant::now(),
            prepared.effective.profile.duration.as_duration(),
        )?;
        runtime.spawn(run(
            prepared,
            state_tx,
            stop_rx,
            finished_tx,
            stop.clone(),
            options,
        ));
        Ok(Self {
            control: BatchControl {
                stop,
                state,
                finished,
            },
        })
    }
    pub fn control(&self) -> BatchControl {
        self.control.clone()
    }
    pub async fn wait(self) -> Result<Arc<RunReport>> {
        self.control.finished().await
    }
}

struct Job {
    phone: PhoneNumber,
    version: ProtocolVersion,
    group: String,
    scenario: Arc<Scenario>,
    automatic_handshake: bool,
    planned: Duration,
    server: ServerAddress,
    resolved: Arc<tokio::sync::OnceCell<Result<std::net::SocketAddr>>>,
}
struct Completed {
    launch: TerminalLaunch,
    terminal: TerminalReport,
    report: Option<Arc<ScenarioReport>>,
    error: Option<SimulatorError>,
}
async fn run(
    mut prepared: PreparedRun,
    state: watch::Sender<BatchSnapshot>,
    mut stop: watch::Receiver<Stop>,
    finished: watch::Sender<Option<Arc<RunReport>>>,
    _lifetime: watch::Sender<Stop>,
    options: BatchOptions,
) {
    if options.reconnect_limit.is_some() && !options.manual {
        for group in &mut prepared.groups {
            if group.allocation.scenario.starts_with("builtin:") {
                // Built-ins contain only a safe handshake followed by explicit
                // periodic activities. The client owns handshake retries; no
                // arbitrary user business is replayed on a network failure.
                group.scenario.steps.retain(|step| {
                    matches!(
                        step.action,
                        StepAction::Connect | StepAction::Periodic { .. }
                    )
                });
            }
        }
    }
    let started = Instant::now();
    let profile = Arc::new(prepared.effective.profile.clone());
    let deadline = options
        .deadline_policy
        .deadline(started, profile.duration.as_duration())
        .expect("prevalidated run duration");
    let event_budget = Arc::new(ObservationBudget::new(
        profile.limits.event_retention as usize,
    ));
    let failure_budget = Arc::new(ObservationBudget::new(
        profile.limits.failure_retention as usize,
    ));
    let mut report = RunReport {
        format_version: FormatVersion,
        run_id: format!(
            "{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default()
        ),
        started_at: timestamp(),
        ended_at: None,
        outcome: RunOutcome::Passed,
        effective_config: profile.as_ref().clone(),
        group_plan: prepared
            .plan
            .groups
            .iter()
            .map(|g| PlannedGroup {
                name: g.name.clone(),
                version: g.version,
                count: g.count,
                first_phone: g.allocated.start.clone(),
                last_phone: g.allocated.end.clone(),
                scenario: g.scenario.clone(),
                server: g.server.clone(),
            })
            .collect(),
        environment: BTreeMap::from([
            ("os".into(), std::env::consts::OS.into()),
            ("architecture".into(), std::env::consts::ARCH.into()),
            ("simulatorVersion".into(), env!("CARGO_PKG_VERSION").into()),
            ("executionLocation".into(), "native-host".into()),
        ]),
        metrics: TrafficCounts::default(),
        terminals: Vec::new(),
        failures: Vec::new(),
        dropped_events: 0,
        dropped_failure_samples: 0,
        last_saved_at: None,
        history_gap: false,
        origins: prepared.effective.origins,
        allocation: Some(prepared.plan.clone()),
        launches: Vec::new(),
        elapsed_micros: 0,
        terminal_counts: state.borrow().terminal_counts.clone(),
        statistics: RunStatistics::default(),
        observation: RunObservationPolicy {
            detail_policy: "firstRecordsAcrossRun".into(),
            event_capacity: profile.limits.event_retention,
            failure_capacity: profile.limits.failure_retention,
            ..Default::default()
        },
        request_samples: Vec::new(),
        scenarios: prepared
            .groups
            .iter()
            .map(|g| (g.allocation.name.clone(), g.scenario.clone()))
            .collect(),
        resolved_generation: BTreeMap::new(),
        integrations: BTreeMap::new(),
    };
    let mut jobs = Vec::new();
    let mut resolutions = BTreeMap::new();
    let ramp = profile.ramp_up.as_duration();
    for group in prepared.groups {
        let scene = Arc::new(group.scenario);
        let server = group
            .allocation
            .server
            .as_ref()
            .expect("prepared group has a target");
        for phone in group.allocation.phones() {
            let offset = if prepared.plan.total_terminals <= 1 {
                Duration::ZERO
            } else {
                Duration::from_nanos(
                    (ramp.as_nanos() * jobs.len() as u128
                        / u128::from(prepared.plan.total_terminals - 1))
                    .min(u128::from(u64::MAX)) as u64,
                )
            };
            jobs.push(Job {
                phone,
                version: group.allocation.version,
                group: group.allocation.name.clone(),
                scenario: scene.clone(),
                automatic_handshake: options.reconnect_limit.is_some()
                    && !options.manual
                    && group.allocation.scenario.starts_with("builtin:"),
                planned: offset,
                server: server.clone(),
                resolved: resolutions
                    .entry((server.host.clone(), server.port))
                    .or_insert_with(|| Arc::new(tokio::sync::OnceCell::new()))
                    .clone(),
            });
        }
    }
    let mut active = JoinSet::new();
    let mut pending = jobs.into_iter().peekable();
    loop {
        if *stop.borrow() != Stop::Running || deadline.is_some_and(|d| Instant::now() >= d) {
            for job in pending.by_ref() {
                let outcome = match *stop.borrow() {
                    Stop::Cancelled => RunOutcome::Cancelled,
                    Stop::Interrupted => RunOutcome::Interrupted,
                    _ => RunOutcome::Failed,
                };
                let error = (outcome == RunOutcome::Failed).then(|| {
                    SimulatorError::new(
                        ErrorCategory::Network,
                        "run deadline elapsed before launch",
                    )
                });
                record(&mut report, not_started(job, outcome, error), &profile);
            }
        }
        if pending.peek().is_none() && active.is_empty() {
            break;
        }
        let launch_at = pending.peek().map(|job| started + job.planned);
        tokio::select! {
            biased;
            completed = active.join_next(), if !active.is_empty() => {
                match completed {
                    Some(Ok(completed)) => record(&mut report,completed,&profile),
                    Some(Err(error)) => { report.history_gap = true;report.outcome = RunOutcome::Failed;report.observation.failure_observations+=1;failure(&mut report,SimulatorError::new(ErrorCategory::Interrupted,error.to_string()),&profile); },
                    None => {},
                }
            }
            _ = async { let _ = stop.wait_for(|s| *s != Stop::Running).await; }, if *stop.borrow() == Stop::Running => {},
            _ = crate::deadline::wait_deadline(deadline), if pending.peek().is_some() => {},
            _ = crate::deadline::wait_deadline(launch_at), if pending.peek().is_some() => {
                if *stop.borrow() == Stop::Running && deadline.is_none_or(|d| Instant::now() < d) {
                    let job = pending.next().expect("pending launch");
                    report.terminal_counts.started += 1;
                    active.spawn(execute(job,profile.clone(),started,deadline,stop.clone(),(event_budget.clone(),failure_budget.clone(),options.clone())));
                }
            }
        }
        state.send_modify(|snapshot| snapshot.terminal_counts = report.terminal_counts.clone());
    }
    report.terminals.sort_by(|a, b| {
        (&a.group, a.phone_number.as_str()).cmp(&(&b.group, b.phone_number.as_str()))
    });
    report.launches.sort_by(|a, b| {
        (&a.group, a.phone_number.as_str()).cmp(&(&b.group, b.phone_number.as_str()))
    });
    report.outcome = match *stop.borrow() {
        Stop::Cancelled => RunOutcome::Cancelled,
        Stop::Interrupted => RunOutcome::Interrupted,
        _ if report.terminal_counts.failed > 0 || report.history_gap => RunOutcome::Failed,
        _ => RunOutcome::Passed,
    };
    report.ended_at = Some(timestamp());
    report.elapsed_micros = micros(started.elapsed());
    state.send_modify(|snapshot| {
        snapshot.terminal_counts = report.terminal_counts.clone();
        snapshot.finished = true;
        snapshot.outcome = Some(report.outcome);
    });
    finished.send_replace(Some(Arc::new(report)));
}

async fn execute(
    job: Job,
    profile: Arc<Profile>,
    started: Instant,
    deadline: Option<Instant>,
    mut stop: watch::Receiver<Stop>,
    budgets: (Arc<ObservationBudget>, Arc<ObservationBudget>, BatchOptions),
) -> Completed {
    let launch = TerminalLaunch {
        phone_number: job.phone.clone(),
        version: job.version,
        group: job.group.clone(),
        planned_at_micros: micros(job.planned),
        actual_at_micros: Some(micros(started.elapsed())),
        started_at: Some(timestamp()),
        ended_at: String::new(),
    };
    // Each target resolves independently. Shared cells bound DNS work per run,
    // while an unreachable target never stalls launches for another group.
    let resolved = tokio::select! {
        biased;
        _ = async { let _ = stop.wait_for(|s| *s != Stop::Running).await; } => None,
        value = job.resolved.get_or_init(|| async {
            let connect_deadline = Instant::now() + profile.limits.connect_timeout.as_duration();
            let timeout = deadline.map_or(connect_deadline,|deadline| deadline.min(connect_deadline));
            tokio::time::timeout_at(timeout,tokio::net::lookup_host((job.server.host.as_str(),job.server.port))).await
                .ok().and_then(|result|result.ok()).and_then(|mut addresses|addresses.next())
                .ok_or_else(||SimulatorError::new(ErrorCategory::Network,format!("target resolution failed or timed out: {}",job.server.target())))
        }) => Some(value.clone()),
    };
    let Some(resolved) = resolved else {
        let outcome = if *stop.borrow() == Stop::Interrupted {
            RunOutcome::Interrupted
        } else {
            RunOutcome::Cancelled
        };
        return Completed {
            launch: TerminalLaunch {
                ended_at: timestamp(),
                ..launch
            },
            terminal: TerminalReport {
                phone_number: job.phone,
                version: job.version,
                group: job.group,
                outcome,
                steps: Vec::new(),
            },
            report: None,
            error: None,
        };
    };
    let start = || -> Result<ScenarioExecution> {
        let address = resolved?;
        let mut config = terminal_config(
            &profile,
            &job.server,
            job.version,
            job.phone.clone(),
            address,
        )?;
        if budgets.2.manual {
            config.mode = jt808_client::TerminalMode::Manual;
        }
        config.limits.reconnect_limit = budgets.2.reconnect_limit;
        let scene = prepare_scenario(
            &job.scenario,
            job.version,
            terminal_variables(&config, &profile.generation)?,
        )?;
        ScenarioExecution::start(
            scene,
            config,
            ExecutionOptions {
                duration: deadline.map_or(profile.duration.as_duration(), |d| {
                    d.saturating_duration_since(Instant::now())
                        .max(Duration::from_nanos(1))
                }),
                deadline_policy: budgets.2.deadline_policy,
                automatic_handshake: job.automatic_handshake,
                step_timeout: profile.limits.response_timeout.as_duration(),
                shutdown_grace: profile.limits.shutdown_grace.as_duration(),
                step_retention: profile.limits.event_retention as usize,
                group: job.group.clone(),
                failure_retention: profile.limits.failure_retention as usize,
                observation_budget: Some(budgets.0.clone()),
                failure_budget: Some(budgets.1.clone()),
                operation_observer: budgets.2.operation_observer.clone(),
                scenario_observer: budgets.2.scenario_observer.clone(),
                timing_observer: budgets.2.timing_observer.clone(),
                mode: budgets.2.mode,
                ..Default::default()
            },
        )
    };
    let result = match start() {
        Ok(execution) => {
            let control = execution.control();
            tokio::select! {
                biased;
                _ = async { let _ = stop.wait_for(|s| *s != Stop::Running).await; } => {
                    if *stop.borrow() == Stop::Cancelled { control.cancel(); } else { control.interrupt(); }
                    control.finished().await
                },
                result = execution.wait()=>result,
            }
        }
        Err(error) => Err(error),
    };
    match result {
        Ok(report) => Completed {
            launch: TerminalLaunch {
                ended_at: timestamp(),
                ..launch
            },
            terminal: report.terminal.clone(),
            report: Some(report),
            error: None,
        },
        Err(error) => Completed {
            launch: TerminalLaunch {
                ended_at: timestamp(),
                ..launch
            },
            terminal: TerminalReport {
                phone_number: job.phone,
                version: job.version,
                group: job.group,
                outcome: RunOutcome::Failed,
                steps: Vec::new(),
            },
            report: None,
            error: Some(error),
        },
    }
}
fn not_started(job: Job, outcome: RunOutcome, error: Option<SimulatorError>) -> Completed {
    Completed {
        launch: TerminalLaunch {
            phone_number: job.phone.clone(),
            version: job.version,
            group: job.group.clone(),
            planned_at_micros: micros(job.planned),
            actual_at_micros: None,
            started_at: None,
            ended_at: timestamp(),
        },
        terminal: TerminalReport {
            phone_number: job.phone,
            version: job.version,
            group: job.group,
            outcome,
            steps: Vec::new(),
        },
        report: None,
        error,
    }
}
fn record(report: &mut RunReport, mut completed: Completed, profile: &Profile) {
    let counts = &mut report.terminal_counts;
    counts.completed += 1;
    if completed.launch.actual_at_micros.is_none() {
        counts.not_started += 1;
    }
    match completed.terminal.outcome {
        RunOutcome::Passed => counts.passed += 1,
        RunOutcome::Failed => counts.failed += 1,
        RunOutcome::Cancelled => counts.cancelled += 1,
        RunOutcome::Interrupted => counts.interrupted += 1,
    }
    let available = (profile.limits.event_retention as usize)
        .saturating_sub(report.observation.retained_events as usize);
    if completed.terminal.steps.len() > available {
        report.dropped_events += (completed.terminal.steps.len() - available) as u64;
        completed.terminal.steps.truncate(available);
    }
    report.observation.retained_events += completed.terminal.steps.len() as u64;
    if let Some(source) = &completed.report {
        report.dropped_events += source.snapshot.dropped_steps + source.snapshot.dropped_requests;
        report.dropped_failure_samples += source.snapshot.dropped_failure_samples;
        report.observation.failure_observations += source.snapshot.failure_observations;
        report.resolved_generation.insert(
            completed.terminal.phone_number.as_str().into(),
            source.generation.clone(),
        );
        for result in &source.snapshot.requests {
            if report.observation.retained_events >= u64::from(profile.limits.event_retention) {
                report.dropped_events += 1;
                continue;
            }
            report.request_samples.push(RunRequestSample {
                phone_number: completed.terminal.phone_number.clone(),
                version: completed.terminal.version,
                group: completed.terminal.group.clone(),
                result: result.clone(),
            });
            report.observation.retained_events += 1;
        }
        let metrics = &source.snapshot.metrics;
        report.metrics.merge(&metrics.total.traffic);
        report.statistics.overall.merge(metrics);
        report
            .statistics
            .by_group
            .entry(completed.terminal.group.clone())
            .or_default()
            .merge(metrics);
        report
            .statistics
            .by_version
            .entry(completed.terminal.version.to_string())
            .or_default()
            .merge(metrics);
        let transport = report
            .allocation
            .as_ref()
            .and_then(|plan| {
                plan.groups
                    .iter()
                    .find(|group| group.name == completed.terminal.group)
            })
            .and_then(|group| group.server.as_ref())
            .map(|server| server.transport)
            .unwrap_or(profile.server.transport);
        report
            .statistics
            .by_transport
            .entry(
                match transport {
                    Transport::Tcp => "tcp",
                    Transport::Udp => "udp",
                }
                .into(),
            )
            .or_default()
            .merge(metrics);
        report.terminal_counts.endpoints_ready += u64::from(metrics.lifecycle.endpoints_ready > 0);
        report.terminal_counts.registered += u64::from(metrics.lifecycle.registrations > 0);
        report.terminal_counts.authenticated += u64::from(metrics.lifecycle.authentications > 0);
        report.terminal_counts.online += u64::from(metrics.lifecycle.online > 0);
        report.terminal_counts.reconnecting += u64::from(metrics.lifecycle.reconnects > 0);
        report.history_gap |= source.history_gap;
        for error in &source.snapshot.failure_samples {
            failure(
                report,
                error.clone().at(format!(
                    "terminals.{}.{}",
                    completed.terminal.phone_number.as_str(),
                    error.path.as_deref().unwrap_or("")
                )),
                profile,
            );
        }
    }
    if let Some(error) = completed.error {
        report.observation.failure_observations += 1;
        failure(
            report,
            error.at(format!(
                "terminals.{}",
                completed.terminal.phone_number.as_str()
            )),
            profile,
        );
    }
    report.launches.push(completed.launch);
    report.terminals.push(completed.terminal);
}
fn failure(report: &mut RunReport, error: SimulatorError, profile: &Profile) {
    if report.failures.len() < profile.limits.failure_retention as usize {
        report.failures.push(error);
    } else {
        report.dropped_failure_samples += 1;
    }
}
fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}
fn micros(duration: Duration) -> u64 {
    duration.as_micros().min(u128::from(u64::MAX)) as u64
}
