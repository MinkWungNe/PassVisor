// ============================================================================
// File: vault.rs
// Description: Vault lifecycle IPC commands: status query, initialization,
//              argon2id CPU offloading, unlock verification, and lock purge.
// ============================================================================

use std::sync::Arc;
use tauri::State;
use zeroize::Zeroizing;

use crate::crypto::{kdf, KdfParams};
use crate::db;
use crate::models::VaultStatus;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

pub const MIN_MASTER_PASSWORD_LEN: usize = 8;
pub const MAX_MASTER_PASSWORD_LEN: usize = 1024;

/// Validates a newly chosen master/backup password against length and whitespace rules.
pub(crate) fn validate_new_master_password(password: &str) -> Result<(), CommandError> {
    if password.trim().is_empty() {
        return Err(CommandError::InvalidInput(
            "Master password cannot be empty or whitespace-only".to_string(),
        ));
    }
    let char_len = password.chars().count();
    if char_len < MIN_MASTER_PASSWORD_LEN {
        return Err(CommandError::InvalidInput(format!(
            "Master password must be at least {} characters long",
            MIN_MASTER_PASSWORD_LEN
        )));
    }
    if char_len > MAX_MASTER_PASSWORD_LEN {
        return Err(CommandError::InvalidInput(format!(
            "Master password must be at most {} characters long",
            MAX_MASTER_PASSWORD_LEN
        )));
    }
    Ok(())
}

// ----------------------------------------------------------------------------
// 1. exec_get_vault_status
// - Core execution logic for querying vault initialization and unlock state.
//
// Args:
//   - state: Shared AppState reference.
//
// Return:
//   - Result<VaultStatus, CommandError>: Current vault lifecycle status.
// ----------------------------------------------------------------------------
pub async fn exec_get_vault_status(state: &AppState) -> Result<VaultStatus, CommandError> {
    // Step 1. Check if database has been initialized with metadata
    let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
    let is_initialized = db::is_vault_initialized(&conn)?;
    drop(conn);

    // Step 2. Verify active session in memory and purge if expired
    let is_unlocked = if is_initialized {
        state.check_unlocked_and_cleanup()?
    } else {
        false
    };

    Ok(VaultStatus {
        is_initialized,
        is_unlocked,
    })
}

// ----------------------------------------------------------------------------
// 2. get_vault_status
// - Tauri IPC command wrapper for querying vault status.
//
// Args:
//   - state: Managed Tauri AppState injection.
//
// Return:
//   - Result<VaultStatus, CommandError>: Current vault lifecycle status.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn get_vault_status(state: State<'_, AppState>) -> Result<VaultStatus, CommandError> {
    exec_get_vault_status(&state).await
}

// ----------------------------------------------------------------------------
// 3. exec_init_vault
// - Derives master key via background worker and initializes vault metadata.
//
// Args:
//   - state: Shared AppState reference.
//   - master_password: User-provided master password in zeroizing memory wrapper.
//
// Return:
//   - Result<(), CommandError>: Ok on successful initialization and unlock.
// ----------------------------------------------------------------------------
pub async fn exec_init_vault(
    state: &AppState,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    validate_new_master_password(&master_password)?;

    let _kdf_guard = state.acquire_kdf_guard()?;

    // Step 1. Verify vault is not already initialized
    {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    // Step 2. Generate random salt, default KDF parameters, and offload Argon2id derivation
    let salt = kdf::generate_salt();
    let default_params = KdfParams::default();

    let master_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key(master_password, &salt)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Step 3. Persist metadata and verifier envelope into SQLite
    {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
        db::initialize_vault(&conn, &master_key, &salt, &default_params)?;
    }

    // Step 4. Unlock session in memory with the newly derived key
    let mut session = state.write_session()?;
    session.unlock(master_key);

    Ok(())
}

// ----------------------------------------------------------------------------
// 4. init_vault
// - Tauri IPC command wrapper for vault setup and initial master key creation.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - master_password: User-provided master password string.
//
// Return:
//   - Result<(), CommandError>: Ok on successful initialization.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn init_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_init_vault(&state, master_password).await
}

