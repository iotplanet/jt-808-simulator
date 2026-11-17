use crate::storage::{invalid, io_error};
use crate::{AuthenticatedUser, PacketQuery, RetentionPolicy, WorkspaceDatabase};
use jt808_protocol::Result;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricBucket {
    pub terminal_id: String,
    pub bucket_at: String,
    pub bucket_seconds: u32,
    pub counts: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricHistory {
    pub buckets: Vec<MetricBucket>,
    pub next: Option<crate::PacketCursor>,
    pub cumulative: BTreeMap<String, Value>,
    pub gaps: Vec<crate::PacketGap>,
}

pub(crate) fn sample(
    c: &mut Connection,
    owner: &str,
    project: &str,
    run: &str,
    at: chrono::DateTime<chrono::Utc>,
    version: u64,
    retention: &RetentionPolicy,
    counts: BTreeMap<String, Value>,
) -> Result<()> {
    let tx = c.transaction().map_err(io_error)?;
    let unfinished:bool=tx.query_row("SELECT EXISTS(SELECT 1 FROM runs WHERE user_id=?1 AND project_id=?2 AND id=?3 AND lifecycle!='finished')",params![owner,project,run],|r|r.get(0)).map_err(io_error)?;
    if !unfinished {
        return Ok(());
    }
    let seconds = retention.metric_bucket_seconds;
    let bucket = at.timestamp().div_euclid(i64::from(seconds)) * i64::from(seconds);
    let bucket = chrono::DateTime::from_timestamp(bucket, 0)
        .ok_or_else(|| io_error("metric bucket overflow"))?
        .to_rfc3339();
    let mut previous_statement = tx.prepare_cached("SELECT sample_version,sample_at,counts_json FROM metric_checkpoints WHERE user_id=?1 AND run_id=?2 AND terminal_id=?3").map_err(io_error)?;
    let mut current_statement = tx.prepare_cached("SELECT counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND terminal_id=?3 AND bucket_at=?4 AND bucket_seconds=?5").map_err(io_error)?;
    let mut bucket_statement = tx.prepare_cached("INSERT INTO metric_buckets(user_id,project_id,run_id,terminal_id,bucket_at,bucket_seconds,counts_json) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(user_id,run_id,terminal_id,bucket_at,bucket_seconds) DO UPDATE SET counts_json=excluded.counts_json").map_err(io_error)?;
    let mut checkpoint_statement = tx.prepare_cached("INSERT INTO metric_checkpoints(user_id,project_id,run_id,terminal_id,sample_at,sample_version,counts_json) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(user_id,run_id,terminal_id) DO UPDATE SET sample_at=excluded.sample_at,sample_version=excluded.sample_version,counts_json=excluded.counts_json").map_err(io_error)?;
    for (terminal, counts) in counts {
        let previous: Option<(u64, String, String)> = previous_statement
            .query_row(params![owner, run, terminal], |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })
            .optional()
            .map_err(io_error)?;
        if previous.as_ref().is_some_and(|p| p.0 >= version) {
            continue;
        }
        let baseline = previous
            .as_ref()
            .map(|p| serde_json::from_str(&p.2).map_err(io_error))
            .transpose()?
            .unwrap_or_else(|| json!({}));
        let delta = combine(&counts, &baseline, true);
        let current: Option<String> = current_statement
            .query_row(params![owner, run, terminal, bucket, seconds], |r| r.get(0))
            .optional()
            .map_err(io_error)?;
        let current = current
            .map(|t| serde_json::from_str(&t).map_err(io_error))
            .transpose()?
            .unwrap_or_else(|| json!({}));
        let merged = combine(&current, &delta, false);
        bucket_statement
            .execute(params![
                owner,
                project,
                run,
                terminal,
                bucket,
                seconds,
                merged.to_string()
            ])
            .map_err(io_error)?;
        checkpoint_statement
            .execute(params![
                owner,
                project,
                run,
                terminal,
                at.to_rfc3339(),
                version,
                counts.to_string()
            ])
            .map_err(io_error)?;
        if let Some((_, last, _)) = previous {
            let last_at = chrono::DateTime::parse_from_rfc3339(&last).map_err(io_error)?;
            if at.signed_duration_since(last_at).num_seconds() > i64::from(seconds) * 2 {
                crate::packet_journal::record_gap(
                    &tx,
                    owner,
                    project,
                    run,
                    "metricSamplingGap",
                    0,
                    &last,
                    &at.to_rfc3339(),
                )?;
            }
        }
    }
    drop((
        previous_statement,
        current_statement,
        bucket_statement,
        checkpoint_statement,
    ));
    tx.commit().map_err(io_error)
}
fn combine(a: &Value, b: &Value, subtract: bool) -> Value {
    if let Some(map) = a.as_object() {
        let mut result = serde_json::Map::new();
        for (key, value) in map {
            result.insert(
                key.clone(),
                combine(value, b.get(key).unwrap_or(&Value::Null), subtract),
            );
        }
        if !subtract && let Some(map) = b.as_object() {
            for (key, value) in map {
                if !result.contains_key(key) {
                    result.insert(key.clone(), value.clone());
                }
            }
        }
        Value::Object(result)
    } else {
        let a = a.as_u64().unwrap_or(0);
        let b = b.as_u64().unwrap_or(0);
        json!(if subtract {
            a.saturating_sub(b)
        } else {
            a.saturating_add(b)
        })
    }
}

