// ============================================================================
// File: entries.rs
// Description: Vault entry CRUD, search, and lightweight header listing IPC
//              commands guarded by active session validation and auto-lock check.
// ============================================================================

use std::sync::Arc;
use tauri::State;

use crate::db;
use crate::models::{VaultEntry, VaultEntryHeader};
use super::error::CommandError;
use super::state::AppState;

// ----------------------------------------------------------------------------
// 1. exec_list_entry_headers
// - Core execution logic for querying entry headers without decryption overhead.
//
// Args:
//   - state: Shared AppState reference.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, CommandError>: List of entry headers if unlocked.
// ----------------------------------------------------------------------------
pub async fn exec_list_entry_headers(state: &AppState) -> Result<Vec<VaultEntryHeader>, CommandError> {
    // Step 1. Guard against locked or expired session
    let key = state.get_active_session_key()?;

    // Step 2. Query SQLite for headers with decrypted categories and template
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let headers = db::list_entry_headers_with_meta(&conn, &key)?;

    Ok(headers)
}

// ----------------------------------------------------------------------------
// 2. list_entry_headers
// - Tauri IPC command wrapper for listing lightweight card headers.
//
// Args:
//   - state: Managed Tauri AppState injection.
//
// Return:
//   - Result<Vec<VaultEntryHeader>, CommandError>: List of headers for Dashboard.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn list_entry_headers(state: State<'_, AppState>) -> Result<Vec<VaultEntryHeader>, CommandError> {
    exec_list_entry_headers(&state).await
}

// ----------------------------------------------------------------------------
// 3. exec_get_entry
// - Retrieves and decrypts a specific entry payload by its unique ID.
//
// Args:
//   - state: Shared AppState reference.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<Option<VaultEntry>, CommandError>: Decrypted entry or None if not found.
// ----------------------------------------------------------------------------
pub async fn exec_get_entry(state: &AppState, id: String) -> Result<Option<VaultEntry>, CommandError> {
    // Step 1. Guard against locked or expired session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Retrieve row from SQLite and decrypt payload
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let entry = db::get_entry_by_id(&conn, &key, &id)?;

    Ok(entry)
}

// ----------------------------------------------------------------------------
// 4. get_entry
// - Tauri IPC command wrapper for retrieving and decrypting a single entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<Option<VaultEntry>, CommandError>: Decrypted entry or None if not found.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn get_entry(state: State<'_, AppState>, id: String) -> Result<Option<VaultEntry>, CommandError> {
    exec_get_entry(&state, id).await
}

// ----------------------------------------------------------------------------
// 5. exec_create_entry
// - Encrypts and persists a new vault item in the database.
//
// Args:
//   - state: Shared AppState reference.
//   - entry: The in-memory VaultEntry containing custom fields and metadata.
//
// Return:
//   - Result<(), CommandError>: Ok on successful encryption and insertion.
// ----------------------------------------------------------------------------
pub async fn exec_create_entry(state: &AppState, entry: VaultEntry) -> Result<(), CommandError> {
    // Step 1. Guard session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Encrypt dynamic fields and persist into SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::create_entry(&conn, &key, &entry)?;

    Ok(())
}

// ----------------------------------------------------------------------------
// 6. create_entry
// - Tauri IPC command wrapper for creating a new vault entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - entry: The in-memory VaultEntry containing custom fields and metadata.
//
// Return:
//   - Result<(), CommandError>: Ok on successful creation.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn create_entry(state: State<'_, AppState>, entry: VaultEntry) -> Result<(), CommandError> {
    exec_create_entry(&state, entry).await
}

// ----------------------------------------------------------------------------
// 7. exec_update_entry
// - Re-encrypts payload and updates an existing entry in the database.
//
// Args:
//   - state: Shared AppState reference.
//   - entry: The updated in-memory VaultEntry reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful update, or EntryNotFound.
// ----------------------------------------------------------------------------
pub async fn exec_update_entry(state: &AppState, entry: VaultEntry) -> Result<(), CommandError> {
    // Step 1. Guard session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Re-encrypt payload and update record in SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    db::update_entry(&conn, &key, &entry)?;

    Ok(())
}

// ----------------------------------------------------------------------------
// 8. update_entry
// - Tauri IPC command wrapper for updating an existing vault entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - entry: The updated in-memory VaultEntry reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful update.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn update_entry(state: State<'_, AppState>, entry: VaultEntry) -> Result<(), CommandError> {
    exec_update_entry(&state, entry).await
}