// ----------------------------------------------------------------------------
// 5. exec_unlock_vault
// - Offloads Argon2id derivation and validates candidate key against verifier.
//
// Args:
//   - state: Shared AppState reference.
//   - master_password: Candidate master password in zeroizing memory wrapper.
//
// Return:
//   - Result<(), CommandError>: Ok on successful unlock, or InvalidMasterPassword.
// ----------------------------------------------------------------------------
pub async fn exec_unlock_vault(
    state: &AppState,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    state.check_auth_rate_limit()?;
    let _kdf_guard = state.acquire_kdf_guard()?;

    // Step 1. Retrieve stored salt and KDF parameters from SQLite
    let (salt, kdf_params) = {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        let s = db::get_vault_salt(&conn)?;
        let p = db::get_vault_kdf_params(&conn)?;
        (s, p)
    };

    // Step 2. Offload heavy Argon2id computation to background worker thread
    let candidate_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(master_password, &salt, &kdf_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Step 3. Re-acquire database lock, verify key against verifier token, and purge expired trash
    {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        let is_valid = db::verify_master_key(&conn, &candidate_key)?;
        if !is_valid {
            state.record_auth_failure();
            return Err(CommandError::InvalidMasterPassword);
        }
        let _ = db::auto_purge_expired_trash(&conn, db::TRASH_RETENTION_SECS);
    }

    // Step 4. Store validated key in memory, clear auth backoff, and start session
    state.reset_auth_failures();
    let mut session = state.write_session()?;
    session.unlock(candidate_key);

    Ok(())
}

// ----------------------------------------------------------------------------
// 6. unlock_vault
// - Tauri IPC command wrapper for unlocking vault with master password.
//
// Args:
//   - state: Managed Tauri AppState injection.
//   - master_password: Candidate master password string.
//
// Return:
//   - Result<(), CommandError>: Ok on successful unlock.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn unlock_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_unlock_vault(&state, master_password).await
}

// ----------------------------------------------------------------------------
// 7. exec_lock_vault
// - Core execution logic for locking vault and zeroizing session key from RAM.
//
// Args:
//   - state: Shared AppState reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful lock.
// ----------------------------------------------------------------------------
pub async fn exec_lock_vault(state: &AppState) -> Result<(), CommandError> {
    let mut session = state.write_session()?;
    session.lock();
    drop(session);
    state.clear_pending_oauth();
    Ok(())
}

// ----------------------------------------------------------------------------
// 8. lock_vault
// - Tauri IPC command wrapper for immediate vault locking.
//
// Args:
//   - state: Managed Tauri AppState injection.
//
// Return:
//   - Result<(), CommandError>: Ok on successful lock.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn lock_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_lock_vault(&state).await
}

// ----------------------------------------------------------------------------
// 9. exec_reset_activity
// - Touches the session timer to extend auto-lock threshold upon user activity.
//
// Args:
//   - state: Shared AppState reference.
//
// Return:
//   - Result<(), CommandError>: Ok on successful refresh.
// ----------------------------------------------------------------------------
pub async fn exec_reset_activity(state: &AppState) -> Result<(), CommandError> {
    let _key = state.get_active_session_key()?;
    Ok(())
}

// ----------------------------------------------------------------------------
// 10. reset_activity
// - Tauri IPC command wrapper for refreshing auto-lock activity timer.
//
// Args:
//   - state: Managed Tauri AppState injection.
//
// Return:
//   - Result<(), CommandError>: Ok on successful refresh.
// ----------------------------------------------------------------------------
#[tauri::command]
pub async fn reset_activity(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_reset_activity(&state).await
}

// ----------------------------------------------------------------------------
// 11. exec_get_auto_lock_timeout
// - Returns the configured inactivity auto-lock timeout in seconds.
// ----------------------------------------------------------------------------
pub async fn exec_get_auto_lock_timeout(state: &AppState) -> Result<u64, CommandError> {
    let mut session = state.write_session()?;
    let _key = session.get_key_if_active()?;
    Ok(session.auto_lock_secs())
}

