// ============================================================================
// File: lib.rs
// Description: Tauri application entry point, lifecycle builder, SQLite database
//              initialization, managed AppState registration, and IPC handlers.
// ============================================================================

#[cfg(target_os = "android")]
pub(crate) mod android_jni;
pub mod autofill;
pub mod biometric;
pub mod commands;
pub mod crypto;
pub mod db;
pub mod models;
#[cfg(not(mobile))]
pub mod native_host;
pub mod storage;
pub mod sync;
pub(crate) mod util;

use std::time::Duration;
use rusqlite::Connection;
use tauri::Manager;

#[cfg(not(mobile))]
pub(crate) fn show_main_window(app_handle: &tauri::AppHandle) {
    if let Some(win) = app_handle.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

// ----------------------------------------------------------------------------
// 1. run
// - Main runtime entry point configuring plugins, database storage, and IPC handlers.
//
// Args:
//   - None.
//
// Return:
//   - None (runs event loop).
// ----------------------------------------------------------------------------
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "windows")]
    {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()));
        if let Some(webview_dir) = storage::resolve_portable_webview_dir(exe_dir.as_deref()) {
            let _ = std::fs::create_dir_all(&webview_dir);
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", &webview_dir);
        }
    }

    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init());

    builder
        .setup(|app| {
            // Step 1. Resolve application data directory path and Portable vs Installed storage location
            let app_handle = app.handle();
            let app_dir = app_handle
                .path()
                .app_data_dir()
                .map_err(|e| Box::new(e) as Box<dyn std::error::Error>)?;

            #[cfg(not(mobile))]
            let location = {
                let exe_dir = std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|d| d.to_path_buf()));
                storage::resolve_desktop_storage_location(exe_dir.as_deref(), &app_dir)
            };

            #[cfg(mobile)]
            let location = storage::StorageLocation {
                mode: storage::StorageMode::Installed,
                data_dir: app_dir.clone(),
                db_path: app_dir.join("vault.db"),
            };

            // Step 2. Ensure storage directory exists and is writable before opening SQLite
            storage::ensure_writable_storage_dir(&location)
                .map_err(|msg| Box::new(std::io::Error::new(std::io::ErrorKind::PermissionDenied, msg)) as Box<dyn std::error::Error>)?;

            // Step 3. Connect to local SQLite database with busy timeout & initialize schema
            let conn = Connection::open(&location.db_path)?;
            conn.busy_timeout(Duration::from_secs(5))?;
            db::init_schema(&conn)?;

            // Step 4. Register shared AppState for Tauri IPC command injection
            let saved_timeout = db::get_auto_lock_timeout_secs(
                &conn,
                commands::DEFAULT_AUTO_LOCK_TIMEOUT_SECS,
            )
            .unwrap_or(commands::DEFAULT_AUTO_LOCK_TIMEOUT_SECS);
            let saved_minimize_to_tray = db::get_minimize_to_tray(&conn).unwrap_or(false);
            let app_state =
                commands::AppState::with_timeout_and_mode(conn, saved_timeout, location.mode);
            app_state.set_minimize_to_tray_flag(saved_minimize_to_tray);
            app.manage(app_state);

            // Step 5. Configure desktop System Tray & Native Messaging Named Pipe server
            #[cfg(not(mobile))]
            {
                use tauri::menu::{Menu, MenuItem};
                use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

                if let Ok(open_item) = MenuItem::with_id(app, "open", "Open PassVisor", true, None::<&str>) {
                    if let (Ok(lock_item), Ok(quit_item)) = (
                        MenuItem::with_id(app, "lock", "Lock Vault Now", true, None::<&str>),
                        MenuItem::with_id(app, "quit", "Quit PassVisor", true, None::<&str>),
                    ) {
                        if let Ok(menu) = Menu::with_items(app, &[&open_item, &lock_item, &quit_item]) {
                            let mut tray_builder = TrayIconBuilder::with_id("passvisor-tray")
                                .tooltip("PassVisor")
                                .menu(&menu)
                                .show_menu_on_left_click(false)
                                .on_menu_event(|app_handle, event| match event.id().as_ref() {
                                    "open" => show_main_window(app_handle),
                                    "lock" => {
                                        let state = app_handle.state::<commands::AppState>();
                                        if let Ok(mut session) = state.write_session() {
                                            session.lock();
                                        };
                                    }
                                    "quit" => {
                                        let state = app_handle.state::<commands::AppState>();
                                        if let Ok(mut session) = state.write_session() {
                                            session.lock();
                                        };
                                        app_handle.exit(0);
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
                                        show_main_window(tray.app_handle());
                                    }
                                });
                            if let Some(icon) = app.default_window_icon() {
                                tray_builder = tray_builder.icon(icon.clone());
                            }
                            let _ = tray_builder.build(app);
                        }
                    }
                }

                native_host::spawn_named_pipe_server(app.handle().clone());
            }

            // Step 6. Periodically purge expired session keys from RAM even without IPC calls
            let sweep_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(15));
                let state = sweep_handle.state::<commands::AppState>();
                let _ = state.check_unlocked_and_cleanup();
            });

            Ok(())
        })
        .on_window_event(|window, event| {
            #[cfg(not(mobile))]
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<commands::AppState>();
                if state.minimize_to_tray() {
                    api.prevent_close();
                    let _ = window.hide();
                } else if let Ok(mut session) = state.write_session() {
                    session.lock();
                };
            }
            #[cfg(mobile)]
            let _ = (window, event);
        })
        .invoke_handler(tauri::generate_handler![
            commands::vault::get_vault_status,
            commands::vault::init_vault,
            commands::vault::unlock_vault,
            commands::vault::lock_vault,
            commands::vault::reset_activity,
            commands::vault::get_auto_lock_timeout,
            commands::vault::set_auto_lock_timeout,
            commands::vault::change_master_password,
            commands::entries::list_entry_headers,
            commands::entries::get_entry,
            commands::entries::create_entry,
            commands::entries::update_entry,
            commands::entries::toggle_favorite,
            commands::entries::search_entry_headers,
            commands::entries::soft_delete_entry,
            commands::entries::list_trashed_entries,
            commands::entries::restore_entry,
            commands::entries::purge_entry,
            commands::entries::empty_trash,
            commands::entries::duplicate_entry,
            commands::entries::bulk_move_category,
            commands::entries::bulk_soft_delete_entries,
            commands::entries::bulk_restore_entries,
            commands::attachments::list_entry_attachments,
            commands::attachments::add_entry_attachment,
            commands::attachments::export_entry_attachment,
            commands::attachments::delete_entry_attachment,
            commands::categories::list_categories,
            commands::categories::create_category,
            commands::categories::rename_category,
            commands::categories::delete_category,
            commands::backup::export_vault_backup,
            commands::backup::export_vault_with_reauth,
            commands::backup::preview_vault_backup,
            commands::backup::import_vault_backup,
            commands::backup::preview_third_party_import,
            commands::backup::import_third_party,
            commands::totp::parse_totp_uri,
            commands::totp::generate_totp_code,
            commands::totp::list_totp_codes,
            commands::totp::link_totp_to_entry,
            commands::totp::scan_android_qr_code,
            commands::health::analyze_vault_health,
            commands::health::check_vault_breaches,
            commands::recovery::get_recovery_key_status,
            commands::recovery::generate_recovery_key,
            commands::recovery::revoke_recovery_key,
            commands::recovery::recover_vault_with_key,
            commands::desktop::get_minimize_to_tray,
            commands::desktop::set_minimize_to_tray,
            commands::desktop::get_browser_extension_status,
            commands::desktop::register_browser_host,
            commands::desktop::unregister_browser_host,
            commands::biometric::get_biometric_status,
            commands::biometric::enable_biometric_unlock,
            commands::biometric::disable_biometric_unlock,
            commands::biometric::unlock_vault_with_biometric,
            commands::autofill::get_android_autofill_status,
            commands::autofill::open_android_autofill_settings,
            commands::autofill::list_installed_android_apps,
            commands::sync::get_sync_status,
            commands::sync::configure_sync_local_folder,
            commands::sync::configure_sync_webdav,
            commands::sync::start_gdrive_oauth,
            commands::sync::start_gdrive_oauth_for_join,
            commands::sync::disconnect_sync,
            commands::sync::sync_now,
            commands::sync::inspect_remote_sync_vault,
            commands::sync::join_remote_sync_vault,
            commands::sync::reauth_sync_master_password,
            commands::sync::replace_local_vault_with_pending_sync,
            commands::sync::cancel_pending_replace_sync,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
