// ============================================================================
// File: desktop.rs
// Description: Desktop-only IPC commands for System Tray preference and
//              Browser Extension Native Messaging registration (Windows/Unix).
// ============================================================================

use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use tauri::{Manager, State};

use crate::db;
use crate::storage::resolve_desktop_storage_location;
#[cfg(not(mobile))]
use crate::storage::StorageMode;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

#[cfg(not(mobile))]
const SETTING_BROWSER_EXT_ID: &str = "browser_extension_id";
#[cfg(not(mobile))]
const SETTING_BROWSER_HOST_REGISTERED: &str = "browser_host_registered";
const ALLOWED_TRAY_VIEWS: &[&str] = &["generator"];

fn validate_tray_view(view: Option<String>) -> Result<Option<String>, CommandError> {
    let Some(raw) = view else {
        return Ok(None);
    };
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if ALLOWED_TRAY_VIEWS.contains(&trimmed) {
        Ok(Some(trimmed.to_string()))
    } else {
        Err(CommandError::InvalidInput(format!(
            "Unsupported tray navigation target: '{}'",
            trimmed
        )))
    }
}

/// Registration state and metadata for the desktop Browser Extension Native Host.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BrowserExtensionStatus {
    pub supported: bool,
    pub registered: bool,
    pub extension_id: Option<String>,
    pub manifest_path: Option<String>,
    pub is_portable: bool,
}

// ----------------------------------------------------------------------------
// 1. resolve_desktop_data_dir
// - Resolves the active desktop data directory for Standard or Portable mode.
//
// Args:
//   - app: Tauri application handle used to query the default app data directory.
//
// Return:
//   - Result<PathBuf, CommandError>: Active desktop data directory path.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 2. get_minimize_to_tray
// - Reads whether closing the desktop window hides PassVisor to the system tray.
//
// Args:
//   - state: Managed application state holding the SQLite connection.
//
// Return:
//   - Result<bool, CommandError>: True if minimize-to-tray is enabled.
// ----------------------------------------------------------------------------
/// Reads whether closing the desktop window hides PassVisor to the system tray.
#[tauri::command]
pub async fn get_minimize_to_tray(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::get_minimize_to_tray(&conn)?)
}

// ----------------------------------------------------------------------------
// 3. set_minimize_to_tray
// - Persists the minimize-to-tray preference and updates the runtime atomic flag.
//
// Args:
//   - state: Managed application state holding the DB and runtime flag.
//   - enabled: Desired minimize-to-tray setting value.
//
// Return:
//   - Result<(), CommandError>: Ok on persistence success.
// ----------------------------------------------------------------------------
pub async fn exec_set_minimize_to_tray(
    state: &AppState,
    enabled: bool,
) -> Result<(), CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::set_minimize_to_tray(&conn, enabled)?;
    drop(conn);
    state.set_minimize_to_tray_flag(enabled);
    Ok(())
}

/// Persists the minimize-to-tray preference and updates the fast runtime atomic flag.
#[tauri::command]
pub async fn set_minimize_to_tray(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_set_minimize_to_tray(&state, enabled).await
}

// ----------------------------------------------------------------------------
// 4. get_browser_extension_status
// - Queries platform support, registration state, and manifest path for the host.
//
// Args:
//   - app: Tauri application handle for resolving the desktop data directory.
//   - state: Managed application state holding the DB and storage mode.
//
// Return:
//   - Result<BrowserExtensionStatus, CommandError>: Current Native Host status.
// ----------------------------------------------------------------------------
pub async fn exec_get_browser_extension_status(
    state: &AppState,
    data_dir: Option<PathBuf>,
) -> Result<BrowserExtensionStatus, CommandError> {
    let _key = state.get_active_session_key()?;

    #[cfg(mobile)]
    {
        let _ = data_dir;
        return Ok(BrowserExtensionStatus {
            supported: false,
            registered: false,
            extension_id: None,
            manifest_path: None,
            is_portable: false,
        });
    }

    #[cfg(not(mobile))]
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let registered = matches!(
            db::get_setting(&conn, SETTING_BROWSER_HOST_REGISTERED)?.as_deref(),
            Some("1") | Some("true")
        );
        let extension_id =
            db::get_setting(&conn, SETTING_BROWSER_EXT_ID)?.filter(|s| !s.is_empty());
        let manifest_path = if registered {
            data_dir.map(|d| {
                d.join(crate::native_host::MANIFEST_FILENAME)
                    .to_string_lossy()
                    .into_owned()
            })
        } else {
            None
        };

        Ok(BrowserExtensionStatus {
            supported: crate::native_host::is_native_host_supported(),
            registered,
            extension_id,
            manifest_path,
            is_portable: state.storage_mode == StorageMode::Portable,
        })
    }
}

