// ============================================================================
// File: autofill.rs
// Description: Tauri IPC commands allowing SettingsView on Android to check and
//              open the system AutofillService selection screen.
// ============================================================================

use serde::{Deserialize, Serialize};

use super::error::CommandError;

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
pub async fn get_android_autofill_status() -> Result<AndroidAutofillStatus, CommandError> {
    exec_get_android_autofill_status().await
}

// ----------------------------------------------------------------------------
// 2. exec_open_android_autofill_settings
// - Opens Android's system Autofill provider chooser for PassVisor.
// ----------------------------------------------------------------------------
pub async fn exec_open_android_autofill_settings() -> Result<bool, CommandError> {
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
pub async fn open_android_autofill_settings() -> Result<bool, CommandError> {
    exec_open_android_autofill_settings().await
}

// ----------------------------------------------------------------------------
// 3. exec_list_installed_android_apps
// - Lists user-installed launcher apps on Android for EntryForm linking.
// ----------------------------------------------------------------------------
pub async fn exec_list_installed_android_apps() -> Result<Vec<InstalledAndroidApp>, CommandError> {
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
pub async fn list_installed_android_apps() -> Result<Vec<InstalledAndroidApp>, CommandError> {
    exec_list_installed_android_apps().await
}
