use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use jt808_scenario::{Profile, Scenario};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::Write,
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicU64, Ordering},
};

static TEMP_SEQUENCE: AtomicU64 = AtomicU64::new(0);

pub(crate) fn io_error(error: impl std::fmt::Display) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Io, error.to_string())
}
pub(crate) fn workspace_io_error(error: std::io::Error) -> SimulatorError {
    use std::io::ErrorKind;
    let kind = error.kind();
    let error = io_error(error);
    match kind {
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => {
            error.with_code("workspace.permission")
        }
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => error.with_code("workspace.full"),
        _ => error,
    }
}
pub(crate) fn invalid(message: impl Into<String>, path: impl Into<String>) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Configuration, message).at(path)
}
pub(crate) fn timestamp() -> String {
    chrono::Utc::now().to_rfc3339()
}
pub(crate) fn identity() -> String {
    format!(
        "{}-{}-{}",
        std::process::id(),
        chrono::Utc::now().timestamp_nanos_opt().unwrap_or_default(),
        TEMP_SEQUENCE.fetch_add(1, Ordering::Relaxed)
    )
}

/// Readable run identity. Existing IDs remain opaque and valid on disk.
pub(crate) fn run_identity() -> Result<String> {
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|_| io_error("run identity generation failed"))?;
    Ok(run_identity_at(chrono::Local::now().fixed_offset(), random))
}

