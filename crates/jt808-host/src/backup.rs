//! Local maintenance only. Snapshot SQLite through its online backup API and
//! pin immutable artifact inodes before copying. Manifest publication is last.
use crate::{
    WorkspaceDatabase,
    database::{SCHEMA_VERSION, workspace_sql_error},
    storage::{Storage, atomic_write, identity, invalid, io_error, timestamp, workspace_io_error},
};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use rusqlite::{
    Connection, OpenFlags,
    backup::{Backup, StepResult},
    params,
};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::{Component, Path, PathBuf},
};

const MAX_MANIFEST: u64 = 64 * 1024 * 1024;
const MAX_FILES: usize = 100_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupFile {
    pub relative_path: String,
    pub size_bytes: u64,
    pub checksum: Option<String>,
    pub included: bool,
    pub gap: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BackupManifest {
    pub format_version: u32,
    pub id: String,
    pub schema_version: u32,
    pub snapshot_at: String,
    pub completed_at: String,
    pub boundary: String,
    pub files: Vec<BackupFile>,
}

impl WorkspaceDatabase {
    /// Trusted local host entry, deliberately absent from authenticated project
    /// RPC: a complete workspace backup includes all users and password hashes.
    pub async fn backup(&self, destination: impl AsRef<Path>) -> Result<BackupManifest> {
        let root = self.root().to_owned();
        let destination = destination.as_ref().to_owned();
        let selected = destination.clone();
        let guard = self.artifact_files().write_owned().await;
        let (pins, manifest) = tokio::task::spawn_blocking(move || {
            let _guard = guard;
            pin_snapshot(&root, &selected)
        })
        .await
        .map_err(io_error)??;
        tokio::task::spawn_blocking(move || finish_backup(pins, manifest, destination))
            .await
            .map_err(io_error)?
    }
}

/// Standalone local maintenance can read a running workspace without opening a
/// second writer/registry. Concurrent rotation may make pinning fail; that is an
/// explicit failed backup, never a completed bundle with missing committed data.
pub async fn backup_workspace(
    root: impl AsRef<Path>,
    destination: impl AsRef<Path>,
) -> Result<BackupManifest> {
    let root = root.as_ref().to_owned();
    let destination = destination.as_ref().to_owned();
    tokio::task::spawn_blocking(move || {
        let (pins, manifest) = pin_snapshot(&root, &destination)?;
        finish_backup(pins, manifest, destination)
    })
    .await
    .map_err(io_error)?
}

struct Pins(PathBuf);
impl Drop for Pins {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn private_directory(path: &Path) -> Result<()> {
    fs::create_dir(path).map_err(workspace_io_error)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).map_err(workspace_io_error)?;
    }
    Ok(())
}
fn directory(root: &Path, name: &str) -> Result<PathBuf> {
    let path = root.join(name);
    match fs::symlink_metadata(&path) {
        Ok(m) if m.is_dir() && !m.file_type().is_symlink() => {}
        Ok(_) => {
            return Err(invalid(
                "maintenance directory must be a regular directory",
                "backup",
            ));
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => private_directory(&path)?,
        Err(e) => return Err(io_error(e)),
    }
    Ok(path)
}
fn source_path(root: &Path, relative: &str) -> Result<PathBuf> {
    if relative.len() > 512
        || relative.contains('\\')
        || Path::new(relative)
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
    {
        return Err(invalid(
            "backup file requires a managed relative name",
            "backup",
        ));
    }
    if relative != "workspace.sqlite3"
        && relative != "preferences.json"
        && !["packets/", "reports/", "anomalies/", "resources/", "tasks/"]
            .iter()
            .any(|d| relative.starts_with(d))
    {
        return Err(invalid(
            "file is outside managed backup directories",
            "backup",
        ));
    }
    let mut path = root.to_owned();
    for component in Path::new(relative).components() {
        path.push(component);
        if fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
            return Err(invalid("backup files cannot be symlinks", "backup"));
        }
    }
    Ok(path)
}
fn output_path(destination: &Path) -> Result<PathBuf> {
    if destination.file_name().is_none() || fs::symlink_metadata(destination).is_ok() {
        return Err(invalid("backup destination must not exist", "destination"));
    }
    let parent = destination
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or(Path::new("."));
    let parent = parent.canonicalize().map_err(io_error)?;
    Ok(parent.join(destination.file_name().unwrap()))
}
fn readonly(root: &Path) -> Result<Connection> {
    let path = source_path(root, "workspace.sqlite3")?;
    if !fs::metadata(&path).map_err(io_error)?.is_file() {
        return Err(invalid("workspace database is missing", "backup"));
    }
    Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(io_error)
}
fn validate_database(c: &Connection, expected: u32) -> Result<()> {
    let version: u32 = c
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(io_error)?;
    if version > SCHEMA_VERSION || version != expected || version == 0 {
        return Err(SimulatorError::new(
            ErrorCategory::UnsupportedFormat,
            "backup database schema is incompatible; use the matching program version",
        ));
    }
    let integrity: String = c
        .query_row("PRAGMA quick_check", [], |r| r.get(0))
        .map_err(io_error)?;
    if integrity != "ok" {
        return Err(io_error("backup database integrity check failed"));
    }
    let mut foreign = c.prepare("PRAGMA foreign_key_check").map_err(io_error)?;
    if foreign
        .query([])
        .map_err(io_error)?
        .next()
        .map_err(io_error)?
        .is_some()
    {
        return Err(io_error("backup database foreign key check failed"));
    }
    Ok(())
}

