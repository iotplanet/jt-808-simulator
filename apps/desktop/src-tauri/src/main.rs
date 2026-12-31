#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use jt808_host::{NativeProjectHost, ProjectCall, ProjectHost, ProjectHostOptions};
use jt808_protocol::{ErrorCategory, Result, SimulatorError};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tauri::{Emitter, Manager};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::FsExt;

#[cfg(target_os = "macos")]
mod macos_menu;
#[cfg(any(windows, test))]
mod portable;
#[cfg(target_os = "macos")]
mod run_activity;
mod startup;
mod workspace;
use startup::NativeStartup;

// Window integration is available before the account/host finishes opening.
// The frontend receives the actual native platform instead of guessing from UA.
#[tauri::command]
fn window_chrome(window: tauri::WebviewWindow) -> tauri::Result<Value> {
    Ok(json!({
        "style": if cfg!(target_os = "macos") { "macos-overlay" } else { "standard" },
        "fullscreen": window.is_fullscreen()?
    }))
}

fn repository_opener() -> std::result::Result<std::process::Command, String> {
    #[cfg(target_os = "macos")]
    let mut opener = std::process::Command::new("/usr/bin/open");
    #[cfg(target_os = "linux")]
    let mut opener = std::process::Command::new("xdg-open");
    #[cfg(windows)]
    let mut opener = {
        let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("missing SystemRoot")?)
            .join("System32");
        let mut command = std::process::Command::new(system.join("rundll32.exe"));
        command.arg("url.dll,FileProtocolHandler");
        command
    };
    // Tauri 运行时不保留 bundle.homepage。只打开编译时确定的地址，前端不传 URL。
    opener.arg(env!("CARGO_PKG_HOMEPAGE"));
    Ok(opener)
}

#[test]
fn repository_opener_targets_bundled_homepage() {
    let config: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    let homepage = config["bundle"]["homepage"].as_str().unwrap();
    assert!(homepage.starts_with("https://"));
    let opener = repository_opener().unwrap();
    assert_eq!(
        opener.get_args().last(),
        Some(std::ffi::OsStr::new(homepage))
    );
}