#[tauri::command]
pub async fn get_auto_lock_timeout(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<u64, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_get_auto_lock_timeout(&state).await
}

// ----------------------------------------------------------------------------
// 12. exec_set_auto_lock_timeout
// - Validates, persists, and applies a new auto-lock timeout preset (1/5/15/30 min).
// ----------------------------------------------------------------------------
pub async fn exec_set_auto_lock_timeout(
    state: &AppState,
    timeout_secs: u64,
) -> Result<(), CommandError> {
    let _key = state.get_active_session_key()?;
    if !db::ALLOWED_AUTO_LOCK_TIMEOUTS_SECS.contains(&timeout_secs) {
        return Err(CommandError::InvalidInput(format!(
            "Unsupported auto-lock timeout: {} seconds",
            timeout_secs
        )));
    }

    {
        let conn = state.db.lock().map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::set_auto_lock_timeout_secs(&conn, timeout_secs)?;
    }

    let mut session = state.write_session()?;
    session.set_auto_lock_secs(timeout_secs);
    Ok(())
}

#[tauri::command]
pub async fn set_auto_lock_timeout(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    timeout_secs: u64,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_set_auto_lock_timeout(&state, timeout_secs).await
}

/// Atomically rotates the vault master key off the async executor, cleans up any
/// invalidated OS biometric key material, and unlocks the active session.
pub(crate) async fn rotate_master_key_and_unlock(
    state: &AppState,
    old_key: Zeroizing<[u8; 32]>,
    new_key: Zeroizing<[u8; 32]>,
    new_salt: [u8; 16],
    new_params: KdfParams,
) -> Result<(), CommandError> {
    let bio_backend = crate::biometric::default_backend();
    let old_bio_cleanup = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        super::biometric::read_os_bio_cleanup_info(&conn, bio_backend.as_ref())
    };

    let db = Arc::clone(&state.db);
    let rotation_key = new_key.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let conn = db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        Ok::<_, CommandError>(db::rotate_master_key(
            &conn,
            &old_key,
            &rotation_key,
            &new_salt,
            &new_params,
        )?)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Best-effort cleanup of any OS-managed hardware biometric key after rotation revokes key_slots
    if let Some((ctx, meta)) = old_bio_cleanup {
        let _ = bio_backend.delete_os_key(&ctx, &meta);
    }

    let mut session = state.write_session()?;
    session.unlock(new_key);

    Ok(())
}

/// Verifies the current master password, derives a fresh key with a new random salt,
/// atomically re-encrypts all entries + vault_meta, and keeps the session unlocked.
pub async fn exec_change_master_password(
    state: &AppState,
    current_password: Zeroizing<String>,
    new_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    validate_new_master_password(&new_password)?;
    if current_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    if *current_password == *new_password {
        return Err(CommandError::InvalidInput(
            "New master password must be different from current password".to_string(),
        ));
    }

    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let _active_key = state.get_active_session_key()?;

    let (current_salt, current_params) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        (
            db::get_vault_salt(&conn)?,
            db::get_vault_kdf_params(&conn)?,
        )
    };

    let old_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(current_password, &current_salt, &current_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::verify_master_key(&conn, &old_key)? {
            return Err(CommandError::InvalidMasterPassword);
        }
    }

    let new_salt = kdf::generate_salt();
    let new_params = KdfParams::default();
    let new_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(new_password, &new_salt, &new_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    let _still_unlocked = state.get_active_session_key()?;
    rotate_master_key_and_unlock(state, old_key, new_key, new_salt, new_params).await
}

#[tauri::command]
pub async fn change_master_password(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    current_password: Zeroizing<String>,
    new_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_change_master_password(&state, current_password, new_password).await
}

