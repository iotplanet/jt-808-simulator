//! Serialized maintenance stages deletions in SQLite before touching files.
use crate::storage::{invalid, io_error};
use crate::{AuthenticatedUser, HostLimits, ProjectConfig, WorkspaceDatabase};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    sync::{Arc, Mutex},
};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetentionStatus {
    pub control_epoch: String,
    pub expired_before: Option<String>,
    pub project_history_removed: u64,
    pub artifact_bytes: u64,
    pub host_budget_bytes: u64,
    pub pending_file_deletions: u64,
    pub last_maintenance_at: Option<String>,
    pub last_error: Option<String>,
}
#[derive(Clone, Default)]
pub(crate) struct MaintenanceHealth(pub Arc<Mutex<(Option<String>, Option<String>)>>);
pub(crate) struct Maintenance {
    stop: tokio::sync::watch::Sender<bool>,
    worker: tokio::task::JoinHandle<()>,
}
impl Maintenance {
    pub fn start(db: WorkspaceDatabase, limits: HostLimits, health: MaintenanceHealth) -> Self {
        let (stop, mut stopping) = tokio::sync::watch::channel(false);
        let worker = tokio::spawn(async move {
            let mut interval = tokio::time::interval_at(
                tokio::time::Instant::now() + limits.maintenance_interval,
                limits.maintenance_interval,
            );
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tokio::select! {
                    biased;
                    _=stopping.changed()=>break,
                    _=interval.tick()=> {
                        let result=maintain(&db,&limits,chrono::Utc::now()).await;
                        let mut state=health.0.lock().expect("maintenance health");
                        match result {Ok(())=>state.0=Some(crate::storage::timestamp()),Err(error)=>state.1=Some(error.to_string())}
                    }
                }
            }
        });
        Self { stop, worker }
    }
    pub async fn close(self) {
        self.stop.send_replace(true);
        let _ = self.worker.await;
    }
}
pub(crate) fn epoch(c: &Connection, owner: &str) -> Result<(String, Option<String>)> {
    Ok(c.query_row(
        "SELECT epoch,expired_before FROM control_retention WHERE user_id=?1",
        params![owner],
        |r| Ok((r.get::<_, u64>(0)?.to_string(), r.get(1)?)),
    )
    .optional()
    .map_err(io_error)?
    .unwrap_or_else(|| ("0".into(), None)))
}
pub(crate) fn check_epoch(c: &Connection, owner: &str, expected: &str) -> Result<()> {
    if epoch(c, owner)?.0 != expected {
        return Err(SimulatorError::new(ErrorCategory::Conflict,"control intent expired at the history retention boundary; review current state and create a new request").at("controlEpoch"));
    }
    Ok(())
}
pub(crate) async fn status(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    project: String,
    limits: &HostLimits,
    health: &MaintenanceHealth,
) -> Result<RetentionStatus> {
    let user = user.clone();
    let budget = limits.storage_bytes;
    let health = health.0.lock().expect("maintenance health").clone();
    db.call(move |c| {
        user.validate_on(c)?;crate::projects::summary(c,user.id(),&project)?;
        let (control_epoch,expired_before)=epoch(c,user.id())?;
        let removed=c.query_row("SELECT removed_runs FROM project_retention WHERE user_id=?1 AND project_id=?2",params![user.id(),project],|r|r.get(0)).optional().map_err(io_error)?.unwrap_or(0);
        let bytes=c.query_row("SELECT coalesce(sum(size_bytes),0) FROM artifact_indices WHERE user_id=?1 AND project_id=?2",params![user.id(),project],|r|r.get(0)).map_err(io_error)?;
        let deletions=c.query_row("SELECT count(*) FROM gc_files g JOIN artifact_indices a ON a.relative_path=g.relative_path WHERE a.user_id=?1 AND a.project_id=?2",params![user.id(),project],|r|r.get(0)).map_err(io_error)?;
        Ok(RetentionStatus {control_epoch,expired_before,project_history_removed:removed,artifact_bytes:bytes,host_budget_bytes:budget,pending_file_deletions:deletions,last_maintenance_at:health.0,last_error:health.1.map(|_|"workspace maintenance failed; consult the local host".into())})
    }).await
}