// ----------------------------------------------------------------------------
// 11. exec_toggle_favorite
// - Toggles the favorite status of a vault entry.
//
// Args:
//   - state: Shared AppState reference.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<bool, CommandError>: Returns the new boolean favorite status.
// ----------------------------------------------------------------------------
pub async fn exec_toggle_favorite(state: &AppState, id: String) -> Result<bool, CommandError> {
    // Step 1. Guard session
    let _key = state.get_active_session_key()?;

    // Step 2. Toggle favorite integer in SQLite
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let new_fav = db::toggle_favorite(&conn, &id)?;

    Ok(new_fav)
}

// ----------------------------------------------------------------------------
// 12. toggle_favorite
// - Tauri IPC command wrapper for toggling favorite flag on an entry.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - id: Unique entry identifier string.
//
// Return:
//   - Result<bool, CommandError>: Returns the new boolean favorite status.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn toggle_favorite(state: State<'_, AppState>, id: String) -> Result<bool, CommandError> {
    exec_toggle_favorite(&state, id).await
}

/// Searches entry headers by title, non-concealed fields, and notes on a blocking worker thread.
pub async fn exec_search_entry_headers(
    state: &AppState,
    query: String,
    category: Option<String>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    // Step 1. Guard session and retrieve master key
    let key = state.get_active_session_key()?;

    // Step 2. Empty query skips decryption; non-empty query streams one row at a time off the async thread
    if query.trim().is_empty() {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        return Ok(db::search_entry_headers(&conn, &query, category.as_deref())?);
    }

    let db = Arc::clone(&state.db);
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::search_entry_headers_deep(
            &conn,
            &key,
            &query,
            category.as_deref(),
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Tauri IPC command wrapper for header-only and streaming deep header search.
#[tauri::command]
pub async fn search_entry_headers(
    state: State<'_, AppState>,
    query: String,
    category: Option<String>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    exec_search_entry_headers(&state, query, category).await
}

/// Soft-deletes an active entry into Trash while preserving its encrypted payload.
pub async fn exec_soft_delete_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::soft_delete_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn soft_delete_entry(state: State<'_, AppState>, id: String) -> Result<bool, CommandError> {
    exec_soft_delete_entry(&state, id).await
}

/// Lists lightweight headers of all recoverable entries currently in Trash.
pub async fn exec_list_trashed_entries(state: &AppState) -> Result<Vec<VaultEntryHeader>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_trashed_entries(&conn)?)
}

#[tauri::command]
pub async fn list_trashed_entries(state: State<'_, AppState>) -> Result<Vec<VaultEntryHeader>, CommandError> {
    exec_list_trashed_entries(&state).await
}

/// Restores a trashed entry back to the active vault.
pub async fn exec_restore_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::restore_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn restore_entry(state: State<'_, AppState>, id: String) -> Result<bool, CommandError> {
    exec_restore_entry(&state, id).await
}

/// Permanently scrubs a single entry into a purged tombstone.
pub async fn exec_purge_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::purge_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn purge_entry(state: State<'_, AppState>, id: String) -> Result<bool, CommandError> {
    exec_purge_entry(&state, id).await
}

/// Permanently scrubs all entries in Trash into purged tombstones.
pub async fn exec_empty_trash(state: &AppState) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::empty_trash(&conn)?)
}

#[tauri::command]
pub async fn empty_trash(state: State<'_, AppState>) -> Result<usize, CommandError> {
    exec_empty_trash(&state).await
}

/// Duplicates an active vault entry with a new UUID and "(Copy)" suffix.
pub async fn exec_duplicate_entry(state: &AppState, id: String) -> Result<VaultEntry, CommandError> {
    let key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::duplicate_entry(&conn, &key, &id)?)
}

#[tauri::command]
pub async fn duplicate_entry(state: State<'_, AppState>, id: String) -> Result<VaultEntry, CommandError> {
    exec_duplicate_entry(&state, id).await
}

/// Atomically moves multiple active entries to another category.
pub async fn exec_bulk_move_category(
    state: &AppState,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_move_category(&conn, &ids, &category)?)
}

#[tauri::command]
pub async fn bulk_move_category(
    state: State<'_, AppState>,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    exec_bulk_move_category(&state, ids, category).await
}

/// Atomically soft-deletes multiple active entries into Trash.
pub async fn exec_bulk_soft_delete_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_soft_delete_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_soft_delete_entries(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    exec_bulk_soft_delete_entries(&state, ids).await
}

/// Atomically restores multiple trashed entries back to the active vault.
pub async fn exec_bulk_restore_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_restore_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_restore_entries(
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    exec_bulk_restore_entries(&state, ids).await
}

