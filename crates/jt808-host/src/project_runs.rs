//! Durable project control. A bounded actor owns acceptance and reservations;
//! HTTP/IPC request cancellation only detaches the caller's reply.
use crate::{
    AuthenticatedUser, HealthState, HostLimits, HostedBatchExecution, ProjectConfig,
    ProjectFailurePolicy, ProjectRunSummary, ProjectService, ReconnectPolicy, RunDurationPolicy,
    RunGroupMember, RunGroupSummary, RunHealth, TimelineEntry,
    packet_journal::PacketJournal,
    project_observation::Recent,
    projects::{details, not_found, run_summary, summary},
    registry::TaskObservation,
    run_timing::RunTiming,
    storage::{identity, invalid, io_error, run_identity, timestamp},
};
use jt808_client::ReconnectLimit;
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use jt808_scenario::{
    BatchOptions, DeadlinePolicy, PreparedRun, RunOutcome, RunPreview, RunReport,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    sync::{mpsc, oneshot, watch},
    time::Instant,
};

const COORDINATOR_TICK: Duration = Duration::from_secs(1);
const CHECKPOINT_INTERVAL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProjectSelection {
    pub project_id: String,
    pub revision: u32,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StartProjectsRequest {
    #[serde(default = "initial_control_epoch")]
    pub control_epoch: String,
    pub request_id: String,
    pub projects: Vec<ProjectSelection>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StopProjectsRequest {
    #[serde(default = "initial_control_epoch")]
    pub control_epoch: String,
    pub request_id: String,
    pub project_ids: Vec<String>,
}
fn initial_control_epoch() -> String {
    "0".into()
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRunMonitor {
    pub run: ProjectRunSummary,
    pub snapshot: Value,
    pub retained_events: usize,
    pub observation: crate::ProjectObservationStatus,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectRunHistoryPage {
    pub entries: Vec<ProjectRunSummary>,
    pub total: u64,
    pub offset: u32,
    pub limit: u32,
}
#[derive(Clone)]
pub struct ProjectRunService {
    projects: ProjectService,
    commands: mpsc::Sender<Command>,
    active: Arc<Mutex<BTreeMap<String, ActiveRun>>>,
    running_executions: watch::Sender<usize>,
    limits: HostLimits,
    execution_location: String,
    timing_diagnostics_enabled: bool,
    maintenance_health: crate::retention::MaintenanceHealth,
    interaction_slots: Arc<tokio::sync::Semaphore>,
    #[cfg(test)]
    report_gate: Arc<Mutex<Option<Arc<TestGate>>>>,
    #[cfg(test)]
    finalized_gate: Arc<Mutex<Option<Arc<TestGate>>>>,
    #[cfg(test)]
    observation_gate: Arc<Mutex<Option<Arc<TestGate>>>>,
    #[cfg(test)]
    report_fault: Arc<std::sync::atomic::AtomicU8>,
}
#[derive(Clone)]
struct ActiveRun {
    owner: String,
    project: String,
    execution: HostedBatchExecution,
    observation: Arc<TaskObservation>,
    recent: Arc<Mutex<Recent>>,
    drops: Arc<AtomicU64>,
    journal: PacketJournal,
    retention: crate::RetentionPolicy,
    reservations: BTreeSet<(String, String)>,
    terminals: u64,
    failure_policy: ProjectFailurePolicy,
    policy_stopped: Arc<AtomicBool>,
    persistence_error: Arc<Mutex<Option<String>>>,
    monitor_cache: Arc<Mutex<RunMonitorCache>>,
}

struct ExecutionActivity(watch::Sender<usize>);

impl ExecutionActivity {
    fn begin(running: &watch::Sender<usize>) -> Self {
        running.send_modify(|count| *count += 1);
        Self(running.clone())
    }
}

impl Drop for ExecutionActivity {
    fn drop(&mut self) {
        self.0.send_modify(|count| *count -= 1);
    }
}

#[derive(Default)]
struct RunMonitorCache {
    summary: Value,
    next_checkpoint: Option<Instant>,
    next_metrics_sample: Option<Instant>,
}

fn sample_due(next: &mut Option<Instant>, at: Instant, interval: Duration) -> bool {
    if next.is_some_and(|due| at < due) {
        return false;
    }
    *next = Some(at + interval);
    true
}
#[cfg(test)]
struct TestGate {
    entered: tokio::sync::Semaphore,
    release: tokio::sync::Semaphore,
}
#[cfg(test)]
impl Default for TestGate {
    fn default() -> Self {
        Self {
            entered: tokio::sync::Semaphore::new(0),
            release: tokio::sync::Semaphore::new(0),
        }
    }
}
#[cfg(test)]
impl TestGate {
    async fn wait(&self) {
        self.entered.add_permits(1);
        self.release.acquire().await.expect("test gate").forget();
    }
}
enum Command {
    Start(
        AuthenticatedUser,
        StartProjectsRequest,
        oneshot::Sender<Result<RunGroupSummary>>,
    ),
    Stop(
        AuthenticatedUser,
        StopProjectsRequest,
        oneshot::Sender<Result<RunGroupSummary>>,
    ),
    Finished(String, Result<Arc<RunReport>>),
    Shutdown(oneshot::Sender<Result<()>>),
}
struct Coordinator {
    service: ProjectRunService,
    limits: HostLimits,
    pending: BTreeMap<String, Result<Arc<RunReport>>>,
    finalizing: tokio::task::JoinSet<(String, Result<()>)>,
    in_flight: BTreeMap<String, tokio::task::Id>,
    checkpoint_version: u64,
    lease: Option<crate::database::ProjectRuntimeLease>,
    maintenance: Option<crate::retention::Maintenance>,
}
#[derive(Serialize, Deserialize)]
struct AcceptedControl {
    input: Value,
    group: RunGroupSummary,
}
struct PreparedProject {
    selected: ProjectSelection,
    config: ProjectConfig,
    prepared: PreparedRun,
    reservations: BTreeSet<(String, String)>,
    run_id: String,
    deadline: Option<String>,
}

impl ProjectRunService {
    pub async fn open(projects: ProjectService, limits: HostLimits) -> Result<Self> {
        Self::open_at(projects, limits, "project-host".into(), false).await
    }
    pub(crate) async fn open_at(
        projects: ProjectService,
        limits: HostLimits,
        execution_location: String,
        timing_diagnostics_enabled: bool,
    ) -> Result<Self> {
        limits.validate_terminal_limit()?;
        if limits.active_tasks == 0
            || limits.event_queue == 0
            || limits.event_retention == 0
            || limits.event_bytes == 0
            || limits.event_max_age.is_zero()
            || limits.storage_bytes == 0
            || limits.history_max_age.is_zero()
            || limits.maintenance_interval.is_zero()
            || limits.upload_bytes == 0
        {
            return Err(invalid("host capacities must be positive", "limits"));
        }
        let lease = projects.database.claim_project_runtime()?;
        let (commands, receiver) = mpsc::channel(64);
        let service = Self {
            projects,
            commands,
            active: Default::default(),
            running_executions: watch::channel(0).0,
            limits: limits.clone(),
            execution_location,
            timing_diagnostics_enabled,
            maintenance_health: Default::default(),
            interaction_slots: Arc::new(tokio::sync::Semaphore::new(16)),
            #[cfg(test)]
            report_gate: Default::default(),
            #[cfg(test)]
            finalized_gate: Default::default(),
            #[cfg(test)]
            observation_gate: Default::default(),
            #[cfg(test)]
            report_fault: Default::default(),
        };
        let mut coordinator = Coordinator {
            service: service.clone(),
            limits,
            pending: BTreeMap::new(),
            finalizing: tokio::task::JoinSet::new(),
            in_flight: BTreeMap::new(),
            checkpoint_version: 0,
            lease: Some(lease),
            maintenance: None,
        };
        let (ready, waiting) = oneshot::channel();
        tokio::runtime::Handle::try_current()
            .map_err(io_error)?
            .spawn(async move {
                let result = coordinator.recover_on_open().await;
                if result.is_err() {
                    // A later recovery candidate may fail after earlier runs
                    // launched. Join those endpoints before releasing the lease.
                    coordinator.close_executions().await;
                    while let Some(done) = coordinator.finalizing.join_next().await {
                        coordinator.persisted(done);
                    }
                    coordinator.lease.take();
                    let _ = ready.send(result);
                } else {
                    coordinator.maintenance = Some(crate::retention::Maintenance::start(
                        coordinator.service.projects.database.clone(),
                        coordinator.limits.clone(),
                        coordinator.service.maintenance_health.clone(),
                    ));
                    let _ = ready.send(result);
                    coordinator.run(receiver).await;
                }
            });
        waiting.await.map_err(io_error)??;
        Ok(service)
    }
    /// Counts executing projects, including endpoint shutdown, independently of
    /// account sessions and pending report persistence.
    pub fn execution_activity(&self) -> watch::Receiver<usize> {
        self.running_executions.subscribe()
    }

    pub async fn start(
        &self,
        user: &AuthenticatedUser,
        request: StartProjectsRequest,
    ) -> Result<RunGroupSummary> {
        validate_ids(
            &request.request_id,
            request.projects.iter().map(|p| p.project_id.as_str()),
        )?;
        let (reply, waiting) = oneshot::channel();
        self.commands
            .send(Command::Start(user.clone(), request, reply))
            .await
            .map_err(io_error)?;
        waiting.await.map_err(io_error)?
    }
    pub async fn stop(
        &self,
        user: &AuthenticatedUser,
        request: StopProjectsRequest,
    ) -> Result<RunGroupSummary> {
        validate_ids(
            &request.request_id,
            request.project_ids.iter().map(String::as_str),
        )?;
        let (reply, waiting) = oneshot::channel();
        self.commands
            .send(Command::Stop(user.clone(), request, reply))
            .await
            .map_err(io_error)?;
        waiting.await.map_err(io_error)?
    }
    // Count the whole selection before expanding phone ranges or preparing scenarios.
    // Previews never reserve slots. The coordinator rechecks at acceptance.
    async fn load_selection(
        &self,
        user: &AuthenticatedUser,
        selections: &[ProjectSelection],
    ) -> Result<Vec<crate::ProjectDetails>> {
        let mut projects = Vec::with_capacity(selections.len());
        for selected in selections {
            projects.push(
                self.projects
                    .get(user, selected.project_id.clone(), Some(selected.revision))
                    .await?,
            );
        }
        self.check_terminal_capacity(projects.iter().map(|p| &p.revision.config))?;
        Ok(projects)
    }

    fn check_terminal_capacity<'a>(
        &self,
        configs: impl Iterator<Item = &'a ProjectConfig>,
    ) -> Result<()> {
        let requested = configs
            .flat_map(|c| &c.profile.groups)
            .map(|g| u64::from(g.count))
            .sum();
        self.check_terminal_count(requested)
    }

    fn check_terminal_count(&self, requested: u64) -> Result<()> {
        let used = self
            .active
            .lock()
            .expect("active runs")
            .values()
            .map(|a| a.terminals)
            .sum::<u64>();
        let limit = self.limits.terminals;
        let available = limit.saturating_sub(used);
        if requested > available {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                format!("requested {requested} terminals, {available} available on this host (limit {limit})"),
            )
            .with_code("project.terminalCapacity")
            .with_param("requested", requested.to_string())
            .with_param("available", available.to_string())
            .with_param("limit", limit.to_string()));
        }
        Ok(())
    }

    pub async fn preview(
        &self,
        user: &AuthenticatedUser,
        selections: Vec<ProjectSelection>,
    ) -> Result<Vec<RunPreview>> {
        validate_ids("preview", selections.iter().map(|p| p.project_id.as_str()))?;
        let mut reservations = BTreeMap::new();
        let mut output = Vec::new();
        let projects = self.load_selection(user, &selections).await?;
        for (selected, project) in selections.into_iter().zip(projects) {
            let config = project.revision.config;
            let prepared = self.projects.prepare(&config)?;
            for reservation in plan_reservations(&prepared) {
                if let Some(previous) =
                    reservations.insert(reservation.clone(), selected.project_id.clone())
                {
                    return Err(internal_overlap(
                        &reservation,
                        &previous,
                        &selected.project_id,
                    ));
                }
            }
            output.push(prepared.preview());
        }
        Ok(output)
    }
    pub async fn get(&self, user: &AuthenticatedUser, run_id: String) -> Result<ProjectRunSummary> {
        let mut summary = self.stored_summary(user, run_id).await?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&summary.id)
            .cloned();
        if let Some(active) = active {
            summary.health =
                active.health(&active.monitor_snapshot(), &self.projects.database.health());
        }
        Ok(summary)
    }
    async fn stored_summary(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
    ) -> Result<ProjectRunSummary> {
        let user = user.clone();
        self.projects
            .database
            .call(move |c| {
                user.validate_on(c)?;
                run_summary(c, user.id(), &run_id)
            })
            .await
    }
    pub async fn frozen(&self, user: &AuthenticatedUser, run_id: String) -> Result<ProjectConfig> {
        let user = user.clone();
        self.projects
            .database
            .call(move |c| {
                user.validate_on(c)?;
                let text: String = c
                    .query_row(
                        "SELECT frozen_json FROM runs WHERE user_id=?1 AND id=?2",
                        params![user.id(), run_id],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(io_error)?
                    .ok_or_else(not_found)?;
                serde_json::from_str(&text).map_err(io_error)
            })
            .await
    }
    pub async fn history(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        offset: u32,
        limit: u32,
    ) -> Result<ProjectRunHistoryPage> {
        page_limit(limit)?;
        let user = user.clone();
        self.projects
            .database
            .call(move |c| {
                // Count and rows share one read snapshot, scoped to the owner
                // and project. Never load all run summaries to count them.
                let transaction = c.transaction().map_err(io_error)?;
                user.validate_on(&transaction)?;
                summary(&transaction, user.id(), &project_id)?;
                let total: u64 = transaction.query_row(
                    "SELECT COUNT(*) FROM runs WHERE user_id=?1 AND project_id=?2",
                    params![user.id(), project_id],
                    |row| row.get(0),
                ).map_err(io_error)?;
                // Retention may remove older pages while the view is open.
                // Return the last existing page instead of a misleading empty one.
                let last_offset = total.saturating_sub(1) / u64::from(limit) * u64::from(limit);
                let offset = u64::from(offset).min(last_offset) as u32;
                let entries = {
                    let mut statement = transaction.prepare("SELECT id FROM runs WHERE user_id=?1 AND project_id=?2 ORDER BY created_at DESC,id DESC LIMIT ?3 OFFSET ?4").map_err(io_error)?;
                    let ids = statement.query_map(params![user.id(),project_id,limit,offset],|r|r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
                    ids.into_iter().map(|id|run_summary(&transaction,user.id(),&id)).collect::<Result<Vec<_>>>()?
                };
                transaction.commit().map_err(io_error)?;
                Ok(ProjectRunHistoryPage { entries, total, offset, limit })
            })
            .await
    }
    pub async fn group(
        &self,
        user: &AuthenticatedUser,
        group_id: String,
    ) -> Result<RunGroupSummary> {
        let user = user.clone();
        self.projects
            .database
            .call(move |c| {
                user.validate_on(c)?;
                group_on(c, user.id(), &group_id)
            })
            .await
    }
    pub async fn request_result(
        &self,
        user: &AuthenticatedUser,
        request_id: String,
    ) -> Result<RunGroupSummary> {
        let user = user.clone();
        self.projects.database.call(move |c| {
            user.validate_on(c)?;
            let text: String = c.query_row("SELECT result_json FROM control_requests WHERE user_id=?1 AND request_id=?2",params![user.id(),request_id],|r|r.get(0)).optional().map_err(io_error)?.ok_or_else(not_found)?;
            Ok(serde_json::from_str::<AcceptedControl>(&text).map_err(io_error)?.group)
        }).await
    }
    pub(crate) fn dashboard_live(
        &self,
        owner: &str,
        ids: &BTreeSet<String>,
    ) -> crate::DashboardLive {
        // Clone bounded runtime handles before sampling; never keep the registry lock
        // while reading terminal counters. Both owner and accepted DB run IDs must match.
        let handles: Vec<_> = self
            .active
            .lock()
            .expect("active runs")
            .iter()
            .filter(|(id, run)| run.owner == owner && ids.contains(*id))
            .map(|(id, run)| (id.clone(), run.clone()))
            .collect();
        let mut live = crate::DashboardLive::default();
        let mut traffic = jt808_client::TrafficCounts::default();
        for (id, run) in handles {
            let (counts, _, summary) = run.observation.live_terminal_counts();
            live.run_ids.push(id);
            live.terminals += run.terminals;
            live.online += summary.online as u64;
            live.reconnecting += summary.reconnecting as u64;
            live.failed += summary.failed as u64;
            traffic.merge(&counts);
        }
        live.traffic = serde_json::to_value(traffic)
            .expect("traffic counts")
            .as_object()
            .expect("traffic object")
            .iter()
            .map(|(key, value)| {
                (
                    key.clone(),
                    value.as_u64().expect("u64 counter").to_string(),
                )
            })
            .collect();
        live
    }
    pub async fn monitor(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
    ) -> Result<ProjectRunMonitor> {
        self.monitor_view(user, run_id, false).await
    }
    pub async fn monitor_summary(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
    ) -> Result<ProjectRunMonitor> {
        self.monitor_view(user, run_id, true).await
    }
    async fn monitor_view(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        summary_only: bool,
    ) -> Result<ProjectRunMonitor> {
        let mut run = self.stored_summary(user, run_id.clone()).await?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned();
        let is_active = active.is_some();
        let mut snapshot = if let Some(active) = active {
            let snapshot = if summary_only {
                active.monitor_snapshot()
            } else {
                let sampler = active.clone();
                tokio::task::spawn_blocking(move || sampler.snapshot())
                    .await
                    .map_err(io_error)?
            };
            run.health = active.health(&snapshot, &self.projects.database.health());
            snapshot
        } else {
            let owner = user.id().to_owned();
            let text = self
                .projects
                .database
                .call(move |c| {
                    c.query_row(
                        "SELECT checkpoint_json FROM runs WHERE user_id=?1 AND id=?2",
                        params![owner, run_id],
                        |r| r.get::<_, Option<String>>(0),
                    )
                    .map_err(io_error)
                })
                .await?;
            tokio::task::spawn_blocking(move || {
                let snapshot = text
                    .map(|text| serde_json::from_str(&text))
                    .transpose()
                    .map_err(io_error)?
                    .unwrap_or(Value::Null);
                Ok(if summary_only {
                    compact_monitor_snapshot(&snapshot)
                } else {
                    snapshot
                })
            })
            .await
            .map_err(io_error)??
        };
        let mut observation: crate::ProjectObservationStatus = snapshot
            .get("observation")
            .map(|s| serde_json::from_value(s.clone()).map_err(io_error))
            .transpose()?
            .unwrap_or_default();
        if !is_active {
            observation.retained_events = 0;
            observation.retained_bytes = 0;
            observation.oldest_at = None;
            observation.newest_at = None;
            if snapshot.is_object() {
                snapshot["observation"] = json!(observation);
            }
        }
        Ok(ProjectRunMonitor {
            run,
            snapshot,
            retained_events: observation.retained_events,
            observation,
        })
    }
    pub async fn terminals(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        query: crate::TerminalQuery,
    ) -> Result<crate::TerminalPage> {
        query.validate()?;
        // 先经过归属和会话校验，再访问进程内运行句柄。
        self.stored_summary(user, run_id.clone()).await?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned();
        if let Some(active) = active {
            return tokio::task::spawn_blocking(move || {
                active.observation.terminal_page(active.terminals, &query)
            })
            .await
            .map_err(io_error);
        }
        let owner = user.id().to_owned();
        let text = self
            .projects
            .database
            .call(move |c| {
                c.query_row(
                    "SELECT checkpoint_json FROM runs WHERE user_id=?1 AND id=?2",
                    params![owner, run_id],
                    |row| row.get::<_, Option<String>>(0),
                )
                .map_err(io_error)
            })
            .await?;
        tokio::task::spawn_blocking(move || {
            let snapshot: Value = text
                .map(|text| serde_json::from_str(&text))
                .transpose()
                .map_err(io_error)?
                .unwrap_or(Value::Null);
            let prepared = snapshot
                .pointer("/batch/terminalCounts/prepared")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            let terminals = snapshot
                .get("terminals")
                .and_then(Value::as_array)
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .cloned()
                .map(serde_json::from_value::<jt808_client::TerminalSnapshot>)
                .collect::<std::result::Result<Vec<_>, _>>()
                .map_err(io_error)?;
            Ok(crate::terminal_page::terminal_page(
                terminals, prepared, &query,
            ))
        })
        .await
        .map_err(io_error)?
    }
    /// Recent metadata is bounded and full payload is only returned by event().
    pub async fn events(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        terminal: Option<String>,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<TimelineEntry>> {
        page_limit(limit)?;
        self.get(user, run_id.clone()).await?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned();
        Ok(active
            .map(|a| {
                let mut recent = a.recent.lock().expect("recent events");
                recent.prune();
                recent
                    .events
                    .iter()
                    .rev()
                    .filter(|e| {
                        terminal
                            .as_ref()
                            .is_none_or(|t| e.terminal_id.as_ref() == Some(t))
                    })
                    .skip(offset as usize)
                    .take(limit as usize)
                    .map(|e| {
                        let mut e = e.clone();
                        e.detail = Value::Null;
                        e
                    })
                    .collect()
            })
            .unwrap_or_default())
    }
    pub async fn event(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        event_id: String,
    ) -> Result<TimelineEntry> {
        self.get(user, run_id.clone()).await?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned()
            .ok_or_else(not_found)?;
        let mut recent = active.recent.lock().expect("recent events");
        recent.prune();
        let found = recent.events.iter().find(|e| e.id == event_id).cloned();
        found.ok_or_else(not_found)
    }
    pub async fn report(&self, user: &AuthenticatedUser, run_id: String) -> Result<Value> {
        self.get(user, run_id.clone()).await?;
        let owner = user.id().to_owned();
        let selected = run_id.clone();
        let (relative, checksum,size): (String,String,u64) = self.projects.database.call(move |c| {
            c.query_row("SELECT relative_path,checksum,size_bytes FROM artifact_indices WHERE user_id=?1 AND run_id=?2 AND kind='report'",params![owner,selected],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(io_error)?.ok_or_else(not_found)
        }).await?;
        crate::report_artifacts::read(
            self.projects.database.root().to_owned(),
            run_id,
            relative,
            size,
            checksum,
        )
        .await
    }
    pub async fn packets(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        query: crate::PacketQuery,
    ) -> Result<crate::PacketPage> {
        crate::packet_journal::page(&self.projects.database, user, run_id, query).await
    }
    pub async fn packet(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        event_id: String,
    ) -> Result<crate::PacketBody> {
        crate::packet_journal::body(&self.projects.database, user, run_id, event_id).await
    }
    pub async fn anomalies(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        query: crate::PacketQuery,
    ) -> Result<crate::AnomalyPage> {
        crate::anomalies::page(&self.projects.database, user, run_id, query).await
    }
    pub async fn anomaly(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        id: String,
    ) -> Result<crate::AnomalyBody> {
        crate::anomalies::body(&self.projects.database, user, run_id, id).await
    }
    pub async fn metrics(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        query: crate::PacketQuery,
    ) -> Result<crate::MetricHistory> {
        crate::metric_history::query(&self.projects.database, user, run_id, query).await
    }
    pub async fn retention(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
    ) -> Result<crate::RetentionStatus> {
        crate::retention::status(
            &self.projects.database,
            user,
            project_id,
            &self.limits,
            &self.maintenance_health,
        )
        .await
    }
    pub async fn send(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        terminal_id: String,
        body: Option<jt808_protocol::MessageBody>,
        raw: Option<jt808_protocol::HexBytes>,
    ) -> Result<Value> {
        self.get(user, run_id.clone()).await?;
        if body.is_some() == raw.is_some() {
            return Err(invalid("provide exactly one of body or rawHex", "body"));
        }
        let run = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned()
            .ok_or_else(not_found)?;
        let control = run.observation.terminal_control(&terminal_id)?;
        if let Some(body) = body {
            let request = control
                .send_with_origin(body, jt808_client::OperationOrigin::Manual)
                .await?;
            let id = request.id.clone();
            tokio::spawn(async move {
                let _ = request.wait().await;
            });
            Ok(json!({"requestId":id}))
        } else {
            control
                .send_raw_with_origin(
                    raw.expect("raw selected"),
                    jt808_client::OperationOrigin::Manual,
                )
                .await?;
            Ok(json!({"requestId":format!("raw-{}",identity())}))
        }
    }
    /// Wait only in the caller task. Protocol execution and observation never wait
    /// for the UI. The client correlates replies by request, generation and serial.
    pub async fn interact(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        terminal_id: String,
        body: Option<jt808_protocol::MessageBody>,
        raw: Option<jt808_protocol::HexBytes>,
    ) -> Result<Value> {
        let summary = self.get(user, run_id.clone()).await?;
        if matches!(
            summary.lifecycle,
            crate::RunLifecycle::Stopping | crate::RunLifecycle::Finished
        ) {
            return Err(invalid("run is not accepting manual interactions", "runId"));
        }
        if body.is_some() == raw.is_some() {
            return Err(invalid("provide exactly one of body or rawHex", "body"));
        }
        let _slot = self.interaction_slots.try_acquire().map_err(|_| {
            SimulatorError::new(
                ErrorCategory::Capacity,
                "manual interaction capacity reached",
            )
        })?;
        let run = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned()
            .ok_or_else(not_found)?;
        let control = run.observation.terminal_control(&terminal_id)?;
        let terminal = control.snapshot();
        let mut result = json!({"runId":run_id,"terminalId":terminal_id,
            "phoneNumber":terminal.phone_number,"version":terminal.version});
        if let Some(body) = body {
            let message_id = body.message_id();
            let request = control
                .send_with_origin(body, jt808_client::OperationOrigin::Manual)
                .await?;
            result["sentAt"] = json!(timestamp());
            result["requestId"] = json!(request.id);
            result["messageId"] = json!(message_id);
            result["serialNumber"] = json!(request.serial_number);
            result["generation"] = json!(request.generation);
            result["receipt"] = json!({"bytesWritten":request.receipt.bytes_written,"buffersWritten":request.receipt.buffers_written});
            if request.expects_response() {
                match request.wait_received().await {
                    Ok(response) => {
                        let error = response.business_error();
                        result["state"] = json!(if error.is_some() { "failed" } else { "success" });
                        result["error"] = json!(error);
                        // Same payload bounds as packet inspection; large replies retain metadata.
                        let omitted = response.message.body_length > 32 * 1024
                            || response.message.frames.len() > 64;
                        result["response"] = json!({"header":response.message.header,
                            "originalMessageId":response.original_message_id,
                            "originalSerialNumber":response.original_serial_number,
                            "elapsedMicros":response.elapsed_micros,"payloadOmitted":omitted,
                            "body":if omitted {Value::Null} else {json!(response.body)},
                            "frames":if omitted {Value::Null} else {json!(response.message.frames.iter().map(|f| &f.wire).collect::<Vec<_>>())}});
                    }
                    Err(error) => {
                        result["state"] = json!(match error.category {
                            ErrorCategory::Timeout => "timeout",
                            ErrorCategory::Cancelled | ErrorCategory::Interrupted => "cancelled",
                            _ => "failed",
                        });
                        result["error"] = json!(error);
                    }
                }
            } else {
                result["state"] = json!("sent");
                result["responseExpected"] = json!(false);
            }
        } else {
            let bytes = raw.expect("raw selected");
            result["raw"] = json!(true);
            result["wireBytes"] = json!(bytes.as_bytes().len());
            let receipt = control
                .send_raw_with_origin(bytes, jt808_client::OperationOrigin::Manual)
                .await?;
            result["receipt"] = json!({"bytesWritten":receipt.bytes_written,"buffersWritten":receipt.buffers_written});
            result["sentAt"] = json!(timestamp());
            result["state"] = json!("sent");
            result["responseExpected"] = json!(false);
        }
        result["finishedAt"] = json!(timestamp());
        Ok(result)
    }
    pub async fn advance(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        terminal_id: String,
        path: String,
    ) -> Result<()> {
        self.get(user, run_id.clone()).await?;
        let run = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned()
            .ok_or_else(not_found)?;
        run.observation.advance(&terminal_id, &path)
    }
    pub async fn scenario_page(
        &self,
        user: &AuthenticatedUser,
        run_id: String,
        terminal_id: String,
        offset: u32,
        limit: u32,
    ) -> Result<Value> {
        self.get(user, run_id.clone()).await?;
        page_limit(limit)?;
        let active = self
            .active
            .lock()
            .expect("active runs")
            .get(&run_id)
            .cloned();
        if let Some(active) = active {
            return active
                .observation
                .scenario_page(&terminal_id, offset as usize, limit as usize);
        }
        let monitor = self.monitor(user, run_id).await?;
        let scene = monitor
            .snapshot
            .get("scenarios")
            .and_then(|s| s.get(&terminal_id))
            .ok_or_else(not_found)?;
        let steps = scene.get("steps").and_then(Value::as_array);
        let page: Vec<_> = steps
            .into_iter()
            .flatten()
            .skip(offset as usize)
            .take(limit as usize)
            .cloned()
            .collect();
        let mut progress = scene.clone();
        if let Some(object) = progress.as_object_mut() {
            object.remove("steps");
            object.remove("requests");
        }
        Ok(
            json!({"progress":progress,"steps":page,"total":steps.map_or(0,Vec::len),"offset":offset,"dropped":scene.get("droppedSteps").unwrap_or(&Value::Null),"historyGap":true}),
        )
    }
    /// Call before closing the database. Logout and view teardown never call it.
    pub async fn shutdown(&self) -> Result<()> {
        let (reply, waiting) = oneshot::channel();
        self.commands
            .send(Command::Shutdown(reply))
            .await
            .map_err(io_error)?;
        waiting.await.map_err(io_error)?
    }
}

impl Coordinator {
    async fn run(mut self, mut commands: mpsc::Receiver<Command>) {
        let mut tick = tokio::time::interval(COORDINATOR_TICK);
        tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                biased;
                command=commands.recv()=>match command {
                    Some(Command::Start(user,request,reply))=> { let _=reply.send(self.start(user,request).await); },
                    Some(Command::Stop(user,request,reply))=> { let _=reply.send(self.stop(user,request).await); },
                    Some(Command::Finished(id,result))=> {
                        if self.service.active.lock().expect("active runs").contains_key(&id) {
                            self.pending.insert(id.clone(),result);self.finish(&id,false);
                        }
                    },
                    Some(Command::Shutdown(reply))=> {
                        self.close_executions().await;
                        while !self.finalizing.is_empty() {
                            tokio::select! {
                                done=self.finalizing.join_next()=> {if let Some(done)=done {self.persisted(done);}},
                                Some(command)=commands.recv()=>reject_closing(command),
                            }
                        }
                        let result=if self.pending.is_empty() { Ok(()) } else { Err(io_error("some final results could not be persisted; shutdown retains interrupted run records")) };
                        commands.close();
                        while let Ok(command)=commands.try_recv() {reject_closing(command);}
                        self.service.active.lock().expect("active runs").clear();
                        if let Some(maintenance)=self.maintenance.take() {maintenance.close().await;}
                        self.lease.take();
                        let _=reply.send(result);
                        break;
                    },
                    None=>break,
                },
                Some(done)=self.finalizing.join_next(),if !self.finalizing.is_empty()=>self.persisted(done),
                at=tick.tick()=>self.refresh(at).await,
            }
        }
    }
    async fn close_executions(&mut self) {
        let runs = self.service.active.lock().expect("active runs").clone();
        for active in runs.values() {
            active.execution.control().interrupt();
        }
        for (id, active) in runs {
            let result = active.execution.finished().await;
            self.pending.entry(id.clone()).or_insert(result);
            self.finish(&id, true);
        }
    }
    fn persisted(
        &mut self,
        done: std::result::Result<(String, Result<()>), tokio::task::JoinError>,
    ) {
        match done {
            Ok((id, result)) => {
                self.in_flight.remove(&id);
                match result {
                    Ok(()) => {
                        self.pending.remove(&id);
                        self.service.active.lock().expect("active runs").remove(&id);
                    }
                    Err(error) => {
                        if let Some(run) = self.service.active.lock().expect("active runs").get(&id)
                        {
                            *run.persistence_error.lock().expect("persistence health") =
                                Some(error.to_string());
                        }
                    }
                }
            }
            Err(error) => {
                // Unexpected worker panic leaves bounded pending results for a
                // later retry. Never release reservations on failed persistence.
                let id = self
                    .in_flight
                    .iter()
                    .find(|(_, task)| **task == error.id())
                    .map(|(id, _)| id.clone());
                if let Some(id) = id {
                    self.in_flight.remove(&id);
                    if let Some(run) = self.service.active.lock().expect("active runs").get(&id) {
                        *run.persistence_error.lock().expect("persistence health") =
                            Some(error.to_string());
                    }
                }
            }
        }
    }
    async fn start(
        &mut self,
        user: AuthenticatedUser,
        request: StartProjectsRequest,
    ) -> Result<RunGroupSummary> {
        let input = serde_json::to_value(&request).map_err(io_error)?;
        if let Some(group) = self
            .previous(&user, &request.request_id, "start", &input)
            .await?
        {
            return Ok(group);
        }
        self.release_persisted().await?;
        let mut prepared_projects = Vec::new();
        let mut combined = BTreeMap::new();
        let projects = self
            .service
            .load_selection(&user, &request.projects)
            .await?;
        for (selected, project) in request.projects.iter().zip(projects) {
            if project.summary.active_run.is_some() {
                return Err(conflict("project already has an active run"));
            }
            let config = project.revision.config;
            if project.summary.auto_run_on_host_start {
                self.service.projects.recovery_config(&config)?;
            }
            let prepared = self.service.projects.prepare(&config)?;
            let reservations = plan_reservations(&prepared);
            for reservation in &reservations {
                if let Some(previous) =
                    combined.insert(reservation.clone(), selected.project_id.clone())
                {
                    return Err(internal_overlap(
                        reservation,
                        &previous,
                        &selected.project_id,
                    ));
                }
            }
            let deadline = match &config.execution.duration {
                RunDurationPolicy::Continuous {} => None,
                RunDurationPolicy::Finite { duration } => Some(
                    chrono::Utc::now()
                        .checked_add_signed(
                            chrono::Duration::from_std(duration.as_duration()).map_err(io_error)?,
                        )
                        .ok_or_else(|| {
                            invalid("deadline exceeds supported calendar", "execution.duration")
                        })?
                        .to_rfc3339(),
                ),
            };
            prepared_projects.push(PreparedProject {
                selected: selected.clone(),
                config,
                prepared,
                reservations,
                run_id: run_identity()?,
                deadline,
            });
        }
        self.check_capacity(&prepared_projects)?;
        let group = RunGroupSummary {
            id: identity(),
            request_id: request.request_id.clone(),
            created_at: timestamp(),
            members: prepared_projects
                .iter()
                .map(|p| RunGroupMember {
                    project_id: p.selected.project_id.clone(),
                    run_id: Some(p.run_id.clone()),
                    error: None,
                })
                .collect(),
        };
        let frozen: Vec<_> = prepared_projects
            .iter()
            .map(|p| {
                (
                    p.selected.clone(),
                    p.run_id.clone(),
                    p.config.clone(),
                    p.deadline.clone(),
                    self.service.projects.recovery_config(&p.config).is_ok(),
                )
            })
            .collect();
        let committed = group.clone();
        let accepted_input = input.clone();
        let owner = user.clone();
        self.service
            .projects
            .database
            .transaction(move |tx| {
                owner.validate_on(tx)?;
                crate::retention::check_epoch(
                    tx,
                    owner.id(),
                    accepted_input["controlEpoch"].as_str().unwrap_or("0"),
                )?;
                // Reads again in the acceptance transaction: concurrent deletes or
                // edits cannot substitute a different revision after preflight.
                for (selected, id, config, deadline, recovery_ready) in &frozen {
                    let project = details(
                        tx,
                        owner.id(),
                        &selected.project_id,
                        Some(selected.revision),
                    )?;
                    if project.summary.active_run.is_some() {
                        return Err(conflict("project already has an active run"));
                    }
                    if project.summary.auto_run_on_host_start && !recovery_ready {
                        return Err(invalid(
                            "accepted revision needs a valid recovery entry",
                            "execution.recovery",
                        ));
                    }
                    persist_accepted_run(
                        tx,
                        owner.id(),
                        selected,
                        id,
                        config,
                        deadline.as_deref(),
                        &committed,
                        None,
                    )?;
                }
                save_group(tx, owner.id(), &committed)?;
                save_control(
                    tx,
                    owner.id(),
                    "start",
                    accepted_input,
                    &committed,
                    &json!(frozen),
                )
            })
            .await?;
        // The actor keeps running even if the original HTTP/IPC waiter dropped.
        for project in prepared_projects {
            self.launch(user.id(), project).await;
        }
        Ok(group)
    }
    async fn launch(&mut self, owner: &str, project: PreparedProject) {
        let (events, mut receiver) = mpsc::channel::<TimelineEntry>(self.limits.event_queue);
        let drops = Arc::new(AtomicU64::new(0));
        let journal = PacketJournal::open(
            self.service.projects.database.clone(),
            owner.into(),
            project.selected.project_id.clone(),
            project.run_id.clone(),
            project.config.retention.clone(),
        );
        let observation = Arc::new(TaskObservation::new(
            project.run_id.clone(),
            events,
            drops.clone(),
            journal.as_ref().ok().cloned(),
        ));
        let recent = Arc::new(Mutex::new(Recent::new(
            &self.limits,
            &project.config.retention,
        )));
        let retained = recent.clone();
        #[cfg(test)]
        let gate = self
            .service
            .observation_gate
            .lock()
            .expect("test gate")
            .take();
        tokio::spawn(async move {
            #[cfg(test)]
            if let Some(gate) = gate {
                gate.wait().await;
            }
            while let Some(event) = receiver.recv().await {
                retained.lock().expect("recent events").push(event);
            }
        });
        let timing = self
            .service
            .timing_diagnostics_enabled
            .then(|| Arc::new(RunTiming::new()));
        let result = journal.as_ref().map_err(Clone::clone).and_then(|_| {
            HostedBatchExecution::start_configured(
                project.prepared,
                &self.service.execution_location,
                BatchOptions {
                    operation_observer: Some(observation.clone()),
                    scenario_observer: Some(observation.clone()),
                    timing_observer: timing
                        .clone()
                        .map(|timing| timing as Arc<dyn jt808_client::TimingObserver>),
                    deadline_policy: match project.config.execution.duration {
                        RunDurationPolicy::Finite { .. } => DeadlinePolicy::Finite,
                        RunDurationPolicy::Continuous {} => DeadlinePolicy::Continuous,
                    },
                    reconnect_limit: Some(match project.config.execution.reconnect {
                        ReconnectPolicy::Finite { attempts } => ReconnectLimit::Finite(attempts),
                        ReconnectPolicy::Continuous {} => ReconnectLimit::Continuous,
                    }),
                    ..Default::default()
                },
            )
        });
        match result {
            Ok(execution) => {
                if let Some(timing) = timing {
                    let diagnostic_execution = execution.clone();
                    tokio::spawn(timing.report(project.run_id.clone(), async move {
                        let _ = diagnostic_execution.finished().await;
                    }));
                }
                self.service.active.lock().expect("active runs").insert(
                    project.run_id.clone(),
                    ActiveRun {
                        owner: owner.into(),
                        project: project.selected.project_id,
                        execution: execution.clone(),
                        observation,
                        recent,
                        drops,
                        journal: journal.expect("journal was opened before execution"),
                        retention: project.config.retention,
                        reservations: project.reservations,
                        terminals: project
                            .config
                            .profile
                            .groups
                            .iter()
                            .map(|g| u64::from(g.count))
                            .sum(),
                        failure_policy: project.config.execution.failure,
                        policy_stopped: Arc::new(AtomicBool::new(false)),
                        persistence_error: Default::default(),
                        monitor_cache: Default::default(),
                    },
                );
                // 启动状态不等待下一轮统计采样；队列拥塞时 refresh 仍会补齐。
                let run_id = project.run_id.clone();
                let user = owner.to_owned();
                self.service.projects.database.observe(move |c| {
                    c.execute("UPDATE runs SET lifecycle='running',updated_at=?1 WHERE user_id=?2 AND id=?3 AND lifecycle='accepted'", params![timestamp(), user, run_id]).map_err(io_error)?;
                    Ok(())
                });
                let sender = self.service.commands.clone();
                let id = project.run_id;
                let activity = ExecutionActivity::begin(&self.service.running_executions);
                tokio::spawn(async move {
                    let result = execution.finished().await;
                    drop(activity);
                    let _ = sender.send(Command::Finished(id, result)).await;
                });
            }
            Err(error) => {
                let id = project.run_id;
                let user = owner.to_owned();
                let _=self.service.projects.database.transaction(move |tx| {
                    let health=RunHealth { state:HealthState::Degraded,reasons:vec![error.to_string()],..Default::default() };
                    tx.execute("UPDATE runs SET lifecycle='finished',outcome='failed',endpoints_released=1,health_json=?1,updated_at=?2 WHERE user_id=?3 AND id=?4",params![json!(health).to_string(),timestamp(),user,id]).map_err(io_error)?;
                    tx.execute("UPDATE project_intents SET desired_state='stopped' WHERE user_id=?1 AND accepted_run_id=?2",params![user,id]).map_err(io_error)?;
                    Ok(())
                }).await;
            }
        }
    }
    fn check_capacity(&self, projects: &[PreparedProject]) -> Result<()> {
        let requested = projects
            .iter()
            .map(|p| p.prepared.plan.total_terminals)
            .sum();
        self.service.check_terminal_count(requested)?;
        let active = self.service.active.lock().expect("active runs");
        if active.len() + projects.len() > self.limits.active_tasks {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "host active project capacity exceeded",
            ));
        }
        for project in projects {
            for reservation in &project.reservations {
                if active
                    .values()
                    .any(|a| a.reservations.contains(reservation))
                {
                    return Err(occupied(reservation));
                }
            }
        }
        Ok(())
    }
    // The database may expose finished/endpoints_released before the finalizer's
    // JoinSet notification is scheduled. A subsequent accepted start must not
    // keep stale capacity/phone reservations just because that notification lost
    // a scheduling race with the next control command. Failed persistence never
    // sets these durable flags and therefore remains reserved.
    async fn release_persisted(&mut self) -> Result<()> {
        let ids = self
            .service
            .active
            .lock()
            .expect("active runs")
            .keys()
            .cloned()
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return Ok(());
        }
        let ids = serde_json::to_string(&ids).map_err(io_error)?;
        let released = self.service.projects.database.call(move |c| {
            let mut statement = c.prepare("SELECT id FROM runs WHERE id IN (SELECT value FROM json_each(?1)) AND lifecycle='finished' AND endpoints_released=1").map_err(io_error)?;
            statement.query_map([ids],|row|row.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
        }).await?;
        let mut active = self.service.active.lock().expect("active runs");
        for id in released {
            active.remove(&id);
            self.pending.remove(&id);
        }
        Ok(())
    }
    async fn previous(
        &self,
        user: &AuthenticatedUser,
        request_id: &str,
        operation: &str,
        input: &Value,
    ) -> Result<Option<RunGroupSummary>> {
        let user = user.clone();
        let request_id = request_id.to_owned();
        let operation = operation.to_owned();
        let input = input.clone();
        self.service.projects.database.call(move |c| {
            user.validate_on(c)?;
            let row:Option<(String,String)>=c.query_row("SELECT operation,result_json FROM control_requests WHERE user_id=?1 AND request_id=?2",params![user.id(),request_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(io_error)?;
            if row.is_none() {
                let migrated:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM legacy_requests WHERE user_id=?1 AND request_id=?2)",params![user.id(),request_id],|r|r.get(0)).map_err(io_error)?;
                if migrated {return Err(not_found());}
                crate::retention::check_epoch(c,user.id(),input["controlEpoch"].as_str().unwrap_or("0"))?;
            }
            row.map(|(op,text)| {
                let mut accepted:AcceptedControl=serde_json::from_str(&text).map_err(io_error)?;
                // Early project databases used the initial epoch implicitly.
                // Normalize for comparison without rewriting accepted history.
                if accepted.input.get("controlEpoch").is_none() {accepted.input["controlEpoch"]=json!("0");}
                if op!=operation || accepted.input!=input { return Err(conflict("requestId was accepted with different input")); }
                Ok(accepted.group)
            }).transpose()
        }).await
    }
    async fn stop(
        &mut self,
        user: AuthenticatedUser,
        request: StopProjectsRequest,
    ) -> Result<RunGroupSummary> {
        let input = serde_json::to_value(&request).map_err(io_error)?;
        if let Some(group) = self
            .previous(&user, &request.request_id, "stop", &input)
            .await?
        {
            return Ok(group);
        }
        let result=self.service.projects.database.transaction(move |tx| {
            user.validate_on(tx)?;
            crate::retention::check_epoch(tx,user.id(),input["controlEpoch"].as_str().unwrap_or("0"))?;
            let mut group=RunGroupSummary { id:identity(),request_id:request.request_id,created_at:timestamp(),members:Vec::new() };
            for project_id in request.project_ids {
                let project=summary(tx,user.id(),&project_id)?;
                let run_id=project.active_run.map(|r|r.id);
                tx.execute("UPDATE project_intents SET desired_state='stopped',control_generation=control_generation+1 WHERE user_id=?1 AND project_id=?2",params![user.id(),project_id]).map_err(io_error)?;
                if let Some(id)=&run_id {
                    tx.execute("UPDATE runs SET lifecycle='stopping',updated_at=?1 WHERE user_id=?2 AND id=?3 AND lifecycle!='finished'",params![timestamp(),user.id(),id]).map_err(io_error)?;
                }
                group.members.push(RunGroupMember { project_id,run_id,error:None });
            }
            save_group(tx,user.id(),&group)?;
            save_control(tx,user.id(),"stop",input,&group,&json!(group.members))?;
            Ok(group)
        }).await?;
        #[cfg(test)]
        crate::process_crash_tests::pause("stopCommitted");
        let active = self.service.active.lock().expect("active runs");
        for member in &result.members {
            if let Some(run) = member.run_id.as_ref().and_then(|id| active.get(id)) {
                run.execution.control().cancel();
            }
        }
        Ok(result)
    }
    async fn refresh(&mut self, at: Instant) {
        self.checkpoint_version = self.checkpoint_version.saturating_add(1);
        let active = self.service.active.lock().expect("active runs").clone();
        for (id, run) in active {
            if self.pending.contains_key(&id) {
                continue;
            }
            let (checkpoint_due, metrics_due) = {
                let mut cache = run.monitor_cache.lock().expect("monitor summary");
                let metric_interval = CHECKPOINT_INTERVAL.min(Duration::from_secs(u64::from(
                    run.retention.metric_bucket_seconds,
                )));
                (
                    sample_due(&mut cache.next_checkpoint, at, CHECKPOINT_INTERVAL),
                    sample_due(&mut cache.next_metrics_sample, at, metric_interval),
                )
            };
            let sampler = run.clone();
            let Ok((summary, checkpoint, counts)) = tokio::task::spawn_blocking(move || {
                let summary = sampler.summarize();
                let checkpoint = checkpoint_due.then(|| sampler.snapshot());
                let counts =
                    metrics_due.then(|| sampler.traffic(checkpoint.as_ref().unwrap_or(&summary)));
                (summary, checkpoint, counts)
            })
            .await
            else {
                continue;
            };
            let health = run.health(&summary, &self.service.projects.database.health());
            let should_stop = run.failure_policy == ProjectFailurePolicy::StopProject
                && ActiveRun::has_failure(&summary);
            run.monitor_cache.lock().expect("monitor summary").summary = summary;
            if should_stop {
                let owner = run.owner.clone();
                let project = run.project.clone();
                let result=self.service.projects.database.transaction(move |tx| {
                    tx.execute("UPDATE project_intents SET desired_state='stopped',control_generation=control_generation+1 WHERE user_id=?1 AND project_id=?2 AND desired_state='running'",params![owner,project]).map_err(io_error)?;
                    Ok(())
                }).await;
                if result.is_ok() {
                    run.policy_stopped.store(true, Ordering::Release);
                    run.execution.control().cancel();
                }
            }
            let owner = run.owner.clone();
            let run_id = id.clone();
            let now = timestamp();
            self.service.projects.database.observe(move |c| {
                c.execute("UPDATE runs SET lifecycle=CASE WHEN lifecycle='accepted' THEN 'running' ELSE lifecycle END,health_json=?1,updated_at=?2 WHERE user_id=?3 AND id=?4 AND lifecycle!='finished'",params![json!(health).to_string(),now,owner,run_id]).map_err(io_error)?;
                Ok(())
            });
            if let Some(counts) = counts {
                let owner = run.owner.clone();
                let project = run.project.clone();
                let selected = id.clone();
                let retention = run.retention.clone();
                let version = self.checkpoint_version;
                let at = chrono::Utc::now();
                let mut entries = counts.into_iter();
                let mut batches = Vec::new();
                loop {
                    let counts: BTreeMap<_, _> = entries.by_ref().take(128).collect();
                    if counts.is_empty() {
                        break;
                    }
                    let (owner, project, selected, retention) = (
                        owner.clone(),
                        project.clone(),
                        selected.clone(),
                        retention.clone(),
                    );
                    batches.push(move |c: &mut Connection| {
                        crate::metric_history::sample(
                            c, &owner, &project, &selected, at, version, &retention, counts,
                        )
                    });
                }
                self.service.projects.database.observe_batches(batches);
            }
            if let Some(checkpoint) = checkpoint {
                self.service.projects.database.checkpoint(
                    run.owner.clone(),
                    id,
                    self.checkpoint_version,
                    checkpoint,
                );
            }
        }
        let ids = self.pending.keys().cloned().collect::<Vec<_>>();
        for id in ids {
            self.finish(&id, false);
        }
    }
    fn finish(&mut self, id: &str, host_shutdown: bool) {
        if self.in_flight.contains_key(id) {
            return;
        }
        let Some(result) = self.pending.get(id).cloned() else {
            return;
        };
        let Some(run) = self
            .service
            .active
            .lock()
            .expect("active runs")
            .get(id)
            .cloned()
        else {
            self.pending.remove(id);
            return;
        };
        let service = self.service.clone();
        let id = id.to_owned();
        let worker_id = id.clone();
        let worker = self.finalizing.spawn(async move {
            let result = persist_final_report(&service, &run, &id, result, host_shutdown).await;
            #[cfg(test)]
            if result.is_ok() {
                let gate = service.finalized_gate.lock().expect("test gate").take();
                if let Some(gate) = gate {
                    gate.wait().await;
                }
            }
            (id, result)
        });
        self.in_flight.insert(worker_id, worker.id());
    }
}

fn reject_closing(command: Command) {
    match command {
        Command::Start(_, _, reply) | Command::Stop(_, _, reply) => {
            let _ = reply.send(Err(io_error("project runtime is closing")));
        }
        Command::Shutdown(reply) => {
            let _ = reply.send(Err(io_error("project runtime is closing")));
        }
        Command::Finished(..) => {}
    }
}
async fn persist_final_report(
    service: &ProjectRunService,
    run: &ActiveRun,
    id: &str,
    result: Result<Arc<RunReport>>,
    host_shutdown: bool,
) -> Result<()> {
    // Endpoint workers have finished; their synchronous observation callbacks
    // cannot enqueue more records. Draining the writer never holds the actor.
    if let Err(error) = run.journal.close().await {
        *run.persistence_error.lock().expect("persistence health") = Some(error.to_string());
    }
    let snapshot = run.snapshot();
    let counts = run.traffic(&snapshot);
    let owner = run.owner.clone();
    let project = run.project.clone();
    let selected = id.to_owned();
    let retention = run.retention.clone();
    service
        .projects
        .database
        .call(move |c| {
            crate::metric_history::sample(
                c,
                &owner,
                &project,
                &selected,
                chrono::Utc::now(),
                i64::MAX as u64,
                &retention,
                counts,
            )
        })
        .await?;
    // An acknowledgment can be lost after the final transaction committed.
    // Preserve the immutable artifact and its checksum on every later retry.
    let owner = run.owner.clone();
    let selected = id.to_owned();
    let existing:Option<(String,String,u64)>=service.projects.database.call(move |c| {
        c.query_row("SELECT relative_path,checksum,size_bytes FROM artifact_indices WHERE user_id=?1 AND run_id=?2 AND kind='report'",params![owner,selected],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(io_error)
    }).await?;
    if let Some((relative, checksum, size)) = existing {
        crate::report_artifacts::read(
            service.projects.database.root().to_owned(),
            id.into(),
            relative,
            size,
            checksum,
        )
        .await?;
        return Ok(());
    }
    let mut health = run.health(&snapshot, &service.projects.database.health());
    let mut report = match result {
        Ok(value) => value.as_ref().clone(),
        Err(error) => {
            health.state = HealthState::Degraded;
            health.reasons.push(error.to_string());
            let owner = run.owner.clone();
            let failed_id = id.to_owned();
            let (config, created) = service
                .projects
                .database
                .call(move |c| {
                    let (text, created): (String, String) = c
                        .query_row(
                            "SELECT frozen_json,created_at FROM runs WHERE user_id=?1 AND id=?2",
                            params![owner, failed_id],
                            |r| Ok((r.get(0)?, r.get(1)?)),
                        )
                        .map_err(io_error)?;
                    Ok((
                        serde_json::from_str::<ProjectConfig>(&text).map_err(io_error)?,
                        created,
                    ))
                })
                .await?;
            let value = json!({"formatVersion":1,"runId":id,"startedAt":created,"endedAt":timestamp(),"outcome":"failed","effectiveConfig":config.profile,"groupPlan":[],"environment":{},"metrics":{},"terminals":[],"failures":[error],"droppedEvents":0,"droppedFailureSamples":0,"lastSavedAt":null,"historyGap":true});
            serde_json::from_value(value).map_err(io_error)?
        }
    };
    report.run_id = id.to_owned();
    report.dropped_events = report
        .dropped_events
        .saturating_add(run.drops.load(Ordering::Relaxed))
        .saturating_add(run.journal.health().dropped_events);
    let persistence = run.journal.health();
    report
        .integrations
        .insert("packetPersistence".into(), json!(persistence));
    let observation = run
        .recent
        .lock()
        .expect("recent events")
        .status(run.drops.load(Ordering::Relaxed));
    report.history_gap |= persistence.dropped_events > 0
        || persistence.last_error.is_some()
        || observation.queue_dropped_events > 0
        || observation.evicted_events > 0
        || observation.oversized_events > 0;
    report.last_saved_at = Some(timestamp());
    if run.policy_stopped.load(Ordering::Acquire) {
        report.outcome = RunOutcome::Failed;
    }
    if report.outcome == RunOutcome::Failed {
        health.state = HealthState::Degraded;
        if !health.reasons.iter().any(|r| r == "run failed") {
            health.reasons.push("run failed".into());
        }
    }
    let started_at = report.started_at.clone();
    let ended_at = report.ended_at.clone();
    let report_outcome = report.outcome;
    let (content, evidence_omitted) = crate::report_artifacts::encode(report).await?;
    if evidence_omitted {
        health.state = HealthState::Degraded;
        health
            .reasons
            .push("reference evidence omitted at report byte budget".into());
    }
    #[cfg(test)]
    let gate = service.report_gate.lock().expect("test gate").take();
    #[cfg(test)]
    if let Some(gate) = gate {
        gate.wait().await;
    }
    #[cfg(test)]
    let fault = service.report_fault.load(Ordering::Relaxed);
    #[cfg(not(test))]
    let fault = 0;
    let published = crate::report_artifacts::publish(
        service.projects.database.root().to_owned(),
        id.into(),
        content,
        fault,
    )
    .await?;
    let id = id.to_owned();
    let owner = run.owner.clone();
    let project = run.project.clone();
    let snapshot = run.snapshot();
    let now = timestamp();
    let outcome = serde_json::to_value(report_outcome)
        .expect("outcome")
        .as_str()
        .expect("outcome string")
        .to_owned();
    service.projects.database.transaction(move |tx| {
            tx.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'report',?5,?6,?7,?8,?9)",params![format!("report-{id}"),owner,project,id,published.relative,started_at,ended_at,published.size,published.checksum]).map_err(io_error)?;
            #[cfg(test)]
            if fault==3 {return Err(io_error("injected report index transaction interruption"));}
            tx.execute("UPDATE runs SET lifecycle='finished',outcome=?1,endpoints_released=1,health_json=?2,checkpoint_json=?3,updated_at=?4 WHERE user_id=?5 AND id=?6",params![outcome,json!(health).to_string(),snapshot.to_string(),now,owner,id]).map_err(io_error)?;
            if !host_shutdown || report_outcome!=RunOutcome::Interrupted {
                tx.execute("UPDATE project_intents SET desired_state='stopped' WHERE user_id=?1 AND project_id=?2 AND accepted_run_id=?3",params![owner,project,id]).map_err(io_error)?;
            }
            Ok(())
        }).await
}

impl ActiveRun {
    fn summarize(&self) -> Value {
        let (traffic, lifecycle, terminals) = self.observation.live_terminal_counts();
        json!({
            "batch": self.execution.control().snapshot(),
            "metrics": {"total": {"traffic": traffic}, "lifecycle": lifecycle},
            "terminalSummary": terminals,
            "scenarioSummary": {"failedSteps": self.observation.failed_steps()},
        })
    }
    fn traffic(&self, snapshot: &Value) -> BTreeMap<String, Value> {
        let mut counts = self.observation.traffic();
        counts.insert(
            "".into(),
            snapshot
                .pointer("/metrics/total/traffic")
                .cloned()
                .unwrap_or_else(|| json!({})),
        );
        counts
    }
    fn snapshot(&self) -> Value {
        let mut snapshot = self
            .observation
            .snapshot(self.execution.control().snapshot(), false);
        snapshot["observation"] = json!(
            self.recent
                .lock()
                .expect("recent events")
                .status(self.drops.load(Ordering::Relaxed))
        );
        snapshot["packetPersistence"] = json!(self.journal.health());
        snapshot
    }
    fn monitor_snapshot(&self) -> Value {
        let mut snapshot = self
            .monitor_cache
            .lock()
            .expect("monitor summary")
            .summary
            .clone();
        if !snapshot.is_object() {
            snapshot = json!({});
        }
        snapshot["batch"] = json!(self.execution.control().snapshot());
        snapshot["observation"] = json!(
            self.recent
                .lock()
                .expect("recent events")
                .status(self.drops.load(Ordering::Relaxed))
        );
        snapshot["packetPersistence"] = json!(self.journal.health());
        snapshot
    }
    fn has_failure(snapshot: &Value) -> bool {
        if ["/terminalSummary/failed", "/scenarioSummary/failedSteps"]
            .iter()
            .any(|path| snapshot.pointer(path).and_then(Value::as_u64).unwrap_or(0) > 0)
        {
            return true;
        }
        snapshot
            .pointer("/batch/terminalCounts/failed")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            > 0
            || snapshot
                .get("terminals")
                .and_then(Value::as_array)
                .is_some_and(|states| {
                    states
                        .iter()
                        .any(|s| s.get("state").and_then(Value::as_str) == Some("failed"))
                })
            || snapshot
                .get("scenarios")
                .and_then(Value::as_object)
                .is_some_and(|scenes| {
                    scenes
                        .values()
                        .any(|s| s.get("failedSteps").and_then(Value::as_u64).unwrap_or(0) > 0)
                })
    }
    fn health(&self, snapshot: &Value, database: &crate::DatabaseHealth) -> RunHealth {
        let mut reasons = BTreeSet::new();
        for (field, reason) in [("failed", "failed"), ("reconnecting", "waitingReconnect")] {
            if snapshot
                .get("terminalSummary")
                .and_then(|summary| summary.get(field))
                .and_then(Value::as_u64)
                .unwrap_or(0)
                > 0
            {
                reasons.insert(reason.to_owned());
            }
        }
        if let Some(terminals) = snapshot.get("terminals").and_then(Value::as_array) {
            for terminal in terminals {
                if let Some(state) = terminal.get("state").and_then(Value::as_str)
                    && matches!(state, "failed" | "waitingReconnect")
                {
                    reasons.insert(state.to_owned());
                }
            }
        }
        if Self::has_failure(snapshot) {
            reasons.insert("scenario failure".into());
        }
        if snapshot
            .pointer("/metrics/total/traffic/timedOutOperations")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            > 0
        {
            reasons.insert("request timeout".into());
        }
        let persistence = self.journal.health();
        let dropped = self
            .drops
            .load(Ordering::Relaxed)
            .saturating_add(persistence.dropped_events);
        if dropped > 0 {
            reasons.insert("observation queue overflow".into());
        }
        if database.last_error.is_some() {
            reasons.insert("workspace persistence failure".into());
        }
        if persistence.last_error.is_some() {
            reasons.insert("packet persistence failure".into());
        }
        if let Some(error) = self
            .persistence_error
            .lock()
            .expect("persistence health")
            .as_ref()
        {
            reasons.insert(format!("persistence: {error}"));
        }
        let recent = self.recent.lock().expect("recent events");
        RunHealth {
            state: if reasons.is_empty() {
                HealthState::Healthy
            } else {
                HealthState::Degraded
            },
            reasons: reasons.into_iter().take(16).collect(),
            last_sent_at: recent.sent.clone(),
            last_received_at: recent.received.clone(),
            last_persisted_at: persistence.last_persisted_at,
            dropped_observations: dropped,
        }
    }
}
fn compact_monitor_snapshot(snapshot: &Value) -> Value {
    let mut summary = crate::TerminalSummary::default();
    if let Some(terminals) = snapshot.get("terminals").and_then(Value::as_array) {
        for terminal in terminals {
            summary.total += 1;
            match terminal.get("state").and_then(Value::as_str) {
                Some("online") => summary.online += 1,
                Some("waitingReconnect" | "reconnecting") => summary.reconnecting += 1,
                Some("failed") => summary.failed += 1,
                _ => summary.other += 1,
            }
        }
    }
    let failed_steps: u64 = snapshot
        .get("scenarios")
        .and_then(Value::as_object)
        .map(|scenarios| {
            scenarios
                .values()
                .filter_map(|scene| scene.get("failedSteps").and_then(Value::as_u64))
                .sum()
        })
        .unwrap_or(0);
    json!({"batch":snapshot.get("batch"),"metrics":snapshot.get("metrics"),
        "terminalSummary":summary,"scenarioSummary":{"failedSteps":failed_steps},
        "observation":snapshot.get("observation"),"packetPersistence":snapshot.get("packetPersistence")})
}
fn validate_ids<'a>(request_id: &str, ids: impl Iterator<Item = &'a str>) -> Result<()> {
    if request_id.is_empty() || request_id.len() > 128 {
        return Err(invalid("requestId requires 1..128 bytes", "requestId"));
    }
    let mut unique = BTreeSet::new();
    for id in ids {
        if id.is_empty() || id.len() > 128 || !unique.insert(id) {
            return Err(invalid(
                "project IDs must be nonempty and unique",
                "projects",
            ));
        }
    }
    if unique.is_empty() || unique.len() > 100 {
        return Err(invalid("select 1..100 projects", "projects"));
    }
    Ok(())
}
fn page_limit(limit: u32) -> Result<()> {
    if !(1..=100).contains(&limit) {
        return Err(invalid("page limit must be 1..100", "limit"));
    }
    Ok(())
}
fn conflict(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Conflict, message).with_code("control.conflict")
}
fn occupied(reservation: &(String, String)) -> SimulatorError {
    conflict(&format!(
        "requested phone {} is occupied at {}; choose another range or stop its run",
        reservation.1, reservation.0
    ))
    .at("projects")
    .with_code("project.phoneOccupied")
    .with_param("phone", &reservation.1)
    .with_param("target", &reservation.0)
}
fn internal_overlap(
    reservation: &(String, String),
    previous: &str,
    current: &str,
) -> SimulatorError {
    conflict(&format!(
        "selected projects {previous} and {current} both allocate phone {} at {}",
        reservation.1, reservation.0
    ))
    .at("projects")
    .with_code("project.phoneOverlap")
    .with_param("phone", &reservation.1)
    .with_param("target", &reservation.0)
    .with_param("previous", previous)
    .with_param("current", current)
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn plan_reservations(prepared: &PreparedRun) -> BTreeSet<(String, String)> {
    prepared
        .plan
        .groups
        .iter()
        .flat_map(|g| {
            g.phones().map(|phone| {
                let canonical = phone.as_str().trim_start_matches('0');
                (
                    g.server.as_ref().expect("prepared target").target(),
                    if canonical.is_empty() {
                        "0".into()
                    } else {
                        canonical.into()
                    },
                )
            })
        })
        .collect()
}
fn save_control(
    c: &Connection,
    owner: &str,
    operation: &str,
    input: Value,
    group: &RunGroupSummary,
    frozen: &Value,
) -> Result<()> {
    let accepted = AcceptedControl {
        input,
        group: group.clone(),
    };
    let digest =
        digest(&serde_json::to_vec(&(operation, &accepted.input, frozen)).map_err(io_error)?);
    c.execute(
        "INSERT INTO control_requests VALUES (?1,?2,?3,?4,?5,?6)",
        params![
            owner,
            group.request_id,
            operation,
            digest,
            serde_json::to_string(&accepted).map_err(io_error)?,
            group.created_at
        ],
    )
    .map_err(io_error)?;
    Ok(())
}
fn save_group(c: &Connection, owner: &str, group: &RunGroupSummary) -> Result<()> {
    c.execute(
        "INSERT INTO run_groups VALUES (?1,?2,?3,?4)",
        params![group.id, owner, group.request_id, group.created_at],
    )
    .map_err(io_error)?;
    for member in &group.members {
        c.execute(
            "INSERT INTO run_group_members VALUES (?1,?2,?3,?4,?5)",
            params![
                owner,
                group.id,
                member.project_id,
                member.run_id,
                member.error.as_ref().map(|e| json!(e).to_string())
            ],
        )
        .map_err(io_error)?;
    }
    Ok(())
}
fn group_on(c: &Connection, owner: &str, id: &str) -> Result<RunGroupSummary> {
    let (request_id, created_at) = c
        .query_row(
            "SELECT request_id,created_at FROM run_groups WHERE user_id=?1 AND id=?2",
            params![owner, id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(io_error)?
        .ok_or_else(not_found)?;
    let mut statement=c.prepare("SELECT project_id,run_id,error_json FROM run_group_members WHERE user_id=?1 AND group_id=?2 ORDER BY project_id").map_err(io_error)?;
    let rows = statement
        .query_map(params![owner, id], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, Option<String>>(1)?,
                r.get::<_, Option<String>>(2)?,
            ))
        })
        .map_err(io_error)?;
    let mut members = Vec::new();
    for row in rows {
        let (project_id, run_id, error) = row.map_err(io_error)?;
        members.push(RunGroupMember {
            project_id,
            run_id,
            error: error
                .map(|s| serde_json::from_str(&s).map_err(io_error))
                .transpose()?,
        });
    }
    Ok(RunGroupSummary {
        id: id.into(),
        request_id,
        created_at,
        members,
    })
}

#[expect(
    clippy::too_many_arguments,
    reason = "single SQL acceptance boundary used by manual and recovery controls"
)]
fn persist_accepted_run(
    c: &Connection,
    owner: &str,
    selected: &ProjectSelection,
    id: &str,
    config: &ProjectConfig,
    deadline: Option<&str>,
    group: &RunGroupSummary,
    parent: Option<&str>,
) -> Result<()> {
    c.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at,deadline_at,resumed_from_run_id) VALUES (?1,?2,?3,?4,?5,'accepted',?6,?7,?8,?8,?9,?10)",params![id,owner,selected.project_id,selected.revision,group.request_id,serde_json::to_string(&RunHealth::default()).map_err(io_error)?,serde_json::to_string(config).map_err(io_error)?,group.created_at,deadline,parent]).map_err(io_error)?;
    c.execute("UPDATE project_intents SET desired_state='running',accepted_run_id=?1,control_generation=control_generation+1,recovery_result_json=NULL WHERE user_id=?2 AND project_id=?3",params![id,owner,selected.project_id]).map_err(io_error)?;
    Ok(())
}

#[path = "project_recovery.rs"]
mod recovery;

#[cfg(test)]
#[path = "project_runs_tests.rs"]
mod tests;
