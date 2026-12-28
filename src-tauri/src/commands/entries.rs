// ============================================================================
// File: entries.rs
// Description: Vault entry CRUD, search, and lightweight header listing IPC
//              commands guarded by active session validation and auto-lock check.
// ============================================================================

use std::sync::Arc;
use tauri::State;

use crate::db;
use crate::models::{VaultEntry, VaultEntryHeader};
use crate::util::unix_now_secs;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

const MAX_ENTRY_ID_CHARS: usize = 128;
const MAX_ENTRY_TITLE_CHARS: usize = 256;
const MAX_ENTRY_CATEGORY_CHARS: usize = 128;
const MAX_ENTRY_CATEGORIES: usize = 64;
const MAX_ENTRY_FIELDS: usize = 256;
const MAX_FIELD_LABEL_CHARS: usize = 256;
const MAX_FIELD_VALUE_BYTES: usize = 64 * 1024;
const MAX_ENTRY_NOTES_BYTES: usize = 256 * 1024;
const MAX_ENTRY_ANDROID_PACKAGES: usize = 64;
const MAX_ANDROID_PACKAGE_CHARS: usize = 255;
const MAX_BULK_ENTRY_IDS: usize = 5_000;
const MAX_FUTURE_TIMESTAMP_DRIFT_SECS: i64 = 86_400;

fn validate_entry_input(entry: &VaultEntry) -> Result<(), CommandError> {
    let trimmed_id = entry.id.trim();
    if trimmed_id.is_empty()
        || trimmed_id.chars().count() > MAX_ENTRY_ID_CHARS
        || trimmed_id.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Invalid entry ID.".to_string(),
        ));
    }
    if entry.title.trim().is_empty()
        || entry.title.chars().count() > MAX_ENTRY_TITLE_CHARS
        || entry.title.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Entry title is empty, exceeds maximum length, or contains control characters.".to_string(),
        ));
    }
    if entry.category.chars().count() > MAX_ENTRY_CATEGORY_CHARS
        || entry.category.chars().any(|c| c.is_control())
    {
        return Err(CommandError::InvalidInput(
            "Entry category exceeds maximum length or contains control characters.".to_string(),
        ));
    }
    if entry.categories.len() > MAX_ENTRY_CATEGORIES {
        return Err(CommandError::InvalidInput(format!(
            "Entry cannot exceed {} categories.",
            MAX_ENTRY_CATEGORIES
        )));
    }
    for cat in &entry.categories {
        if cat.chars().count() > MAX_ENTRY_CATEGORY_CHARS
            || cat.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Entry category exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    if let Some(ref tpl) = entry.template {
        if tpl.chars().count() > MAX_ENTRY_CATEGORY_CHARS
            || tpl.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Entry template exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    if entry.fields.len() > MAX_ENTRY_FIELDS {
        return Err(CommandError::InvalidInput(format!(
            "Entry cannot exceed {} fields.",
            MAX_ENTRY_FIELDS
        )));
    }
    for f in &entry.fields {
        if f.label.chars().count() > MAX_FIELD_LABEL_CHARS
            || f.label.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Field label exceeds maximum length or contains control characters.".to_string(),
            ));
        }
        if f.value.len() > MAX_FIELD_VALUE_BYTES || f.value.contains('\0') {
            return Err(CommandError::InvalidInput(
                "Field value exceeds maximum size or contains invalid null bytes.".to_string(),
            ));
        }
    }
    if let Some(ref notes) = entry.notes {
        if notes.len() > MAX_ENTRY_NOTES_BYTES || notes.contains('\0') {
            return Err(CommandError::InvalidInput(
                "Entry notes exceed maximum size or contain invalid null bytes.".to_string(),
            ));
        }
    }
    if entry.password_history.len() > db::MAX_PASSWORD_HISTORY_ITEMS {
        return Err(CommandError::InvalidInput(format!(
            "Password history cannot exceed {} items.",
            db::MAX_PASSWORD_HISTORY_ITEMS
        )));
    }
    if entry.android_packages.len() > MAX_ENTRY_ANDROID_PACKAGES {
        return Err(CommandError::InvalidInput(format!(
            "Android package list cannot exceed {} items.",
            MAX_ENTRY_ANDROID_PACKAGES
        )));
    }
    for pkg in &entry.android_packages {
        if pkg.chars().count() > MAX_ANDROID_PACKAGE_CHARS
            || pkg.chars().any(|c| c.is_control())
        {
            return Err(CommandError::InvalidInput(
                "Android package name exceeds maximum length or contains control characters.".to_string(),
            ));
        }
    }
    let max_ts = unix_now_secs().saturating_add(MAX_FUTURE_TIMESTAMP_DRIFT_SECS);
    if entry.created_at < 0
        || entry.updated_at < 0
        || entry.created_at > max_ts
        || entry.updated_at > max_ts
    {
        return Err(CommandError::InvalidInput(
            "Entry timestamp is out of valid range.".to_string(),
        ));
    }
    Ok(())
}