fn pin_snapshot(root: &Path, destination: &Path) -> Result<(Pins, BackupManifest)> {
    let destination = output_path(destination)?;
    let root = root.canonicalize().map_err(io_error)?;
    if destination == root
        || destination.starts_with(root.join("resources"))
        || destination.starts_with(root.join("tasks"))
        || ["packets", "reports", "anomalies"]
            .iter()
            .any(|p| destination.starts_with(root.join(p)))
    {
        return Err(invalid(
            "backup output cannot be inside managed resource or artifact directories",
            "destination",
        ));
    }
    let maintenance = directory(&root, ".backups")?;
    let pins = Pins(maintenance.join(format!("working-{}", identity())));
    private_directory(&pins.0)?;
    let source = readonly(&root)?;
    source
        .busy_timeout(std::time::Duration::from_secs(2))
        .map_err(io_error)?;
    source.execute_batch("BEGIN").map_err(io_error)?;
    // The first read fixes the WAL snapshot, including concurrent accepted work.
    let version: u32 = source
        .pragma_query_value(None, "user_version", |r| r.get(0))
        .map_err(io_error)?;
    if version == 0 || version > SCHEMA_VERSION {
        return Err(SimulatorError::new(
            ErrorCategory::UnsupportedFormat,
            "cannot back up an uninitialized or newer workspace with this program",
        ));
    }
    let snapshot_at = timestamp();
    let mut target =
        Connection::open(pins.0.join("workspace.sqlite3")).map_err(workspace_sql_error)?;
    {
        let backup = Backup::new(&source, &mut target).map_err(workspace_sql_error)?;
        loop {
            match backup.step(128).map_err(workspace_sql_error)? {
                StepResult::Done => break,
                StepResult::More => {}
                _ => {
                    return Err(io_error(
                        "database busy during backup; retry the same maintenance command",
                    ));
                }
            }
        }
    }
    source.execute_batch("ROLLBACK").map_err(io_error)?;
    drop(source);
    target
        .execute_batch("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;")
        .map_err(io_error)?;
    validate_database(&target, version)?;
    let mut files = Vec::new();
    let mut statement=target.prepare("SELECT relative_path,size_bytes,checksum,gap_json FROM artifact_indices ORDER BY relative_path").map_err(io_error)?;
    let mut rows = statement.query([]).map_err(io_error)?;
    while let Some(row) = rows.next().map_err(io_error)? {
        if files.len() >= MAX_FILES {
            return Err(invalid(
                "backup file manifest exceeds 100000 entries",
                "backup",
            ));
        }
        let relative: String = row.get(0).map_err(io_error)?;
        let size: u64 = row.get(1).map_err(io_error)?;
        let gap: Option<String> = row.get(3).map_err(io_error)?;
        let removed = gap.as_deref().is_some_and(|g| {
            serde_json::from_str::<serde_json::Value>(g).is_ok_and(|v| {
                matches!(
                    v["state"].as_str(),
                    Some("retentionDeleting" | "hostBudget")
                )
            })
        });
        let mut file = BackupFile {
            relative_path: relative,
            size_bytes: size,
            checksum: row.get(2).map_err(io_error)?,
            included: !removed,
            gap,
        };
        let source = source_path(&root, &file.relative_path)?;
        if !removed {
            let metadata=fs::symlink_metadata(&source).map_err(|_|io_error("an indexed artifact disappeared before it could be pinned; no complete backup was published"))?;
            if !metadata.is_file() || metadata.file_type().is_symlink() {
                return Err(invalid(
                    "indexed backup artifact is not a regular file",
                    "backup",
                ));
            }
            let pin = pins.0.join(&file.relative_path);
            fs::create_dir_all(pin.parent().unwrap()).map_err(workspace_io_error)?;
            fs::hard_link(source,pin).map_err(|_|io_error("could not pin an immutable artifact; backup requires hard links in the source filesystem"))?;
        } else {
            file.gap = Some(
                file.gap
                    .unwrap_or_else(|| "artifact was already evicted at the backup point".into()),
            );
        }
        files.push(file);
    }
    drop(rows);
    drop(statement);
    drop(target);
    // Unclaimed JSON workspaces must remain claimable after restoring a DB
    // backup. Preserve originals alongside the already-staged bytes in SQLite.
    pin_legacy_files(&root, &pins, &mut files)?;
    let (size, checksum) = hash_file(&pins.0.join("workspace.sqlite3"))?;
    files.push(BackupFile {
        relative_path: "workspace.sqlite3".into(),
        size_bytes: size,
        checksum: Some(checksum),
        included: true,
        gap: None,
    });
    Ok((pins,BackupManifest {format_version:1,id:identity(),schema_version:version,snapshot_at,completed_at:String::new(),boundary:"Contains the committed SQLite snapshot and its indexed immutable artifacts only. Unsealed tails, in-flight observations and all changes after snapshotAt are outside this recovery point. Restoration disables automatic running and revokes sessions.".into(),files}))
}
fn hash_file(path: &Path) -> Result<(u64, String)> {
    let mut file = File::open(path).map_err(workspace_io_error)?;
    let mut digest = Sha256::new();
    let mut size = 0u64;
    let mut bytes = [0u8; 65536];
    loop {
        let count = file.read(&mut bytes).map_err(io_error)?;
        if count == 0 {
            break;
        }
        digest.update(&bytes[..count]);
        size = size
            .checked_add(count as u64)
            .ok_or_else(|| io_error("backup size overflow"))?;
    }
    Ok((size, format!("{:x}", digest.finalize())))
}

