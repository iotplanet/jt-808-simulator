//! Immutable indexed reports, with atomic file publication before metadata.
use crate::storage::{atomic_write, invalid, io_error};
use crate::{HealthState, RunHealth, WorkspaceDatabase};
use jt808_protocol::Result;
use jt808_scenario::RunReport;
use rusqlite::params;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::File,
    io::{self, Read, Write},
    path::{Path, PathBuf},
};

const MAX_REPORT_BYTES: u64 = 128 * 1024 * 1024;

struct LimitedBuffer {
    bytes: Vec<u8>,
    limit: usize,
    exceeded: bool,
}
impl Write for LimitedBuffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > self.limit.saturating_sub(self.bytes.len()) {
            self.exceeded = true;
            return Err(io::Error::other("report exceeds byte budget"));
        }
        self.bytes.extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}
fn bounded_json(report: &RunReport, limit: usize) -> Result<Option<Vec<u8>>> {
    let mut output = LimitedBuffer {
        bytes: Vec::new(),
        limit,
        exceeded: false,
    };
    match serde_json::to_writer(&mut output, report) {
        Ok(()) => Ok(Some(output.bytes)),
        Err(_) if output.exceeded => Ok(None),
        Err(error) => Err(io_error(error)),
    }
}

/// Deterministic size failures must not repeatedly allocate an oversized final report.
/// Preserve cumulative comparison results, explicitly omit evidence and publish a valid report.
pub(crate) fn encode_for_storage(mut report: RunReport, limit: usize) -> Result<(Vec<u8>, bool)> {
    if let Some(bytes) = bounded_json(&report, limit)? {
        return Ok((bytes, false));
    }
    let removed = report
        .integrations
        .get_mut("comparison")
        .and_then(Value::as_object_mut)
        .map(|comparison| {
            let removed = comparison
                .get_mut("records")
                .and_then(Value::as_array_mut)
                .map(|records| {
                    let count = records.len();
                    records.clear();
                    count
                })
                .unwrap_or(0);
            let dropped = comparison
                .get("droppedRecords")
                .and_then(Value::as_u64)
                .unwrap_or(0);
            comparison.insert(
                "droppedRecords".into(),
                (dropped.saturating_add(removed as u64)).into(),
            );
            comparison.insert("retainedBytes".into(), 0.into());
            removed
        })
        .unwrap_or(0);
    if removed > 0 {
        report.history_gap = true;
        report.integrations.insert("reportRetention".into(), serde_json::json!({
            "reason":"reportByteBudget", "omittedComparisonRecords":removed,
            "byteCapacity":limit,
            "message":"Reference comparison evidence was omitted to fit the report budget; cumulative results are unchanged."
        }));
        if let Some(bytes) = bounded_json(&report, limit)? {
            return Ok((bytes, true));
        }
    }
    Err(io_error(
        "report exceeded the host artifact size limit after reference evidence compaction",
    ))
}