fn validate_bulk_ids(ids: &[String]) -> Result<(), CommandError> {
    if ids.len() > MAX_BULK_ENTRY_IDS {
        return Err(CommandError::InvalidInput(format!(
            "Bulk operation cannot exceed {} entries.",
            MAX_BULK_ENTRY_IDS
        )));
    }
    Ok(())
}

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
pub async fn list_entry_headers(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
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
pub async fn get_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<VaultEntry>, CommandError> {
    ensure_window_label(window.label(), "main")?;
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
    // Step 1. Guard session and validate frontend payload bounds
    let key = state.get_active_session_key()?;
    validate_entry_input(&entry)?;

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
pub async fn create_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry: VaultEntry,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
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
    // Step 1. Guard session and validate frontend payload bounds
    let key = state.get_active_session_key()?;
    validate_entry_input(&entry)?;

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
pub async fn update_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry: VaultEntry,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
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
pub async fn toggle_favorite(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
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
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    query: String,
    category: Option<String>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_search_entry_headers(&state, query, category).await
}

/// Soft-deletes an active entry into Trash while preserving its encrypted payload.
pub async fn exec_soft_delete_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::soft_delete_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn soft_delete_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_soft_delete_entry(&state, id).await
}

/// Lists lightweight headers of all recoverable entries currently in Trash.
pub async fn exec_list_trashed_entries(state: &AppState) -> Result<Vec<VaultEntryHeader>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_trashed_entries(&conn)?)
}

#[tauri::command]
pub async fn list_trashed_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<VaultEntryHeader>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_trashed_entries(&state).await
}

/// Restores a trashed entry back to the active vault.
pub async fn exec_restore_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::restore_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn restore_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_restore_entry(&state, id).await
}

/// Permanently scrubs a single entry into a purged tombstone.
pub async fn exec_purge_entry(state: &AppState, id: String) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::purge_entry(&conn, &id)?)
}

#[tauri::command]
pub async fn purge_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_purge_entry(&state, id).await
}

/// Permanently scrubs all entries in Trash into purged tombstones.
pub async fn exec_empty_trash(state: &AppState) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::empty_trash(&conn)?)
}

#[tauri::command]
pub async fn empty_trash(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_empty_trash(&state).await
}

/// Duplicates an active vault entry with a new UUID and "(Copy)" suffix.
pub async fn exec_duplicate_entry(state: &AppState, id: String) -> Result<VaultEntry, CommandError> {
    let key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::duplicate_entry(&conn, &key, &id)?)
}

#[tauri::command]
pub async fn duplicate_entry(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<VaultEntry, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_duplicate_entry(&state, id).await
}

/// Atomically moves multiple active entries to another category.
pub async fn exec_bulk_move_category(
    state: &AppState,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_move_category(&conn, &ids, &category)?)
}

