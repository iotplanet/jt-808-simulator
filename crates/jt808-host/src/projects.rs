use crate::{
    AccountService, AuthenticatedUser, ProjectConfig, ProjectDetails, ProjectRevision,
    ProjectRunSummary, ProjectSummary, RecoveryEntry, RunDurationPolicy, RunHealth, RunLifecycle,
    WorkspaceDatabase,
    storage::{identity, invalid, io_error, timestamp},
};
use jt808_protocol::{ErrorCategory, Result, SimulatorError, read_document};
use jt808_scenario::{
    BuiltinScenarioOptions, DeadlinePolicy, EffectiveProfile, PlanLimits, PreparedRun, Scenario,
    prepare_run_with_resources_and_deadline,
};
use rusqlite::{Connection, OptionalExtension, params};
use std::{
    collections::BTreeMap,
    path::{Component, Path},
};

#[derive(Debug, Clone, Copy, Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectSort {
    Manual,
    #[default]
    CreatedAsc,
    CreatedDesc,
    UpdatedDesc,
    NameAsc,
    NameDesc,
}
impl ProjectSort {
    fn order_sql(self) -> &'static str {
        match self {
            Self::Manual => "o.position IS NULL,o.position,p.created_at,p.id",
            Self::CreatedAsc => "p.created_at,p.id",
            Self::CreatedDesc => "p.created_at DESC,p.id DESC",
            Self::UpdatedDesc => "p.updated_at DESC,p.id DESC",
            Self::NameAsc => "p.name COLLATE NOCASE,p.id",
            Self::NameDesc => "p.name COLLATE NOCASE DESC,p.id DESC",
        }
    }
}

#[derive(Debug, Clone, Copy, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectPlacement {
    Before,
    After,
}

#[derive(Clone)]
pub struct ProjectService {
    pub(crate) database: WorkspaceDatabase,
    max_terminals: u64,
}
impl ProjectService {
    pub fn new(accounts: &AccountService, max_terminals: u64) -> Self {
        Self {
            database: accounts.database(),
            max_terminals,
        }
    }

    pub async fn create(
        &self,
        user: &AuthenticatedUser,
        name: String,
        description: String,
        config: ProjectConfig,
    ) -> Result<ProjectDetails> {
        validate_metadata(&name, &description)?;
        self.prepare(&config)?;
        let user = user.clone();
        let id = identity();
        self.database
            .transaction(move |tx| {
                user.validate_on(tx)?;
                crate::shared_resources::validate_bindings(tx, user.id(), &config)?;
                let now = timestamp();
                create_on(tx, user.id(), &id, &name, &description, &config, &now)?;
                details(tx, user.id(), &id, None)
            })
            .await
    }

    pub async fn list(
        &self,
        user: &AuthenticatedUser,
        offset: u32,
        limit: u32,
    ) -> Result<Vec<ProjectSummary>> {
        self.list_sorted(user, offset, limit, ProjectSort::default())
            .await
    }

    pub async fn list_sorted(
        &self,
        user: &AuthenticatedUser,
        offset: u32,
        limit: u32,
        sort: ProjectSort,
    ) -> Result<Vec<ProjectSummary>> {
        if !(1..=100).contains(&limit) {
            return Err(invalid("page limit must be 1..100", "limit"));
        }
        let user = user.clone();
        self.database
            .call(move |c| {
                user.validate_on(c)?;
                let order = sort.order_sql();
                let sql = format!(
                    "SELECT p.id FROM projects p LEFT JOIN project_tree_order o ON o.user_id=p.user_id AND o.project_id=p.id WHERE p.user_id=?1 ORDER BY {order} LIMIT ?2 OFFSET ?3"
                );
                let mut statement = c.prepare(&sql).map_err(io_error)?;
                let ids = statement
                    .query_map(params![user.id(), limit, offset], |r| r.get::<_, String>(0))
                    .map_err(io_error)?
                    .collect::<std::result::Result<Vec<_>, _>>()
                    .map_err(io_error)?;
                ids.into_iter()
                    .map(|id| summary(c, user.id(), &id))
                    .collect()
            })
            .await
    }

