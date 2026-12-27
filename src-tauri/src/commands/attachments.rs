// ============================================================================
// File: attachments.rs
// Description: Tauri IPC commands for encrypted file attachments on vault entries.
// ============================================================================

use std::io::Write;
use std::path::PathBuf;

use tauri::{AppHandle, State};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use zeroize::Zeroizing;

use crate::db::{self, AttachmentMeta, MAX_ATTACHMENT_BYTES};
use super::error::CommandError;
use super::state::{ensure_fs_scope_allowed, ensure_window_label, AppState};

// ----------------------------------------------------------------------------
// 1. read_attachment_path
// - Reads an attachment from a file path or content/file URI within size limits.
//
// Args:
//   - app: Tauri application handle used for URI-based filesystem access.
//   - file_path: Local filesystem path or `content://` / `file://` URI.
//
// Return:
//   - Result<(String, Zeroizing<Vec<u8>>), CommandError>: Inferred filename and zeroized bytes.
// ----------------------------------------------------------------------------
fn read_attachment_path(app: &AppHandle, file_path: &str) -> Result<(String, Zeroizing<Vec<u8>>), CommandError> {
    ensure_fs_scope_allowed(app, file_path)?;
    if file_path.starts_with("content://") || file_path.starts_with("file://") {
        let url = tauri::Url::parse(file_path)
            .map_err(|e| CommandError::InvalidInput(format!("Invalid file URI: {}", e)))?;
        let mut opts = OpenOptions::new();
        opts.read(true);
        let file = app
            .fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| CommandError::InternalError(format!("Failed to open file URI: {}", e)))?;
        let bytes = Zeroizing::new(
            crate::util::read_reader_bounded(file, MAX_ATTACHMENT_BYTES).map_err(|e| {
                if e.kind() == std::io::ErrorKind::InvalidData {
                    CommandError::InvalidInput(format!(
                        "Attachment exceeds maximum size of {} MiB.",
                        MAX_ATTACHMENT_BYTES / (1024 * 1024)
                    ))
                } else {
                    CommandError::InternalError(format!("Failed to read file URI: {}", e))
                }
            })?,
        );
        let fallback_name = file_path
            .rsplit(['/', '%'])
            .next()
            .filter(|s| !s.is_empty())
            .unwrap_or("attachment.bin")
            .to_string();
        Ok((fallback_name, bytes))
    } else {
        let path = PathBuf::from(file_path);
        let filename = path
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("attachment.bin")
            .to_string();
        let bytes = Zeroizing::new(
            crate::util::read_file_bounded(&path, MAX_ATTACHMENT_BYTES).map_err(|e| {
                if e.kind() == std::io::ErrorKind::InvalidData {
                    CommandError::InvalidInput(format!(
                        "Attachment exceeds maximum size of {} MiB.",
                        MAX_ATTACHMENT_BYTES / (1024 * 1024)
                    ))
                } else {
                    CommandError::InternalError(format!("Failed to read file: {}", e))
                }
            })?,
        );
        Ok((filename, bytes))
    }
}

// ----------------------------------------------------------------------------
// 2. write_attachment_path
// - Writes decrypted attachment bytes to a local path or content/file URI.
//
// Args:
//   - app: Tauri application handle used for URI-based filesystem access.
//   - db_path: Optional active SQLite vault path protected from accidental overwrite.
//   - file_path: Destination filesystem path or `content://` / `file://` URI.
//   - data: Plaintext attachment bytes to write.
//
// Return:
//   - Result<(), CommandError>: Ok on successful write or I/O error.
// ----------------------------------------------------------------------------
fn write_attachment_path(
    app: &AppHandle,
    db_path: Option<&std::path::Path>,
    file_path: &str,
    data: &[u8],
) -> Result<(), CommandError> {
    ensure_fs_scope_allowed(app, file_path)?;
    if crate::util::is_protected_vault_db_path(db_path, file_path) {
        return Err(CommandError::InvalidInput(
            "Cannot overwrite the active PassVisor vault database file.".to_string(),
        ));
    }
    if file_path.starts_with("content://") || file_path.starts_with("file://") {
        let url = tauri::Url::parse(file_path)
            .map_err(|e| CommandError::InvalidInput(format!("Invalid file URI: {}", e)))?;
        let mut opts = OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        let mut file = app
            .fs()
            .open(FilePath::Url(url), opts)
            .map_err(|e| CommandError::InternalError(format!("Failed to open file URI: {}", e)))?;
        file.write_all(data)
            .map_err(|e| CommandError::InternalError(format!("Failed to write file URI: {}", e)))
    } else {
        crate::util::atomic_write_file(&PathBuf::from(file_path), data, true)
            .map_err(|e| CommandError::InternalError(format!("Failed to write file: {}", e)))
    }
}

