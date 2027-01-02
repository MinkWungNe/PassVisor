// ============================================================================
// File: health.rs
// Description: Tauri IPC handlers for offline Vault Health audit and strict
//              opt-in HaveIBeenPwned k-Anonymity breach checking.
// ============================================================================

use std::sync::Arc;
use tauri::State;

use crate::db::{self, BreachCheckReport, VaultHealthReport};
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

// ----------------------------------------------------------------------------
// 1. exec_analyze_vault_health
// - Offloads the offline streaming Vault Health audit onto a blocking worker thread.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//
// Return:
//   - Result<VaultHealthReport, CommandError>: Aggregated offline password health audit.
// ----------------------------------------------------------------------------
pub async fn exec_analyze_vault_health(state: &AppState) -> Result<VaultHealthReport, CommandError> {
    let key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::analyze_vault_health(&conn, &key)?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Tauri IPC wrapper running the offline Vault Health audit.
#[tauri::command]
pub async fn analyze_vault_health(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<VaultHealthReport, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_analyze_vault_health(&state).await
}

// ----------------------------------------------------------------------------
// 2. exec_check_vault_breaches
// - Offloads the opt-in HaveIBeenPwned k-Anonymity check onto a blocking thread.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//
// Return:
//   - Result<BreachCheckReport, CommandError>: Compromised password breach report.
// ----------------------------------------------------------------------------
pub async fn exec_check_vault_breaches(state: &AppState) -> Result<BreachCheckReport, CommandError> {
    let key = state.get_active_session_key()?;
    let _health_guard = state.acquire_health_guard()?;
    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::check_vault_breaches(&conn, &key)?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Tauri IPC wrapper running the opt-in HaveIBeenPwned k-Anonymity breach check.
#[tauri::command]
pub async fn check_vault_breaches(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<BreachCheckReport, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_check_vault_breaches(&state).await
}