    /// Tree order is account-owned workspace data, outside immutable revisions.
    /// Rebase from the visible sort in the same transaction as the anchored move.
    pub async fn move_in_tree(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        target_project_id: String,
        placement: ProjectPlacement,
        from_sort: ProjectSort,
    ) -> Result<()> {
        let user = user.clone();
        self.database.transaction(move |tx| {
            user.validate_on(tx)?;
            summary(tx,user.id(),&project_id)?;
            summary(tx,user.id(),&target_project_id)?;
            if project_id == target_project_id { return Ok(()); }
            // Materialize before updating the same order table; do not read ranks
            // which a previous row in this statement has already changed.
            let order = from_sort.order_sql();
            tx.execute(&format!("WITH ordered AS MATERIALIZED (SELECT p.id,ROW_NUMBER() OVER (ORDER BY {order})-1 AS position FROM projects p LEFT JOIN project_tree_order o ON o.user_id=p.user_id AND o.project_id=p.id WHERE p.user_id=?1) INSERT INTO project_tree_order(user_id,project_id,position) SELECT ?1,id,position FROM ordered WHERE true ON CONFLICT(user_id,project_id) DO UPDATE SET position=excluded.position"),[user.id()]).map_err(io_error)?;
            let position = |id: &str| -> Result<i64> {
                tx.query_row("SELECT position FROM project_tree_order WHERE user_id=?1 AND project_id=?2",params![user.id(),id],|row|row.get(0)).map_err(io_error)
            };
            let source = position(&project_id)?;
            let target = position(&target_project_id)?;
            let destination = match placement {
                ProjectPlacement::Before => target - i64::from(source < target),
                ProjectPlacement::After => target + i64::from(source > target),
            };
            if destination < source {
                tx.execute("UPDATE project_tree_order SET position=position+1 WHERE user_id=?1 AND position>=?2 AND position<?3",params![user.id(),destination,source]).map_err(io_error)?;
            } else if destination > source {
                tx.execute("UPDATE project_tree_order SET position=position-1 WHERE user_id=?1 AND position>?2 AND position<=?3",params![user.id(),source,destination]).map_err(io_error)?;
            }
            tx.execute("UPDATE project_tree_order SET position=?1 WHERE user_id=?2 AND project_id=?3",params![destination,user.id(),project_id]).map_err(io_error)?;
            Ok(())
        }).await
    }

    pub async fn get(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        revision: Option<u32>,
    ) -> Result<ProjectDetails> {
        let user = user.clone();
        self.database
            .call(move |c| {
                user.validate_on(c)?;
                details(c, user.id(), &project_id, revision)
            })
            .await
    }

    pub async fn save(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        expected_revision: u32,
        name: String,
        description: String,
        config: ProjectConfig,
    ) -> Result<ProjectDetails> {
        validate_metadata(&name, &description)?;
        self.prepare(&config)?;
        let recovery_ready = self.recovery_config(&config).is_ok();
        let user = user.clone();
        self.database.transaction(move |tx| {
            user.validate_on(tx)?;
            crate::shared_resources::validate_bindings(tx, user.id(), &config)?;
            let current = summary(tx,user.id(),&project_id)?;
            if current.revision != expected_revision { return Err(revision_conflict()); }
            if current.auto_run_on_host_start && !recovery_ready {
                return Err(invalid("automatic running requires a valid, independently prepared recovery entry", "execution.recovery").with_code("project.recoveryRequired"));
            }
            let revision = expected_revision.checked_add(1).ok_or_else(revision_conflict)?;
            let now = timestamp();
            tx.execute("INSERT INTO project_revisions VALUES (?1,?2,?3,?4,?5)",params![user.id(),project_id,revision,serde_json::to_string(&config).map_err(io_error)?,now]).map_err(io_error)?;
            tx.execute("UPDATE projects SET name=?1,description=?2,current_revision=?3,updated_at=?4 WHERE user_id=?5 AND id=?6",params![name,description,revision,now,user.id(),project_id]).map_err(io_error)?;
            details(tx,user.id(),&project_id,None)
        }).await
    }

