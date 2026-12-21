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
pub mod storage;
pub mod sync;
pub(crate) mod util;

use std::time::Duration;
use rusqlite::Connection;
use tauri::Manager;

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
            let app_state =
                commands::AppState::with_timeout_and_mode(conn, saved_timeout, location.mode);
            app.manage(app_state);

            // Step 5. Periodically purge expired session keys from RAM even without IPC calls
            let sweep_handle = app.handle().clone();
            std::thread::spawn(move || loop {
                std::thread::sleep(Duration::from_secs(15));
                let state = sweep_handle.state::<commands::AppState>();
                let _ = state.check_unlocked_and_cleanup();
            });

            Ok(())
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
            commands::categories::list_categories,
            commands::categories::create_category,
            commands::categories::delete_category,
            commands::backup::export_vault_backup,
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