// ----------------------------------------------------------------------------
// 3. exec_list_entry_attachments
// - Lists encrypted attachment metadata for a vault entry under an active session.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - entry_id: Target vault entry UUID.
//
// Return:
//   - Result<Vec<AttachmentMeta>, CommandError>: Metadata records for entry attachments.
// ----------------------------------------------------------------------------
pub async fn exec_list_entry_attachments(
    state: &AppState,
    entry_id: String,
) -> Result<Vec<AttachmentMeta>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::list_entry_attachments(&conn, &entry_id)?)
}

/// Tauri IPC wrapper returning attachment metadata for a vault entry.
#[tauri::command]
pub async fn list_entry_attachments(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    entry_id: String,
) -> Result<Vec<AttachmentMeta>, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_list_entry_attachments(&state, entry_id).await
}

// ----------------------------------------------------------------------------
// 4. add_entry_attachment
// - Reads a user-selected file, encrypts it, and attaches it to a vault entry.
//
// Args:
//   - app: Tauri application handle for reading local paths or URIs.
//   - state: Managed application state containing the unlocked session and DB.
//   - entry_id: Target vault entry UUID.
//   - file_path: Source file path or URI to attach.
//   - override_filename: Optional display filename overriding the inferred name.
//
// Return:
//   - Result<AttachmentMeta, CommandError>: Metadata for the newly stored attachment.
// ----------------------------------------------------------------------------
/// Tauri IPC command attaching an encrypted file to a vault entry.
#[tauri::command]
pub async fn add_entry_attachment(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    entry_id: String,
    file_path: String,
    override_filename: Option<String>,
) -> Result<AttachmentMeta, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let key = state.get_active_session_key()?;
    let (inferred_name, raw_bytes) = read_attachment_path(&app, &file_path)?;
    let filename = override_filename
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&inferred_name);
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::add_entry_attachment(&conn, &key, &entry_id, filename, None, &raw_bytes)?)
}

// ----------------------------------------------------------------------------
// 5. export_entry_attachment
// - Decrypts a stored attachment and writes its plaintext bytes to a chosen path.
//
// Args:
//   - app: Tauri application handle for writing local paths or URIs.
//   - state: Managed application state containing the unlocked session and DB.
//   - attachment_id: Target attachment UUID to export.
//   - dest_path: Destination file path or URI.
//
// Return:
//   - Result<usize, CommandError>: Number of plaintext bytes written.
// ----------------------------------------------------------------------------
/// Tauri IPC command exporting a decrypted attachment to disk.
#[tauri::command]
pub async fn export_entry_attachment(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    attachment_id: String,
    dest_path: String,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let key = state.get_active_session_key()?;
    let bytes = {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        let Some((_meta, plaintext)) = db::get_entry_attachment_bytes(&conn, &key, &attachment_id)? else {
            return Err(CommandError::InvalidInput("Attachment not found.".to_string()));
        };
        plaintext
    };
    let len = bytes.len();
    write_attachment_path(&app, state.db_path.as_deref(), &dest_path, &bytes)?;
    Ok(len)
}

// ----------------------------------------------------------------------------
// 6. exec_delete_entry_attachment
// - Permanently deletes an attachment record from the vault database.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - attachment_id: Target attachment UUID to delete.
//
// Return:
//   - Result<bool, CommandError>: True if an attachment row was deleted.
// ----------------------------------------------------------------------------
pub async fn exec_delete_entry_attachment(
    state: &AppState,
    attachment_id: String,
) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::delete_entry_attachment(&conn, &attachment_id)?)
}

/// Tauri IPC wrapper deleting an attachment by ID.
#[tauri::command]
pub async fn delete_entry_attachment(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    attachment_id: String,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_delete_entry_attachment(&state, attachment_id).await
}
