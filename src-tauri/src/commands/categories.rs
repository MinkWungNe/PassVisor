// ============================================================================
// File: categories.rs
// Description: Custom category listing, creation, and deletion IPC commands
//              guarded by active session validation.
// ============================================================================

use tauri::State;

use crate::db;
use crate::models::CustomCategory;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

// ----------------------------------------------------------------------------
// 1. exec_list_categories
// - Lists all user-defined custom categories ordered alphabetically.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//
// Return:
//   - Result<Vec<CustomCategory>, CommandError>: Alphabetically sorted custom categories.
// ----------------------------------------------------------------------------
pub async fn exec_list_categories(state: &AppState) -> Result<Vec<CustomCategory>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_categories(&conn)?)
}

/// Tauri IPC wrapper listing all custom categories.
#[tauri::command]
pub async fn list_categories(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<CustomCategory>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_categories(&state).await
}

// ----------------------------------------------------------------------------
// 2. exec_create_category
// - Validates and creates a new custom category in the vault database.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - name: Desired display name for the new category.
//
// Return:
//   - Result<CustomCategory, CommandError>: Newly created custom category record.
// ----------------------------------------------------------------------------
pub async fn exec_create_category(state: &AppState, name: String) -> Result<CustomCategory, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::create_category(&conn, &name)?)
}

/// Tauri IPC wrapper creating a custom category.
#[tauri::command]
pub async fn create_category(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    name: String,
) -> Result<CustomCategory, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_create_category(&state, name).await
}

// ----------------------------------------------------------------------------
// 3. exec_delete_category
// - Deletes a custom category and strips it from all encrypted entry payloads.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - id: Custom category UUID to delete.
//
// Return:
//   - Result<bool, CommandError>: True if the category existed and was deleted.
// ----------------------------------------------------------------------------
pub async fn exec_delete_category(state: &AppState, id: String) -> Result<bool, CommandError> {
    let key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let existing_name = db::list_categories(&conn)?
        .into_iter()
        .find(|c| c.id == id)
        .map(|c| c.name);
    let deleted = db::delete_category(&conn, &id)?;
    if deleted {
        if let Some(old_name) = existing_name {
            let _ = db::sync_payload_categories_change(&conn, &key, &old_name, None);
        }
    }
    Ok(deleted)
}

/// Tauri IPC wrapper deleting a custom category by ID.
#[tauri::command]
pub async fn delete_category(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_delete_category(&state, id).await
}

// ----------------------------------------------------------------------------
// 4. exec_rename_category
// - Validates and renames a custom category while updating entry payloads in sync.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - id: Custom category UUID to rename.
//   - name: New display name for the category.
//
// Return:
//   - Result<CustomCategory, CommandError>: Updated custom category record.
// ----------------------------------------------------------------------------
pub async fn exec_rename_category(
    state: &AppState,
    id: String,
    name: String,
) -> Result<CustomCategory, CommandError> {
    let key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let existing_name = db::list_categories(&conn)?
        .into_iter()
        .find(|c| c.id == id)
        .map(|c| c.name);
    let renamed = db::rename_category(&conn, &id, &name)?;
    if let Some(old_name) = existing_name {
        let _ = db::sync_payload_categories_change(&conn, &key, &old_name, Some(&renamed.name));
    }
    Ok(renamed)
}

/// Tauri IPC wrapper renaming a custom category.
#[tauri::command]
pub async fn rename_category(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<CustomCategory, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_rename_category(&state, id, name).await
}
