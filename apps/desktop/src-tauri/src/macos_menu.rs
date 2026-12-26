use tauri::{
    AppHandle, Emitter, Manager, Wry,
    menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu},
};

const ABOUT: &str = "show-about";

pub(super) fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    // macOS 的第一项是应用菜单。保留 Tauri 的文件、编辑、窗口等菜单及系统快捷键。
    let name = &app.package_info().name;
    let application = Submenu::with_items(
        app,
        name,
        true,
        &[
            &MenuItem::with_id(app, ABOUT, format!("About {name}"), true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some(&format!("Hide {name}")))?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some(&format!("Quit {name}")))?,
        ],
    )?;
    menu.remove_at(0)?;
    menu.prepend(&application)?;
    Ok(menu)
}

pub(super) fn handle(app: &AppHandle, event: MenuEvent) {
    if event.id() == ABOUT
        && let Some(window) = app.get_webview_window("main")
    {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit(ABOUT, ());
    }
}
