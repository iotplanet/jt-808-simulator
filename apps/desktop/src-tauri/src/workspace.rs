use super::NativeState;
use serde_json::{Value, json};
use std::path::PathBuf;

/// 只隔离系统默认目录，显式路径和 Windows 绿色版仍按用户选择打开。
pub(super) fn default_root(mut path: PathBuf, debug: bool) -> PathBuf {
    if debug {
        path.as_mut_os_string().push(".dev");
    }
    path
}

// 只通过本地 IPC 返回，不依赖工作区启动成功，也不进入 Web 的账号接口。
#[tauri::command]
pub(super) fn workspace_info(state: tauri::State<'_, NativeState>) -> Value {
    json!({
        "root": state.root.to_string_lossy(),
        "platform": match std::env::consts::OS {
            "macos" => "macOS", "windows" => "Windows", _ => "Linux"
        },
        "arch": match std::env::consts::ARCH {
            "aarch64" => "ARM64", "x86_64" => "x64", other => other
        },
        "build": if cfg!(debug_assertions) { "Debug" } else { "Release" },
        "supported": jt808_host::SCHEMA_VERSION,
        "actual": state.native.schema_version(),
    })
}

#[tauri::command]
pub(super) async fn open_workspace_directory(
    state: tauri::State<'_, NativeState>,
) -> Result<(), String> {
    // 即使在登录前也只允许打开本进程选定的目录，前端不能指定路径或命令。
    let root = state.root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        if !root.is_absolute() || !root.is_dir() {
            return Err("workspace directory unavailable".to_owned());
        }
        #[cfg(target_os = "macos")]
        let mut opener = std::process::Command::new("/usr/bin/open");
        #[cfg(target_os = "linux")]
        let mut opener = std::process::Command::new("xdg-open");
        #[cfg(windows)]
        let mut opener = std::process::Command::new(
            PathBuf::from(std::env::var_os("SystemRoot").ok_or("missing SystemRoot")?)
                .join("explorer.exe"),
        );
        let status = opener.arg(root).status().map_err(|e| e.to_string())?;
        // Explorer 成功把请求交给桌面进程时也可能返回 1。
        if status.success() || (cfg!(windows) && status.code() == Some(1)) {
            Ok(())
        } else {
            Err(status.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[test]
fn debug_and_release_have_distinct_default_workspaces() {
    let path = PathBuf::from("Application Support/io.jt808.simulator");
    assert_eq!(
        default_root(path.clone(), true),
        PathBuf::from("Application Support/io.jt808.simulator.dev")
    );
    assert_eq!(default_root(path.clone(), false), path);
}
