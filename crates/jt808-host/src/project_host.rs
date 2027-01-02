//! The single authenticated operation surface shared by HTTP and native IPC.
use crate::storage::io_error;
use crate::*;
use jt808_protocol::{HexBytes, MessageBody, ProtocolVersion, Result};
use jt808_testkit::CodecMessage;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};

pub enum LegacyClaimMode {
    Local,
    Web { former_password: Option<String> },
}
pub struct ProjectHostOptions {
    pub limits: HostLimits,
    pub accounts: AccountOptions,
    pub execution_location: String,
    pub legacy_claim: LegacyClaimMode,
    pub events: ProjectEventOptions,
    pub timing_diagnostics_enabled: bool,
}
impl Default for ProjectHostOptions {
    fn default() -> Self {
        Self {
            limits: Default::default(),
            accounts: Default::default(),
            execution_location: "native-host".into(),
            legacy_claim: LegacyClaimMode::Local,
            events: Default::default(),
            timing_diagnostics_enabled: false,
        }
    }
}
#[derive(Clone)]
pub struct ProjectHost {
    database: WorkspaceDatabase,
    accounts: AccountService,
    projects: ProjectService,
    runs: ProjectRunService,
    migration: LegacyMigrationService,
    capabilities: String,
    events: crate::project_events::ProjectEvents,
    closing: Arc<AtomicBool>,
    closed: Arc<tokio::sync::OnceCell<Result<()>>>,
    activity_slot: Arc<tokio::sync::Semaphore>,
    probe_slots: Arc<tokio::sync::Semaphore>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(
    tag = "operation",
    content = "input",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum ProjectCall {
    LabLibrary(LabLibrary),
    LabInspect {
        format: crate::lab::Format,
        version: ProtocolVersion,
        text: String,
        #[serde(default)]
        physical: bool,
        group: Option<usize>,
    },
    LabCheck {
        rows: Vec<crate::lab::Source>,
    },
    LabDiagnose(crate::lab::Source),
    LabPreviewBits {
        source: crate::lab::Source,
        path: String,
        raw_hex: String,
        recalculate: bool,
    },
    ServerProbe {
        host: String,
        port: u16,
        transport: jt808_scenario::Transport,
    },
    SharedResourceList {
        kind: Option<SharedResourceKind>,
        offset: u32,
        limit: u32,
    },
    SharedResourceGet {
        resource_id: String,
        revision: Option<u32>,
    },
    SharedResourceCreate {
        name: String,
        description: String,
        data: SharedResourceData,
    },
    SharedResourceSave {
        resource_id: String,
        expected_revision: u32,
        name: String,
        description: String,
        data: SharedResourceData,
    },
    SharedResourceDelete {
        resource_id: String,
        expected_revision: u32,
    },
    SharedResourceUsage {
        resource_id: String,
        offset: u32,
        limit: u32,
    },
    SharedResourceApply {
        resource_id: String,
        revision: u32,
        target: ResourceTarget,
        #[serde(default)]
        inherited: bool,
        config: ProjectConfig,
    },
    SharedResourceUpdatesPreview {
        resource_id: String,
        revision: u32,
        projects: Vec<ProjectSelection>,
    },
    SharedResourceUpdatesApply {
        resource_id: String,
        revision: u32,
        projects: Vec<ProjectSelection>,
    },
    Capabilities {},
    Snapshot {},
    Dashboard {},
    DashboardActivity {
        from: String,
        until: String,
    },
    CodecEncode {
        message: CodecMessage,
    },
    CodecDecode {
        hex: HexBytes,
        version: Option<ProtocolVersion>,
    },
    ProjectList {
        offset: u32,
        limit: u32,
        #[serde(default)]
        sort: ProjectSort,
    },
    ProjectGet {
        project_id: String,
        revision: Option<u32>,
    },
    ProjectMove {
        project_id: String,
        target_project_id: String,
        placement: ProjectPlacement,
        from_sort: ProjectSort,
    },
    ProjectCreate {
        name: String,
        description: String,
        config: ProjectConfig,
    },
    ProjectSave {
        project_id: String,
        expected_revision: u32,
        name: String,
        description: String,
        config: ProjectConfig,
    },
    ProjectCopy {
        project_id: String,
        name: String,
    },
    ProjectDelete {
        project_id: String,
    },
    ProjectAutoRun {
        project_id: String,
        enabled: bool,
    },
    ProjectIntent {
        project_id: String,
    },
    ProjectRetention {
        project_id: String,
    },
    ProjectImport(ProjectImportRequest),
    ProjectExport {
        project_id: String,
    },
    ProfileExport {
        project_id: String,
    },
    ProjectResource {
        project_id: String,
        revision: Option<u32>,
        name: String,
    },
    ProjectsPreview {
        projects: Vec<ProjectSelection>,
    },
    ProjectsStart(StartProjectsRequest),
    ProjectsStop(StopProjectsRequest),
    RunGet {
        run_id: String,
    },
    RunFrozen {
        run_id: String,
    },
    RunHistory {
        project_id: String,
        offset: u32,
        limit: u32,
    },
    RunGroup {
        group_id: String,
    },
    RequestResult {
        request_id: String,
    },
    RunMonitor {
        run_id: String,
        #[serde(default)]
        summary_only: bool,
    },
    RunTerminals {
        run_id: String,
        #[serde(default)]
        query: crate::TerminalQuery,
    },
    RunEvents {
        run_id: String,
        terminal_id: Option<String>,
        offset: u32,
        limit: u32,
    },
    RunEvent {
        run_id: String,
        event_id: String,
    },
    RunReport {
        run_id: String,
    },
    RunPackets {
        run_id: String,
        query: PacketQuery,
    },
    RunPacket {
        run_id: String,
        event_id: String,
    },
    RunAnomalies {
        run_id: String,
        query: PacketQuery,
    },
    RunAnomaly {
        run_id: String,
        anomaly_id: String,
    },
    RunMetrics {
        run_id: String,
        query: PacketQuery,
    },
    RunScenario {
        run_id: String,
        terminal_id: String,
        offset: u32,
        limit: u32,
    },
    RunSend {
        run_id: String,
        terminal_id: String,
        body: Option<MessageBody>,
        raw_hex: Option<HexBytes>,
    },
    RunInteract {
        run_id: String,
        terminal_id: String,
        body: Option<MessageBody>,
        raw_hex: Option<HexBytes>,
    },
    RunAdvance {
        run_id: String,
        terminal_id: String,
        expected_path: String,
    },
    LegacyClaim {
        former_password: Option<String>,
    },
    LegacyReceipt {},
    LegacyResource {
        source_id: String,
    },
    LegacyTask {
        run_id: String,
    },
    LegacyReport {
        run_id: String,
    },
    LegacyRetry(StartRequest),
}
impl ProjectHost {
    pub async fn open(root: impl AsRef<Path>, options: ProjectHostOptions) -> Result<Self> {
        let database = WorkspaceDatabase::open(root, Default::default()).await?;
        let initialized = async {
            let accounts = AccountService::new(database.clone(), options.accounts).await?;
            let migration = match options.legacy_claim {
                LegacyClaimMode::Local => LegacyMigrationService::local(&accounts).await?,
                LegacyClaimMode::Web {
                    former_password: Some(password),
                } => LegacyMigrationService::web(&accounts, &password).await?,
                LegacyClaimMode::Web {
                    former_password: None,
                } => LegacyMigrationService::unavailable(&accounts).await?,
            };
            let capabilities = options.execution_location.clone();
            let projects = ProjectService::new(&accounts, crate::PROJECT_CONFIGURATION_LIMIT);
            let events =
                crate::project_events::ProjectEvents::new(database.clone(), options.events)?;
            let runs = ProjectRunService::open_at(
                projects.clone(),
                options.limits,
                options.execution_location,
                options.timing_diagnostics_enabled,
            )
            .await?;
            Ok::<_, jt808_protocol::SimulatorError>((
                accounts,
                projects,
                runs,
                migration,
                capabilities,
                events,
            ))
        }
        .await;
        let (accounts, projects, runs, migration, capabilities, events) = match initialized {
            Ok(value) => value,
            Err(error) => {
                let _ = database.shutdown().await;
                return Err(error);
            }
        };
        Ok(Self {
            database,
            accounts,
            projects,
            runs,
            migration,
            capabilities,
            events,
            closing: Arc::new(AtomicBool::new(false)),
            closed: Arc::new(tokio::sync::OnceCell::new()),
            activity_slot: Arc::new(tokio::sync::Semaphore::new(1)),
            probe_slots: Arc::new(tokio::sync::Semaphore::new(8)),
        })
    }
    pub fn accounts(&self) -> &AccountService {
        &self.accounts
    }
    pub fn projects(&self) -> &ProjectService {
        &self.projects
    }
    pub fn runs(&self) -> &ProjectRunService {
        &self.runs
    }
    pub async fn initialization(&self) -> Result<Value> {
        Ok(
            json!({"registrationOpen":self.accounts.registration_open(),"legacy":self.migration.initialization().await?}),
        )
    }
    pub async fn call(&self, user: &AuthenticatedUser, request: ProjectCall) -> Result<Value> {
        // Activity validates the same session in its own read-only transaction;
        // even its authentication read must not queue behind protocol writes.
        if !matches!(&request, ProjectCall::DashboardActivity { .. }) {
            self.accounts.validate(user).await?;
        }
        let modifies = matches!(
            &request,
            ProjectCall::ProjectCreate { .. }
                | ProjectCall::SharedResourceCreate { .. }
                | ProjectCall::SharedResourceSave { .. }
                | ProjectCall::SharedResourceDelete { .. }
                | ProjectCall::SharedResourceUpdatesApply { .. }
                | ProjectCall::ProjectSave { .. }
                | ProjectCall::ProjectMove { .. }
                | ProjectCall::ProjectCopy { .. }
                | ProjectCall::ProjectDelete { .. }
                | ProjectCall::ProjectAutoRun { .. }
                | ProjectCall::ProjectImport(_)
                | ProjectCall::ProjectsStart(_)
                | ProjectCall::ProjectsStop(_)
                | ProjectCall::LegacyClaim { .. }
        );
        let result = match request {
            ProjectCall::LabInspect {
                format,
                version,
                text,
                physical,
                group,
            } => {
                crate::lab::inspect(
                    crate::lab::Source {
                        format,
                        version,
                        text,
                    },
                    physical,
                    group,
                )
                .await
            }
            ProjectCall::LabCheck { rows } => crate::lab::check(rows).await,
            ProjectCall::LabDiagnose(source) => crate::lab::diagnose(source).await,
            ProjectCall::LabPreviewBits {
                source,
                path,
                raw_hex,
                recalculate,
            } => crate::lab::preview(source, path, raw_hex, recalculate).await,
            ProjectCall::LabLibrary(op) => op.run(&self.database, user.id().to_owned()).await,
            ProjectCall::ServerProbe {
                host,
                port,
                transport,
            } => value(
                crate::server_probe::probe(
                    jt808_scenario::ServerAddress {
                        host,
                        port,
                        transport,
                    },
                    self.probe_slots.clone(),
                )
                .await?,
            ),
            ProjectCall::SharedResourceList {
                kind,
                offset,
                limit,
            } => value(
                self.projects
                    .shared_resource_list(user, kind, offset, limit)
                    .await?,
            ),
            ProjectCall::SharedResourceGet {
                resource_id,
                revision,
            } => value(
                self.projects
                    .shared_resource_get(user, resource_id, revision)
                    .await?,
            ),
            ProjectCall::SharedResourceCreate {
                name,
                description,
                data,
            } => value(
                self.projects
                    .shared_resource_create(user, name, description, data)
                    .await?,
            ),
            ProjectCall::SharedResourceSave {
                resource_id,
                expected_revision,
                name,
                description,
                data,
            } => value(
                self.projects
                    .shared_resource_save(
                        user,
                        resource_id,
                        expected_revision,
                        name,
                        description,
                        data,
                    )
                    .await?,
            ),
            ProjectCall::SharedResourceDelete {
                resource_id,
                expected_revision,
            } => {
                self.projects
                    .shared_resource_delete(user, resource_id, expected_revision)
                    .await?;
                Ok(Value::Null)
            }
            ProjectCall::SharedResourceUsage {
                resource_id,
                offset,
                limit,
            } => value(
                self.projects
                    .shared_resource_usage(user, resource_id, offset, limit)
                    .await?,
            ),
            ProjectCall::SharedResourceApply {
                resource_id,
                revision,
                target,
                inherited,
                config,
            } => value(
                self.projects
                    .shared_resource_apply(user, resource_id, revision, target, inherited, config)
                    .await?,
            ),
            ProjectCall::SharedResourceUpdatesPreview {
                resource_id,
                revision,
                projects,
            } => value(
                self.projects
                    .shared_resource_updates(user, resource_id, revision, projects, false)
                    .await?
                    .0,
            ),
            ProjectCall::SharedResourceUpdatesApply {
                resource_id,
                revision,
                projects,
            } => value(
                self.projects
                    .shared_resource_updates(user, resource_id, revision, projects, true)
                    .await?
                    .1,
            ),
            ProjectCall::Snapshot {} => value(self.snapshot(user).await?),
            ProjectCall::Dashboard {} => {
                value(crate::dashboard::collect(&self.database, &self.runs, user).await?)
            }
            ProjectCall::DashboardActivity { from, until } => value(
                crate::dashboard_activity::query(
                    &self.database,
                    user,
                    from,
                    until,
                    self.activity_slot.clone(),
                )
                .await?,
            ),
            ProjectCall::Capabilities {} => {
                stateless_call(HostCall::Capabilities {}, &self.capabilities).await
            }
            ProjectCall::CodecEncode { message } => value(inspect_encode(&message)?),
            ProjectCall::CodecDecode { hex, version } => value(inspect_decode(&hex, version)?),
            ProjectCall::ProjectList {
                offset,
                limit,
                sort,
            } => value(self.projects.list_sorted(user, offset, limit, sort).await?),
            ProjectCall::ProjectGet {
                project_id,
                revision,
            } => value(self.projects.get(user, project_id, revision).await?),
            ProjectCall::ProjectMove {
                project_id,
                target_project_id,
                placement,
                from_sort,
            } => {
                self.projects
                    .move_in_tree(user, project_id, target_project_id, placement, from_sort)
                    .await?;
                value(())
            }
            ProjectCall::ProjectCreate {
                name,
                description,
                config,
            } => value(
                self.projects
                    .create(user, name, description, config)
                    .await?,
            ),
            ProjectCall::ProjectSave {
                project_id,
                expected_revision,
                name,
                description,
                config,
            } => value(
                self.projects
                    .save(
                        user,
                        project_id,
                        expected_revision,
                        name,
                        description,
                        config,
                    )
                    .await?,
            ),
            ProjectCall::ProjectCopy { project_id, name } => {
                value(self.projects.copy(user, project_id, name).await?)
            }
            ProjectCall::ProjectDelete { project_id } => {
                self.projects.delete(user, project_id).await?;
                Ok(Value::Null)
            }
            ProjectCall::ProjectAutoRun {
                project_id,
                enabled,
            } => value(
                self.projects
                    .set_auto_run(user, project_id, enabled)
                    .await?,
            ),
            ProjectCall::ProjectIntent { project_id } => {
                value(self.projects.intent(user, project_id).await?)
            }
            ProjectCall::ProjectRetention { project_id } => {
                value(self.runs.retention(user, project_id).await?)
            }
            ProjectCall::ProjectImport(request) => value(
                self.projects
                    .import_document(user, request)
                    .await
                    .map_err(|error| {
                        if error.code.is_none()
                            && matches!(
                                error.category,
                                jt808_protocol::ErrorCategory::Configuration
                                    | jt808_protocol::ErrorCategory::InvalidField
                                    | jt808_protocol::ErrorCategory::UnsupportedFormat
                            )
                        {
                            error.with_code("import.invalid")
                        } else {
                            error
                        }
                    })?,
            ),
            ProjectCall::ProjectExport { project_id } => {
                value(self.projects.export_project(user, project_id).await?)
            }
            ProjectCall::ProfileExport { project_id } => {
                value(self.projects.export_profile(user, project_id).await?)
            }
            ProjectCall::ProjectResource {
                project_id,
                revision,
                name,
            } => {
                let project = self.projects.get(user, project_id, revision).await?;
                let content = project
                    .revision
                    .config
                    .resources
                    .get(&name)
                    .ok_or_else(crate::projects::not_found)?;
                Ok(json!({"name":name,"content":content,"origin":"server"}))
            }
            ProjectCall::ProjectsPreview { projects } => {
                value(self.runs.preview(user, projects).await?)
            }
            ProjectCall::ProjectsStart(request) => value(self.runs.start(user, request).await?),
            ProjectCall::ProjectsStop(request) => value(self.runs.stop(user, request).await?),
            ProjectCall::RunGet { run_id } => value(self.runs.get(user, run_id).await?),
            ProjectCall::RunFrozen { run_id } => value(self.runs.frozen(user, run_id).await?),
            ProjectCall::RunHistory {
                project_id,
                offset,
                limit,
            } => value(self.runs.history(user, project_id, offset, limit).await?),
            ProjectCall::RunGroup { group_id } => value(self.runs.group(user, group_id).await?),
            ProjectCall::RequestResult { request_id } => {
                value(self.runs.request_result(user, request_id).await?)
            }
            ProjectCall::RunMonitor {
                run_id,
                summary_only,
            } => value(if summary_only {
                self.runs.monitor_summary(user, run_id).await?
            } else {
                self.runs.monitor(user, run_id).await?
            }),
            ProjectCall::RunTerminals { run_id, query } => {
                value(self.runs.terminals(user, run_id, query).await?)
            }
            ProjectCall::RunEvents {
                run_id,
                terminal_id,
                offset,
                limit,
            } => value(
                self.runs
                    .events(user, run_id, terminal_id, offset, limit)
                    .await?,
            ),
            ProjectCall::RunEvent { run_id, event_id } => {
                value(self.runs.event(user, run_id, event_id).await?)
            }
            ProjectCall::RunReport { run_id } => self.runs.report(user, run_id).await,
            ProjectCall::RunPackets { run_id, query } => {
                value(self.runs.packets(user, run_id, query).await?)
            }
            ProjectCall::RunPacket { run_id, event_id } => {
                value(self.runs.packet(user, run_id, event_id).await?)
            }
            ProjectCall::RunAnomalies { run_id, query } => {
                value(self.runs.anomalies(user, run_id, query).await?)
            }
            ProjectCall::RunAnomaly { run_id, anomaly_id } => {
                value(self.runs.anomaly(user, run_id, anomaly_id).await?)
            }
            ProjectCall::RunMetrics { run_id, query } => {
                value(self.runs.metrics(user, run_id, query).await?)
            }
            ProjectCall::RunScenario {
                run_id,
                terminal_id,
                offset,
                limit,
            } => {
                self.runs
                    .scenario_page(user, run_id, terminal_id, offset, limit)
                    .await
            }
            ProjectCall::RunSend {
                run_id,
                terminal_id,
                body,
                raw_hex,
            } => {
                self.runs
                    .send(user, run_id, terminal_id, body, raw_hex)
                    .await
            }
            ProjectCall::RunInteract {
                run_id,
                terminal_id,
                body,
                raw_hex,
            } => {
                self.runs
                    .interact(user, run_id, terminal_id, body, raw_hex)
                    .await
            }
            ProjectCall::RunAdvance {
                run_id,
                terminal_id,
                expected_path,
            } => {
                self.runs
                    .advance(user, run_id, terminal_id, expected_path)
                    .await?;
                Ok(Value::Null)
            }
            ProjectCall::LegacyClaim { former_password } => {
                value(self.migration.claim(user, former_password).await?)
            }
            ProjectCall::LegacyReceipt {} => value(self.migration.receipt(user).await?),
            ProjectCall::LegacyResource { source_id } => {
                value(self.migration.resource(user, source_id).await?)
            }
            ProjectCall::LegacyTask { run_id } => value(self.migration.task(user, run_id).await?),
            ProjectCall::LegacyReport { run_id } => {
                self.migration.original_report(user, run_id).await
            }
            ProjectCall::LegacyRetry(request) => value(self.migration.retry(user, request).await?),
        };
        if result.is_ok() && modifies {
            self.events.notify(user.id());
        }
        result
    }
    pub async fn snapshot(&self, user: &AuthenticatedUser) -> Result<UserWorkspaceSnapshot> {
        self.events.snapshot(user).await
    }
    pub async fn subscribe(&self, user: &AuthenticatedUser) -> Result<ProjectSubscription> {
        self.events.subscribe(user).await
    }
    pub async fn events_since(
        &self,
        user: &AuthenticatedUser,
        subscription: &ProjectSubscription,
        cursor: &str,
    ) -> Result<Vec<ProjectEvent>> {
        self.events.since(user, subscription, cursor).await
    }
    pub async fn shutdown(&self) -> Result<()> {
        self.closed
            .get_or_init(|| async {
                self.closing.store(true, Ordering::Release);
                let result = self.runs.shutdown().await;
                self.database.shutdown().await?;
                result
            })
            .await
            .clone()
    }
    pub fn is_shutting_down(&self) -> bool {
        self.closing.load(Ordering::Acquire)
    }
}
fn value(input: impl Serialize) -> Result<Value> {
    serde_json::to_value(input).map_err(io_error)
}

#[cfg(test)]
#[path = "project_host_tests.rs"]
mod tests;
