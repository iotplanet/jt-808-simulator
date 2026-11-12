//! Read-only legacy inventory, explicit ownership, and atomic publication.
//! Transport code chooses the claim policy at host construction, never from a
//! request field. No migration operation can create a network endpoint.
use crate::{
    AccountService, AuthenticatedUser, ProjectConfig, ProjectExecutionPolicy, ProjectFailurePolicy,
    ProjectSelection, ReconnectPolicy, RecoveryEntry, RunDurationPolicy, RunGroupMember,
    RunGroupSummary, RunHealth, StartProjectsRequest, StartRequest, TaskState, TaskSummary,
    WorkspaceDatabase,
    projects::{create_on, not_found},
    storage::{invalid, io_error, timestamp},
};
use jt808_protocol::{ErrorCategory, FormatVersion, Result, SimulatorError, read_document};
use jt808_scenario::{Profile, RunReport, Scenario};
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
};
use subtle::ConstantTimeEq;

const WORKSPACE: &str = "json-workspace-v1";
const MAX_FILE: u64 = 128 * 1024 * 1024;
const MAX_TOTAL: u64 = 1024 * 1024 * 1024;
const MAX_FILES: usize = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LegacySourceMapping {
    pub source_id: String,
    pub relative_path: String,
    pub checksum: String,
    pub size_bytes: u64,
    pub project_id: Option<String>,
    pub run_id: Option<String>,
    pub request_id: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LegacyMigrationReceipt {
    pub source_checksum: String,
    pub files: Vec<LegacySourceMapping>,
    pub projects: u32,
    pub runs: u32,
    pub completed_at: Option<String>,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum LegacyInitializationState {
    Empty,
    ClaimRequired,
    InProgress,
    Complete,
}

#[derive(Clone)]
pub struct LegacyMigrationService {
    db: WorkspaceDatabase,
    policy: ClaimPolicy,
    serial: Arc<tokio::sync::Mutex<()>>,
    #[cfg(test)]
    fault: Arc<std::sync::atomic::AtomicU8>,
}
#[derive(Clone)]
enum ClaimPolicy {
    Local,
    Web([u8; 32]),
    Unavailable,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SavedTask {
    format_version: FormatVersion,
    summary: TaskSummary,
    input: StartRequest,
    frozen_scenarios: BTreeMap<String, Scenario>,
    report: Option<Value>,
    last_saved_at: String,
}
struct Projection {
    project: String,
    name: String,
    config: ProjectConfig,
    task: Option<SavedTask>,
    report: Option<crate::report_artifacts::PublishedReport>,
}

impl LegacyMigrationService {
    /// Web with no former deployment credential can use local maintenance to
    /// claim, while ordinary new accounts remain usable in empty workspaces.
    pub async fn unavailable(accounts: &AccountService) -> Result<Self> {
        Self::open(accounts.database(), ClaimPolicy::Unavailable).await
    }
    /// Only native initialization and local maintenance may use this policy.
    pub async fn local(accounts: &AccountService) -> Result<Self> {
        Self::open(accounts.database(), ClaimPolicy::Local).await
    }
    /// The deployment's former password is supplied by trusted host config.
    /// It is retained only as a digest in memory, never in migration records.
    pub async fn web(accounts: &AccountService, old_deployment_password: &str) -> Result<Self> {
        if old_deployment_password.is_empty() {
            return Err(invalid(
                "legacy deployment credential is required",
                "migration",
            ));
        }
        Self::open(
            accounts.database(),
            ClaimPolicy::Web(Sha256::digest(old_deployment_password.as_bytes()).into()),
        )
        .await
    }
    async fn open(db: WorkspaceDatabase, policy: ClaimPolicy) -> Result<Self> {
        let existing = db
            .call(|c| {
                c.query_row(
                    "SELECT stage FROM legacy_migrations WHERE source_id=?1",
                    [WORKSPACE],
                    |r| r.get::<_, String>(0),
                )
                .optional()
                .map_err(io_error)
            })
            .await?;
        if existing.as_deref() != Some("complete") {
            let root = db.root().to_owned();
            let manifest = tokio::task::spawn_blocking(move || inventory(&root))
                .await
                .map_err(io_error)??;
            if !manifest.files.is_empty() || existing.is_some() {
                db.transaction(move |tx| {
                    let prior:Option<String> = tx.query_row("SELECT source_checksum FROM legacy_migrations WHERE source_id=?1", [WORKSPACE], |r|r.get(0)).optional().map_err(io_error)?;
                    if prior.as_ref().is_some_and(|v| v != &manifest.source_checksum) {
                        return Err(conflict("legacy sources changed during migration; restore the recorded source snapshot before retrying"));
                    }
                    if prior.is_none() {
                        tx.execute("INSERT INTO legacy_migrations VALUES (?1,?2,'inventoried',NULL,?3)",params![WORKSPACE,manifest.source_checksum,json!(manifest).to_string()]).map_err(io_error)?;
                    }
                    Ok(())
                }).await?;
            }
        }
        Ok(Self {
            db,
            policy,
            serial: Arc::new(tokio::sync::Mutex::new(())),
            #[cfg(test)]
            fault: Arc::new(std::sync::atomic::AtomicU8::new(0)),
        })
    }
    /// Deliberately contains no names, counts, paths or former task IDs.
    pub async fn initialization(&self) -> Result<LegacyInitializationState> {
        self.db
            .call(|c| {
                let stage: Option<String> = c
                    .query_row(
                        "SELECT stage FROM legacy_migrations WHERE source_id=?1",
                        [WORKSPACE],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(io_error)?;
                Ok(match stage.as_deref() {
                    None => LegacyInitializationState::Empty,
                    Some("inventoried") => LegacyInitializationState::ClaimRequired,
                    Some("complete") => LegacyInitializationState::Complete,
                    _ => LegacyInitializationState::InProgress,
                })
            })
            .await
    }
    pub async fn claim(
        &self,
        user: &AuthenticatedUser,
        old_credential: Option<String>,
    ) -> Result<LegacyMigrationReceipt> {
        if matches!(self.policy, ClaimPolicy::Unavailable) {
            return Err(invalid(
                "legacy deployment credential is not configured; use local claim-legacy maintenance",
                "migration",
            ));
        }
        if let ClaimPolicy::Web(expected) = &self.policy {
            let supplied = old_credential.as_deref().unwrap_or("");
            if supplied.len() > 4096 {
                return Err(SimulatorError::new(
                    ErrorCategory::Authentication,
                    "invalid legacy deployment credential",
                ));
            }
            let supplied_digest: [u8; 32] = Sha256::digest(supplied.as_bytes()).into();
            if !bool::from(expected.ct_eq(&supplied_digest)) {
                return Err(SimulatorError::new(
                    ErrorCategory::Authentication,
                    "invalid legacy deployment credential",
                ));
            }
        }
        let _serial = self.serial.lock().await;
        let owner = user.clone();
        let (complete,manifest)=self.db.transaction(move |tx| {
            owner.validate_on(tx)?;
            let (stage,claimed,text):(String,Option<String>,String)=tx.query_row("SELECT stage,user_id,mapping_json FROM legacy_migrations WHERE source_id=?1",[WORKSPACE],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?))).optional().map_err(io_error)?.ok_or_else(not_found)?;
            if claimed.as_deref().is_some_and(|id|id!=owner.id()) {return Err(conflict("legacy workspace is already claimed"));}
            if claimed.is_none() {tx.execute("UPDATE legacy_migrations SET user_id=?1,stage='claimed' WHERE source_id=?2",params![owner.id(),WORKSPACE]).map_err(io_error)?;}
            Ok((stage=="complete",serde_json::from_str::<LegacyMigrationReceipt>(&text).map_err(io_error)?))
        }).await?;
        if complete {
            return Ok(manifest);
        }
        self.interrupt(1)?;
        // Each checked source is durable before any project/history is visible.
        for source in &manifest.files {
            let root = self.db.root().to_owned();
            let selected = source.clone();
            let bytes = tokio::task::spawn_blocking(move || read_source(&root, &selected))
                .await
                .map_err(io_error)??;
            let selected = source.clone();
            self.db.transaction(move |tx| {
                tx.execute("INSERT INTO legacy_sources VALUES (?1,?2,?3,?4) ON CONFLICT(source_id) DO NOTHING",params![selected.source_id,selected.relative_path,selected.checksum,bytes]).map_err(io_error)?; Ok(())
            }).await?;
            self.interrupt(2)?;
        }
        self.stage("staged").await?;
        let mut projections = Vec::new();
        let mut receipt = manifest.clone();
        let mut requests = BTreeSet::new();
        let mut runs = BTreeSet::new();
        let mut resources = BTreeMap::new();
        for source in &manifest.files {
            if source.relative_path.starts_with("resources/") {
                resources.insert(
                    source
                        .relative_path
                        .trim_start_matches("resources/")
                        .to_owned(),
                    String::from_utf8(self.source_bytes(source).await?).map_err(io_error)?,
                );
            }
        }
        for source in &mut receipt.files {
            if source.relative_path.starts_with("tasks/") {
                let bytes = self.source_bytes(source).await?;
                let task: SavedTask = serde_json::from_slice(&bytes)
                    .map_err(|e| invalid(e.to_string(), &source.relative_path))?;
                let _version = task.format_version;
                if !valid_id(&task.summary.id)
                    || task.summary.request_id != task.input.request_id
                    || task.summary.kind != task.input.kind
                    || !runs.insert(task.summary.id.clone())
                    || !requests.insert(task.input.request_id.clone())
                {
                    return Err(invalid(
                        "legacy task identities are invalid or duplicate",
                        &source.relative_path,
                    ));
                }
                let run = task.summary.id.clone();
                let owner = user.id().to_owned();
                let request = task.input.request_id.clone();
                let collision=self.db.call(move |c| c.query_row("SELECT EXISTS(SELECT 1 FROM runs WHERE id=?1) OR EXISTS(SELECT 1 FROM control_requests WHERE user_id=?2 AND request_id=?3)",params![run,owner,request],|r|r.get::<_,bool>(0)).map_err(io_error)).await?;
                if collision {
                    return Err(conflict(
                        "legacy identity conflicts with an existing record; no history was published",
                    ));
                }
                source.project_id = Some(format!("legacy-{}", &source.source_id[..32]));
                source.run_id = Some(task.summary.id.clone());
                source.request_id = Some(task.input.request_id.clone());
                let config = task_config(&task, &resources)?;
                let report = report_value(&task)?;
                let published = match report {
                    Some(value) => Some(
                        crate::report_artifacts::publish(
                            self.db.root().to_owned(),
                            task.summary.id.clone(),
                            serde_json::to_vec(&value).map_err(io_error)?,
                            0,
                        )
                        .await?,
                    ),
                    None => None,
                };
                projections.push(Projection {
                    project: source.project_id.clone().unwrap(),
                    name: format!("迁移任务 {}", task.summary.id),
                    config,
                    task: Some(task),
                    report: published,
                });
            } else if source.relative_path.starts_with("resources/") {
                let name = source.relative_path.trim_start_matches("resources/");
                if let Ok(profile) = read_document::<Profile>(&resources[name]) {
                    source.project_id = Some(format!("legacy-{}", &source.source_id[..32]));
                    let scenes = scene_resources(name, &profile, &resources);
                    projections.push(Projection {
                        project: source.project_id.clone().unwrap(),
                        name: format!("迁移配置 {}", name.chars().take(65).collect::<String>()),
                        config: from_profile(profile, scenes),
                        task: None,
                        report: None,
                    });
                }
            }
        }
        self.stage("prepared").await?;
        self.interrupt(3)?;
        // Recheck original bytes immediately before visibility changes.
        let root = self.db.root().to_owned();
        let expected = manifest.source_checksum.clone();
        tokio::task::spawn_blocking(move || {
            if inventory(&root)?.source_checksum != expected {
                return Err(conflict("legacy sources changed before publication"));
            }
            Ok(())
        })
        .await
        .map_err(io_error)??;
        receipt.projects = projections.len() as u32;
        receipt.runs = projections.iter().filter(|p| p.task.is_some()).count() as u32;
        receipt.completed_at = Some(timestamp());
        let final_receipt = receipt.clone();
        let owner = user.clone();
        #[cfg(test)]
        let fail_during_publication = self
            .fault
            .compare_exchange(
                5,
                0,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            )
            .is_ok();
        self.db.transaction(move |tx| {
            owner.validate_on(tx)?;
            let (stage,claimed):(String,String)=tx.query_row("SELECT stage,user_id FROM legacy_migrations WHERE source_id=?1",[WORKSPACE],|r|Ok((r.get(0)?,r.get(1)?))).map_err(io_error)?;
            if claimed!=owner.id() {return Err(not_found());}
            if stage=="complete" {return Err(conflict("migration was completed by another initializer; reload the receipt"));}
            for projection in projections {
                publish_on(tx,owner.id(),projection)?;
                #[cfg(test)]
                crate::process_crash_tests::pause("migrationTransaction");
                #[cfg(test)]
                if fail_during_publication {return Err(io_error("injected migration transaction interruption"));}
            }
            tx.execute("UPDATE legacy_migrations SET stage='complete',mapping_json=?1 WHERE source_id=?2",params![json!(final_receipt).to_string(),WORKSPACE]).map_err(io_error)?;
            Ok(())
        }).await?;
        self.interrupt(4)?;
        Ok(receipt)
    }
    async fn stage(&self, stage: &'static str) -> Result<()> {
        self.db.transaction(move |tx| {tx.execute("UPDATE legacy_migrations SET stage=?1 WHERE source_id=?2 AND stage!='complete'",params![stage,WORKSPACE]).map_err(io_error)?;Ok(())}).await
    }
    async fn source_bytes(&self, source: &LegacySourceMapping) -> Result<Vec<u8>> {
        let id = source.source_id.clone();
        let expected = source.checksum.clone();
        self.db
            .call(move |c| {
                let bytes: Vec<u8> = c
                    .query_row(
                        "SELECT content FROM legacy_sources WHERE source_id=?1",
                        [id],
                        |r| r.get(0),
                    )
                    .map_err(io_error)?;
                if digest(&bytes) != expected {
                    return Err(io_error("staged legacy source checksum mismatch"));
                }
                Ok(bytes)
            })
            .await
    }
    pub async fn receipt(&self, user: &AuthenticatedUser) -> Result<LegacyMigrationReceipt> {
        let user = user.clone();
        self.db.call(move |c| {user.validate_on(c)?;
            let text:String=c.query_row("SELECT mapping_json FROM legacy_migrations WHERE source_id=?1 AND user_id=?2 AND stage='complete'",params![WORKSPACE,user.id()],|r|r.get(0)).optional().map_err(io_error)?.ok_or_else(not_found)?;
            serde_json::from_str(&text).map_err(io_error)
        }).await
    }
    /// Owned source identifier only. This never resolves a caller's file path.
    pub async fn resource(&self, user: &AuthenticatedUser, source_id: String) -> Result<String> {
        let receipt = self.receipt(user).await?;
        let source = receipt
            .files
            .iter()
            .find(|s| s.source_id == source_id && s.relative_path.starts_with("resources/"))
            .ok_or_else(not_found)?;
        String::from_utf8(self.source_bytes(source).await?).map_err(io_error)
    }
    pub async fn task(&self, user: &AuthenticatedUser, run_id: String) -> Result<TaskSummary> {
        let user = user.clone();
        self.db
            .call(move |c| {
                user.validate_on(c)?;
                let text: String = c
                    .query_row(
                        "SELECT summary_json FROM legacy_requests WHERE user_id=?1 AND run_id=?2",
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
    /// Compatibility retry: compare the original input, return its original task.
    /// It deliberately bypasses all execution/start code.
    pub async fn retry(
        &self,
        user: &AuthenticatedUser,
        input: StartRequest,
    ) -> Result<TaskSummary> {
        let user = user.clone();
        self.db.call(move |c| {user.validate_on(c)?;
            let (original,summary):(String,String)=c.query_row("SELECT input_json,summary_json FROM legacy_requests WHERE user_id=?1 AND request_id=?2",params![user.id(),input.request_id],|r|Ok((r.get(0)?,r.get(1)?))).optional().map_err(io_error)?.ok_or_else(not_found)?;
            if serde_json::from_str::<StartRequest>(&original).map_err(io_error)?!=input {return Err(conflict("requestId was accepted with different legacy input"));}
            serde_json::from_str(&summary).map_err(io_error)
        }).await
    }
    /// Retain unusual/older report documents without pretending they satisfy the
    /// current public report schema. The normal run-report API is still strict.
    pub async fn original_report(&self, user: &AuthenticatedUser, run_id: String) -> Result<Value> {
        let receipt = self.receipt(user).await?;
        let source = receipt
            .files
            .iter()
            .find(|s| s.run_id.as_deref() == Some(&run_id))
            .ok_or_else(not_found)?;
        let task: SavedTask =
            serde_json::from_slice(&self.source_bytes(source).await?).map_err(io_error)?;
        task.report.ok_or_else(not_found)
    }
    fn interrupt(&self, phase: u8) -> Result<()> {
        #[cfg(test)]
        crate::process_crash_tests::pause(&format!("migration{phase}"));
        #[cfg(test)]
        if self
            .fault
            .compare_exchange(
                phase,
                0,
                std::sync::atomic::Ordering::AcqRel,
                std::sync::atomic::Ordering::Acquire,
            )
            .is_ok()
        {
            return Err(io_error(format!(
                "injected migration interruption at {phase}"
            )));
        }
        let _ = phase;
        Ok(())
    }
}

fn publish_on(c: &rusqlite::Connection, owner: &str, p: Projection) -> Result<()> {
    let now = timestamp();
    create_on(
        c,
        owner,
        &p.project,
        &p.name,
        "Migrated legacy data; no execution was performed during migration",
        &p.config,
        &now,
    )?;
    let Some(mut task) = p.task else {
        return Ok(());
    };
    let active = task.summary.state == TaskState::Running;
    if active {
        task.summary.state = TaskState::Interrupted;
        task.summary.history_gap = true;
    }
    let outcome = match task.summary.state {
        TaskState::Passed => "passed",
        TaskState::Failed => "failed",
        TaskState::Cancelled => "cancelled",
        _ => "interrupted",
    };
    let mut health = RunHealth::default();
    health.last_persisted_at = Some(task.last_saved_at.clone());
    if task.summary.history_gap || p.report.is_none() {
        health.state = crate::HealthState::Degraded;
        health.reasons.push(
            "legacy history contains only the saved checkpoint; packet history is unavailable"
                .into(),
        );
    }
    c.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,outcome,health_json,frozen_json,created_at,updated_at,checkpoint_version,checkpoint_json,endpoints_released) VALUES (?1,?2,?3,1,?4,'finished',?5,?6,?7,?8,?9,1,?10,1)",params![task.summary.id,owner,p.project,task.input.request_id,outcome,json!(health).to_string(),json!(p.config).to_string(),task.summary.created_at,task.summary.updated_at,task.summary.snapshot.to_string()]).map_err(io_error)?;
    if let Some(report) = p.report {
        c.execute("INSERT INTO artifact_indices(id,user_id,project_id,run_id,kind,relative_path,started_at,ended_at,size_bytes,checksum) VALUES (?1,?2,?3,?4,'report',?5,?6,?7,?8,?9)",params![format!("report-{}",task.summary.id),owner,p.project,task.summary.id,report.relative,task.summary.created_at,task.summary.updated_at,report.size,report.checksum]).map_err(io_error)?;
    }
    let group = RunGroupSummary {
        id: format!("legacy-{}", task.summary.id),
        request_id: task.input.request_id.clone(),
        created_at: task.summary.created_at.clone(),
        members: vec![RunGroupMember {
            project_id: p.project.clone(),
            run_id: Some(task.summary.id.clone()),
            error: None,
        }],
    };
    let input = StartProjectsRequest {
        control_epoch: "0".into(),
        request_id: task.input.request_id.clone(),
        projects: vec![ProjectSelection {
            project_id: p.project.clone(),
            revision: 1,
        }],
    };
    c.execute(
        "INSERT INTO run_groups VALUES (?1,?2,?3,?4)",
        params![group.id, owner, group.request_id, group.created_at],
    )
    .map_err(io_error)?;
    c.execute(
        "INSERT INTO run_group_members VALUES (?1,?2,?3,?4,NULL)",
        params![owner, group.id, p.project, task.summary.id],
    )
    .map_err(io_error)?;
    c.execute(
        "INSERT INTO control_requests VALUES (?1,?2,'start',?3,?4,?5)",
        params![
            owner,
            task.input.request_id,
            digest(&serde_json::to_vec(&input).map_err(io_error)?),
            json!({"input":input,"group":group}).to_string(),
            task.summary.created_at
        ],
    )
    .map_err(io_error)?;
    c.execute(
        "INSERT INTO legacy_requests VALUES (?1,?2,?3,?4,?5,?6)",
        params![
            owner,
            task.input.request_id,
            task.summary.id,
            p.project,
            json!(task.input).to_string(),
            json!(task.summary).to_string()
        ],
    )
    .map_err(io_error)?;
    Ok(())
}
fn from_profile(profile: Profile, resources: BTreeMap<String, String>) -> ProjectConfig {
    let duration = profile.duration.clone();
    let attempts = profile.limits.reconnect_attempts;
    ProjectConfig {
        profile,
        resources,
        resource_bindings: Vec::new(),
        server_defaults: None,
        execution: ProjectExecutionPolicy {
            duration: RunDurationPolicy::Finite { duration },
            reconnect: ReconnectPolicy::Finite { attempts },
            failure: ProjectFailurePolicy::Continue,
            recovery: RecoveryEntry::Disabled {},
        },
        retention: Default::default(),
        legacy_reference: None,
    }
}
fn scene_resources(
    profile_name: &str,
    profile: &Profile,
    resources: &BTreeMap<String, String>,
) -> BTreeMap<String, String> {
    let base = Path::new(profile_name).parent().unwrap_or(Path::new(""));
    let mut references = BTreeSet::from([profile.scenario.as_str()]);
    references.extend(profile.groups.iter().filter_map(|g| g.scenario.as_deref()));
    references
        .into_iter()
        .filter_map(|relative| {
            if crate::projects::validate_resource_name(relative).is_err() {
                return None;
            }
            let name = base.join(relative);
            let text = resources.get(name.to_str()?)?;
            read_document::<Scenario>(text)
                .is_ok()
                .then(|| (relative.to_owned(), text.clone()))
        })
        .collect()
}
fn task_config(task: &SavedTask, resources: &BTreeMap<String, String>) -> Result<ProjectConfig> {
    let mut profile = task.input.profile.clone();
    let profile_name = if task.input.resource_base.is_empty() {
        "profile.json".into()
    } else {
        format!("{}/profile.json", task.input.resource_base)
    };
    let mut scenes = scene_resources(&profile_name, &profile, resources);
    for (index, group) in profile.groups.iter_mut().enumerate() {
        let key = group
            .name
            .clone()
            .unwrap_or_else(|| format!("group-{}", index + 1));
        let frozen = task
            .frozen_scenarios
            .get(&key)
            .or(task.input.scenario.as_ref());
        if let Some(scene) = frozen {
            let name = format!("scenarios/frozen-{}.json", index + 1);
            scenes.insert(
                name.clone(),
                serde_json::to_string(scene).map_err(io_error)?,
            );
            group.scenario = Some(name);
        }
    }
    // Never turn an old filesystem path into a new host file capability.
    if !profile.scenario.starts_with("builtin:")
        && crate::projects::validate_resource_name(&profile.scenario).is_err()
    {
        profile.scenario = "scenarios/legacy-unavailable.json".into();
    }
    for group in &mut profile.groups {
        if let Some(name) = &group.scenario
            && !name.starts_with("builtin:")
            && crate::projects::validate_resource_name(name).is_err()
        {
            group.scenario = Some("scenarios/legacy-unavailable.json".into());
        }
    }
    Ok(from_profile(profile, scenes))
}
fn report_value(task: &SavedTask) -> Result<Option<Value>> {
    if task.summary.state != TaskState::Running {
        return Ok(task
            .report
            .as_ref()
            .filter(|v| {
                serde_json::from_value::<RunReport>((*v).clone())
                    .is_ok_and(|r| r.run_id == task.summary.id)
            })
            .cloned());
    }
    let metrics = task
        .summary
        .snapshot
        .pointer("/metrics/total/traffic")
        .cloned()
        .unwrap_or(json!({}));
    let value = json!({"formatVersion":1,"runId":task.summary.id,"startedAt":task.summary.created_at,"endedAt":task.summary.updated_at,"outcome":"interrupted","effectiveConfig":task.input.profile,"groupPlan":[],"environment":{"executionLocation":"migrated-legacy-checkpoint"},"metrics":metrics,"terminals":[],"failures":[],"droppedEvents":0,"droppedFailureSamples":0,"lastSavedAt":task.last_saved_at,"historyGap":true,"scenarios":task.frozen_scenarios});
    let _: RunReport = serde_json::from_value(value.clone()).map_err(io_error)?;
    Ok(Some(value))
}
fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn conflict(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Conflict, message)
}

pub(crate) fn read_source(root: &Path, source: &LegacySourceMapping) -> Result<Vec<u8>> {
    let mut path = root.to_owned();
    for component in Path::new(&source.relative_path).components() {
        if !matches!(component, std::path::Component::Normal(_)) {
            return Err(invalid("invalid legacy source path", "migration"));
        }
        path.push(component);
        if std::fs::symlink_metadata(&path)
            .map_err(io_error)?
            .file_type()
            .is_symlink()
        {
            return Err(invalid("legacy symlinks are not allowed", "migration"));
        }
    }
    let file = File::open(path).map_err(io_error)?;
    if !file.metadata().map_err(io_error)?.is_file() {
        return Err(invalid("legacy source must be a regular file", "migration"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_FILE + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if bytes.len() as u64 != source.size_bytes || digest(&bytes) != source.checksum {
        return Err(conflict("legacy source checksum changed"));
    }
    Ok(bytes)
}
pub(crate) fn inventory(root: &Path) -> Result<LegacyMigrationReceipt> {
    let mut files = Vec::new();
    let mut total = 0u64;
    let mut directories = vec![PathBuf::from("resources"), PathBuf::from("tasks")];
    while let Some(directory) = directories.pop() {
        for entry in std::fs::read_dir(root.join(&directory)).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            let kind = entry.file_type().map_err(io_error)?;
            if kind.is_symlink() {
                return Err(invalid("legacy symlinks are not allowed", "migration"));
            }
            let relative = directory.join(entry.file_name());
            if kind.is_dir() {
                if relative.components().count() > 32 {
                    return Err(invalid("legacy directory nesting exceeds 32", "migration"));
                }
                directories.push(relative);
                continue;
            }
            if relative.extension().is_none_or(|v| v != "json") {
                continue;
            }
            if !kind.is_file() {
                return Err(invalid("legacy source must be a regular file", "migration"));
            }
            let size = entry.metadata().map_err(io_error)?.len();
            total = total.saturating_add(size);
            if size > MAX_FILE || total > MAX_TOTAL || files.len() >= MAX_FILES {
                return Err(invalid(
                    "legacy inventory exceeds limits (128 MiB/file, 1 GiB total, 100000 files); sources were left unchanged",
                    "migration",
                ));
            }
            let relative = relative
                .to_str()
                .ok_or_else(|| invalid("legacy filenames must be UTF-8", "migration"))?
                .to_owned();
            let mut bytes = Vec::new();
            File::open(entry.path())
                .map_err(io_error)?
                .take(MAX_FILE + 1)
                .read_to_end(&mut bytes)
                .map_err(io_error)?;
            if bytes.len() as u64 != size {
                return Err(conflict("legacy source changed while scanning"));
            }
            files.push(LegacySourceMapping {
                source_id: digest(relative.as_bytes()),
                relative_path: relative,
                checksum: digest(&bytes),
                size_bytes: size,
                project_id: None,
                run_id: None,
                request_id: None,
            });
        }
    }
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));
    let checksum = digest(&serde_json::to_vec(&files).map_err(io_error)?);
    Ok(LegacyMigrationReceipt {
        source_checksum: checksum,
        files,
        projects: 0,
        runs: 0,
        completed_at: None,
    })
}

#[cfg(test)]
#[path = "legacy_migration_tests.rs"]
mod tests;
