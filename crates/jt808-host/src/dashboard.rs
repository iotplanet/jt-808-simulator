//! Account-scoped aggregates; no packet bodies, configuration text or credentials.
use crate::{
    AuthenticatedUser, ProjectRunService, ProjectSummary, WorkspaceDatabase,
    storage::{io_error, timestamp},
};
use jt808_protocol::Result;
use rusqlite::params;
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardProjects {
    pub total: u64,
    pub active: u64,
    pub auto_run: u64,
    pub continuous: u64,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardConfiguration {
    pub terminals: u64,
    pub tcp: u64,
    pub udp: u64,
    pub editions: BTreeMap<String, u64>,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardHistory {
    pub total: u64,
    pub passed: u64,
    pub failed: u64,
    pub cancelled: u64,
    pub interrupted: u64,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardResources {
    pub servers: u64,
    pub scenarios: u64,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardLive {
    pub run_ids: Vec<String>,
    pub terminals: u64,
    pub online: u64,
    pub reconnecting: u64,
    pub failed: u64,
    /// Decimal strings preserve long-running u64 counters across JS transports.
    pub traffic: BTreeMap<String, String>,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardRunDay {
    pub date: String,
    pub starts: u64,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardSnapshot {
    pub collected_at: String,
    pub projects: DashboardProjects,
    pub configuration: DashboardConfiguration,
    pub history: DashboardHistory,
    pub resources: DashboardResources,
    pub live: DashboardLive,
    pub recent_projects: Vec<ProjectSummary>,
    pub run_starts: Vec<DashboardRunDay>,
}

pub(crate) async fn collect(
    db: &WorkspaceDatabase,
    runs: &ProjectRunService,
    user: &AuthenticatedUser,
) -> Result<DashboardSnapshot> {
    let checked = user.clone();
    let (mut result, active) = db.call(move |c| {
        let tx = c.transaction().map_err(io_error)?;
        checked.validate_on(&tx)?;
        let owner = checked.id();
        let (total, auto_run, continuous) = tx.query_row(
            "SELECT count(*),coalesce(sum(p.auto_run),0),coalesce(sum(json_extract(v.config_json,'$.execution.duration.mode')='continuous'),0) FROM projects p JOIN project_revisions v ON v.user_id=p.user_id AND v.project_id=p.id AND v.revision=p.current_revision WHERE p.user_id=?1",
            params![owner], |r| Ok((r.get(0)?,r.get(1)?,r.get(2)?))).map_err(io_error)?;
        let mut statement = tx.prepare("SELECT id FROM runs WHERE user_id=?1 AND endpoints_released=0 ORDER BY id").map_err(io_error)?;
        let active = statement.query_map(params![owner], |r| r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<BTreeSet<_>,_>>().map_err(io_error)?;
        drop(statement);
        // Aggregate the saved current revision of EVERY owned project before pagination.
        // Extract only the group dimensions; resource/scenario source never leaves SQLite.
        let mut statement = tx.prepare("SELECT coalesce(json_extract(g.value,'$.server.transport'),json_extract(v.config_json,'$.profile.server.transport'),'tcp'),json_extract(g.value,'$.version'),sum(json_extract(g.value,'$.count')) FROM projects p JOIN project_revisions v ON v.user_id=p.user_id AND v.project_id=p.id AND v.revision=p.current_revision,json_each(v.config_json,'$.profile.groups') g WHERE p.user_id=?1 GROUP BY 1,2").map_err(io_error)?;
        let rows = statement.query_map(params![owner], |r| Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,u64>(2)?))).map_err(io_error)?;
        let mut configuration = DashboardConfiguration::default();
        for row in rows {
            let (transport, edition, count) = row.map_err(io_error)?;
            configuration.terminals += count;
            if transport == "tcp" { configuration.tcp += count; } else if transport == "udp" { configuration.udp += count; }
            *configuration.editions.entry(edition).or_default() += count;
        }
        drop(statement);
        let history = tx.query_row("SELECT count(*),coalesce(sum(outcome='passed'),0),coalesce(sum(outcome='failed'),0),coalesce(sum(outcome='cancelled'),0),coalesce(sum(outcome='interrupted'),0) FROM runs WHERE user_id=?1", params![owner], |r| Ok(DashboardHistory {total:r.get(0)?,passed:r.get(1)?,failed:r.get(2)?,cancelled:r.get(3)?,interrupted:r.get(4)?})).map_err(io_error)?;
        let resources = tx.query_row("SELECT coalesce(sum(kind='server'),0),coalesce(sum(kind='scenario'),0) FROM shared_resources WHERE user_id=?1 AND deleted=0",params![owner],|r|Ok(DashboardResources {servers:r.get(0)?,scenarios:r.get(1)?})).map_err(io_error)?;
        let mut statement = tx.prepare("SELECT p.id FROM projects p WHERE p.user_id=?1 ORDER BY EXISTS(SELECT 1 FROM runs r WHERE r.user_id=p.user_id AND r.project_id=p.id AND r.endpoints_released=0) DESC,p.updated_at DESC,p.id LIMIT 8").map_err(io_error)?;
        let ids = statement.query_map(params![owner],|r|r.get::<_,String>(0)).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        drop(statement);
        let recent_projects = ids.iter().map(|id|crate::projects::summary(&tx,owner,id)).collect::<Result<Vec<_>>>()?;
        let mut statement = tx.prepare("WITH RECURSIVE days(day,n) AS (SELECT date('now','-6 days'),0 UNION ALL SELECT date(day,'+1 day'),n+1 FROM days WHERE n<6)  ,counts AS (SELECT date(created_at) AS day,count(*) AS starts FROM runs WHERE user_id=?1 AND created_at>=date('now','-6 days') AND created_at<date('now','+1 day') GROUP BY 1) SELECT days.day,coalesce(counts.starts,0) FROM days LEFT JOIN counts ON counts.day=days.day ORDER BY days.day").map_err(io_error)?;
        let run_starts = statement.query_map(params![owner],|r|Ok(DashboardRunDay {date:r.get(0)?,starts:r.get(1)?})).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        drop(statement);
        tx.commit().map_err(io_error)?;
        Ok((DashboardSnapshot {
            collected_at:timestamp(), projects:DashboardProjects {total,active:active.len() as u64,auto_run,continuous}, configuration,history,resources,live:DashboardLive::default(),recent_projects,run_starts,
        },active))
    }).await?;
    result.live = runs.dashboard_live(user.id(), &active);
    result.collected_at = timestamp();
    Ok(result)
}

#[cfg(test)]
mod tests;
