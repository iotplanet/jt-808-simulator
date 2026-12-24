//! Windows 绿色版和安装版共用 EXE。配置目录必须在创建首个 WebView 前选定。
use std::{
    fs, io,
    path::{Path, PathBuf},
};

pub(super) fn workspace(exe: &Path, explicit: Option<PathBuf>) -> io::Result<Option<PathBuf>> {
    if let Some(root) = explicit {
        if root.as_os_str().is_empty() {
            return Err(io::Error::other("JT808_DESKTOP_DATA_DIR 不能为空"));
        }
        return std::path::absolute(root).map(Some);
    }
    let dir = exe
        .parent()
        .ok_or_else(|| io::Error::other("无法确定程序目录"))?;
    let marker = dir.join("portable.marker");
    match fs::symlink_metadata(marker) {
        Ok(meta) if meta.is_file() => Ok(Some(dir.join("data"))),
        Ok(_) => Err(io::Error::other("portable.marker 必须是普通文件")),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

pub(super) fn prepare(root: &Path) -> io::Result<PathBuf> {
    let webview = root.join("webview");
    for dir in [root, webview.as_path()] {
        fs::create_dir_all(dir)?;
        let meta = fs::symlink_metadata(dir)?;
        if !meta.is_dir() || meta.is_symlink() {
            return Err(io::Error::other("数据目录必须是本地可写目录"));
        }
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            // 同时拒绝 Windows 目录联接，避免数据意外写出便携目录。
            if meta.file_attributes() & 0x400 != 0 {
                return Err(io::Error::other("数据目录不支持重解析点"));
            }
        }
        let probe = dir.join(format!(".write-check-{}", std::process::id()));
        drop(fs::File::create_new(&probe)?);
        fs::remove_file(probe)?;
    }
    Ok(webview)
}

#[cfg(windows)]
pub(super) fn show_error(error: &dyn std::fmt::Display) -> ! {
    rfd::MessageDialog::new()
        .set_title("JT808 Simulator")
        .set_level(rfd::MessageLevel::Error)
        .set_description(error.to_string())
        .show();
    std::process::exit(1);
}

#[cfg(windows)]
pub(super) fn check_runtime() {
    if tauri::webview_version().is_err() {
        let choice = rfd::MessageDialog::new()
            .set_title("JT808 Simulator")
            .set_level(rfd::MessageLevel::Error)
            .set_description("无法使用 Microsoft Edge WebView2 Runtime。是否打开微软官方下载页面？\nWebView2 Runtime is unavailable. Open the Microsoft download page?")
            .set_buttons(rfd::MessageButtons::YesNo)
            .show();
        if choice == rfd::MessageDialogResult::Yes {
            let _ = std::process::Command::new("explorer.exe")
                .arg("https://developer.microsoft.com/microsoft-edge/webview2/")
                .spawn();
        }
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installed_portable_and_explicit_roots_are_independent() {
        let dir = std::env::temp_dir().join(format!("jt808 便携-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let exe = dir.join("jt808-simulator-desktop.exe");
        assert_eq!(workspace(&exe, None).unwrap(), None);
        assert!(!dir.join("data").exists());
        fs::write(dir.join("portable.marker"), "").unwrap();
        let root = workspace(&exe, None).unwrap().unwrap();
        assert_eq!(root, dir.join("data"));
        assert_eq!(prepare(&root).unwrap(), root.join("webview"));
        assert!(root.join("webview").is_dir());
        assert_eq!(
            workspace(&exe, Some(dir.join("override")))
                .unwrap()
                .unwrap(),
            dir.join("override")
        );
        fs::write(root.join("existing"), b"keep").unwrap();
        prepare(&root).unwrap();
        assert_eq!(fs::read(root.join("existing")).unwrap(), b"keep");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn invalid_marker_or_unwritable_location_never_selects_appdata() {
        let dir = std::env::temp_dir().join(format!("jt808-blocked-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        fs::create_dir(dir.join("portable.marker")).unwrap();
        assert!(workspace(&dir.join("app.exe"), None).is_err());
        fs::write(dir.join("data"), "occupied").unwrap();
        assert!(prepare(&dir.join("data")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