/// Returns current desktop browser extension registration status.
#[tauri::command]
pub async fn get_browser_extension_status(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserExtensionStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_get_browser_extension_status(&state, resolve_desktop_data_dir(&app).ok()).await
}

// ----------------------------------------------------------------------------
// 5. register_browser_host
// - Validates the extension ID, writes the Native Messaging manifest, and registers it.
//
// Args:
//   - app: Tauri application handle for resolving the desktop data directory.
//   - state: Managed application state requiring an unlocked session.
//   - extension_id: Chromium/Firefox extension identifier to authorize.
//
// Return:
//   - Result<BrowserExtensionStatus, CommandError>: Updated registration status.
// ----------------------------------------------------------------------------
/// Generates the Native Messaging host manifest and registers it for supported desktop browsers.
#[tauri::command]
pub async fn register_browser_host(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    extension_id: String,
) -> Result<BrowserExtensionStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _key = state.get_active_session_key()?;

    #[cfg(mobile)]
    {
        let _ = (app, extension_id);
        return Err(CommandError::InvalidInput(
            "Browser Native Messaging registration is not supported on mobile.".to_string(),
        ));
    }

    #[cfg(not(mobile))]
    {
        if !crate::native_host::is_native_host_supported() {
            return Err(CommandError::InvalidInput(
                "Browser Native Messaging registration is not supported on this platform."
                    .to_string(),
            ));
        }

        let valid_id = crate::native_host::validate_extension_id(&extension_id)
            .map_err(CommandError::InvalidInput)?;
        let data_dir = resolve_desktop_data_dir(&app)?;
        let exe_path =
            std::env::current_exe().map_err(|e| CommandError::InternalError(e.to_string()))?;

        let manifest_str =
            crate::native_host::register_native_host(&data_dir, &exe_path, &valid_id)
                .map_err(CommandError::InternalError)?;

        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::set_setting(&conn, SETTING_BROWSER_EXT_ID, &valid_id)?;
        db::set_setting(&conn, SETTING_BROWSER_HOST_REGISTERED, "1")?;

        Ok(BrowserExtensionStatus {
            supported: true,
            registered: true,
            extension_id: Some(valid_id),
            manifest_path: Some(manifest_str),
            is_portable: state.storage_mode == StorageMode::Portable,
        })
    }
}

// ----------------------------------------------------------------------------
// 6. unregister_browser_host
// - Removes Native Messaging registry keys and manifest files for desktop browsers.
//
// Args:
//   - app: Tauri application handle for resolving the desktop data directory.
//   - state: Managed application state requiring an unlocked session.
//
// Return:
//   - Result<BrowserExtensionStatus, CommandError>: Updated unregistered status.
// ----------------------------------------------------------------------------
/// Removes Native Messaging registry keys and manifest files cleanly.
#[tauri::command]
pub async fn unregister_browser_host(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<BrowserExtensionStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _key = state.get_active_session_key()?;

    #[cfg(mobile)]
    {
        let _ = app;
        return Ok(BrowserExtensionStatus {
            supported: false,
            registered: false,
            extension_id: None,
            manifest_path: None,
            is_portable: false,
        });
    }

    #[cfg(not(mobile))]
    {
        if let Ok(data_dir) = resolve_desktop_data_dir(&app) {
            crate::native_host::unregister_native_host(&data_dir)
                .map_err(CommandError::InternalError)?;
        }

        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::set_setting(&conn, SETTING_BROWSER_HOST_REGISTERED, "0")?;

        Ok(BrowserExtensionStatus {
            supported: crate::native_host::is_native_host_supported(),
            registered: false,
            extension_id: db::get_setting(&conn, SETTING_BROWSER_EXT_ID)?
                .filter(|s| !s.is_empty()),
            manifest_path: None,
            is_portable: state.storage_mode == StorageMode::Portable,
        })
    }
}

