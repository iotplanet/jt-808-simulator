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
    io::Read,
    path::{Path, PathBuf},
};

const MAX_REPORT_BYTES: u64 = 128 * 1024 * 1024;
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
    let target = path(root, run, relative)?;
    let file = File::open(target)
        .map_err(|_| io_error("report file is missing or unreadable; retained report has a gap"))?;
    let size = file.metadata().map_err(io_error)?.len();
    if size != expected_size || size > MAX_REPORT_BYTES {
        return Err(io_error("report size mismatch; retained report has a gap"));
    }
    let mut bytes = Vec::with_capacity(size as usize);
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
            let result = read(db.root().to_owned(), run.clone(), relative, size, checksum).await;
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
