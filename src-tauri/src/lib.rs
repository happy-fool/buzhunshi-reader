mod book_io;
mod bookshelf;
mod js_library;
mod lan_sync;
mod legado;
mod legado_js;
mod media;
mod render;
mod updater;

use std::path::Path;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, Window};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter,
};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

struct PendingOpenFile(Mutex<Option<String>>);

#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct ActiveBossShortcut(Mutex<Option<Shortcut>>);

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn restore_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn toggle_main_window_tray(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(true) {
            let _ = win.hide();
        } else {
            restore_main_window(app);
        }
    }
}

#[tauri::command]
fn reveal_main_window(window: Window) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let _ = window.show();
        let _ = window.set_focus();
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = window;
    }
}

#[tauri::command]
fn open_url_in_browser(url: String) -> Result<bool, String> {
    let trimmed = url.trim();
    if !trimmed.starts_with("http://") && !trimmed.starts_with("https://") {
        return Err("仅支持打开 http:// 或 https:// 网页地址".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", trimmed])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("打开系统浏览器失败: {e}"))?;
        return Ok(true);
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn hide_to_tray(window: Window) -> bool {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        window.hide().is_ok()
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = window;
        false
    }
}

#[tauri::command]
fn get_window_logical_size(window: Window) -> Option<(f64, f64)> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if window.is_maximized().unwrap_or(false)
            || window.is_minimized().unwrap_or(false)
            || window.is_fullscreen().unwrap_or(false)
        {
            return None;
        }
        let scale = window.scale_factor().unwrap_or(1.0).max(0.5);
        let phys = window.inner_size().ok()?;
        let w = phys.width as f64 / scale;
        let h = phys.height as f64 / scale;
        if w >= 300.0 && h >= 240.0 {
            Some((w, h))
        } else {
            None
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = window;
        None
    }
}

#[tauri::command]
fn set_window_logical_size(window: Window, width: f64, height: f64) -> bool {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if window.is_maximized().unwrap_or(false)
            || window.is_minimized().unwrap_or(false)
            || window.is_fullscreen().unwrap_or(false)
        {
            return false;
        }
        let mut max_w = 3840.0_f64;
        let mut max_h = 2160.0_f64;
        if let Ok(Some(mon)) = window.current_monitor() {
            let scale = mon.scale_factor().max(0.5);
            max_w = (mon.size().width as f64 / scale).max(600.0);
            max_h = (mon.size().height as f64 / scale - 40.0).max(480.0);
        }
        let w = width.clamp(420.0, max_w);
        let h = height.clamp(360.0, max_h);
        window
            .set_size(tauri::Size::Logical(tauri::LogicalSize::new(w, h)))
            .is_ok()
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (window, width, height);
        false
    }
}