    pub async fn copy(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        name: String,
    ) -> Result<ProjectDetails> {
        let source = self.get(user, project_id, None).await?;
        self.create(
            user,
            name,
            source.summary.description,
            source.revision.config,
        )
        .await
    }

    pub async fn set_auto_run(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
        enabled: bool,
    ) -> Result<ProjectDetails> {
        // Validates both the latest draft and the accepted snapshot: enabling
        // recovery must not silently replace an active run's input with a draft.
        let current = self.get(user, project_id.clone(), None).await?;
        if enabled {
            self.recovery_config(&current.revision.config)?;
            if let Some(active) = &current.summary.active_run {
                let owner = user.clone();
                let id = active.id.clone();
                let config = self
                    .database
                    .call(move |c| {
                        owner.validate_on(c)?;
                        let text: String = c
                            .query_row(
                                "SELECT frozen_json FROM runs WHERE user_id=?1 AND id=?2",
                                params![owner.id(), id],
                                |r| r.get(0),
                            )
                            .map_err(io_error)?;
                        serde_json::from_str::<ProjectConfig>(&text).map_err(io_error)
                    })
                    .await?;
                self.recovery_config(&config)?;
            }
        }
        let user = user.clone();
        self.database
            .transaction(move |tx| {
                user.validate_on(tx)?;
                let latest = summary(tx, user.id(), &project_id)?;
                if latest.revision != current.summary.revision
                    || latest.active_run.as_ref().map(|r| &r.id)
                        != current.summary.active_run.as_ref().map(|r| &r.id)
                {
                    return Err(revision_conflict());
                }
                tx.execute(
                    "UPDATE projects SET auto_run=?1,updated_at=?2 WHERE user_id=?3 AND id=?4",
                    params![enabled, timestamp(), user.id(), project_id],
                )
                .map_err(io_error)?;
                details(tx, user.id(), &project_id, None)
            })
            .await
    }

