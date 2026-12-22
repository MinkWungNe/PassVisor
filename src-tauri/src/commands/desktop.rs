// ============================================================================
// File: desktop.rs
// Description: Desktop-only IPC commands for System Tray preference and
//              Chromium MV3 Browser Extension Native Messaging registration.
// ============================================================================

use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use crate::db;
use crate::storage::{resolve_desktop_storage_location, StorageMode};
use super::error::CommandError;
use super::state::AppState;

const SETTING_BROWSER_EXT_ID: &str = "browser_extension_id";
const SETTING_BROWSER_HOST_REGISTERED: &str = "browser_host_registered";
const MANIFEST_FILENAME: &str = "com.minkwungne.passvisor.json";
#[cfg(target_os = "windows")]
const FIREFOX_MANIFEST_FILENAME: &str = "com.minkwungne.passvisor.firefox.json";
#[cfg(target_os = "windows")]
const LAUNCHER_FILENAME: &str = "passvisor-native-host.cmd";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowserExtensionStatus {
    pub supported: bool,
    pub registered: bool,
    pub extension_id: Option<String>,
    pub manifest_path: Option<String>,
    pub is_portable: bool,
}

fn resolve_desktop_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, CommandError> {
    let app_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()));
    Ok(resolve_desktop_storage_location(exe_dir.as_deref(), &app_dir).data_dir)
}

/// Reads whether closing the desktop window hides PassVisor to the system tray.
#[tauri::command]
pub async fn get_minimize_to_tray(state: State<'_, AppState>) -> Result<bool, CommandError> {
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::get_minimize_to_tray(&conn)?)
}

/// Persists the minimize-to-tray preference and updates the fast runtime atomic flag.
#[tauri::command]
pub async fn set_minimize_to_tray(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), CommandError> {
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::set_minimize_to_tray(&conn, enabled)?;
    drop(conn);
    state.set_minimize_to_tray_flag(enabled);
    Ok(())
}

/// Returns current desktop browser extension registration status.
#[tauri::command]
pub async fn get_browser_extension_status(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserExtensionStatus, CommandError> {
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    let registered = matches!(
        db::get_setting(&conn, SETTING_BROWSER_HOST_REGISTERED)?.as_deref(),
        Some("1") | Some("true")
    );
    let extension_id = db::get_setting(&conn, SETTING_BROWSER_EXT_ID)?.filter(|s| !s.is_empty());
    let manifest_path = if registered {
        resolve_desktop_data_dir(&app)
            .ok()
            .map(|d| d.join(MANIFEST_FILENAME).to_string_lossy().into_owned())
    } else {
        None
    };

    Ok(BrowserExtensionStatus {
        supported: cfg!(target_os = "windows"),
        registered,
        extension_id,
        manifest_path,
        is_portable: state.storage_mode == StorageMode::Portable,
    })
}

/// Generates the Native Messaging host manifest and registers HKCU keys for Chrome/Edge/Brave.
#[tauri::command]
pub async fn register_browser_host(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
) -> Result<BrowserExtensionStatus, CommandError> {
    let _key = state.get_active_session_key()?;

    #[cfg(target_os = "windows")]
    {
        let valid_id = crate::native_host::validate_extension_id(&extension_id)
            .map_err(CommandError::InvalidInput)?;
        let data_dir = resolve_desktop_data_dir(&app)?;
        std::fs::create_dir_all(&data_dir)
            .map_err(|e| CommandError::InternalError(e.to_string()))?;

        let exe_path = std::env::current_exe()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        // Escape '%' so cmd.exe does not expand environment variables in custom install paths
        let escaped_exe = exe_path.to_string_lossy().replace('%', "%%");

        let launcher_path = data_dir.join(LAUNCHER_FILENAME);
        let launcher_content =
            format!("@echo off\r\n\"{}\" {}\r\n", escaped_exe, crate::native_host::NATIVE_HOST_ARG);
        std::fs::write(&launcher_path, launcher_content)
            .map_err(|e| CommandError::InternalError(e.to_string()))?;

        let manifest_path = data_dir.join(MANIFEST_FILENAME);
        let manifest_json = crate::native_host::build_native_host_manifest(
            &launcher_path.to_string_lossy(),
            &valid_id,
        );
        std::fs::write(&manifest_path, manifest_json)
            .map_err(|e| CommandError::InternalError(e.to_string()))?;

        let firefox_manifest_path = data_dir.join(FIREFOX_MANIFEST_FILENAME);
        let firefox_manifest_json =
            crate::native_host::build_firefox_native_host_manifest(&launcher_path.to_string_lossy());
        std::fs::write(&firefox_manifest_path, firefox_manifest_json)
            .map_err(|e| CommandError::InternalError(e.to_string()))?;

        let manifest_str = manifest_path.to_string_lossy().into_owned();
        let firefox_manifest_str = firefox_manifest_path.to_string_lossy().into_owned();
        crate::native_host::register_windows_native_host(&manifest_str, &firefox_manifest_str)
            .map_err(CommandError::InternalError)?;

        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::set_setting(&conn, SETTING_BROWSER_EXT_ID, &valid_id)?;
        db::set_setting(&conn, SETTING_BROWSER_HOST_REGISTERED, "1")?;

        return Ok(BrowserExtensionStatus {
            supported: true,
            registered: true,
            extension_id: Some(valid_id),
            manifest_path: Some(manifest_str),
            is_portable: state.storage_mode == StorageMode::Portable,
        });
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, extension_id);
        Err(CommandError::InvalidInput(
            "Browser Native Messaging registration is currently supported on Windows only.".to_string(),
        ))
    }
}

/// Removes Native Messaging registry keys and manifest files cleanly.
#[tauri::command]
pub async fn unregister_browser_host(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserExtensionStatus, CommandError> {
    let _key = state.get_active_session_key()?;

    #[cfg(target_os = "windows")]
    {
        crate::native_host::unregister_windows_native_host()
            .map_err(CommandError::InternalError)?;
        if let Ok(data_dir) = resolve_desktop_data_dir(&app) {
            let _ = std::fs::remove_file(data_dir.join(MANIFEST_FILENAME));
            let _ = std::fs::remove_file(data_dir.join(FIREFOX_MANIFEST_FILENAME));
            let _ = std::fs::remove_file(data_dir.join(LAUNCHER_FILENAME));
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;

    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::set_setting(&conn, SETTING_BROWSER_HOST_REGISTERED, "0")?;

    Ok(BrowserExtensionStatus {
        supported: cfg!(target_os = "windows"),
        registered: false,
        extension_id: db::get_setting(&conn, SETTING_BROWSER_EXT_ID)?.filter(|s| !s.is_empty()),
        manifest_path: None,
        is_portable: state.storage_mode == StorageMode::Portable,
    })
}
