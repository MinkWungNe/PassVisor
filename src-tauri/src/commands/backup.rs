// ============================================================================
// File: backup.rs
// Description: Tauri IPC commands for encrypted `.pvbackup` export/import and
//              Bitwarden / Chrome third-party password migration.
// ============================================================================

use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;

use tauri::{AppHandle, State};
use tauri_plugin_fs::{FilePath, FsExt, OpenOptions};
use zeroize::Zeroizing;

use crate::crypto::{kdf, KdfParams};
use crate::db::{
    self, BackupPreview, ConflictMode, ExportFormat, ImportResult, ThirdPartyFormat,
    ThirdPartyPreview,
};
use super::error::CommandError;
use super::state::{ensure_fs_scope_allowed, ensure_window_label, AppState};
use super::vault::{MAX_MASTER_PASSWORD_LEN, MIN_MASTER_PASSWORD_LEN};

fn validate_backup_password(pwd: &str) -> Result<(), CommandError> {
    if pwd.trim().is_empty() {
        return Err(CommandError::InvalidInput(
            "Backup password cannot be empty or whitespace-only.".to_string(),
        ));
    }
    let char_len = pwd.chars().count();
    if char_len < MIN_MASTER_PASSWORD_LEN {
        return Err(CommandError::InvalidInput(format!(
            "Backup password must be at least {} characters.",
            MIN_MASTER_PASSWORD_LEN
        )));
    }
    if char_len > MAX_MASTER_PASSWORD_LEN {
        return Err(CommandError::InvalidInput(format!(
            "Backup password must be at most {} characters.",
            MAX_MASTER_PASSWORD_LEN
        )));
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// 1. read_user_selected_bytes
// - Reads raw bytes from a user-selected filesystem path or content/file URI.
//
// Args:
//   - app: Tauri application handle for URI-based filesystem access.
//   - file_path: Local path or `content://` / `file://` URI.
//
// Return:
//   - Result<Vec<u8>, CommandError>: Raw file bytes read from disk or URI.
// ----------------------------------------------------------------------------
const MAX_BACKUP_IMPORT_BYTES: usize = 64 * 1024 * 1024; // 64 MiB

fn read_user_selected_bytes(app: &AppHandle, file_path: &str) -> Result<Vec<u8>, CommandError> {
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
        crate::util::read_reader_bounded(file, MAX_BACKUP_IMPORT_BYTES).map_err(|e| {
            if e.kind() == std::io::ErrorKind::InvalidData {
                CommandError::InvalidInput(format!(
                    "File exceeds maximum supported size of {} MiB.",
                    MAX_BACKUP_IMPORT_BYTES / (1024 * 1024)
                ))
            } else {
                CommandError::InternalError(format!("Failed to read file URI: {}", e))
            }
        })
    } else {
        crate::util::read_file_bounded(&PathBuf::from(file_path), MAX_BACKUP_IMPORT_BYTES).map_err(
            |e| {
                if e.kind() == std::io::ErrorKind::InvalidData {
                    CommandError::InvalidInput(format!(
                        "File exceeds maximum supported size of {} MiB.",
                        MAX_BACKUP_IMPORT_BYTES / (1024 * 1024)
                    ))
                } else {
                    CommandError::InternalError(format!("Failed to read file: {}", e))
                }
            },
        )
    }
}

// ----------------------------------------------------------------------------
// 2. write_user_selected_bytes
// - Writes raw export bytes to a user-selected filesystem path or content/file URI.
//
// Args:
//   - app: Tauri application handle for URI-based filesystem access.
//   - db_path: Optional active SQLite vault path protected from accidental overwrite.
//   - file_path: Destination local path or `content://` / `file://` URI.
//   - data: Byte slice to write.
//
// Return:
//   - Result<(), CommandError>: Ok on successful write.
// ----------------------------------------------------------------------------
fn write_user_selected_bytes(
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
// 3. normalize_optional_password
// - Wraps a non-empty optional password string in Zeroizing, dropping empty values.
//
// Args:
//   - raw: Optional plaintext password supplied by the user.
//
// Return:
//   - Option<Zeroizing<String>>: Zeroized password if non-empty, otherwise None.
// ----------------------------------------------------------------------------
fn normalize_optional_password(raw: Option<String>) -> Option<Zeroizing<String>> {
    raw.map(Zeroizing::new)
        .filter(|s| !s.is_empty())
}

// ----------------------------------------------------------------------------
// 4. exec_export_vault_backup_bytes
// - Serializes and encrypts the unlocked vault into `.pvbackup` envelope bytes.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - backup_password: Optional dedicated backup password; defaults to master key.
//
// Return:
//   - Result<Vec<u8>, CommandError>: Encrypted `.pvbackup` payload bytes.
// ----------------------------------------------------------------------------
pub async fn exec_export_vault_backup_bytes(
    state: &AppState,
    backup_password: Option<Zeroizing<String>>,
) -> Result<Vec<u8>, CommandError> {
    if let Some(ref pwd) = backup_password {
        validate_backup_password(pwd)?;
    }

    let _kdf_guard = if backup_password.is_some() {
        Some(state.acquire_kdf_guard()?)
    } else {
        None
    };

    let active_key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let (payload, vault_salt, vault_params) = {
            let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
            db::collect_vault_backup_payload(&conn, &active_key)?
        };

        if let Some(pwd) = backup_password {
            let fresh_salt = kdf::generate_salt();
            let params = KdfParams::default();
            let backup_key = kdf::derive_key_with_params(pwd, &fresh_salt, &params)?;
            Ok(db::seal_backup_payload(
                &payload,
                &backup_key,
                fresh_salt,
                params,
            )?)
        } else {
            Ok(db::seal_backup_payload(
                &payload,
                &active_key,
                vault_salt,
                vault_params,
            )?)
        }
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

// ----------------------------------------------------------------------------
// 5. exec_export_vault_with_reauth_bytes
// - Re-verifies the Master Password and exports the vault in the requested format.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - format: Target export format (`.pvbackup`, Encrypted JSON, or Plaintext CSV).
//   - master_password: Zeroized current Master Password for re-authentication.
//   - backup_password: Optional separate encryption password for encrypted formats.
//
// Return:
//   - Result<Zeroizing<Vec<u8>>, CommandError>: Serialized export bytes in zeroized memory.
// ----------------------------------------------------------------------------
pub async fn exec_export_vault_with_reauth_bytes(
    state: &AppState,
    format: ExportFormat,
    master_password: Zeroizing<String>,
    backup_password: Option<Zeroizing<String>>,
) -> Result<Zeroizing<Vec<u8>>, CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    if let Some(ref pwd) = backup_password {
        validate_backup_password(pwd)?;
    }

    let _kdf_guard = state.acquire_kdf_guard()?;
    let active_key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        // Step 1. Re-verify current Master Password against vault_meta salt + verifier
        let (vault_salt, vault_params) = {
            let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
            (db::get_vault_salt(&conn)?, db::get_vault_kdf_params(&conn)?)
        };
        let candidate_key = kdf::derive_key_with_params(master_password, &vault_salt, &vault_params)?;
        {
            let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
            if !db::verify_master_key(&conn, &candidate_key)? {
                return Err(CommandError::InvalidMasterPassword);
            }
        }

        // Step 2. Collect decrypted vault payload
        let (payload, salt, params) = {
            let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
            db::collect_vault_backup_payload(&conn, &active_key)?
        };

        // Step 3. Serialize in requested format
        match format {
            ExportFormat::PlaintextCsv => Ok(db::serialize_vault_plaintext_csv(&payload.entries)?),
            ExportFormat::PvBackup | ExportFormat::EncryptedJson => {
                let (key_to_use, use_salt, use_params) = if let Some(pwd) = backup_password {
                    let fresh_salt = kdf::generate_salt();
                    let fresh_params = KdfParams::default();
                    let derived = kdf::derive_key_with_params(pwd, &fresh_salt, &fresh_params)?;
                    (derived, fresh_salt, fresh_params)
                } else {
                    (active_key, salt, params)
                };
                let bytes = match format {
                    ExportFormat::PvBackup => {
                        db::seal_backup_payload(&payload, &key_to_use, use_salt, use_params)?
                    }
                    ExportFormat::EncryptedJson => {
                        db::seal_encrypted_json_payload(&payload, &key_to_use, use_salt, use_params)?
                    }
                    ExportFormat::PlaintextCsv => unreachable!(),
                };
                Ok(Zeroizing::new(bytes))
            }
        }
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Tauri IPC command for re-authenticated vault export (`.pvbackup`, Encrypted JSON, or Plaintext CSV).
#[tauri::command]
pub async fn export_vault_with_reauth(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    format: ExportFormat,
    master_password: Zeroizing<String>,
    backup_password: Option<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let bytes = exec_export_vault_with_reauth_bytes(
        &state,
        format,
        master_password,
        normalize_optional_password(backup_password),
    )
    .await?;
    let byte_len = bytes.len();
    write_user_selected_bytes(&app, state.db_path.as_deref(), &file_path, &bytes)?;
    Ok(byte_len)
}

/// Exports all vault categories and entries into an encrypted `.pvbackup` file.
#[tauri::command]
pub async fn export_vault_backup(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
) -> Result<usize, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let normalized_pwd = normalize_optional_password(backup_password);
    let bytes = exec_export_vault_backup_bytes(&state, normalized_pwd).await?;
    let byte_len = bytes.len();
    write_user_selected_bytes(&app, state.db_path.as_deref(), &file_path, &bytes)?;
    Ok(byte_len)
}

// ----------------------------------------------------------------------------
// 6. exec_preview_vault_backup_bytes
// - Decrypts `.pvbackup` bytes and computes import conflict counts without mutating SQLite.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - raw_bytes: Raw `.pvbackup` file bytes.
//   - backup_password: Optional password used to open the backup envelope.
//
// Return:
//   - Result<BackupPreview, CommandError>: Entry, category, and conflict preview counts.
// ----------------------------------------------------------------------------
pub async fn exec_preview_vault_backup_bytes(
    state: &AppState,
    raw_bytes: Vec<u8>,
    backup_password: Option<Zeroizing<String>>,
) -> Result<BackupPreview, CommandError> {
    let _kdf_guard = if backup_password.is_some() {
        Some(state.acquire_kdf_guard()?)
    } else {
        None
    };
    let active_key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let envelope = db::parse_backup_envelope(&raw_bytes)?;
        let payload = db::open_backup_envelope(&envelope, backup_password, &active_key)?;
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        let (new_entries, conflicts) =
            db::preview_entries_against_vault(&conn, &payload.entries)?;

        Ok(BackupPreview {
            format: envelope.format,
            total_entries: payload.entries.len(),
            new_entries,
            conflicts,
            categories_count: payload.categories.len(),
            exported_at: payload.exported_at,
        })
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Previews an encrypted `.pvbackup` file before importing.
#[tauri::command]
pub async fn preview_vault_backup(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
) -> Result<BackupPreview, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _key = state.get_active_session_key()?;
    let raw_bytes = read_user_selected_bytes(&app, &file_path)?;
    exec_preview_vault_backup_bytes(&state, raw_bytes, normalize_optional_password(backup_password))
        .await
}

// ----------------------------------------------------------------------------
// 7. exec_import_vault_backup_bytes
// - Decrypts `.pvbackup` bytes and atomically commits categories, entries, and attachments.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - raw_bytes: Raw `.pvbackup` file bytes.
//   - backup_password: Optional password used to open the backup envelope.
//   - conflict_mode: Resolution strategy when imported entry IDs already exist.
//
// Return:
//   - Result<ImportResult, CommandError>: Summary of imported, updated, and skipped records.
// ----------------------------------------------------------------------------
pub async fn exec_import_vault_backup_bytes(
    state: &AppState,
    raw_bytes: Vec<u8>,
    backup_password: Option<Zeroizing<String>>,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    let _kdf_guard = if backup_password.is_some() {
        Some(state.acquire_kdf_guard()?)
    } else {
        None
    };
    let active_key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let envelope = db::parse_backup_envelope(&raw_bytes)?;
        let payload = db::open_backup_envelope(&envelope, backup_password, &active_key)?;
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok(db::apply_vault_import_with_attachments(
            &conn,
            &active_key,
            &payload.categories,
            &payload.entries,
            &payload.attachments,
            conflict_mode,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Imports an encrypted `.pvbackup` file into the unlocked vault.
#[tauri::command]
pub async fn import_vault_backup(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _key = state.get_active_session_key()?;
    let raw_bytes = read_user_selected_bytes(&app, &file_path)?;
    exec_import_vault_backup_bytes(
        &state,
        raw_bytes,
        normalize_optional_password(backup_password),
        conflict_mode,
    )
    .await
}

// ----------------------------------------------------------------------------
// 8. exec_preview_third_party_bytes
// - Parses third-party export text and computes conflict preview counts without writing.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - raw_text: Zeroized UTF-8 export contents (Bitwarden JSON/CSV or Chrome CSV).
//   - format: Third-party export format identifier.
//
// Return:
//   - Result<ThirdPartyPreview, CommandError>: Parsed entry, conflict, and skipped counts.
// ----------------------------------------------------------------------------
pub async fn exec_preview_third_party_bytes(
    state: &AppState,
    raw_text: Zeroizing<String>,
    format: ThirdPartyFormat,
) -> Result<ThirdPartyPreview, CommandError> {
    let _key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let batch = db::parse_third_party_import(&raw_text, format)?;
        drop(raw_text);
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        let (new_entries, conflicts) =
            db::preview_entries_against_vault(&conn, &batch.entries)?;

        Ok(ThirdPartyPreview {
            format,
            total_entries: batch.entries.len(),
            new_entries,
            conflicts,
            skipped_rows: batch.skipped_rows,
        })
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Previews a third-party import file (UTF-8 text or binary `.1pux` ZIP) before importing.
#[tauri::command]
pub async fn preview_third_party_import(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    format: ThirdPartyFormat,
) -> Result<ThirdPartyPreview, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _key = state.get_active_session_key()?;
    let raw_bytes = Zeroizing::new(read_user_selected_bytes(&app, &file_path)?);
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let batch = db::parse_third_party_import_bytes(&raw_bytes, format)?;
        drop(raw_bytes);
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        let (new_entries, conflicts) =
            db::preview_entries_against_vault(&conn, &batch.entries)?;

        Ok(ThirdPartyPreview {
            format,
            total_entries: batch.entries.len(),
            new_entries,
            conflicts,
            skipped_rows: batch.skipped_rows,
        })
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

// ----------------------------------------------------------------------------
// 9. exec_import_third_party_bytes
// - Parses and atomically commits a third-party export text payload into SQLite.
//
// Args:
//   - state: Shared application state holding the SQLite connection and session.
//   - raw_text: Zeroized UTF-8 export contents (Bitwarden JSON/CSV or Chrome CSV).
//   - format: Third-party export format identifier.
//   - conflict_mode: Resolution strategy for existing entries.
//
// Return:
//   - Result<ImportResult, CommandError>: Summary of imported, updated, and skipped records.
// ----------------------------------------------------------------------------
pub async fn exec_import_third_party_bytes(
    state: &AppState,
    raw_text: Zeroizing<String>,
    format: ThirdPartyFormat,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    let active_key = state.get_active_session_key()?;
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let batch = db::parse_third_party_import(&raw_text, format)?;
        drop(raw_text);
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok(db::apply_vault_import(
            &conn,
            &active_key,
            &batch.categories,
            &batch.entries,
            conflict_mode,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Imports a third-party file (UTF-8 text or binary `.1pux` ZIP) into the unlocked vault.
#[tauri::command]
pub async fn import_third_party(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    format: ThirdPartyFormat,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let active_key = state.get_active_session_key()?;
    let raw_bytes = Zeroizing::new(read_user_selected_bytes(&app, &file_path)?);
    let db = Arc::clone(&state.db);

    tauri::async_runtime::spawn_blocking(move || {
        let batch = db::parse_third_party_import_bytes(&raw_bytes, format)?;
        drop(raw_bytes);
        let conn = db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok(db::apply_vault_import(
            &conn,
            &active_key,
            &batch.categories,
            &batch.entries,
            conflict_mode,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::validate_backup_password;
    use crate::commands::error::CommandError;

    #[test]
    fn test_backup_password_rejects_short_unicode_and_whitespace() {
        // 1 emoji = 4 UTF-8 bytes, must still be rejected as < 8 chars
        assert!(matches!(
            validate_backup_password("🔑"),
            Err(CommandError::InvalidInput(_))
        ));
        // 2 multi-byte chars = 4 UTF-8 bytes, must be rejected
        assert!(matches!(
            validate_backup_password("áá"),
            Err(CommandError::InvalidInput(_))
        ));
        // 8 spaces = whitespace-only, must be rejected
        assert!(matches!(
            validate_backup_password("        "),
            Err(CommandError::InvalidInput(_))
        ));
        // Valid 8-char backup password accepted
        assert!(validate_backup_password("Backup#8").is_ok());
    }

    #[test]
    fn test_locked_vault_blocks_backup_and_third_party_preview_and_import() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let state = crate::commands::state::AppState::new(conn);

        tauri::async_runtime::block_on(async {
            assert!(matches!(
                super::exec_preview_vault_backup_bytes(&state, vec![1, 2, 3], None).await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                super::exec_import_vault_backup_bytes(
                    &state,
                    vec![1, 2, 3],
                    None,
                    crate::db::ConflictMode::Skip
                )
                .await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                super::exec_preview_third_party_bytes(
                    &state,
                    zeroize::Zeroizing::new("name,url,username,password,note\n".to_string()),
                    crate::db::ThirdPartyFormat::ChromeCsv
                )
                .await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                super::exec_import_third_party_bytes(
                    &state,
                    zeroize::Zeroizing::new("name,url,username,password,note\n".to_string()),
                    crate::db::ThirdPartyFormat::ChromeCsv,
                    crate::db::ConflictMode::Skip
                )
                .await,
                Err(CommandError::VaultLocked)
            ));
        });
    }
}