    pub async fn intent(
        &self,
        user: &AuthenticatedUser,
        project_id: String,
    ) -> Result<crate::ProjectIntentState> {
        let user = user.clone();
        self.database.call(move |c| {
            user.validate_on(c)?;
            summary(c,user.id(),&project_id)?;
            let (desired_state,accepted_run_id,generation,result):(String,Option<String>,i64,Option<String>)=c.query_row("SELECT desired_state,accepted_run_id,control_generation,recovery_result_json FROM project_intents WHERE user_id=?1 AND project_id=?2",params![user.id(),project_id],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?,r.get(3)?))).map_err(io_error)?;
            Ok(crate::ProjectIntentState {desired_state,accepted_run_id,control_generation:generation.to_string(),recovery_result:result.map(|t|serde_json::from_str(&t).map_err(io_error)).transpose()?})
        }).await
    }

    pub(crate) fn recovery_config(&self, config: &ProjectConfig) -> Result<ProjectConfig> {
        validate_recovery(config)?;
        let mut recovery = config.clone();
        if let RecoveryEntry::Scenario { reference } = &config.execution.recovery {
            recovery.profile.scenario = reference.clone();
            for group in &mut recovery.profile.groups {
                group.scenario = None;
            }
        }
        // Starts with fresh variables and request associations. Preflight of a
        // separate scene rejects dependencies on the former execution's stack.
        self.prepare(&recovery)?;
        Ok(recovery)
    }

    pub async fn delete(&self, user: &AuthenticatedUser, project_id: String) -> Result<()> {
        let user = user.clone();
        self.database
            .transaction(move |tx| {
                user.validate_on(tx)?;
                if summary(tx, user.id(), &project_id)?.active_run.is_some() {
                    return Err(SimulatorError::new(
                        ErrorCategory::Conflict,
                        "stop the project's active run before deleting it",
                    ));
                }
                tx.execute("INSERT INTO gc_files(relative_path,queued_at) SELECT relative_path,?3 FROM artifact_indices WHERE user_id=?1 AND project_id=?2 ON CONFLICT(relative_path) DO NOTHING",params![user.id(),project_id,timestamp()]).map_err(io_error)?;
                tx.execute("DELETE FROM control_requests WHERE user_id=?1 AND EXISTS(SELECT 1 FROM json_each(result_json,'$.group.members') m WHERE json_extract(m.value,'$.projectId')=?2)",params![user.id(),project_id]).map_err(io_error)?;
                tx.execute("INSERT INTO control_retention(user_id,epoch,expired_before) VALUES (?1,1,?2) ON CONFLICT(user_id) DO UPDATE SET epoch=epoch+1,expired_before=excluded.expired_before",params![user.id(),timestamp()]).map_err(io_error)?;
                tx.execute(
                    "DELETE FROM project_intents WHERE user_id=?1 AND project_id=?2",
                    params![user.id(), project_id],
                )
                .map_err(io_error)?;
                tx.execute(
                    "DELETE FROM run_group_members WHERE user_id=?1 AND project_id=?2",
                    params![user.id(), project_id],
                )
                .map_err(io_error)?;
                tx.execute(
                    "DELETE FROM runs WHERE user_id=?1 AND project_id=?2",
                    params![user.id(), project_id],
                )
                .map_err(io_error)?;
                tx.execute(
                    "DELETE FROM projects WHERE user_id=?1 AND id=?2",
                    params![user.id(), project_id],
                )
                .map_err(io_error)?;
                Ok(())
            })
            .await
    }

    /// Preflight only. All resources are supplied in memory, never looked up
    /// using client-supplied paths on the host filesystem.
    pub(crate) fn prepare(&self, config: &ProjectConfig) -> Result<PreparedRun> {
        let mut profile = config.resolved_profile()?;
        profile.server = profile.server.normalized()?;
        for group in &mut profile.groups {
            let target = group.server(&profile.server).normalized()?;
            if let Some(overrides) = &mut group.server
                && overrides.host.is_some()
            {
                overrides.host = Some(target.host);
            }
        }
        if let RunDurationPolicy::Finite { duration } = &config.execution.duration {
            if duration.as_duration().is_zero() {
                return Err(invalid(
                    "finite duration must be positive",
                    "execution.duration",
                ));
            }
            profile.duration = duration.clone();
        }
        if config.retention.recent_seconds == 0
            || config.retention.recent_bytes == 0
            || config.retention.anomaly_bytes == 0
            || config.retention.metric_bucket_seconds == 0
            || config.retention.metric_retention_seconds == 0
            || config.retention.history_runs == 0
            || config.retention.recent_bytes > (1u64 << 53) - 1
            || config.retention.anomaly_bytes > (1u64 << 53) - 1
        {
            return Err(invalid(
                "retention budgets must be positive and exactly representable",
                "retention",
            ));
        }
        let mut resources = BTreeMap::new();
        let mut total = 0usize;
        for (name, text) in &config.resources {
            validate_resource_name(name)?;
            total = total
                .checked_add(text.len())
                .ok_or_else(|| invalid("resource budget exceeded", "resources"))?;
            if total > 16 * 1024 * 1024 {
                return Err(invalid("project resources exceed 16 MiB", "resources"));
            }
            resources.insert(
                name.clone(),
                read_document::<Scenario>(text).map_err(|e| e.at(name))?,
            );
        }
        for group in &profile.groups {
            let name = group.scenario.as_ref().unwrap_or(&profile.scenario);
            if !name.starts_with("builtin:") {
                validate_resource_name(name)?;
            }
        }
        if !profile.scenario.starts_with("builtin:") {
            validate_resource_name(&profile.scenario)?;
        }
        let policy = match config.execution.duration {
            RunDurationPolicy::Finite { .. } => DeadlinePolicy::Finite,
            RunDurationPolicy::Continuous {} => DeadlinePolicy::Continuous,
        };
        prepare_run_with_resources_and_deadline(
            EffectiveProfile {
                profile,
                origins: BTreeMap::new(),
                scenarios: Vec::new(),
            },
            PlanLimits {
                max_terminals: self.max_terminals,
            },
            &BuiltinScenarioOptions::default(),
            &resources,
            policy,
        )
    }
}