fn pin_legacy_files(root: &Path, pins: &Pins, files: &mut Vec<BackupFile>) -> Result<()> {
    let inventory = crate::legacy_migration::inventory(root)?;
    for source in inventory.files {
        if files.len() >= MAX_FILES {
            return Err(invalid(
                "backup file manifest exceeds 100000 entries",
                "backup",
            ));
        }
        let target = pins.0.join(&source.relative_path);
        fs::create_dir_all(target.parent().unwrap()).map_err(workspace_io_error)?;
        fs::hard_link(source_path(root, &source.relative_path)?, target)
            .map_err(workspace_io_error)?;
        files.push(BackupFile {
            relative_path: source.relative_path,
            size_bytes: source.size_bytes,
            checksum: Some(source.checksum),
            included: true,
            gap: None,
        });
    }
    let preferences = root.join("preferences.json");
    if fs::symlink_metadata(&preferences).is_ok() {
        let path = source_path(root, "preferences.json")?;
        if !fs::metadata(&path).map_err(io_error)?.is_file() {
            return Err(invalid("preferences must be a regular file", "backup"));
        }
        fs::hard_link(path, pins.0.join("preferences.json")).map_err(workspace_io_error)?;
        let (size, hash) = hash_file(&pins.0.join("preferences.json"))?;
        files.push(BackupFile {
            relative_path: "preferences.json".into(),
            size_bytes: size,
            checksum: Some(hash),
            included: true,
            gap: None,
        });
    }
    Ok(())
}

