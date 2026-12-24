// ============================================================================
// File: categories.rs
// Description: Custom category listing, creation, and deletion IPC commands
//              guarded by active session validation.
// ============================================================================

use tauri::State;

use crate::db;
use crate::models::CustomCategory;
use super::error::CommandError;
use super::state::AppState;

/// Lists all user-defined custom categories ordered alphabetically.
pub async fn exec_list_categories(state: &AppState) -> Result<Vec<CustomCategory>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_categories(&conn)?)
}

#[tauri::command]
pub async fn list_categories(state: State<'_, AppState>) -> Result<Vec<CustomCategory>, CommandError> {
    exec_list_categories(&state).await
}

/// Validates and creates a new custom category.
pub async fn exec_create_category(state: &AppState, name: String) -> Result<CustomCategory, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::create_category(&conn, &name)?)
}

#[tauri::command]
pub async fn create_category(
    state: State<'_, AppState>,
    name: String,
) -> Result<CustomCategory, CommandError> {
    exec_create_category(&state, name).await
}

/// Deletes a custom category and removes it from all entries' category lists.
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

#[tauri::command]
pub async fn delete_category(state: State<'_, AppState>, id: String) -> Result<bool, CommandError> {
    exec_delete_category(&state, id).await
}

/// Validates and renames an active custom category while keeping entries in sync.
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

#[tauri::command]
pub async fn rename_category(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<CustomCategory, CommandError> {
    exec_rename_category(&state, id, name).await
}