pub(crate) async fn maintain(
    db: &WorkspaceDatabase,
    limits: &HostLimits,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<()> {
    // Bound each DB transaction and advance through projects rather than building
    // an in-memory list of every project, run and packet in the workspace.
    let mut after = String::new();
    loop {
        let cursor = after.clone();
        let projects=db.call(move |c| {
            let mut statement=c.prepare("SELECT p.id,p.user_id,r.config_json FROM projects p JOIN project_revisions r ON r.user_id=p.user_id AND r.project_id=p.id AND r.revision=p.current_revision WHERE p.id>?1 ORDER BY p.id LIMIT 32").map_err(io_error)?;
            statement.query_map(params![cursor],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
        }).await?;
        if projects.is_empty() {
            break;
        }
        for (project, owner, text) in projects {
            after = project.clone();
            let config: ProjectConfig = serde_json::from_str(&text).map_err(io_error)?;
            let selected = project.clone();
            let selected_owner = owner.clone();
            let config = config.retention.clone();
            let limits = limits.clone();
            db.transaction(move |tx| {
                prune_project(tx, &selected_owner, &selected, &config, &limits, now)
            })
            .await?;
            let mut cursor = String::new();
            loop {
                let selected = project.clone();
                let selected_owner = owner.clone();
                let after_run = cursor.clone();
                let runs=db.call(move |c| {
                    let mut statement=c.prepare("SELECT id,frozen_json FROM runs WHERE user_id=?1 AND project_id=?2 AND id>?3 ORDER BY id LIMIT 32").map_err(io_error)?;
                    statement.query_map(params![selected_owner,selected,after_run],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
                }).await?;
                if runs.is_empty() {
                    break;
                }
                for (run, text) in runs {
                    cursor = run.clone();
                    let config: ProjectConfig = serde_json::from_str(&text).map_err(io_error)?;
                    let owner = owner.clone();
                    let project = project.clone();
                    db.call(move |c| {
                        crate::metric_history::compact(
                            c,
                            &owner,
                            &project,
                            &run,
                            now,
                            &config.retention,
                        )
                    })
                    .await?;
                }
            }
        }
    }
    let budget = limits.storage_bytes;
    db.transaction(move |tx| enforce_budget(tx, budget, now))
        .await?;
    gc(db).await
}
fn stage_files(c: &Connection, owner: &str, run: &str, at: &str) -> Result<()> {
    c.execute("INSERT INTO gc_files(relative_path,queued_at) SELECT relative_path,?3 FROM artifact_indices WHERE user_id=?1 AND run_id=?2 ON CONFLICT(relative_path) DO NOTHING",params![owner,run,at]).map_err(io_error)?;
    Ok(())
}
fn prune_project(
    c: &Connection,
    owner: &str,
    project: &str,
    retention: &crate::RetentionPolicy,
    limits: &HostLimits,
    now: chrono::DateTime<chrono::Utc>,
) -> Result<()> {
    let cutoff = now - chrono::Duration::from_std(limits.history_max_age).map_err(io_error)?;
    let cutoff = cutoff.to_rfc3339();
    let at = now.to_rfc3339();
    let mut statement=c.prepare("SELECT id FROM runs r WHERE r.user_id=?1 AND r.project_id=?2 AND endpoints_released=1 AND lifecycle='finished' AND NOT EXISTS(SELECT 1 FROM project_intents i WHERE i.user_id=r.user_id AND i.accepted_run_id=r.id AND i.desired_state='running') AND (updated_at<?3 OR id NOT IN (SELECT id FROM runs WHERE user_id=?1 AND project_id=?2 ORDER BY created_at DESC,id DESC LIMIT ?4)) ORDER BY created_at,id LIMIT 128").map_err(io_error)?;
    let ids = statement
        .query_map(
            params![owner, project, cutoff, retention.history_runs],
            |r| r.get::<_, String>(0),
        )
        .map_err(io_error)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(io_error)?;
    drop(statement);
    let mut pruned = false;
    for id in ids {
        // Frozen inputs and active recovery parents remain protected. A trimmed
        // historical chain keeps a visible reason on the surviving next segment.
        let protected:bool=c.query_row("SELECT EXISTS(SELECT 1 FROM runs child JOIN project_intents i ON i.user_id=child.user_id AND i.accepted_run_id=child.id WHERE child.user_id=?1 AND child.resumed_from_run_id=?2 AND i.desired_state='running')",params![owner,id],|r|r.get(0)).map_err(io_error)?;
        if protected {
            continue;
        }
        stage_files(c, owner, &id, &at)?;
        c.execute("UPDATE project_intents SET accepted_run_id=NULL WHERE user_id=?1 AND accepted_run_id=?2 AND desired_state='stopped'",params![owner,id]).map_err(io_error)?;
        c.execute("UPDATE runs SET health_json=json_insert(json_set(health_json,'$.state','degraded'),'$.reasons[#]','history recovery chain was pruned') WHERE user_id=?1 AND resumed_from_run_id=?2",params![owner,id]).map_err(io_error)?;
        c.execute(
            "UPDATE runs SET resumed_from_run_id=NULL WHERE user_id=?1 AND resumed_from_run_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute("DELETE FROM control_requests WHERE user_id=?1 AND EXISTS(SELECT 1 FROM json_each(result_json,'$.group.members') m WHERE json_extract(m.value,'$.runId')=?2)",params![owner,id]).map_err(io_error)?;
        c.execute(
            "DELETE FROM run_group_members WHERE user_id=?1 AND run_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute(
            "DELETE FROM runs WHERE user_id=?1 AND id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute("INSERT INTO project_retention(user_id,project_id,removed_runs,last_pruned_at) VALUES (?1,?2,1,?3) ON CONFLICT(user_id,project_id) DO UPDATE SET removed_runs=removed_runs+1,last_pruned_at=excluded.last_pruned_at",params![owner,project,at]).map_err(io_error)?;
        pruned = true;
    }
    let old=c.execute("DELETE FROM control_requests WHERE user_id=?1 AND created_at<?2 AND NOT EXISTS(SELECT 1 FROM json_each(result_json,'$.group.members') m JOIN project_intents i ON i.user_id=?1 AND i.accepted_run_id=json_extract(m.value,'$.runId') WHERE i.desired_state='running')",params![owner,cutoff]).map_err(io_error)?;
    if pruned || old > 0 {
        c.execute("INSERT INTO control_retention(user_id,epoch,expired_before) VALUES (?1,1,?2) ON CONFLICT(user_id) DO UPDATE SET epoch=epoch+1,expired_before=excluded.expired_before",params![owner,at]).map_err(io_error)?;
    }
    c.execute("DELETE FROM run_groups WHERE user_id=?1 AND NOT EXISTS(SELECT 1 FROM run_group_members m WHERE m.user_id=run_groups.user_id AND m.group_id=run_groups.id)",params![owner]).map_err(io_error)?;
    // Keep current, referenced by any retained run, and a limited edit history.
    c.execute("DELETE FROM project_revisions WHERE user_id=?1 AND project_id=?2 AND revision<(SELECT max(1,current_revision-255) FROM projects WHERE user_id=?1 AND id=?2) AND NOT EXISTS(SELECT 1 FROM runs r WHERE r.user_id=?1 AND r.project_id=?2 AND r.revision=project_revisions.revision)",params![owner,project]).map_err(io_error)?;
    prune_project_files(
        c,
        owner,
        project,
        "packet",
        retention.recent_bytes,
        Some((now - chrono::Duration::seconds(i64::from(retention.recent_seconds))).to_rfc3339()),
        &at,
    )?;
    prune_project_files(
        c,
        owner,
        project,
        "anomaly",
        retention.anomaly_bytes,
        None,
        &at,
    )?;
    Ok(())
}
fn prune_project_files(
    c: &Connection,
    owner: &str,
    project: &str,
    kind: &str,
    budget: u64,
    cutoff: Option<String>,
    at: &str,
) -> Result<()> {
    let mut total:u64=c.query_row("SELECT coalesce(sum(size_bytes),0) FROM artifact_indices WHERE user_id=?1 AND project_id=?2 AND kind=?3",params![owner,project,kind],|r|r.get(0)).map_err(io_error)?;
    let mut statement=c.prepare("SELECT id,run_id,relative_path,size_bytes,started_at,coalesce(ended_at,started_at) FROM artifact_indices WHERE user_id=?1 AND project_id=?2 AND kind=?3 AND size_bytes>0 ORDER BY started_at,id LIMIT 512").map_err(io_error)?;
    let rows = statement
        .query_map(params![owner, project, kind], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, u64>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
            ))
        })
        .map_err(io_error)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(io_error)?;
    drop(statement);
    for (id, run, relative, size, first, last) in rows {
        if total <= budget && cutoff.as_ref().is_none_or(|cutoff| &last >= cutoff) {
            continue;
        }
        crate::packet_journal::record_gap(
            c,
            owner,
            project,
            &run,
            if kind == "packet" {
                "projectPacketRetention"
            } else {
                "anomalyProjectRetention"
            },
            1,
            &first,
            &last,
        )?;
        c.execute("INSERT INTO gc_files(relative_path,queued_at) VALUES (?1,?2) ON CONFLICT(relative_path) DO NOTHING",params![relative,at]).map_err(io_error)?;
        c.execute(
            "DELETE FROM packet_entries WHERE user_id=?1 AND segment_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute(
            "DELETE FROM anomaly_contexts WHERE user_id=?1 AND artifact_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute("UPDATE artifact_indices SET size_bytes=0,gap_json='{\"state\":\"hostBudget\"}' WHERE id=?1",params![id]).map_err(io_error)?;
        total = total.saturating_sub(size);
    }
    Ok(())
}
fn enforce_budget(c: &Connection, budget: u64, now: chrono::DateTime<chrono::Utc>) -> Result<()> {
    // Bound metric detail across all retained runs, independently of packet
    // bytes. Per-run cumulative checkpoints are never derived from these rows.
    let rows: u64 = c
        .query_row("SELECT count(*) FROM metric_buckets", [], |r| r.get(0))
        .map_err(io_error)?;
    if rows > 100000 {
        let mut statement=c.prepare("SELECT rowid,user_id,project_id,run_id,bucket_at FROM metric_buckets ORDER BY bucket_at LIMIT ?1").map_err(io_error)?;
        let expired = statement
            .query_map(params![(rows - 100000).min(1024)], |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, String>(3)?,
                    r.get::<_, String>(4)?,
                ))
            })
            .map_err(io_error)?
            .collect::<std::result::Result<Vec<_>, _>>()
            .map_err(io_error)?;
        drop(statement);
        for (row, owner, project, run, at) in expired {
            crate::packet_journal::record_gap(
                c,
                &owner,
                &project,
                &run,
                "metricHostCapacity",
                1,
                &at,
                &now.to_rfc3339(),
            )?;
            c.execute("DELETE FROM metric_buckets WHERE rowid=?1", params![row])
                .map_err(io_error)?;
        }
    }
    let mut total: u64 = c
        .query_row(
            "SELECT coalesce(sum(size_bytes),0) FROM artifact_indices",
            [],
            |r| r.get(0),
        )
        .map_err(io_error)?;
    if total <= budget {
        return Ok(());
    }
    let mut statement=c.prepare("SELECT id,user_id,project_id,run_id,kind,relative_path,size_bytes,started_at,coalesce(ended_at,started_at) FROM artifact_indices WHERE size_bytes>0 AND coalesce(json_extract(gap_json,'$.state'),'')!='hostBudget' ORDER BY CASE kind WHEN 'packet' THEN 0 WHEN 'anomaly' THEN 1 ELSE 2 END,started_at,id LIMIT 512").map_err(io_error)?;
    let rows = statement
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, String>(2)?,
                r.get::<_, String>(3)?,
                r.get::<_, String>(4)?,
                r.get::<_, String>(5)?,
                r.get::<_, u64>(6)?,
                r.get::<_, String>(7)?,
                r.get::<_, String>(8)?,
            ))
        })
        .map_err(io_error)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(io_error)?;
    drop(statement);
    for (id, owner, project, run, _kind, relative, size, first, last) in rows {
        if total <= budget {
            break;
        }
        crate::packet_journal::record_gap(
            c,
            &owner,
            &project,
            &run,
            "hostBudget",
            1,
            &first,
            &last,
        )?;
        c.execute("INSERT INTO gc_files(relative_path,queued_at) VALUES (?1,?2) ON CONFLICT(relative_path) DO NOTHING",params![relative,now.to_rfc3339()]).map_err(io_error)?;
        c.execute(
            "DELETE FROM packet_entries WHERE user_id=?1 AND segment_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        c.execute(
            "DELETE FROM anomaly_contexts WHERE user_id=?1 AND artifact_id=?2",
            params![owner, id],
        )
        .map_err(io_error)?;
        // A small marker prevents startup reindexing an evicted packet and
        // keeps historical report unavailability explicit.
        c.execute("UPDATE artifact_indices SET size_bytes=0,gap_json='{\"state\":\"hostBudget\"}' WHERE id=?1",params![id]).map_err(io_error)?;
        total = total.saturating_sub(size);
    }
    Ok(())
}
pub(crate) async fn gc(db: &WorkspaceDatabase) -> Result<()> {
    let _files = db.artifact_files().read_owned().await;
    loop {
        let rows=db.call(|c| {
            // Yield the shared DB worker between small deletion batches so
            // monitor/control reads do not wait behind a retention backlog.
            let mut statement=c.prepare("SELECT relative_path FROM gc_files ORDER BY queued_at,relative_path LIMIT 8").map_err(io_error)?;
            statement.query_map([],|r|r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
        }).await?;
        if rows.is_empty() {
            break;
        }
        let root = db.root().to_owned();
        let files = rows.clone();
        tokio::task::spawn_blocking(move || {
            for relative in files {
                validate_path(&root, &relative)?;
                match std::fs::remove_file(root.join(relative)) {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(io_error(error)),
                }
            }
            Ok::<_, SimulatorError>(())
        })
        .await
        .map_err(io_error)??;
        db.transaction(move |tx| {
            for relative in rows {
                tx.execute("DELETE FROM artifact_indices WHERE relative_path=?1 AND kind!='report' AND json_extract(gap_json,'$.state')='hostBudget'",params![relative]).map_err(io_error)?;
                tx.execute("DELETE FROM gc_files WHERE relative_path=?1",params![relative]).map_err(io_error)?;
            }Ok(())
        }).await?;
    }
    Ok(())
}
fn validate_path(root: &Path, relative: &str) -> Result<()> {
    let Some((directory, name)) = relative.split_once('/') else {
        return Err(invalid("invalid managed artifact path", "artifact"));
    };
    if !matches!(directory, "packets" | "reports" | "anomalies")
        || name.is_empty()
        || name.contains('/')
        || name.contains("..")
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'.'))
    {
        return Err(invalid("invalid managed artifact path", "artifact"));
    }
    for path in [root.join(directory), root.join(relative)] {
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(invalid("managed artifacts cannot be symlinks", "artifact"));
        }
    }
    Ok(())
}

#[cfg(test)]
#[path = "retention_tests.rs"]
mod tests;