/// Called while the workspace writer lock is held, before migration writes.
pub(crate) fn before_upgrade(root: &Path, version: u32) -> Result<()> {
    if version >= SCHEMA_VERSION {
        return Ok(());
    }
    if version > 0 {
        let destination =
            directory(root, ".backups")?.join(format!("upgrade-v{version}-{}", identity()));
        let (pins, manifest) = pin_snapshot(root, &destination)?;
        finish_backup(pins, manifest, destination)?;
    } else {
        let inventory = crate::legacy_migration::inventory(root)?;
        if inventory.files.is_empty() && !root.join("preferences.json").exists() {
            return Ok(());
        }
        let maintenance = directory(root, ".backups")?;
        let pins = Pins(maintenance.join(format!("working-{}", identity())));
        private_directory(&pins.0)?;
        let mut files = Vec::new();
        pin_legacy_files(root, &pins, &mut files)?;
        let manifest=BackupManifest {format_version:1,id:identity(),schema_version:0,snapshot_at:timestamp(),completed_at:String::new(),boundary:"Pre-upgrade JSON-only workspace. Source JSON is preserved byte for byte; there is no SQLite database or automatic project running in this recovery point.".into(),files};
        // Each failed initialization may leave an empty SQLite file, so retry
        // the JSON recovery snapshot too, rather than assuming it succeeded.
        let destination = maintenance.join(format!("upgrade-json-{}", identity()));
        finish_backup(pins, manifest, destination)?;
    }
    Ok(())
}
fn copy_verified(source: &Path, target: &Path, expected: &BackupFile) -> Result<()> {
    if !fs::symlink_metadata(source).map_err(io_error)?.is_file()
        || fs::symlink_metadata(source)
            .map_err(io_error)?
            .file_type()
            .is_symlink()
    {
        return Err(invalid("backup source must be a regular file", "backup"));
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(workspace_io_error)?;
    }
    let mut input = File::open(source).map_err(workspace_io_error)?;
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(target)
        .map_err(workspace_io_error)?;
    let mut hash = Sha256::new();
    let mut size = 0u64;
    let mut bytes = [0u8; 65536];
    loop {
        let n = input.read(&mut bytes).map_err(workspace_io_error)?;
        if n == 0 {
            break;
        }
        size = size.saturating_add(n as u64);
        if size > expected.size_bytes {
            return Err(io_error("backup file grew beyond the snapshot size"));
        }
        hash.update(&bytes[..n]);
        output.write_all(&bytes[..n]).map_err(workspace_io_error)?;
    }
    let hash = format!("{:x}", hash.finalize());
    if size != expected.size_bytes || expected.checksum.as_deref() != Some(&hash) {
        return Err(io_error(
            "backup file checksum/size mismatch; no complete backup was published",
        ));
    }
    output.sync_all().map_err(workspace_io_error)
}
fn sync_directories(root: &Path) -> Result<()> {
    for entry in fs::read_dir(root).map_err(io_error)? {
        let entry = entry.map_err(io_error)?;
        if entry.file_type().map_err(io_error)?.is_dir() {
            sync_directories(&entry.path())?;
        }
    }
    crate::storage::sync_directory(root)
}
fn finish_backup(
    pins: Pins,
    mut manifest: BackupManifest,
    destination: PathBuf,
) -> Result<BackupManifest> {
    let destination = output_path(&destination)?;
    // create_dir is the non-overwriting reservation; other hosts never treat a
    // bundle as complete until its last, atomic manifest is present.
    private_directory(&destination)?;
    let result = (|| {
        for file in &manifest.files {
            if file.included {
                copy_verified(
                    &source_path(&pins.0, &file.relative_path)?,
                    &destination.join(&file.relative_path),
                    file,
                )?;
            }
        }
        sync_directories(&destination)?;
        manifest.completed_at = timestamp();
        #[cfg(test)]
        crate::process_crash_tests::pause("backupBeforeManifest");
        atomic_write(
            &destination.join("manifest.json"),
            &serde_json::to_vec_pretty(&manifest).map_err(io_error)?,
        )?;
        sync_directories(&destination)?;
        crate::storage::sync_directory(destination.parent().unwrap())?;
        Ok(manifest)
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&destination);
    }
    drop(pins);
    result
}

