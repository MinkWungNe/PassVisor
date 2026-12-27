// ============================================================================
// File: autofill.rs
// Description: Tauri IPC commands allowing SettingsView on Android to check and
//              open the system AutofillService selection screen.
// ============================================================================

use serde::{Deserialize, Serialize};
use tauri::State;

use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

/// Availability and activation state of the OS Autofill provider integration.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AndroidAutofillStatus {
    pub supported: bool,
    pub enabled: bool,
}

/// Lightweight launcher app metadata exposed to EntryForm's Android app picker.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct InstalledAndroidApp {
    pub package_name: String,
    pub label: String,
    pub icon_data_url: Option<String>,
}

// ----------------------------------------------------------------------------
// 1. exec_get_android_autofill_status
// - Queries whether Android AutofillService is supported and currently enabled.
// ----------------------------------------------------------------------------
pub async fn exec_get_android_autofill_status() -> Result<AndroidAutofillStatus, CommandError> {
    #[cfg(target_os = "android")]
    {
        let enabled = crate::autofill::jni_bridge::is_android_autofill_enabled();
        Ok(AndroidAutofillStatus {
            supported: true,
            enabled,
        })
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(AndroidAutofillStatus {
            supported: false,
            enabled: false,
        })
    }
}

/// Tauri IPC wrapper returning Android Autofill provider status.
#[tauri::command]
pub async fn get_android_autofill_status(
    window: tauri::WebviewWindow,
) -> Result<AndroidAutofillStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_get_android_autofill_status().await
}

// ----------------------------------------------------------------------------
// 2. exec_open_android_autofill_settings
// - Opens Android's system Autofill provider chooser for PassVisor.
// ----------------------------------------------------------------------------
pub async fn exec_open_android_autofill_settings(state: &AppState) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    #[cfg(target_os = "android")]
    {
        crate::autofill::jni_bridge::open_android_autofill_settings()
            .map_err(CommandError::InternalError)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(false)
    }
}

/// Tauri IPC wrapper opening system Autofill settings on Android.
#[tauri::command]
pub async fn open_android_autofill_settings(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_open_android_autofill_settings(&state).await
}

// ----------------------------------------------------------------------------
// 3. exec_list_installed_android_apps
// - Lists user-installed launcher apps on Android for EntryForm linking.
// ----------------------------------------------------------------------------
pub async fn exec_list_installed_android_apps(
    state: &AppState,
) -> Result<Vec<InstalledAndroidApp>, CommandError> {
    let _key = state.get_active_session_key()?;
    #[cfg(target_os = "android")]
    {
        tauri::async_runtime::spawn_blocking(crate::autofill::jni_bridge::list_installed_android_apps)
            .await
            .map_err(|e| CommandError::InternalError(e.to_string()))?
            .map_err(CommandError::InternalError)
    }
    #[cfg(not(target_os = "android"))]
    {
        Ok(Vec::new())
    }
}

/// Tauri IPC wrapper returning installed launcher apps on Android.
#[tauri::command]
pub async fn list_installed_android_apps(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<InstalledAndroidApp>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_installed_android_apps(&state).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn test_locked_vault_blocks_android_autofill_settings_and_app_listing() {
        let conn = Connection::open_in_memory().unwrap();
        let state = AppState::new(conn);
        tauri::async_runtime::block_on(async {
            assert!(matches!(
                exec_open_android_autofill_settings(&state).await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                exec_list_installed_android_apps(&state).await,
                Err(CommandError::VaultLocked)
            ));
        });
    }
}