// ----------------------------------------------------------------------------
// 11. exec_delete_local_vault
// - Verifies the current Master Password, cleans up OS biometric key material,
//   atomically wipes all local vault tables (preserving app_settings), and
//   locks the in-memory session so the app returns to SetupScreen.
//
// Args:
//   - state: Shared AppState reference requiring an active unlocked session.
//   - master_password: Current Master Password in zeroizing memory wrapper.
//
// Return:
//   - Result<(), CommandError>: Ok once the local vault is erased and locked.
// ----------------------------------------------------------------------------
pub async fn exec_delete_local_vault(
    state: &AppState,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }

    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let _active_key = state.get_active_session_key()?;

    let bio_backend = crate::biometric::default_backend();
    let (salt, kdf_params, old_bio_cleanup) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        (
            db::get_vault_salt(&conn)?,
            db::get_vault_kdf_params(&conn)?,
            super::biometric::read_os_bio_cleanup_info(&conn, bio_backend.as_ref()),
        )
    };

    let candidate_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(master_password, &salt, &kdf_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    let gdrive_token: Option<Zeroizing<String>> = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::verify_master_key(&conn, &candidate_key)? {
            return Err(CommandError::InvalidMasterPassword);
        }
        let tok = match db::get_decrypted_sync_config(&conn, &candidate_key).ok().flatten() {
            Some(cfg) => match &*cfg {
                db::SyncConfig::GDrive { access_token, .. } => {
                    Some(Zeroizing::new(access_token.clone()))
                }
                _ => None,
            },
            None => None,
        };
        db::reset_local_vault(&conn)?;
        tok
    };

    #[cfg(target_os = "android")]
    {
        let tok_opt = gdrive_token;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            crate::sync::oauth::clear_android_cached_token(tok_opt.as_deref().map(String::as_str));
        })
        .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = gdrive_token;

    if let Some((ctx, meta)) = old_bio_cleanup {
        let _ = bio_backend.delete_os_key(&ctx, &meta);
    }
    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    if let Ok(mut pending) = state.pending_join_oauth.lock() {
        pending.take();
    }

    let mut session = state.write_session()?;
    session.lock();
    Ok(())
}

/// Tauri IPC wrapper deleting the local vault after Master Password confirmation.
#[tauri::command]
pub async fn delete_local_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_delete_local_vault(&state, master_password).await
}

#[cfg(test)]
mod tests {
    use rusqlite::Connection;
    use zeroize::Zeroizing;

    use super::{
        exec_change_master_password, exec_init_vault, exec_unlock_vault,
        validate_new_master_password, MAX_MASTER_PASSWORD_LEN,
    };
    use crate::commands::error::CommandError;
    use crate::commands::state::AppState;
    use crate::db;

    #[test]
    fn test_change_master_password_rejects_when_sync_in_flight() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);

        let _sync_guard = state.acquire_sync_guard().unwrap();
        tauri::async_runtime::block_on(async {
            let res = exec_change_master_password(
                &state,
                Zeroizing::new("OldPass#123".to_string()),
                Zeroizing::new("NewPass#456".to_string()),
            )
            .await;
            assert!(matches!(res, Err(CommandError::SyncInProgress)));
        });
    }

    #[test]
    fn test_master_password_rejects_whitespace_oversized_and_empty_unlock() {
        assert!(matches!(
            validate_new_master_password("        "),
            Err(CommandError::InvalidInput(_))
        ));
        assert!(matches!(
            validate_new_master_password(&"A".repeat(MAX_MASTER_PASSWORD_LEN + 1)),
            Err(CommandError::InvalidInput(_))
        ));
        assert!(validate_new_master_password("ValidPass#1").is_ok());

        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);

        tauri::async_runtime::block_on(async {
            // Init rejects whitespace-only password
            assert!(matches!(
                exec_init_vault(&state, Zeroizing::new("        ".to_string())).await,
                Err(CommandError::InvalidInput(_))
            ));

            // Unlock rejects empty password immediately before hitting DB/KDF
            assert!(matches!(
                exec_unlock_vault(&state, Zeroizing::new(String::new())).await,
                Err(CommandError::InvalidMasterPassword)
            ));
        });
    }
}