pub(crate) fn validate_recovery(config: &ProjectConfig) -> Result<()> {
    match &config.execution.recovery {
        RecoveryEntry::Disabled {} => Err(invalid(
            "automatic running requires an explicit recovery entry",
            "execution.recovery",
        )
        .with_code("project.recoveryRequired")),
        RecoveryEntry::Builtin {} => {
            if config.profile.groups.iter().any(|g| {
                !g.scenario
                    .as_ref()
                    .unwrap_or(&config.profile.scenario)
                    .starts_with("builtin:")
            }) {
                return Err(invalid(
                    "custom scenarios require an explicit recovery scenario",
                    "execution.recovery",
                )
                .with_code("project.recoveryRequired"));
            }
            Ok(())
        }
        RecoveryEntry::Scenario { reference } => {
            validate_resource_name(reference)?;
            if !config.resources.contains_key(reference) {
                return Err(
                    invalid("missing recovery scenario", "execution.recovery.reference")
                        .with_code("project.recoveryRequired"),
                );
            }
            Ok(())
        }
    }
}
pub(crate) fn validate_metadata(name: &str, description: &str) -> Result<()> {
    if name.trim().is_empty() || name.len() > 256 {
        return Err(invalid("project name requires 1..256 bytes", "name"));
    }
    if description.len() > 8192 {
        return Err(invalid("description exceeds 8192 bytes", "description"));
    }
    Ok(())
}
pub(crate) fn create_on(
    c: &Connection,
    owner: &str,
    id: &str,
    name: &str,
    description: &str,
    config: &ProjectConfig,
    now: &str,
) -> Result<()> {
    c.execute(
        "INSERT INTO projects VALUES (?1,?2,?3,?4,1,0,?5,?5)",
        params![id, owner, name, description, now],
    )
    .map_err(io_error)?;
    c.execute("INSERT INTO project_tree_order(user_id,project_id,position) SELECT ?1,?2,COALESCE(MAX(position),-1)+1 FROM project_tree_order WHERE user_id=?1",params![owner,id]).map_err(io_error)?;
    c.execute(
        "INSERT INTO project_revisions VALUES (?1,?2,1,?3,?4)",
        params![
            owner,
            id,
            serde_json::to_string(config).map_err(io_error)?,
            now
        ],
    )
    .map_err(io_error)?;
    c.execute(
        "INSERT INTO project_intents VALUES (?1,?2,'stopped',NULL,0,NULL)",
        params![owner, id],
    )
    .map_err(io_error)?;
    Ok(())
}
pub(crate) fn validate_resource_name(name: &str) -> Result<()> {
    if name.is_empty()
        || name.len() > 240
        || !name.ends_with(".json")
        || name.contains(['\\', ':'])
        || Path::new(name)
            .components()
            .any(|p| !matches!(p, Component::Normal(_)))
    {
        return Err(invalid(
            "resource requires a relative JSON name without traversal",
            "resources",
        ));
    }
    Ok(())
}
pub(crate) fn not_found() -> SimulatorError {
    SimulatorError::new(ErrorCategory::NotFound, "resource not found")
}
fn revision_conflict() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Conflict,
        "project changed; reload the saved revision before saving again",
    )
    .at("expectedRevision")
    .with_code("project.revisionConflict")
}

