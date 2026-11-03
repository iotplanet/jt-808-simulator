#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use jt808_host::{HostCall, HostRegistry, ReferenceRuntime, ReferenceSettings};
use jt808_protocol::{Result, SimulatorError};
use tauri::{Emitter, Manager};
use tauri_plugin_fs::FsExt;

#[tauri::command]
fn local_profile_resources(
    app: tauri::AppHandle,
    path: std::path::PathBuf,
    input: String,
) -> Result<std::collections::BTreeMap<String, String>> {
    if !app.fs_scope().is_allowed(&path) {
        return Err(SimulatorError::new(
            jt808_protocol::ErrorCategory::Configuration,
            "choose the profile using the native file dialog",
        ));
    }
    jt808_host::local_profile_resources(&path, &input, 10 * 1024 * 1024)
}

#[tauri::command]
async fn host_call(
    request: HostCall,
    registry: tauri::State<'_, HostRegistry>,
) -> Result<serde_json::Value> {
    registry.call(request).await
}
#[tauri::command]
async fn host_subscribe(
    cursor: String,
    window: tauri::WebviewWindow,
    registry: tauri::State<'_, HostRegistry>,
) -> Result<()> {
    for event in registry.events_since(&cursor).await {
        window
            .emit("host-event", &event)
            .map_err(|e| SimulatorError::new(jt808_protocol::ErrorCategory::Io, e.to_string()))?;
    }
    Ok(())
}
#[tauri::command]
async fn preference_get(
    key: String,
    registry: tauri::State<'_, HostRegistry>,
) -> Result<Option<String>> {
    registry.preference(&key).await
}
#[tauri::command]
async fn preference_set(
    key: String,
    value: String,
    registry: tauri::State<'_, HostRegistry>,
) -> Result<()> {
    registry.set_preference(&key, &value).await
}

fn main() {
    let settings = std::env::var_os("JT808_REFERENCE_CONFIG")
        .map(|path| std::fs::read_to_string(path).expect("read native reference settings"))
        .map(|text| {
            serde_json::from_str::<ReferenceSettings>(&text)
                .expect("parse native reference settings")
        })
        .unwrap_or_default();
    let bearer = std::env::var("JT808_XTREAM_BEARER").ok();
    let reference = ReferenceRuntime::new(settings, bearer.as_deref(), "desktop-local")
        .expect("configure native reference integration");
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(move |app| {
            let root = std::env::var_os("JT808_DESKTOP_DATA_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or(app.path().app_data_dir()?);
            let registry = tauri::async_runtime::block_on(async {
                HostRegistry::open(root, reference, Default::default())
            })?;
            let observer = registry.clone();
            let handle = app.handle().clone();
            app.manage(registry);
            tauri::async_runtime::spawn(async move {
                let mut updates = observer.updates();
                let mut cursor = observer.overview().await.cursor;
                while updates.changed().await.is_ok() {
                    for event in observer.events_since(&cursor).await {
                        cursor = event.cursor.clone();
                        let _ = handle.emit("host-event", &event);
                    }
                    if observer.is_shutting_down().await {
                        break;
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            host_call,
            host_subscribe,
            preference_get,
            preference_set,
            local_profile_resources
        ])
        .build(tauri::generate_context!())
        .expect("build JT808 desktop host");
    app.run(|handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            let registry = handle.state::<HostRegistry>().inner().clone();
            let _ = tauri::async_runtime::block_on(registry.shutdown());
        }
    });
}
