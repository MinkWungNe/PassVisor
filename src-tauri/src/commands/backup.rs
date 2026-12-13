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
    self, BackupPreview, ConflictMode, ImportResult, ThirdPartyFormat, ThirdPartyPreview,
};
use super::error::CommandError;
use super::state::AppState;

fn read_user_selected_bytes(app: &AppHandle, file_path: &str) -> Result<Vec<u8>, CommandError> {
    if file_path.starts_with("content://") || file_path.starts_with("file://") {
        let url = tauri::Url::parse(file_path)
            .map_err(|e| CommandError::InvalidInput(format!("Invalid file URI: {}", e)))?;
        app.fs()
            .read(FilePath::Url(url))
            .map_err(|e| CommandError::InternalError(format!("Failed to read file URI: {}", e)))
    } else {
        std::fs::read(PathBuf::from(file_path))
            .map_err(|e| CommandError::InternalError(format!("Failed to read file: {}", e)))
    }
}

fn write_user_selected_bytes(
    app: &AppHandle,
    file_path: &str,
    data: &[u8],
) -> Result<(), CommandError> {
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
        std::fs::write(PathBuf::from(file_path), data)
            .map_err(|e| CommandError::InternalError(format!("Failed to write file: {}", e)))
    }
}

fn normalize_optional_password(raw: Option<String>) -> Option<Zeroizing<String>> {
    raw.map(Zeroizing::new)
        .filter(|s| !s.is_empty())
}

/// Core execution logic for serializing and encrypting a `.pvbackup` payload.
pub async fn exec_export_vault_backup_bytes(
    state: &AppState,
    backup_password: Option<Zeroizing<String>>,
) -> Result<Vec<u8>, CommandError> {
    if let Some(ref pwd) = backup_password {
        if pwd.len() < 4 {
            return Err(CommandError::InvalidInput(
                "Backup password must be at least 4 characters.".to_string(),
            ));
        }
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

/// Exports all vault categories and entries into an encrypted `.pvbackup` file.
#[tauri::command]
pub async fn export_vault_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
) -> Result<usize, CommandError> {
    let normalized_pwd = normalize_optional_password(backup_password);
    let bytes = exec_export_vault_backup_bytes(&state, normalized_pwd).await?;
    let byte_len = bytes.len();
    write_user_selected_bytes(&app, &file_path, &bytes)?;
    Ok(byte_len)
}

/// Decrypts raw `.pvbackup` bytes and computes preview stats without modifying SQLite.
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
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
) -> Result<BackupPreview, CommandError> {
    let raw_bytes = read_user_selected_bytes(&app, &file_path)?;
    exec_preview_vault_backup_bytes(&state, raw_bytes, normalize_optional_password(backup_password))
        .await
}

/// Decrypts raw `.pvbackup` bytes and commits entries/categories inside one SQLite transaction.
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
        Ok(db::apply_vault_import(
            &conn,
            &active_key,
            &payload.categories,
            &payload.entries,
            conflict_mode,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
}

/// Imports an encrypted `.pvbackup` file into the unlocked vault.
#[tauri::command]
pub async fn import_vault_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    backup_password: Option<String>,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    let raw_bytes = read_user_selected_bytes(&app, &file_path)?;
    exec_import_vault_backup_bytes(
        &state,
        raw_bytes,
        normalize_optional_password(backup_password),
        conflict_mode,
    )
    .await
}

/// Parses raw Bitwarden JSON/CSV or Chrome CSV text and returns conflict preview counts.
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

/// Previews a Bitwarden JSON/CSV or Chrome/Edge CSV file before importing.
#[tauri::command]
pub async fn preview_third_party_import(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    format: ThirdPartyFormat,
) -> Result<ThirdPartyPreview, CommandError> {
    let bytes = Zeroizing::new(read_user_selected_bytes(&app, &file_path)?);
    let text = Zeroizing::new(
        String::from_utf8(bytes.to_vec())
            .map_err(|_| CommandError::InvalidInput("Import file must be valid UTF-8.".to_string()))?,
    );
    exec_preview_third_party_bytes(&state, text, format).await
}

/// Parses and atomically commits a Bitwarden JSON/CSV or Chrome/Edge CSV payload into SQLite.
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

/// Imports a Bitwarden JSON/CSV or Chrome/Edge CSV file into the unlocked vault.
#[tauri::command]
pub async fn import_third_party(
    app: AppHandle,
    state: State<'_, AppState>,
    file_path: String,
    format: ThirdPartyFormat,
    conflict_mode: ConflictMode,
) -> Result<ImportResult, CommandError> {
    let bytes = Zeroizing::new(read_user_selected_bytes(&app, &file_path)?);
    let text = Zeroizing::new(
        String::from_utf8(bytes.to_vec())
            .map_err(|_| CommandError::InvalidInput("Import file must be valid UTF-8.".to_string()))?,
    );
    exec_import_third_party_bytes(&state, text, format, conflict_mode).await
}