fn run_identity_at(at: chrono::DateTime<chrono::FixedOffset>, random: [u8; 8]) -> String {
    let suffix = u64::from_be_bytes(random);
    format!("{}-{suffix:016x}", at.format("%Y%m%d-%H%M%S%3f"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn run_id_exposes_local_calendar_time_and_preserves_millisecond_zeroes() {
        let at = chrono::DateTime::parse_from_rfc3339("2026-11-06T21:36:15.007+08:00")
            .expect("fixed clock");
        assert_eq!(
            run_identity_at(at, [0, 1, 2, 3, 4, 5, 6, 7]),
            "20261106-213615007-0001020304050607"
        );
    }

    #[test]
    fn equal_millisecond_runs_have_independent_safe_file_identities() {
        let at = chrono::DateTime::parse_from_rfc3339("2026-11-06T21:36:15.319+08:00")
            .expect("fixed clock");
        let first = run_identity_at(at, [1; 8]);
        let second = run_identity_at(at, [2; 8]);
        assert_ne!(first, second);
        for id in [first, second] {
            assert!(id.len() <= 128);
            assert!(
                id.bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
            );
        }
        let generated = (0..512)
            .map(|_| run_identity().expect("random run identity"))
            .collect::<BTreeSet<_>>();
        assert_eq!(generated.len(), 512);
    }
}

// Windows 的普通文件句柄无法用于同步目录。保留写文件时的 sync_all
// 和同目录重命名，在支持目录同步的平台额外刷新目录项。
pub(crate) fn sync_directory(path: &Path) -> Result<()> {
    #[cfg(not(windows))]
    File::open(path)
        .and_then(|f| f.sync_all())
        .map_err(io_error)?;
    #[cfg(windows)]
    let _ = path;
    Ok(())
}

/// Replacement is committed only after complete content is synced. A failed
/// write leaves the previous file intact; temporary files never become resources.
pub(crate) fn atomic_write(path: &Path, content: &[u8]) -> Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| invalid("file requires parent directory", "path"))?;
    let temporary = parent.join(format!(".{}.tmp", identity()));
    let result = (|| {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temporary)
            .map_err(io_error)?;
        file.write_all(content).map_err(io_error)?;
        file.sync_all().map_err(io_error)?;
        fs::rename(&temporary, path).map_err(io_error)?;
        sync_directory(parent)
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceDocument {
    pub name: String,
    pub content: String,
    pub origin: String,
}

pub(crate) struct Storage {
    pub root: PathBuf,
    max_bytes: usize,
    _lock: File,
}
impl Storage {
    pub fn resolve_resource(&self, base: &str, name: &str) -> Result<String> {
        if !base.is_empty()
            && (base.contains('\\')
                || Path::new(base)
                    .components()
                    .any(|c| !matches!(c, Component::Normal(_))))
        {
            return Err(invalid(
                "resource base must be a relative workspace directory",
                "resourceBase",
            ));
        }
        // Validate the reference independently so an absolute child cannot
        // replace the base directory during Path::join.
        self.resource_path(name, false)?;
        let resolved = if base.is_empty() {
            name.into()
        } else {
            format!("{base}/{name}")
        };
        self.resource_path(&resolved, false)?;
        Ok(resolved)
    }
    pub fn preferences(&self) -> Result<std::collections::BTreeMap<String, String>> {
        let path = self.root.join("preferences.json");
        match fs::symlink_metadata(&path) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                Err(invalid("preferences cannot be a symlink", "preferences"))
            }
            Ok(_) => serde_json::from_slice(&fs::read(path).map_err(io_error)?).map_err(io_error),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Default::default()),
            Err(error) => Err(io_error(error)),
        }
    }
    pub fn save_preferences(
        &self,
        value: &std::collections::BTreeMap<String, String>,
    ) -> Result<()> {
        atomic_write(
            &self.root.join("preferences.json"),
            &serde_json::to_vec(value).map_err(io_error)?,
        )
    }
    pub fn open(root: &Path, max_bytes: usize) -> Result<Self> {
        fs::create_dir_all(root).map_err(workspace_io_error)?;
        let root = root.canonicalize().map_err(workspace_io_error)?;
        let lock = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(root.join("workspace.lock"))
            .map_err(workspace_io_error)?;
        lock.try_lock().map_err(|error| {
            if let std::fs::TryLockError::Error(io) = error {
                return workspace_io_error(io);
            }
            SimulatorError::new(
                ErrorCategory::Conflict,
                format!("workspace is already in use: {error}"),
            )
            .with_code("workspace.locked")
        })?;
        for name in ["resources", "tasks"] {
            let path = root.join(name);
            fs::create_dir_all(&path).map_err(workspace_io_error)?;
            if fs::symlink_metadata(&path)
                .map_err(workspace_io_error)?
                .file_type()
                .is_symlink()
            {
                return Err(invalid("workspace directory cannot be a symlink", name));
            }
        }
        Ok(Self {
            root,
            max_bytes,
            _lock: lock,
        })
    }
    fn resource_path(&self, name: &str, create: bool) -> Result<PathBuf> {
        if name.len() > 240 || !name.ends_with(".json") || name.contains('\\') {
            return Err(invalid(
                "resource name must be a relative JSON path of at most 240 bytes",
                "name",
            ));
        }
        let components: Vec<_> = Path::new(name).components().collect();
        if components.is_empty()
            || components
                .iter()
                .any(|c| !matches!(c, Component::Normal(_)))
        {
            return Err(invalid(
                "resource path cannot be absolute or contain traversal",
                "name",
            ));
        }
        let mut path = self.root.join("resources");
        for (index, component) in components.iter().enumerate() {
            path.push(component.as_os_str());
            match fs::symlink_metadata(&path) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err(invalid("resource symlinks are not allowed", name));
                }
                Ok(metadata) if index + 1 < components.len() && !metadata.is_dir() => {
                    return Err(invalid("resource parent must be a directory", name));
                }
                Ok(_) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                    if create && index + 1 < components.len() {
                        fs::create_dir(&path).map_err(io_error)?;
                    }
                }
                Err(error) => return Err(io_error(error).at(name)),
            }
        }
        Ok(path)
    }
    pub fn read(&self, name: &str) -> Result<ResourceDocument> {
        let path = self.resource_path(name, false)?;
        if fs::metadata(&path).map_err(|e| io_error(e).at(name))?.len() > self.max_bytes as u64 {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "resource exceeds upload limit",
            )
            .with_code("file.uploadLimit")
            .at(name));
        }
        Ok(ResourceDocument {
            name: name.into(),
            content: fs::read_to_string(path).map_err(|e| io_error(e).at(name))?,
            origin: "server".into(),
        })
    }
    pub fn save(&self, name: &str, content: &str) -> Result<ResourceDocument> {
        if content.len() > self.max_bytes {
            return Err(SimulatorError::new(
                ErrorCategory::Capacity,
                "resource exceeds upload limit",
            )
            .with_code("file.uploadLimit")
            .at(name));
        }
        let value: serde_json::Value =
            serde_json::from_str(content).map_err(|e| invalid(e.to_string(), name))?;
        if value.get("steps").is_some() {
            let _: Scenario =
                serde_json::from_value(value).map_err(|e| invalid(e.to_string(), name))?;
        } else {
            let profile: Profile =
                serde_json::from_value(value).map_err(|e| invalid(e.to_string(), name))?;
            jt808_scenario::plan_profile(&profile, jt808_scenario::PlanLimits::default())?;
        }
        let path = self.resource_path(name, true)?;
        atomic_write(&path, content.as_bytes())?;
        self.read(name)
    }
    pub fn list(&self) -> Result<Vec<String>> {
        fn walk(base: &Path, path: &Path, output: &mut Vec<String>) -> Result<()> {
            for entry in fs::read_dir(path).map_err(io_error)? {
                let entry = entry.map_err(io_error)?;
                let kind = entry.file_type().map_err(io_error)?;
                if kind.is_symlink() {
                    continue;
                }
                if kind.is_dir() {
                    walk(base, &entry.path(), output)?;
                } else if entry.path().extension().is_some_and(|e| e == "json") {
                    output.push(
                        entry
                            .path()
                            .strip_prefix(base)
                            .expect("resource descendant")
                            .to_string_lossy()
                            .into(),
                    );
                }
            }
            Ok(())
        }
        let base = self.root.join("resources");
        let mut output = Vec::new();
        walk(&base, &base, &mut output)?;
        output.sort();
        Ok(output)
    }
    pub fn save_task(&self, id: &str, value: &impl Serialize) -> Result<()> {
        atomic_write(
            &self.root.join("tasks").join(format!("{id}.json")),
            &serde_json::to_vec(value).map_err(io_error)?,
        )
    }
    pub fn load_tasks<T: serde::de::DeserializeOwned>(&self) -> Result<Vec<T>> {
        let mut tasks = Vec::new();
        for entry in fs::read_dir(self.root.join("tasks")).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            if entry.file_type().map_err(io_error)?.is_symlink() {
                return Err(invalid("task metadata cannot be a symlink", "tasks"));
            }
            if entry.path().extension().is_some_and(|e| e == "json") {
                tasks.push(
                    serde_json::from_slice(&fs::read(entry.path()).map_err(io_error)?)
                        .map_err(io_error)?,
                );
            }
        }
        Ok(tasks)
    }
}