#[tauri::command]
fn take_pending_open_file(state: State<'_, PendingOpenFile>) -> Option<String> {
    state.0.lock().ok().and_then(|mut guard| guard.take())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[tauri::command]
fn set_boss_key(
    app: AppHandle,
    state: State<'_, ActiveBossShortcut>,
    shortcut: Option<String>,
) -> bool {
    let gs = app.global_shortcut();
    if let Ok(mut guard) = state.0.lock() {
        if let Some(old) = guard.take() {
            let _ = gs.unregister(old);
        }
        let Some(raw) = shortcut else {
            return true;
        };
        let cleaned = raw.trim();
        if cleaned.is_empty() || cleaned.eq_ignore_ascii_case("off") {
            return true;
        }
        let parsed: Shortcut = match cleaned.parse() {
            Ok(s) => s,
            Err(_) => return false,
        };
        if gs
            .on_shortcut(parsed, |app_handle, _shortcut, event| {
                if event.state == ShortcutState::Pressed {
                    toggle_main_window_tray(app_handle);
                }
            })
            .is_ok()
        {
            *guard = Some(parsed);
            return true;
        }
    }
    false
}

#[cfg(any(target_os = "android", target_os = "ios"))]
#[tauri::command]
fn set_boss_key(shortcut: Option<String>) -> bool {
    let _ = shortcut;
    false
}

fn extract_cli_book_path(args: &[String]) -> Option<String> {
    args.iter()
        .skip(1)
        .find(|arg| !arg.starts_with('-') && Path::new(arg).is_file())
        .cloned()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_file = extract_cli_book_path(&std::env::args().collect::<Vec<_>>());

    let builder = tauri::Builder::default()
        .manage(PendingOpenFile(Mutex::new(initial_file)))
        .manage(legado::LegadoDownloadCancel::default())
        .manage(legado::LegadoSearchCancel::default())
        .manage(lan_sync::LanSyncRuntime::default());

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    let builder = builder
        .manage(ActiveBossShortcut(Mutex::new(None)))
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            restore_main_window(app);
            if let Some(path) = extract_cli_book_path(&args) {
                let _ = app.emit("open-file-path", path);
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build());

    builder
        .register_uri_scheme_protocol("bmedia", media::handle_bmedia_protocol)
        .setup(|app| {
            let _ = render::APP.set(app.handle().clone());
            if let Ok(dir) = app.path().app_data_dir() {
                let _ = std::fs::create_dir_all(&dir);
                legado_js::init_cookie_store_path(dir.join("legado_cookies.json"));
            }
            if let Some(sync_rt) = app.try_state::<lan_sync::LanSyncRuntime>() {
                sync_rt.init_app(app.handle().clone());
            }
            // Clean up any leftover un-shelved remote covers and un-saved temporary comic images
            let _ = bookshelf::cleanup_orphan_remote_covers(app.handle(), None);
            let _ = media::cleanup_all_temp_comic_images(app.handle());

            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            {
                if let Some(main_win) = app.get_webview_window("main") {
                    let app_for_close = app.handle().clone();
                    main_win.on_window_event(move |event| {
                        if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                            let _ = bookshelf::cleanup_orphan_remote_covers(&app_for_close, None);
                            let _ = media::cleanup_all_temp_comic_images(&app_for_close);
                        }
                    });
                }
                let show_item = MenuItem::with_id(app, "tray-show", "显示主窗口", true, None::<&str>)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit_item = MenuItem::with_id(app, "tray-quit", "退出不准时阅读", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&show_item, &sep, &quit_item])?;

                let mut tray_builder = TrayIconBuilder::with_id("xiyue-tray")
                    .tooltip("不准时阅读")
                    .menu(&menu)
                    .show_menu_on_left_click(false)
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "tray-show" => restore_main_window(app),
                        "tray-quit" => {
                            let _ = bookshelf::cleanup_orphan_remote_covers(app, None);
                            let _ = media::cleanup_all_temp_comic_images(app);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            restore_main_window(tray.app_handle());
                        }
                    });

                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                tray_builder.build(app)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            reveal_main_window,
            hide_to_tray,
            open_url_in_browser,
            get_window_logical_size,
            set_window_logical_size,
            set_boss_key,
            take_pending_open_file,
            book_io::stat_file,
            book_io::read_file_range,
            book_io::pick_ebook_path,
            book_io::open_book,
            book_io::open_book_from_bytes,
            book_io::read_book,
            book_io::read_book_encoded,
            book_io::preview_encoding,
            book_io::list_system_fonts,
            legado::legado_load_sources,
            legado::legado_save_sources,
            legado::legado_import_from_file,
            legado::legado_import_from_url,
            legado::legado_import_from_text,
            legado::legado_preview_import_from_file,
            legado::legado_preview_import_from_url,
            legado::legado_preview_import_from_text,
            legado::legado_commit_import_sources,
            legado::legado_export_sources,
            legado::legado_test_source,
            legado::legado_debug_source,
            legado::legado_debug_comic_source,
            legado::legado_open_login_window,
            legado::legado_sync_login_cookies,
            legado::legado_set_source_cookie,
            legado::legado_get_source_cookie,
            legado::legado_list_auth_status,
            legado::legado_clear_source_cookie,
            legado::legado_pick_source_file,
            legado::legado_fetch_url_text,
            legado::legado_pick_save_dir,
            legado::legado_search,
            legado::legado_cancel_search,
            legado::legado_explore_categories,
            legado::legado_explore_fetch,
            legado::legado_book_detail,
            legado::legado_fetch_chapter,
            legado::legado_download_book,
            legado::legado_cancel_download,
            bookshelf::bookshelf_load_meta,
            bookshelf::bookshelf_save_meta,
            bookshelf::bookshelf_cleanup_unused_covers,
            bookshelf::book_read_cover,
            bookshelf::book_fetch_remote_cover,
            bookshelf::book_pick_cover,
            bookshelf::book_save_cover_bytes,
            bookshelf::book_extract_epub_cover,
            bookshelf::online_save_book_meta,
            bookshelf::online_load_book_meta,
            bookshelf::online_cached_indices,
            bookshelf::online_fetch_and_cache_chapter,
            bookshelf::online_clear_chapter_cache,
            bookshelf::online_clear_single_chapter,
            bookshelf::online_cache_summary,
            bookshelf::online_clear_book_cache,
            bookshelf::online_clear_all_cache,
            media::media_open_pdf,
            media::media_open_comic_archive,
            media::comic_fetch_remote_image,
            media::comic_release_temp_images,
            media::legado_download_comic,
            updater::updater_get_version,
            updater::updater_check,
            updater::updater_download_and_apply,
            updater::updater_generate_manifest,
            lan_sync::lan_sync_start,
            lan_sync::lan_sync_status,
            lan_sync::lan_sync_ping,
            lan_sync::lan_sync_update_snapshot,
            lan_sync::lan_sync_open_firewall,
            lan_sync::lan_sync_set_device_name,
            lan_sync::lan_sync_refresh_pin,
            lan_sync::lan_sync_rescan,
            lan_sync::lan_sync_pair,
            lan_sync::lan_sync_unpair,
            lan_sync::lan_sync_push,
            lan_sync::lan_sync_take_incoming,
        ])
        .run(tauri::generate_context!())
        .expect("error while running 不准时阅读");
}