pub(crate) fn compact(
    c: &mut Connection,
    owner: &str,
    project: &str,
    run: &str,
    now: chrono::DateTime<chrono::Utc>,
    retention: &RetentionPolicy,
) -> Result<()> {
    let tx = c.transaction().map_err(io_error)?;
    let cutoff = (now - chrono::Duration::seconds(i64::from(retention.metric_retention_seconds)))
        .to_rfc3339();
    let expired = tx
        .execute(
            "DELETE FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND bucket_at<?3",
            params![owner, run, cutoff],
        )
        .map_err(io_error)?;
    if expired > 0 {
        crate::packet_journal::record_gap(
            &tx,
            owner,
            project,
            run,
            "metricRetention",
            expired as u64,
            &cutoff,
            &now.to_rfc3339(),
        )?;
    }
    let coarse = retention.metric_bucket_seconds.saturating_mul(60).max(3600);
    let fine_cutoff = (now - chrono::Duration::days(1)).to_rfc3339();
    let mut statement=tx.prepare("SELECT terminal_id,bucket_at,bucket_seconds,counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND bucket_at<?3 AND bucket_seconds<?4 ORDER BY bucket_at LIMIT 256").map_err(io_error)?;
    let rows = statement
        .query_map(params![owner, run, fine_cutoff, coarse], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, String>(1)?,
                r.get::<_, u32>(2)?,
                r.get::<_, String>(3)?,
            ))
        })
        .map_err(io_error)?
        .collect::<std::result::Result<Vec<_>, _>>()
        .map_err(io_error)?;
    drop(statement);
    for (terminal, at, seconds, text) in rows {
        let parsed = chrono::DateTime::parse_from_rfc3339(&at).map_err(io_error)?;
        let start = parsed.timestamp().div_euclid(i64::from(coarse)) * i64::from(coarse);
        let start = chrono::DateTime::from_timestamp(start, 0)
            .ok_or_else(|| io_error("metric bucket overflow"))?
            .to_rfc3339();
        let value: Value = serde_json::from_str(&text).map_err(io_error)?;
        let existing:Option<String>=tx.query_row("SELECT counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND terminal_id=?3 AND bucket_at=?4 AND bucket_seconds=?5",params![owner,run,terminal,start,coarse],|r|r.get(0)).optional().map_err(io_error)?;
        let existing = existing
            .map(|s| serde_json::from_str(&s).map_err(io_error))
            .transpose()?
            .unwrap_or_else(|| json!({}));
        tx.execute("INSERT INTO metric_buckets(user_id,project_id,run_id,terminal_id,bucket_at,bucket_seconds,counts_json) VALUES (?1,?2,?3,?4,?5,?6,?7) ON CONFLICT(user_id,run_id,terminal_id,bucket_at,bucket_seconds) DO UPDATE SET counts_json=excluded.counts_json",params![owner,project,run,terminal,start,coarse,combine(&existing,&value,false).to_string()]).map_err(io_error)?;
        tx.execute("DELETE FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND terminal_id=?3 AND bucket_at=?4 AND bucket_seconds=?5",params![owner,run,terminal,at,seconds]).map_err(io_error)?;
    }
    let count: u64 = tx
        .query_row(
            "SELECT count(*) FROM metric_buckets WHERE user_id=?1 AND run_id=?2",
            params![owner, run],
            |r| r.get(0),
        )
        .map_err(io_error)?;
    if count > 20000 {
        tx.execute("DELETE FROM metric_buckets WHERE rowid IN (SELECT rowid FROM metric_buckets WHERE user_id=?1 AND run_id=?2 ORDER BY bucket_at LIMIT ?3)",params![owner,run,count-20000]).map_err(io_error)?;
        crate::packet_journal::record_gap(
            &tx,
            owner,
            project,
            run,
            "metricCapacity",
            count - 20000,
            &cutoff,
            &now.to_rfc3339(),
        )?;
    }
    tx.commit().map_err(io_error)
}
pub(crate) async fn query(
    db: &WorkspaceDatabase,
    user: &AuthenticatedUser,
    run: String,
    query: PacketQuery,
) -> Result<MetricHistory> {
    if !(1..=100).contains(&query.limit) {
        return Err(invalid("metric page limit must be 1..100", "limit"));
    }
    let from = query
        .from
        .as_deref()
        .map(crate::packet_journal::canonical_time)
        .transpose()?;
    let until = query
        .until
        .as_deref()
        .map(crate::packet_journal::canonical_time)
        .transpose()?;
    if from
        .as_ref()
        .zip(until.as_ref())
        .is_some_and(|(a, b)| a > b)
    {
        return Err(invalid("metric time range is inverted", "time"));
    }
    // The packet-query envelope is shared, but metric cursor IDs are opaque
    // (terminal,bucket width) tuples. Time alone would skip other terminals in
    // the same bucket, and an offset changes underneath downsampling/retention.
    let before = query
        .before
        .map(|cursor| {
            let time = crate::packet_journal::canonical_time(&cursor.timestamp)?;
            let (terminal, seconds): (String, u32) = serde_json::from_str(&cursor.event_id)
                .map_err(|_| invalid("invalid metric cursor", "before"))?;
            if terminal.len() > 256 || seconds == 0 {
                return Err(invalid("invalid metric cursor", "before"));
            }
            Ok((time, terminal, seconds))
        })
        .transpose()?;
    let user = user.clone();
    db.call(move |c| {
        user.validate_on(c)?;crate::projects::run_summary(c,user.id(),&run)?;
        let mut statement=c.prepare("SELECT terminal_id,bucket_at,bucket_seconds,counts_json FROM metric_buckets WHERE user_id=?1 AND run_id=?2 AND (?3 IS NULL OR terminal_id=?3) AND (?4 IS NULL OR julianday(bucket_at)>=julianday(?4)) AND (?5 IS NULL OR julianday(bucket_at)<=julianday(?5)) AND (?6 IS NULL OR (julianday(bucket_at),terminal_id,bucket_seconds)<(julianday(?6),?7,?8)) ORDER BY julianday(bucket_at) DESC,terminal_id DESC,bucket_seconds DESC LIMIT ?9").map_err(io_error)?;
        let rows=statement.query_map(params![user.id(),run,query.terminal_id,from,until,before.as_ref().map(|b|&b.0),before.as_ref().map(|b|&b.1),before.as_ref().map(|b|b.2),query.limit+1],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,u32>(2)?,r.get::<_,String>(3)?))).map_err(io_error)?;
        let mut buckets=rows.map(|r| {let (terminal_id,bucket_at,bucket_seconds,text)=r.map_err(io_error)?;Ok(MetricBucket {terminal_id,bucket_at,bucket_seconds,counts:serde_json::from_str(&text).map_err(io_error)?})}).collect::<Result<Vec<_>>>()?;
        let more = buckets.len() > query.limit as usize;
        buckets.truncate(query.limit as usize);
        let next = if more {buckets.last().map(|bucket| crate::PacketCursor {timestamp:bucket.bucket_at.clone(),event_id:serde_json::to_string(&(&bucket.terminal_id,bucket.bucket_seconds)).expect("metric cursor")})}else{None};
        let mut statement=c.prepare("SELECT terminal_id,counts_json FROM metric_checkpoints WHERE user_id=?1 AND run_id=?2 AND (?3 IS NULL OR terminal_id=?3) LIMIT 1001").map_err(io_error)?;
        let rows=statement.query_map(params![user.id(),run,query.terminal_id],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?))).map_err(io_error)?;
        let cumulative=rows.map(|r| {let (id,text)=r.map_err(io_error)?;Ok((id,serde_json::from_str(&text).map_err(io_error)?))}).collect::<Result<BTreeMap<_,_>>>()?;
        let mut statement=c.prepare("SELECT reason,first_at,last_at,affected_events FROM packet_gaps WHERE user_id=?1 AND run_id=?2 AND reason LIKE 'metric%' ORDER BY reason LIMIT 8").map_err(io_error)?;
        let gaps=statement.query_map(params![user.id(),run],|r|Ok(crate::PacketGap {reason:r.get(0)?,first_at:r.get(1)?,last_at:r.get(2)?,affected_events:r.get(3)?})).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)?;
        Ok(MetricHistory {buckets,next,cumulative,gaps})
    }).await
}