#[tauri::command]
pub async fn bulk_move_category(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
    category: String,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_move_category(&state, ids, category).await
}

/// Atomically soft-deletes multiple active entries into Trash.
pub async fn exec_bulk_soft_delete_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_soft_delete_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_soft_delete_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_soft_delete_entries(&state, ids).await
}

/// Atomically restores multiple trashed entries back to the active vault.
pub async fn exec_bulk_restore_entries(
    state: &AppState,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    let _key = state.get_active_session_key()?;
    validate_bulk_ids(&ids)?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::bulk_restore_entries(&conn, &ids)?)
}

#[tauri::command]
pub async fn bulk_restore_entries(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    ids: Vec<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_bulk_restore_entries(&state, ids).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{CustomField, FieldType};
    use rusqlite::Connection;
    use zeroize::Zeroizing;

    fn unlocked_state() -> AppState {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(Zeroizing::new([0x33u8; 32]));
        }
        state
    }

    #[test]
    fn test_create_entry_and_bulk_reject_malformed_or_oversized_inputs() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            // Empty entry ID rejected
            let mut bad = VaultEntry::default();
            bad.id = "   ".to_string();
            bad.title = "Test".to_string();
            bad.category = "login".to_string();
            bad.created_at = 1000;
            bad.updated_at = 1000;
            assert!(matches!(
                exec_create_entry(&state, bad.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Far-future timestamp rejected (prevents LWW sync poisoning)
            bad.id = "entry-1".to_string();
            bad.updated_at = unix_now_secs() + 1_000_000;
            assert!(matches!(
                exec_create_entry(&state, bad.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Excessive fields count rejected
            bad.updated_at = 1000;
            bad.fields = (0..=MAX_ENTRY_FIELDS)
                .map(|i| CustomField {
                    id: format!("f-{}", i),
                    label: "L".to_string(),
                    field_type: FieldType::Text,
                    value: "v".to_string(),
                })
                .collect();
            assert!(matches!(
                exec_create_entry(&state, bad).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Bulk IDs exceeding cap rejected
            let too_many_ids: Vec<String> = (0..=MAX_BULK_ENTRY_IDS)
                .map(|i| format!("id-{}", i))
                .collect();
            assert!(matches!(
                exec_bulk_soft_delete_entries(&state, too_many_ids).await,
                Err(CommandError::InvalidInput(_))
            ));
        });
    }

    #[test]
    fn test_create_entry_rejects_whitespace_title_null_bytes_and_accepts_unicode_emoji() {
        let state = unlocked_state();
        tauri::async_runtime::block_on(async {
            // Whitespace-only title rejected
            let mut entry = VaultEntry::default();
            entry.id = "entry-ws".to_string();
            entry.title = "   \t  ".to_string();
            entry.category = "login".to_string();
            entry.categories = vec!["login".to_string()];
            entry.template = Some("login".to_string());
            entry.created_at = 1000;
            entry.updated_at = 1000;
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Null byte in field value rejected
            entry.title = "Valid Title".to_string();
            entry.fields = vec![CustomField {
                id: "pwd".to_string(),
                label: "Password".to_string(),
                field_type: FieldType::Concealed,
                value: "abc\0def".to_string(),
            }];
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Null byte in notes rejected
            entry.fields[0].value = "SafePass!123".to_string();
            entry.notes = Some("note\0hidden".to_string());
            assert!(matches!(
                exec_create_entry(&state, entry.clone()).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Unicode + emoji title, field, and notes accepted cleanly
            entry.id = "entry-emoji".to_string();
            entry.title = "🔐 Tài khoản Ngân hàng Việt Nam 🚀".to_string();
            entry.notes = Some("Ghi chú có tiếng Việt & emoji ✅\nLine 2".to_string());
            assert!(exec_create_entry(&state, entry).await.is_ok());
        });
    }
}