#[tauri::command]
async fn open_repository() -> std::result::Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        let status = repository_opener()?.status().map_err(|e| e.to_string())?;
        if status.success() {
            Ok(())
        } else {
            Err(status.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

struct NativeState {
    root: PathBuf,
    native: NativeStartup,
    subscriptions: Mutex<BTreeMap<String, (String, tauri::async_runtime::JoinHandle<()>)>>,
}
#[derive(Deserialize)]
#[serde(
    tag = "operation",
    content = "input",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum AccountCall {
    Initialization {},
    Session {},
    Register {
        username: String,
        password: String,
    },
    Login {
        username: String,
        password: String,
        #[serde(default)]
        remember: bool,
    },
    Logout {
        generation: String,
    },
    ChangePassword {
        generation: String,
        current_password: String,
        new_password: String,
    },
}
#[tauri::command]
async fn account_call(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    request: AccountCall,
) -> Result<Value> {
    let native = state.native.ready().await?;
    let label = window.label();
    match request {
        AccountCall::Initialization {} => native.host().initialization().await,
        AccountCall::Session {} => Ok(json!(native.session(label).await?)),
        AccountCall::Register { username, password } => Ok(json!(
            native
                .host()
                .accounts()
                .register(&username, &password)
                .await?
        )),
        AccountCall::Login {
            username,
            password,
            remember,
        } => Ok(json!(
            native
                .login_with_remember(label, &username, &password, remember)
                .await?
        )),
        AccountCall::Logout { generation } => {
            native.logout(label, &generation).await?;
            Ok(Value::Null)
        }
        AccountCall::ChangePassword {
            generation,
            current_password,
            new_password,
        } => {
            native
                .change_password(label, &generation, &current_password, &new_password)
                .await?;
            Ok(Value::Null)
        }
    }
}
#[tauri::command]
async fn host_call(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    generation: String,
    request: ProjectCall,
) -> Result<Value> {
    state
        .native
        .ready()
        .await?
        .call(window.label(), &generation, request)
        .await
}
#[tauri::command]
async fn host_subscribe(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    generation: String,
    subscription_id: String,
    cursor: String,
) -> Result<()> {
    let mut subscription = state
        .native
        .ready()
        .await?
        .subscribe(window.label(), &generation, subscription_id.clone())
        .await?;
    let label = window.label().to_owned();
    let worker = tauri::async_runtime::spawn(async move {
        let mut cursor = cursor;
        loop {
            let Ok(events) = subscription.events_since(&cursor).await else {
                break;
            };
            for event in events {
                cursor = event.event.cursor.clone();
                if window.emit("project-event", &event).is_err() {
                    return;
                }
            }
            if subscription.changed().await.is_err() {
                let _ = window.emit("project-session-invalid", &generation);
                break;
            }
        }
    });
    if let Some((_, previous)) = state
        .subscriptions
        .lock()
        .expect("subscriptions")
        .insert(label, (subscription_id, worker))
    {
        previous.abort();
    }
    Ok(())
}
#[tauri::command]
async fn host_unsubscribe(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    subscription_id: String,
) -> Result<()> {
    let mut subscriptions = state.subscriptions.lock().expect("subscriptions");
    if subscriptions
        .get(window.label())
        .is_some_and(|(id, _)| id == &subscription_id)
    {
        if let Some((_, worker)) = subscriptions.remove(window.label()) {
            worker.abort();
        }
    }
    Ok(())
}
fn file_error(message: &str) -> SimulatorError {
    SimulatorError::new(ErrorCategory::Io, message).with_code("file.operationFailed")
}

// 许可声明在登录前也可下载。路径只取自本次系统保存对话框，项目导出仍须校验会话。
#[tauri::command]
async fn save_licenses(window: tauri::WebviewWindow, content: String) -> Result<()> {
    if content.len() > 10 * 1024 * 1024
        || !content.starts_with("===== Project | JT808 Simulator | ")
    {
        return Err(file_error("invalid license document"));
    }
    let dialog = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_file_name("THIRD_PARTY_LICENSES.txt")
        .add_filter("Text", &["txt"]);
    // 等待用户选择文件期间不占用异步运行时的工作线程。
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.save_file(move |file| {
        let _ = tx.send(file);
    });
    let Some(file) = rx
        .await
        .map_err(|_| file_error("save dialog interrupted"))?
    else {
        return Ok(());
    };
    let path = file
        .into_path()
        .map_err(|_| file_error("invalid license destination"))?;
    tokio::fs::write(path, content)
        .await
        .map_err(|_| file_error("cannot save license document"))
}

#[tauri::command]
async fn local_file_read(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    generation: String,
    path: PathBuf,
) -> Result<Value> {
    let native = state.native.ready().await?;
    native.user(window.label(), &generation).await?;
    if !app.fs_scope().is_allowed(&path) {
        return Err(file_error("choose the file using the native file dialog"));
    }
    let document=tauri::async_runtime::spawn_blocking(move || {
        let max=10*1024*1024;
        if std::fs::metadata(&path).map_err(|_|file_error("selected file unavailable"))?.len()>max as u64 {return Err(file_error("selected file exceeds import limit"));}
        let content=std::fs::read_to_string(&path).map_err(|_|file_error("cannot read selected JSON file"))?;
        let value:Value=serde_json::from_str(&content).map_err(|_|file_error("selected file is not valid JSON"))?;
        let resources=if value.get("groups").is_some(){jt808_host::local_profile_resources(&path,&content,max)?}else{BTreeMap::new()};
        Ok(json!({"name":path.file_name().and_then(|n|n.to_str()).unwrap_or("project.json"),"content":content,"origin":"local","resources":resources}))
    }).await.map_err(|_|file_error("native file read interrupted"))??;
    native.user(window.label(), &generation).await?;
    Ok(document)
}
#[tauri::command]
async fn local_file_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: tauri::State<'_, NativeState>,
    generation: String,
    path: PathBuf,
    content: String,
) -> Result<()> {
    state
        .native
        .ready()
        .await?
        .user(window.label(), &generation)
        .await?;
    if !app.fs_scope().is_allowed(&path) {
        return Err(file_error(
            "choose the destination using the native save dialog",
        ));
    }
    if content.len() > 10 * 1024 * 1024 {
        return Err(file_error("export exceeds native file limit"));
    }
    std::fs::write(path, content).map_err(|_| file_error("cannot save selected file"))?;
    Ok(())
}
async fn open_workspace(root: PathBuf) -> Result<NativeProjectHost> {
    let timing_diagnostics_enabled =
        std::env::var_os("JT808_DESKTOP_TIMING_DIAGNOSTICS").is_some_and(|value| value == "1");
    if timing_diagnostics_enabled {
        eprintln!("诊断模式：本次 Desktop 进程每秒输出一次 TCP 分段计时汇总。");
    }
    let host = ProjectHost::open(
        root,
        ProjectHostOptions {
            execution_location: "desktop-local".into(),
            timing_diagnostics_enabled,
            ..Default::default()
        },
    )
    .await?;
    #[cfg(target_os = "macos")]
    run_activity::observe(host.runs().execution_activity());
    Ok(NativeProjectHost::new(host))
}

#[tauri::command]
fn retry_workspace(state: tauri::State<'_, NativeState>) {
    state.native.retry(open_workspace(state.root.clone()));
}

fn setup_workspace(app: &mut tauri::App) -> std::result::Result<(), Box<dyn std::error::Error>> {
    let explicit = std::env::var_os("JT808_DESKTOP_DATA_DIR").map(PathBuf::from);
    #[cfg(windows)]
    let (root, webview) = match portable::workspace(&std::env::current_exe()?, explicit)? {
        Some(root) => {
            if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_some() {
                return Err(
                    "WEBVIEW2_USER_DATA_FOLDER 会覆盖独立工作区，请清除此环境变量后重试".into(),
                );
            }
            let webview = portable::prepare(&root).map_err(|err| {
                format!(
                    "无法写入 {}，请解压到可写目录。Cannot write to data directory. {err}",
                    root.display()
                )
            })?;
            (root, Some(webview))
        }
        None => (
            workspace::default_root(app.path().app_data_dir()?, cfg!(debug_assertions)),
            None,
        ),
    };
    #[cfg(not(windows))]
    let root = match explicit {
        Some(path) if path.as_os_str().is_empty() => {
            return Err("JT808_DESKTOP_DATA_DIR 不能为空".into());
        }
        Some(path) => std::path::absolute(path)?,
        None => workspace::default_root(app.path().app_data_dir()?, cfg!(debug_assertions)),
    };
    app.manage(NativeState {
        native: NativeStartup::start(open_workspace(root.clone())),
        root,
        subscriptions: Mutex::new(BTreeMap::new()),
    });
    // Windows 在工作区就绪入口注册后手动创建窗口，避免提前写入 AppData。
    #[cfg(windows)]
    {
        let config = &app.config().app.windows[0];
        let mut window = tauri::WebviewWindowBuilder::from_config(app, config)?;
        if let Some(dir) = webview {
            window = window.data_directory(dir);
        }
        window.build()?;
    }
    Ok(())
}

fn main() {
    #[cfg(windows)]
    portable::check_runtime();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(macos_menu::menu)
        .on_menu_event(macos_menu::handle);
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(|app| {
            let result = setup_workspace(app);
            #[cfg(windows)]
            if let Err(error) = &result {
                portable::show_error(error);
            }
            result
        })
        .invoke_handler(tauri::generate_handler![
            window_chrome,
            workspace::workspace_info,
            workspace::open_workspace_directory,
            retry_workspace,
            open_repository,
            save_licenses,
            account_call,
            host_call,
            host_subscribe,
            host_unsubscribe,
            local_file_read,
            local_file_save
        ])
        .build(tauri::generate_context!())
        .unwrap_or_else(|error| {
            #[cfg(windows)]
            portable::show_error(&error);
            #[cfg(not(windows))]
            panic!("build JT808 desktop host: {error}");
        });
    app.run(|handle, event| match event {
        tauri::RunEvent::Exit => {
            let state = handle.state::<NativeState>();
            tauri::async_runtime::block_on(async {
                if let Ok(native) = state.native.ready().await {
                    let _ = native.host().shutdown().await;
                }
            });
        }
        tauri::RunEvent::WindowEvent {
            label,
            event: tauri::WindowEvent::Destroyed,
            ..
        } => {
            let state = handle.state::<NativeState>();
            if let Some((_, worker)) = state
                .subscriptions
                .lock()
                .expect("subscriptions")
                .remove(&label)
            {
                worker.abort();
            }
            let handle = handle.clone();
            tauri::async_runtime::spawn(async move {
                if let Ok(native) = handle.state::<NativeState>().native.ready().await {
                    let _ = native.close_window(&label).await;
                }
            });
        }
        _ => {}
    });
}