pub(crate) fn summary(c: &Connection, owner: &str, id: &str) -> Result<ProjectSummary> {
    let mut project = c.query_row("SELECT id,name,description,current_revision,auto_run,created_at,updated_at FROM projects WHERE user_id=?1 AND id=?2",params![owner,id], |r| Ok(ProjectSummary {
        id:r.get(0)?,name:r.get(1)?,description:r.get(2)?,revision:r.get(3)?,auto_run_on_host_start:r.get(4)?,created_at:r.get(5)?,updated_at:r.get(6)?,active_run:None,
    })).optional().map_err(io_error)?.ok_or_else(not_found)?;
    let run_id: Option<String> = c
        .query_row(
            "SELECT id FROM runs WHERE user_id=?1 AND project_id=?2 AND endpoints_released=0",
            params![owner, id],
            |r| r.get(0),
        )
        .optional()
        .map_err(io_error)?;
    project.active_run = run_id.map(|run| run_summary(c, owner, &run)).transpose()?;
    Ok(project)
}
pub(crate) fn details(
    c: &Connection,
    owner: &str,
    id: &str,
    revision: Option<u32>,
) -> Result<ProjectDetails> {
    let summary = summary(c, owner, id)?;
    let revision = revision.unwrap_or(summary.revision);
    let (config,created_at): (String,String) = c.query_row("SELECT config_json,created_at FROM project_revisions WHERE user_id=?1 AND project_id=?2 AND revision=?3",params![owner,id,revision], |r| Ok((r.get(0)?,r.get(1)?))).optional().map_err(io_error)?.ok_or_else(not_found)?;
    Ok(ProjectDetails {
        revision: ProjectRevision {
            project_id: id.into(),
            revision,
            config: serde_json::from_str(&config).map_err(io_error)?,
            created_at,
        },
        summary,
    })
}
pub(crate) fn run_summary(c: &Connection, owner: &str, id: &str) -> Result<ProjectRunSummary> {
    let value = c.query_row("SELECT project_id,revision,request_id,lifecycle,outcome,health_json,created_at,updated_at,deadline_at,resumed_from_run_id FROM runs WHERE user_id=?1 AND id=?2",params![owner,id], |r| Ok((
        r.get::<_,String>(0)?,r.get::<_,u32>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,Option<String>>(4)?,r.get::<_,String>(5)?,r.get::<_,String>(6)?,r.get::<_,String>(7)?,r.get::<_,Option<String>>(8)?,r.get::<_,Option<String>>(9)?,
    ))).optional().map_err(io_error)?.ok_or_else(not_found)?;
    Ok(ProjectRunSummary {
        id: id.into(),
        project_id: value.0,
        revision: value.1,
        request_id: value.2,
        lifecycle: serde_json::from_value::<RunLifecycle>(value.3.into()).map_err(io_error)?,
        outcome: value
            .4
            .map(|s| serde_json::from_value(s.into()).map_err(io_error))
            .transpose()?,
        health: serde_json::from_str::<RunHealth>(&value.5).map_err(io_error)?,
        created_at: value.6,
        updated_at: value.7,
        deadline_at: value.8,
        resumed_from_run_id: value.9,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn config() -> ProjectConfig {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../../examples/contracts/projects.json"))
                .unwrap();
        let mut config: ProjectConfig =
            serde_json::from_value(fixture["document"]["config"].clone()).unwrap();
        config.profile.groups[0].count = 1;
        config
    }

    #[tokio::test]
    async fn project_sorting_is_global_stable_owned_and_applied_before_pagination() {
        let root = std::env::temp_dir().join(format!("jt808-project-sort-{}", identity()));
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "test-password").await.unwrap();
        accounts.register("bob", "test-password").await.unwrap();
        let alice = accounts
            .authenticate(
                &accounts
                    .login("alice", "test-password")
                    .await
                    .unwrap()
                    .token,
            )
            .await
            .unwrap();
        let bob = accounts
            .authenticate(&accounts.login("bob", "test-password").await.unwrap().token)
            .await
            .unwrap();
        let projects = ProjectService::new(&accounts, 1000);
        let mut created = Vec::new();
        for name in ["Zulu", "beta", "Alpha", "Beta", "中文项目"] {
            created.push(
                projects
                    .create(&alice, name.into(), String::new(), config())
                    .await
                    .unwrap(),
            );
        }
        projects
            .create(&bob, "AAA foreign".into(), String::new(), config())
            .await
            .unwrap();
        // Deterministic times avoid depending on clock resolution or test sleeps.
        let ids: Vec<_> = created.iter().map(|p| p.summary.id.clone()).collect();
        let fixed_ids = ids.clone();
        db.transaction(move |tx| {
            for (index, id) in fixed_ids.iter().enumerate() {
                tx.execute(
                    "UPDATE projects SET created_at=?1,updated_at=?1 WHERE id=?2",
                    params![format!("2026-01-01T00:00:0{index}+00:00"), id],
                )
                .map_err(io_error)?;
            }
            Ok(())
        })
        .await
        .unwrap();
        let default_ids: Vec<_> = projects
            .list(&alice, 0, 100)
            .await
            .unwrap()
            .into_iter()
            .map(|p| p.id)
            .collect();
        assert_eq!(default_ids, ids);
        for sort in [
            ProjectSort::CreatedAsc,
            ProjectSort::CreatedDesc,
            ProjectSort::UpdatedDesc,
            ProjectSort::NameAsc,
            ProjectSort::NameDesc,
        ] {
            let all = projects.list_sorted(&alice, 0, 100, sort).await.unwrap();
            let mut paged = Vec::new();
            for offset in [0, 2, 4] {
                paged.extend(projects.list_sorted(&alice, offset, 2, sort).await.unwrap());
            }
            assert_eq!(
                paged.iter().map(|p| &p.id).collect::<Vec<_>>(),
                all.iter().map(|p| &p.id).collect::<Vec<_>>()
            );
            assert_eq!(all.len(), 5);
            assert!(all.iter().all(|p| p.name != "AAA foreign"));
        }
        let asc = projects
            .list_sorted(&alice, 0, 100, ProjectSort::NameAsc)
            .await
            .unwrap();
        assert_eq!(asc.first().unwrap().name, "Alpha");
        assert!(
            asc[1].name.eq_ignore_ascii_case("beta") && asc[2].name.eq_ignore_ascii_case("beta")
        );
        assert!(asc[1].id < asc[2].id);
        let original = created.remove(0);
        projects
            .save(
                &alice,
                original.summary.id.clone(),
                1,
                "A renamed".into(),
                String::new(),
                original.revision.config,
            )
            .await
            .unwrap();
        assert_eq!(
            projects
                .list_sorted(&alice, 0, 1, ProjectSort::UpdatedDesc)
                .await
                .unwrap()[0]
                .id,
            original.summary.id
        );
        assert_eq!(
            projects
                .list_sorted(&alice, 0, 1, ProjectSort::NameAsc)
                .await
                .unwrap()[0]
                .name,
            "A renamed"
        );
        let old: crate::ProjectCall = serde_json::from_value(
            serde_json::json!({"operation":"projectList","input":{"offset":0,"limit":50}}),
        )
        .unwrap();
        assert!(matches!(
            old,
            crate::ProjectCall::ProjectList {
                sort: ProjectSort::CreatedAsc,
                ..
            }
        ));
        assert!(serde_json::from_value::<crate::ProjectCall>(serde_json::json!({"operation":"projectList","input":{"offset":0,"limit":50,"sort":"name; DROP TABLE projects"}})).is_err());
        drop(projects);
        drop(accounts);
        drop(db);
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn projects_are_owned_revisioned_and_copy_as_stopped_independent_resources() {
        let root = std::env::temp_dir().join(format!("jt808-projects-{}", identity()));
        let db = WorkspaceDatabase::open(&root, Default::default())
            .await
            .unwrap();
        let accounts = AccountService::new(db.clone(), Default::default())
            .await
            .unwrap();
        accounts.register("alice", "test-password").await.unwrap();
        accounts.register("bob", "test-password").await.unwrap();
        let alice = accounts
            .authenticate(
                &accounts
                    .login("alice", "test-password")
                    .await
                    .unwrap()
                    .token,
            )
            .await
            .unwrap();
        let bob = accounts
            .authenticate(&accounts.login("bob", "test-password").await.unwrap().token)
            .await
            .unwrap();
        let projects = ProjectService::new(&accounts, 1000);
        let original = projects
            .create(&alice, "同名项目".into(), "first".into(), config())
            .await
            .unwrap();
        projects
            .create(&bob, "同名项目".into(), "second".into(), config())
            .await
            .unwrap();
        assert_eq!(projects.list(&alice, 0, 10).await.unwrap().len(), 1);
        let foreign = projects
            .get(&bob, original.summary.id.clone(), None)
            .await
            .unwrap_err();
        let missing = projects.get(&bob, "absent".into(), None).await.unwrap_err();
        assert_eq!(foreign, missing);
        assert_eq!(
            projects
                .delete(&bob, original.summary.id.clone())
                .await
                .unwrap_err(),
            missing
        );
        let mut updated = original.revision.config.clone();
        updated.profile.server.port = 9999;
        let saved = projects
            .save(
                &alice,
                original.summary.id.clone(),
                1,
                "改名".into(),
                "updated".into(),
                updated.clone(),
            )
            .await
            .unwrap();
        assert_eq!(saved.summary.revision, 2);
        assert_eq!(saved.summary.name, "改名");
        let conflict = projects
            .save(
                &alice,
                original.summary.id.clone(),
                1,
                "stale".into(),
                "".into(),
                config(),
            )
            .await
            .unwrap_err();
        assert_eq!(conflict.code.as_deref(), Some("project.revisionConflict"));
        assert_eq!(conflict.path.as_deref(), Some("expectedRevision"));
        let historical = projects
            .get(&alice, original.summary.id.clone(), Some(1))
            .await
            .unwrap();
        assert_eq!(historical.revision.config.profile.server.port, 3927);
        let copy = projects
            .copy(&alice, original.summary.id.clone(), "副本".into())
            .await
            .unwrap();
        assert_ne!(copy.summary.id, original.summary.id);
        assert_eq!(copy.revision.config.profile.server.port, 9999);
        assert!(!copy.summary.auto_run_on_host_start);
        assert!(copy.summary.active_run.is_none());
        let id = original.summary.id.clone();
        let owner = alice.id().to_owned();
        let frozen = serde_json::to_string(&original.revision.config).unwrap();
        db.transaction(move |tx| {
            tx.execute("INSERT INTO runs(id,user_id,project_id,revision,request_id,lifecycle,health_json,frozen_json,created_at,updated_at) VALUES ('test-run',?1,?2,1,'request','running',?3,?4,?5,?5)",params![owner,id,serde_json::to_string(&RunHealth::default()).unwrap(),frozen,timestamp()]).map_err(io_error)?;
            Ok(())
        }).await.unwrap();
        assert!(
            projects
                .delete(&alice, original.summary.id.clone())
                .await
                .is_err()
        );
        let mut invalid = updated;
        invalid.profile.scenario = "missing.json".into();
        assert!(
            projects
                .save(
                    &alice,
                    original.summary.id.clone(),
                    2,
                    "bad".into(),
                    "".into(),
                    invalid
                )
                .await
                .is_err()
        );
        assert_eq!(
            projects
                .get(&alice, original.summary.id.clone(), None)
                .await
                .unwrap()
                .summary
                .revision,
            2
        );
        let frozen = db
            .call(|c| {
                c.query_row(
                    "SELECT frozen_json FROM runs WHERE id='test-run'",
                    [],
                    |r| r.get::<_, String>(0),
                )
                .map_err(io_error)
            })
            .await
            .unwrap();
        assert_eq!(
            serde_json::from_str::<ProjectConfig>(&frozen)
                .unwrap()
                .profile
                .server
                .port,
            3927
        );
        db.transaction(|tx| {tx.execute("UPDATE runs SET endpoints_released=1,lifecycle='finished',outcome='cancelled' WHERE id='test-run'",[]).map_err(io_error)?;Ok(())}).await.unwrap();
        projects
            .delete(&alice, original.summary.id.clone())
            .await
            .unwrap();
        assert!(
            projects
                .get(&alice, original.summary.id, None)
                .await
                .is_err()
        );
        assert_eq!(projects.list(&bob, 0, 10).await.unwrap().len(), 1);
        accounts.logout(&alice).await.unwrap();
        assert_eq!(
            projects.list(&alice, 0, 10).await.unwrap_err().category,
            ErrorCategory::Authentication
        );
        db.shutdown().await.unwrap();
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[cfg(test)]
#[path = "project_tree_order_tests.rs"]
mod tree_order_tests;