// ----------------------------------------------------------------------------
// 7. tray_open_main_window
// - Hides the custom tray popup, focuses the main window, and optionally navigates.
//
// Args:
//   - app: Tauri application handle for window control and event emission.
//   - view: Optional frontend route/view name to emit via `tray-navigate`.
//
// Return:
//   - Result<(), CommandError>: Always Ok after attempting window restoration.
// ----------------------------------------------------------------------------
/// Hides the custom tray popup, brings the main window to focus, and optionally navigates.
#[tauri::command]
pub async fn tray_open_main_window(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    view: Option<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "tray-menu")?;
    let safe_view = validate_tray_view(view)?;
    #[cfg(not(mobile))]
    {
        if let Some(tray_win) = app.get_webview_window("tray-menu") {
            let _ = tray_win.hide();
        }
        crate::show_main_window(&app);
        if let Some(target_view) = safe_view {
            let _ = tauri::Emitter::emit(&app, "tray-navigate", target_view);
        }
    }
    #[cfg(mobile)]
    let _ = (app, safe_view);
    Ok(())
}

// ----------------------------------------------------------------------------
// 8. tray_lock_vault
// - Locks the active vault session from the tray popup and notifies the frontend.
//
// Args:
//   - app: Tauri application handle for hiding the tray popup and emitting events.
//   - state: Managed application state holding the active vault session.
//
// Return:
//   - Result<(), CommandError>: Ok once the session is locked.
// ----------------------------------------------------------------------------
pub(crate) fn exec_lock_state_for_tray(state: &AppState) {
    if let Ok(mut session) = state.write_session() {
        session.lock();
    }
    state.clear_pending_oauth();
}

/// Locks the vault immediately from the custom tray popup and notifies the main window.
#[tauri::command]
pub async fn tray_lock_vault(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "tray-menu")?;
    exec_lock_state_for_tray(&state);
    if let Some(tray_win) = app.get_webview_window("tray-menu") {
        let _ = tray_win.hide();
    }
    let _ = tauri::Emitter::emit(&app, "vault-locked-from-tray", ());
    Ok(())
}

// ----------------------------------------------------------------------------
// 9. tray_quit_app
// - Locks the vault session and terminates the PassVisor desktop process cleanly.
//
// Args:
//   - app: Tauri application handle used to exit the process.
//   - state: Managed application state holding the active vault session.
//
// Return:
//   - Result<(), CommandError>: Ok before process termination.
// ----------------------------------------------------------------------------
/// Locks the vault and terminates PassVisor cleanly from the custom tray popup.
#[tauri::command]
pub async fn tray_quit_app(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "tray-menu")?;
    exec_lock_state_for_tray(&state);
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use zeroize::Zeroizing;

    #[test]
    fn test_locked_vault_blocks_minimize_to_tray_and_browser_ext_status() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);
        tauri::async_runtime::block_on(async {
            assert!(matches!(
                exec_set_minimize_to_tray(&state, true).await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                exec_get_browser_extension_status(&state, None).await,
                Err(CommandError::VaultLocked)
            ));
        });
    }

    #[test]
    fn test_tray_view_allowlist_and_tray_lock_clears_pending_oauth() {
        assert_eq!(validate_tray_view(None).unwrap(), None);
        assert_eq!(
            validate_tray_view(Some("generator".to_string())).unwrap(),
            Some("generator".to_string())
        );
        assert!(matches!(
            validate_tray_view(Some("evil-route".to_string())),
            Err(CommandError::InvalidInput(_))
        ));

        let conn = Connection::open_in_memory().unwrap();
        let state = AppState::new(conn);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(Zeroizing::new([0x22u8; 32]));
        }
        *state.pending_join_oauth.lock().unwrap() = Some(Zeroizing::new(
            crate::db::SyncConfig::LocalFolder {
                folder_path: "/tmp/dummy".to_string(),
            },
        ));
        *state.pending_replace_sync.lock().unwrap() = Some(Zeroizing::new(
            crate::db::SyncConfig::LocalFolder {
                folder_path: "/tmp/dummy".to_string(),
            },
        ));

        exec_lock_state_for_tray(&state);
        assert!(!state.check_unlocked_and_cleanup().unwrap());
        assert!(state.pending_join_oauth.lock().unwrap().is_none());
        assert!(state.pending_replace_sync.lock().unwrap().is_none());
    }
}
