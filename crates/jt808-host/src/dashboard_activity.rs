//! Optional, manual analytics: a short-lived WAL reader never queues on the writer.
use crate::{
    AuthenticatedUser, WorkspaceDatabase,
    storage::{invalid, io_error, timestamp},
};
use chrono::{DateTime, Utc};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::{Connection, OpenFlags, params};
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::Arc,
    time::{Duration, Instant},
};

const MAX_RUNS: usize = 2_000;
const MAX_BUCKETS: usize = 50_000;
const QUERY_BUDGET: Duration = Duration::from_millis(250);

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityCounts {
    pub sent_frames: String,
    pub received_frames: String,
    pub failed_operations: String,
    pub timed_out_operations: String,
    pub starts: String,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityHour {
    pub at: String,
    pub counts: ActivityCounts,
    pub has_metrics: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DashboardActivity {
    pub from: String,
    pub until: String,
    pub collected_at: String,
    pub hours: Vec<ActivityHour>,
}
#[derive(Default)]
struct Counts {
    sent: u128,
    received: u128,
    failed: u128,
    timeouts: u128,
    starts: u128,
    has_metrics: bool,
}
impl Counts {
    fn public(&self) -> ActivityCounts {
        ActivityCounts {
            sent_frames: self.sent.to_string(),
            received_frames: self.received.to_string(),
            failed_operations: self.failed.to_string(),
            timed_out_operations: self.timeouts.to_string(),
            starts: self.starts.to_string(),
        }
    }
}
fn budget_error() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Capacity,
        "活动数据较多，查询已停止；请缩短时间范围后重试。",
    )
}
fn parse_time(value: &str) -> Result<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|time| time.with_timezone(&Utc))
        .map_err(|_| invalid("activity time must be RFC3339", "time"))
}
pub(crate) async fn query(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    from: String,
    until: String,
    slot: Arc<tokio::sync::Semaphore>,
) -> Result<DashboardActivity> {
    let from = parse_time(&from)?;
    let until = parse_time(&until)?;
    if until <= from || until - from > chrono::Duration::days(32) {
        return Err(invalid(
            "activity range must be positive and at most 32 days",
            "time",
        ));
    }
    let permit = slot.try_acquire_owned().map_err(|_| {
        SimulatorError::new(
            ErrorCategory::Capacity,
            "已有活动热度查询正在执行，请稍后重试。",
        )
    })?;
    let root = db.root().to_owned();
    let user = user.clone();
    tokio::task::spawn_blocking(move || {
        let _permit = permit;
        let started = Instant::now();
        let path = root.join("workspace.sqlite3");
        if std::fs::symlink_metadata(&path)
            .map_err(io_error)?
            .file_type()
            .is_symlink()
        {
            return Err(invalid("database files cannot be symlinks", "database"));
        }
        let mut c = Connection::open_with_flags(
            path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .map_err(io_error)?;
        c.busy_timeout(Duration::from_millis(50))
            .map_err(io_error)?;
        c.progress_handler(1_000, Some(move || started.elapsed() >= QUERY_BUDGET));
        let result = collect(&mut c, &user, from, until, started);
        if started.elapsed() >= QUERY_BUDGET {
            Err(budget_error())
        } else {
            result
        }
    })
    .await
    .map_err(io_error)?
}
fn collect(
    c: &mut Connection,
    user: &AuthenticatedUser,
    from: DateTime<Utc>,
    until: DateTime<Utc>,
    started: Instant,
) -> Result<DashboardActivity> {
    let tx = c.transaction().map_err(io_error)?;
    user.validate_on(&tx)?;
    let mut hours = BTreeMap::<i64, Counts>::new();
    // Index seeks use (user, run, terminal, bucket). Only the existing aggregate
    // terminal_id='' is read: adding per-terminal buckets would double-count.
    let mut runs = tx.prepare("SELECT id,created_at FROM runs WHERE user_id=?1 AND created_at<?2 AND updated_at>=?3 LIMIT ?4").map_err(io_error)?;
    let mut run_rows = runs
        .query(params![
            user.id(),
            until.to_rfc3339(),
            from.to_rfc3339(),
            MAX_RUNS + 1
        ])
        .map_err(io_error)?;
    let mut metrics = tx.prepare("SELECT bucket_at,counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND terminal_id='' AND bucket_at>=?3 AND bucket_at<?4 LIMIT ?5").map_err(io_error)?;
    let mut read = 0;
    let mut run_count = 0;
    while let Some(run) = run_rows.next().map_err(io_error)? {
        run_count += 1;
        if run_count > MAX_RUNS || started.elapsed() >= QUERY_BUDGET {
            return Err(budget_error());
        }
        let id: String = run.get(0).map_err(io_error)?;
        let created: String = run.get(1).map_err(io_error)?;
        let created = parse_time(&created)?;
        if created >= from && created < until {
            hours
                .entry((created - from).num_seconds() / 3600)
                .or_default()
                .starts += 1;
        }
        let mut rows = metrics
            .query(params![
                user.id(),
                id,
                from.to_rfc3339(),
                until.to_rfc3339(),
                MAX_BUCKETS - read + 1
            ])
            .map_err(io_error)?;
        while let Some(row) = rows.next().map_err(io_error)? {
            read += 1;
            if read > MAX_BUCKETS || started.elapsed() >= QUERY_BUDGET {
                return Err(budget_error());
            }
            let at: String = row.get(0).map_err(io_error)?;
            let at = parse_time(&at)?;
            let text: String = row.get(1).map_err(io_error)?;
            let value: serde_json::Value = serde_json::from_str(&text).map_err(io_error)?;
            let n = |key| {
                value
                    .get(key)
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0) as u128
            };
            let cell = hours.entry((at - from).num_seconds() / 3600).or_default();
            cell.sent += n("sentFrames");
            cell.received += n("receivedFrames");
            cell.failed += n("failedOperations");
            cell.timeouts += n("timedOutOperations");
            cell.has_metrics = true;
        }
    }
    Ok(DashboardActivity {
        from: from.to_rfc3339(),
        until: until.to_rfc3339(),
        collected_at: timestamp(),
        hours: hours
            .into_iter()
            .map(|(hour, counts)| ActivityHour {
                at: (from + chrono::Duration::hours(hour)).to_rfc3339(),
                counts: counts.public(),
                has_metrics: counts.has_metrics,
            })
            .collect(),
    })
}

#[cfg(test)]
mod tests;
