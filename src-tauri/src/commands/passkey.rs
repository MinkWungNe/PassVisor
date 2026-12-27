// ============================================================================
// File: passkey.rs
// Description: Safe Tauri IPC commands for inspecting and deleting encrypted
//              Passkeys attached to vault entries (never returns private keys).
// ============================================================================

use tauri::State;

use crate::db;
use crate::models::PasskeySummary;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

// ----------------------------------------------------------------------------
// 1. list_entry_passkeys
// - Lists non-sensitive Passkey summaries attached to a vault entry.
//
// Args:
//   - state: Managed application state holding the unlocked session and DB.
//   - entry_id: Target vault entry UUID.
//
// Return:
//   - Result<Vec<PasskeySummary>, CommandError>: Public Passkey metadata list.
// ----------------------------------------------------------------------------
/// Tauri IPC command returning non-sensitive Passkey summaries for an entry.
#[tauri::command]
pub async fn list_entry_passkeys(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry_id: String,
) -> Result<Vec<PasskeySummary>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_entry_passkeys(&conn, &key, &entry_id)?)
}

// ----------------------------------------------------------------------------
// 2. delete_entry_passkey
// - Removes a Passkey credential from a vault entry by credential ID.
//
// Args:
//   - state: Managed application state holding the unlocked session and DB.
//   - entry_id: Target vault entry UUID.
//   - credential_id: Base64url-encoded Passkey credential identifier to delete.
//
// Return:
//   - Result<bool, CommandError>: True if a matching Passkey was removed.
// ----------------------------------------------------------------------------
/// Tauri IPC command deleting a Passkey attached to a vault entry.
#[tauri::command]
pub async fn delete_entry_passkey(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry_id: String,
    credential_id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::delete_entry_passkey(&conn, &key, &entry_id, &credential_id)?)
}