/// Restores into a newly reserved, locked directory only. It never replaces a
/// source workspace, an existing target or an existing database on failure.
pub async fn restore_workspace(
    backup: impl AsRef<Path>,
    destination: impl AsRef<Path>,
) -> Result<BackupManifest> {
    let backup = backup.as_ref().to_owned();
    let destination = destination.as_ref().to_owned();
    tokio::task::spawn_blocking(move || restore_sync(&backup, &destination))
        .await
        .map_err(io_error)?
}
fn restore_sync(backup: &Path, destination: &Path) -> Result<BackupManifest> {
    let manifest_path = backup.join("manifest.json");
    let metadata = fs::symlink_metadata(&manifest_path).map_err(io_error)?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > MAX_MANIFEST {
        return Err(invalid("invalid backup manifest", "backup"));
    }
    let manifest: BackupManifest = serde_json::from_reader(
        File::open(manifest_path)
            .map_err(io_error)?
            .take(MAX_MANIFEST + 1),
    )
    .map_err(io_error)?;
    if manifest.format_version != 1
        || manifest.schema_version > SCHEMA_VERSION
        || manifest.completed_at.is_empty()
        || manifest.files.len() > MAX_FILES + 1
    {
        return Err(SimulatorError::new(
            ErrorCategory::UnsupportedFormat,
            "backup format or database schema is incompatible",
        ));
    }
    let mut names = std::collections::BTreeSet::new();
    for file in &manifest.files {
        source_path(backup, &file.relative_path)?;
        if !names.insert(file.relative_path.clone())
            || (file.included
                && file
                    .checksum
                    .as_deref()
                    .is_none_or(|s| s.len() != 64 || !s.bytes().all(|b| b.is_ascii_hexdigit())))
        {
            return Err(invalid("duplicate or invalid backup file record", "backup"));
        }
    }
    let has_database = manifest
        .files
        .iter()
        .any(|f| f.relative_path == "workspace.sqlite3" && f.included);
    if (manifest.schema_version != 0) != has_database {
        return Err(invalid(
            "backup database does not match its declared schema",
            "backup",
        ));
    }
    if manifest.schema_version != 0 {
        // Reject a future DB even when its manifest falsely advertises an old one.
        let original = readonly(backup)?;
        validate_database(&original, manifest.schema_version)?;
        drop(original);
    }
    let destination = output_path(destination)?;
    private_directory(&destination)?;
    let result = (|| {
        let lock = Storage::open(&destination, 16 * 1024 * 1024)?;
        for file in &manifest.files {
            if file.included {
                copy_verified(
                    &source_path(backup, &file.relative_path)?,
                    &destination.join(&file.relative_path),
                    file,
                )?;
            }
        }
        if manifest.schema_version == 0 {
            sync_directories(&destination)?;
            drop(lock);
            return Ok(manifest.clone());
        }
        let mut connection =
            Connection::open(destination.join("workspace.sqlite3")).map_err(io_error)?;
        validate_database(&connection, manifest.schema_version)?;
        let tx = connection.transaction().map_err(io_error)?;
        tx.execute("UPDATE projects SET auto_run=0", [])
            .map_err(io_error)?;
        tx.execute("UPDATE project_intents SET desired_state='stopped',control_generation=control_generation+1,recovery_result_json=?1",params![serde_json::json!({"status":"skipped","reason":"restored backup: explicitly start and enable automatic running after reviewing this copy","snapshotAt":manifest.snapshot_at}).to_string()]).map_err(io_error)?;
        tx.execute("DELETE FROM sessions", []).map_err(io_error)?;
        tx.execute("INSERT INTO workspace_meta(key,value) VALUES ('restore_boundary',?1) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![serde_json::to_string(&manifest).map_err(io_error)?]).map_err(io_error)?;
        #[cfg(test)]
        crate::process_crash_tests::pause("restoreTransaction");
        // Existing accepted request results stay immutable. Runtime startup
        // marks old active runs interrupted and publishes the checkpoint report.
        tx.commit().map_err(io_error)?;
        connection
            .execute_batch("PRAGMA wal_checkpoint(TRUNCATE)")
            .map_err(io_error)?;
        drop(connection);
        sync_directories(&destination)?;
        drop(lock);
        Ok(manifest.clone())
    })();
    if result.is_err() {
        let _ = fs::remove_dir_all(&destination);
    }
    result
}

#[cfg(test)]
#[path = "backup_tests.rs"]
mod tests;