pub(crate) async fn encode(report: RunReport) -> Result<(Vec<u8>, bool)> {
    tokio::task::spawn_blocking(move || encode_for_storage(report, MAX_REPORT_BYTES as usize))
        .await
        .map_err(io_error)?
}
pub(crate) struct PublishedReport {
    pub relative: String,
    pub checksum: String,
    pub size: u64,
}
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 128 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
}
fn directory(root: &Path) -> Result<PathBuf> {
    let path = root.join("reports");
    if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink() || !m.is_dir()) {
        return Err(invalid("invalid report directory", "report"));
    }
    std::fs::create_dir_all(&path).map_err(io_error)?;
    Ok(path)
}
fn path(root: &Path, run: &str, relative: &str) -> Result<PathBuf> {
    if !valid_id(run) || relative != format!("reports/{run}.json") {
        return Err(invalid("invalid report artifact reference", "report"));
    }
    let path = directory(root)?.join(format!("{run}.json"));
    if std::fs::symlink_metadata(&path).is_ok_and(|m| !m.is_file() || m.file_type().is_symlink()) {
        return Err(invalid("report must be a regular file", "report"));
    }
    Ok(path)
}
fn checksum(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub(crate) async fn publish(
    root: PathBuf,
    run: String,
    content: Vec<u8>,
    fault: u8,
) -> Result<PublishedReport> {
    tokio::task::spawn_blocking(move || {
        let size = content.len() as u64;
        if size > MAX_REPORT_BYTES {
            return Err(io_error("report exceeded the host artifact size limit"));
        }
        let report: RunReport = serde_json::from_slice(&content).map_err(io_error)?;
        if report.run_id != run {
            return Err(io_error("report identity mismatch"));
        }
        let relative = format!("reports/{run}.json");
        let target = path(&root, &run, &relative)?;
        #[cfg(test)]
        if crate::process_crash_tests::selected("reportHalfWritten") {
            let temporary = target.parent().unwrap().join(".process-crash.tmp");
            std::fs::write(&temporary, &content[..content.len() / 2]).map_err(io_error)?;
            File::open(&temporary)
                .and_then(|f| f.sync_all())
                .map_err(io_error)?;
            crate::process_crash_tests::pause("reportHalfWritten");
        }
        #[cfg(test)]
        if fault == 1 {
            // Model a process ending during an atomic write. Deliberately leave
            // its half-file for startup reconciliation to collect.
            std::fs::write(
                target
                    .parent()
                    .unwrap()
                    .join(format!(".{}.tmp", crate::storage::identity())),
                &content[..content.len() / 2],
            )
            .map_err(io_error)?;
            return Err(io_error("injected report write interruption"));
        }
        atomic_write(&target, &content)?;
        #[cfg(test)]
        crate::process_crash_tests::pause("reportPublished");
        #[cfg(test)]
        if fault == 2 {
            return Err(io_error("injected interruption after report publication"));
        }
        let _ = fault;
        Ok(PublishedReport {
            relative,
            checksum: checksum(&content),
            size,
        })
    })
    .await
    .map_err(io_error)?
}

pub(crate) async fn read(
    root: PathBuf,
    run: String,
    relative: String,
    expected_size: u64,
    expected_checksum: String,
) -> Result<Value> {
    tokio::task::spawn_blocking(move || {
        read_sync(&root, &run, &relative, expected_size, &expected_checksum)
    })
    .await
    .map_err(io_error)?
}
fn read_sync(
    root: &Path,
    run: &str,
    relative: &str,
    expected_size: u64,
    expected_checksum: &str,
) -> Result<Value> {
    let file = indexed_file(root, run, relative, expected_size)?;
    let mut bytes = Vec::with_capacity(expected_size as usize);
    file.take(MAX_REPORT_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(io_error)?;
    if checksum(&bytes) != expected_checksum {
        return Err(io_error(
            "report checksum mismatch; retained report has a gap",
        ));
    }
    let report: RunReport = serde_json::from_slice(&bytes)
        .map_err(|_| io_error("report document is invalid; retained report has a gap"))?;
    if report.run_id != run {
        return Err(io_error(
            "report identity mismatch; retained report has a gap",
        ));
    }
    serde_json::from_slice(&bytes).map_err(io_error)
}

fn indexed_file(root: &Path, run: &str, relative: &str, expected_size: u64) -> Result<File> {
    let target = path(root, run, relative)?;
    let file = File::open(target)
        .map_err(|_| io_error("report file is missing or unreadable; retained report has a gap"))?;
    let size = file.metadata().map_err(io_error)?.len();
    if size != expected_size || size > MAX_REPORT_BYTES {
        return Err(io_error("report size mismatch; retained report has a gap"));
    }
    Ok(file)
}

/// Indexed reports were validated before atomic publication. Matching all bytes
/// against that seal proves they are unchanged without decoding their JSON again.
/// Keep startup memory independent of report size; reads still validate the body.
fn verify_indexed_sync(
    root: &Path,
    run: &str,
    relative: &str,
    expected_size: u64,
    expected_checksum: &str,
) -> Result<()> {
    let mut file = indexed_file(root, run, relative, expected_size)?.take(expected_size + 1);
    let mut hash = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    let mut size = 0;
    loop {
        let read = match file.read(&mut buffer) {
            Ok(read) => read,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => return Err(io_error(error)),
        };
        if read == 0 {
            break;
        }
        size += read as u64;
        hash.update(&buffer[..read]);
    }
    if size != expected_size || format!("{:x}", hash.finalize()) != expected_checksum {
        return Err(io_error(
            "report checksum mismatch; retained report has a gap",
        ));
    }
    Ok(())
}

pub(crate) async fn reconcile(db: &WorkspaceDatabase) -> Result<()> {
    let root = db.root().to_owned();
    // Scan only names, and resolve one file at a time. Report bodies are never
    // loaded into one unbounded startup list.
    let (files, mut names) = tokio::sync::mpsc::channel(8);
    let scan = tokio::task::spawn_blocking(move || {
        for entry in std::fs::read_dir(directory(&root)?).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            if !entry.file_type().map_err(io_error)?.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().into_owned();
            if files.blocking_send(name).is_err() {
                break;
            }
        }
        Ok::<_, jt808_protocol::SimulatorError>(())
    });
    while let Some(name) = names.recv().await {
        let temporary = name.starts_with('.') && name.ends_with(".tmp");
        let report = name.strip_suffix(".json").is_some_and(valid_id);
        if !temporary && !report {
            continue;
        }
        let relative = format!("reports/{name}");
        let selected = relative.clone();
        let indexed:bool=db.call(move |c|c.query_row("SELECT EXISTS(SELECT 1 FROM artifact_indices WHERE kind='report' AND relative_path=?1)",params![selected],|r|r.get(0)).map_err(io_error)).await?;
        if !indexed {
            let root = db.root().to_owned();
            tokio::task::spawn_blocking(move || {
                std::fs::remove_file(directory(&root)?.join(name)).map_err(io_error)
            })
            .await
            .map_err(io_error)??;
        }
    }
    scan.await.map_err(io_error)??;
    // A bounded metadata page avoids loading all historical report indices.
    let mut after = String::new();
    loop {
        let cursor = after.clone();
        let rows=db.call(move |c| {
            let mut statement=c.prepare("SELECT id,user_id,run_id,relative_path,size_bytes,checksum FROM artifact_indices WHERE kind='report' AND id>?1 ORDER BY id LIMIT 64").map_err(io_error)?;
            statement.query_map(params![cursor],|r|Ok((r.get::<_,String>(0)?,r.get::<_,String>(1)?,r.get::<_,String>(2)?,r.get::<_,String>(3)?,r.get::<_,u64>(4)?,r.get::<_,String>(5)?))).map_err(io_error)?.collect::<std::result::Result<Vec<_>,_>>().map_err(io_error)
        }).await?;
        if rows.is_empty() {
            break;
        }
        for (id, owner, run, relative, size, checksum) in rows {
            after = id.clone();
            let root = db.root().to_owned();
            let selected_run = run.clone();
            let result = tokio::task::spawn_blocking(move || {
                verify_indexed_sync(&root, &selected_run, &relative, size, &checksum)
            })
            .await
            .map_err(io_error)
            .and_then(|result| result);
            if result.is_err() {
                db.transaction(move |tx| {
                    tx.execute("UPDATE artifact_indices SET gap_json='{\"reason\":\"reportMissingOrCorrupt\"}' WHERE id=?1 AND user_id=?2",params![id,owner]).map_err(io_error)?;
                    let text:String=tx.query_row("SELECT health_json FROM runs WHERE user_id=?1 AND id=?2",params![owner,run],|r|r.get(0)).map_err(io_error)?;
                    let mut health:RunHealth=serde_json::from_str(&text).map_err(io_error)?;
                    health.state=HealthState::Degraded;
                    if !health.reasons.iter().any(|r|r=="report missing or corrupt") {health.reasons.push("report missing or corrupt".into());}
                    tx.execute("UPDATE runs SET health_json=?1 WHERE user_id=?2 AND id=?3",params![serde_json::to_string(&health).map_err(io_error)?,owner,run]).map_err(io_error)?;Ok(())
                }).await?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn report() -> RunReport {
        serde_json::from_value(json!({
            "formatVersion":1,"runId":"report-budget-test",
            "startedAt":"2026-01-01T00:00:00Z","endedAt":"2026-01-01T00:01:00Z",
            "outcome":"cancelled",
            "effectiveConfig":serde_json::from_str::<Value>(include_str!("../../../examples/mixed-profile.json")).unwrap(),
            "groupPlan":[],"environment":{},"metrics":{"sentMessages":123},
            "terminals":[],"failures":[],"droppedEvents":0,"droppedFailureSamples":0,
            "lastSavedAt":null,"historyGap":false,
            "integrations":{"comparison":{"counts":{"completed":100,"different":7},"requiredFailures":7,
                "finished":true,"records":[{"trace":"x".repeat(128*1024)}],"droppedRecords":4,"retainedBytes":131072}}
        })).unwrap()
    }

    #[tokio::test]
    async fn startup_seals_detect_same_size_changes_beyond_the_stream_buffer() {
        let root =
            std::env::temp_dir().join(format!("jt808-report-seal-{}", crate::storage::identity()));
        let original = report();
        let run = original.run_id.clone();
        let bytes = serde_json::to_vec(&original).unwrap();
        let published = publish(root.clone(), run.clone(), bytes.clone(), 0)
            .await
            .unwrap();
        let verify = || {
            verify_indexed_sync(
                &root,
                &run,
                &published.relative,
                published.size,
                &published.checksum,
            )
        };
        verify().unwrap();
        let file = root.join(&published.relative);
        let mut changed = bytes.clone();
        assert_eq!(changed[100_000], b'x');
        changed[100_000] = b'y';
        assert!(serde_json::from_slice::<RunReport>(&changed).is_ok());
        std::fs::write(&file, &changed).unwrap();
        assert!(verify().unwrap_err().message.contains("checksum mismatch"));
        assert!(
            read_sync(
                &root,
                &run,
                &published.relative,
                published.size,
                &published.checksum
            )
            .is_err()
        );
        assert_eq!(std::fs::read(&file).unwrap(), changed);
        std::fs::write(&file, &bytes).unwrap();
        verify().unwrap();
        assert_eq!(
            read_sync(
                &root,
                &run,
                &published.relative,
                published.size,
                &published.checksum
            )
            .unwrap(),
            serde_json::from_slice::<Value>(&bytes).unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn report_budget_omits_reference_evidence_once_and_preserves_outcome_and_counts() {
        let original = report();
        let expected_metrics = original.metrics.clone();
        let expected_config = original.effective_config.clone();
        let (bytes, omitted) = encode_for_storage(original, 16 * 1024).unwrap();
        assert!(omitted);
        assert!(bytes.len() <= 16 * 1024);
        let restored: RunReport = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(restored.outcome, jt808_scenario::RunOutcome::Cancelled);
        assert_eq!(restored.metrics, expected_metrics);
        assert_eq!(restored.effective_config, expected_config);
        assert!(restored.history_gap);
        assert_eq!(
            restored.integrations["comparison"]["counts"]["completed"],
            100
        );
        assert_eq!(restored.integrations["comparison"]["requiredFailures"], 7);
        assert_eq!(restored.integrations["comparison"]["records"], json!([]));
        assert_eq!(restored.integrations["comparison"]["droppedRecords"], 5);
        assert_eq!(
            restored.integrations["reportRetention"]["omittedComparisonRecords"],
            1
        );
        let (again, omitted_again) = encode_for_storage(restored, 16 * 1024).unwrap();
        assert!(!omitted_again);
        assert_eq!(bytes, again);
    }

    #[test]
    fn bounded_writer_stops_before_growing_past_limit_and_small_reports_are_unchanged() {
        let original = report();
        assert!(bounded_json(&original, 16 * 1024).unwrap().is_none());
        let mut small = original;
        small.integrations.clear();
        let expected = serde_json::to_vec(&small).unwrap();
        let (bytes, omitted) = encode_for_storage(small, 16 * 1024).unwrap();
        assert!(!omitted);
        assert_eq!(bytes, expected);
    }
}
