//! An opt-in native login token, never a password. It stays outside project
//! documents and exports. Unix files are owner-only, including temporary files.
use crate::storage::identity;
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
};

pub(crate) const FILE_NAME: &str = "remembered-session.json";

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SavedSession {
    pub format_version: u8,
    pub user_id: String,
    pub token: String,
}
fn unavailable() -> SimulatorError {
    SimulatorError::new(
        ErrorCategory::Io,
        "无法保存或清除本机登录状态；仍可手动登录。",
    )
}
pub(crate) fn read(root: &Path) -> Result<Option<SavedSession>> {
    let path = root.join(FILE_NAME);
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(unavailable()),
    };
    if !metadata.is_file() || metadata.len() > 4096 {
        return Err(unavailable());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if metadata.permissions().mode() & 0o077 != 0 {
            return Err(unavailable());
        }
    }
    let mut bytes = Vec::new();
    File::open(path)
        .map_err(|_| unavailable())?
        .take(4097)
        .read_to_end(&mut bytes)
        .map_err(|_| unavailable())?;
    if bytes.len() > 4096 {
        return Err(unavailable());
    }
    let saved: SavedSession = serde_json::from_slice(&bytes).map_err(|_| unavailable())?;
    if saved.format_version != 1
        || saved.user_id.len() > 256
        || saved.token.len() != 64
        || !saved.token.bytes().all(|byte| byte.is_ascii_hexdigit())
    {
        return Err(unavailable());
    }
    Ok(Some(saved))
}
pub(crate) fn write(root: &Path, saved: &SavedSession) -> Result<()> {
    let path = root.join(FILE_NAME);
    let temporary = root.join(format!(".remembered-session-{}.tmp", identity()));
    let result = (|| {
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        let mut file = options.open(&temporary).map_err(|_| unavailable())?;
        file.write_all(&serde_json::to_vec(saved).map_err(|_| unavailable())?)
            .map_err(|_| unavailable())?;
        file.sync_all().map_err(|_| unavailable())?;
        fs::rename(&temporary, path).map_err(|_| unavailable())?;
        #[cfg(unix)]
        File::open(root)
            .and_then(|dir| dir.sync_all())
            .map_err(|_| unavailable())?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}
pub(crate) fn remove(root: &Path) -> Result<()> {
    match fs::remove_file(root.join(FILE_NAME)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err(unavailable()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_file_round_trips_only_a_random_token_and_rejects_bad_records() {
        let root = std::env::temp_dir().join(format!("jt808-remembered-{}", identity()));
        fs::create_dir_all(&root).unwrap();
        assert!(read(&root).unwrap().is_none());
        let saved = SavedSession {
            format_version: 1,
            user_id: "test-user".into(),
            token: "ab".repeat(32),
        };
        write(&root, &saved).unwrap();
        assert_eq!(read(&root).unwrap().unwrap().token, saved.token);
        let bytes = fs::read_to_string(root.join(FILE_NAME)).unwrap();
        assert!(!bytes.contains("password"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                fs::metadata(root.join(FILE_NAME))
                    .unwrap()
                    .permissions()
                    .mode()
                    & 0o777,
                0o600
            );
        }
        fs::write(root.join(FILE_NAME), "malformed-secret").unwrap();
        let Err(error) = read(&root) else {
            panic!("invalid record accepted")
        };
        assert!(!error.message.contains("malformed-secret"));
        remove(&root).unwrap();
        remove(&root).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(unix)]
    #[test]
    fn world_readable_files_and_symlinks_are_not_loaded() {
        use std::os::unix::fs::{PermissionsExt, symlink};
        let root = std::env::temp_dir().join(format!("jt808-remembered-{}", identity()));
        fs::create_dir_all(&root).unwrap();
        write(
            &root,
            &SavedSession {
                format_version: 1,
                user_id: "user".into(),
                token: "ab".repeat(32),
            },
        )
        .unwrap();
        fs::set_permissions(root.join(FILE_NAME), fs::Permissions::from_mode(0o644)).unwrap();
        assert!(read(&root).is_err());
        fs::rename(root.join(FILE_NAME), root.join("other")).unwrap();
        symlink(root.join("other"), root.join(FILE_NAME)).unwrap();
        assert!(read(&root).is_err());
        remove(&root).unwrap();
        assert!(root.join("other").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
