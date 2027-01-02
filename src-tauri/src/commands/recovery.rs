// ============================================================================
// File: recovery.rs
// Description: IPC commands for offline 256-bit Recovery Key generation, status
//              lookup, revocation, and emergency Master Password reset.
// ============================================================================

use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::{kdf, recovery, CryptoError, KdfParams};
use crate::db;
use crate::util::unix_now_secs;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};
use super::vault::{rotate_master_key_and_unlock, validate_new_master_password};

/// Non-secret metadata snapshot stored inside `key_slots.metadata` for recovery keys.
#[derive(Debug, Clone, Serialize, Deserialize)]
struct RecoverySlotMetadata {
    hint: String,
    created_at: i64,
}

/// Frontend-safe recovery key status (safe to query while locked or unlocked).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RecoveryKeyStatus {
    pub enabled: bool,
    pub hint: Option<String>,
    pub created_at: Option<i64>,
}

/// One-time payload returned immediately after generating a new Recovery Key.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct GeneratedRecoveryKey {
    pub recovery_key: String,
    #[zeroize(skip)]
    pub hint: String,
    #[zeroize(skip)]
    pub created_at: i64,
}

impl std::fmt::Debug for GeneratedRecoveryKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GeneratedRecoveryKey")
            .field("recovery_key", &"[REDACTED]")
            .field("hint", &self.hint)
            .field("created_at", &self.created_at)
            .finish()
    }
}

// ----------------------------------------------------------------------------
// 1. exec_get_recovery_key_status
// - Queries whether a valid recovery_key slot exists for the current key_version.
//   Safe to invoke both while locked (LockScreen) and unlocked (SettingsView).
// ----------------------------------------------------------------------------
pub async fn exec_get_recovery_key_status(state: &AppState) -> Result<RecoveryKeyStatus, CommandError> {
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;

    if !db::is_vault_initialized(&conn)? {
        return Ok(RecoveryKeyStatus {
            enabled: false,
            hint: None,
            created_at: None,
        });
    }

    let slot_opt = db::get_valid_key_slot(&conn, recovery::RECOVERY_KEY_SLOT_TYPE)?;
    match slot_opt {
        Some(slot) => {
            let meta: Option<RecoverySlotMetadata> = serde_json::from_str(&slot.metadata).ok();
            Ok(RecoveryKeyStatus {
                enabled: true,
                hint: meta.as_ref().map(|m| m.hint.clone()),
                created_at: meta.map(|m| m.created_at).or(Some(slot.created_at)),
            })
        }
        None => Ok(RecoveryKeyStatus {
            enabled: false,
            hint: None,
            created_at: None,
        }),
    }
}

#[tauri::command]
pub async fn get_recovery_key_status(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<RecoveryKeyStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_get_recovery_key_status(&state).await
}

// ----------------------------------------------------------------------------
// 2. exec_generate_recovery_key
// - Generates a fresh 256-bit recovery key, wraps the active master key inside
//   `key_slots`, and returns the formatted key once.
// ----------------------------------------------------------------------------
pub async fn exec_generate_recovery_key(state: &AppState) -> Result<GeneratedRecoveryKey, CommandError> {
    let master_key = state.get_active_session_key()?;
    state.check_and_mark_recovery_gen()?;
    let (raw_recovery_key, formatted_key, hint) = recovery::generate_recovery_key();
    let now = unix_now_secs();

    let metadata = serde_json::to_string(&RecoverySlotMetadata {
        hint: hint.clone(),
        created_at: now,
    })
    .map_err(|e| CommandError::InternalError(e.to_string()))?;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let vault_id = db::get_vault_id(&conn)?;
        let key_version = db::get_vault_key_version(&conn)?;
        let wrapped = recovery::wrap_master_key_with_recovery(
            &raw_recovery_key,
            &master_key,
            &vault_id,
            key_version,
        )?;
        db::upsert_key_slot(
            &conn,
            recovery::RECOVERY_KEY_SLOT_TYPE,
            &wrapped,
            &metadata,
            key_version,
        )?;
    }

    Ok(GeneratedRecoveryKey {
        recovery_key: (*formatted_key).clone(),
        hint,
        created_at: now,
    })
}

#[tauri::command]
pub async fn generate_recovery_key(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<GeneratedRecoveryKey, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_generate_recovery_key(&state).await
}

// ----------------------------------------------------------------------------
// 3. exec_revoke_recovery_key
// - Deletes the stored recovery_key slot while the vault is unlocked.
// ----------------------------------------------------------------------------
pub async fn exec_revoke_recovery_key(state: &AppState) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::delete_key_slot_by_type(&conn, recovery::RECOVERY_KEY_SLOT_TYPE)?)
}

#[tauri::command]
pub async fn revoke_recovery_key(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_revoke_recovery_key(&state).await
}

// ----------------------------------------------------------------------------
// 4. exec_recover_vault_with_key
// - Emergency unlock & Master Password reset using a valid Recovery Key.
//   Atomically re-encrypts entries + sync config, bumps key_version, revokes
//   all prior key_slots (including the consumed recovery key), clears OS
//   biometric keys, and unlocks the active session.
// ----------------------------------------------------------------------------
pub async fn exec_recover_vault_with_key(
    state: &AppState,
    recovery_key_input: Zeroizing<String>,
    new_master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    validate_new_master_password(&new_master_password)?;
    state.check_auth_rate_limit()?;

    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;

    // Step 1. Parse and validate the user-supplied Recovery Key format
    let recovery_key = match recovery::parse_recovery_key(&recovery_key_input) {
        Ok(k) => k,
        Err(e) => {
            state.record_auth_failure();
            return Err(CommandError::from(e));
        }
    };

    // Step 2. Fetch vault metadata and valid recovery_key slot, then unwrap master key
    let old_master_key = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        let vault_id = db::get_vault_id(&conn)?;
        let key_version = db::get_vault_key_version(&conn)?;
        let slot = db::get_valid_key_slot(&conn, recovery::RECOVERY_KEY_SLOT_TYPE)?
            .ok_or_else(|| CommandError::InvalidInput("No active recovery key configured".to_string()))?;

        let unwrapped = recovery::unwrap_master_key_with_recovery(
            &recovery_key,
            &slot.wrapped_key,
            &vault_id,
            key_version,
        )
        .map_err(|e| match e {
            CryptoError::DecryptionFailed => {
                state.record_auth_failure();
                CommandError::InvalidInput("Invalid recovery key".to_string())
            }
            other => CommandError::from(other),
        })?;

        if !db::verify_master_key(&conn, &unwrapped)? {
            state.record_auth_failure();
            return Err(CommandError::InvalidInput("Invalid recovery key".to_string()));
        }

        unwrapped
    };

    // Step 3. Derive new master key with fresh random salt off the async executor
    let new_salt = kdf::generate_salt();
    let new_params = KdfParams::default();
    let new_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(new_master_password, &new_salt, &new_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Step 4. Atomically rotate vault key, revoke old key_slots, clean OS biometrics & unlock
    rotate_master_key_and_unlock(state, old_master_key, new_key, new_salt, new_params).await?;
    state.reset_auth_failures();
    Ok(())
}

#[tauri::command]
pub async fn recover_vault_with_key(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    recovery_key: Zeroizing<String>,
    new_master_password: Zeroizing<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_recover_vault_with_key(&state, recovery_key, new_master_password).await
}

#[cfg(test)]
mod tests {
    use super::{exec_recover_vault_with_key, GeneratedRecoveryKey};
    use crate::commands::error::CommandError;
    use crate::commands::state::AppState;
    use crate::db;
    use rusqlite::Connection;
    use zeroize::Zeroizing;

    #[test]
    fn test_generated_recovery_key_debug_redacts_secret() {
        let gen = GeneratedRecoveryKey {
            recovery_key: "PV-AAAA-BBBB-CCCC-DDDD".to_string(),
            hint: "DDDD".to_string(),
            created_at: 1_700_000_000,
        };
        let dbg = format!("{:?}", gen);
        assert!(!dbg.contains("PV-AAAA-BBBB-CCCC-DDDD"));
        assert!(dbg.contains("[REDACTED]"));
        assert!(dbg.contains("DDDD"));
    }

    #[test]
    fn test_recover_vault_rejects_when_sync_in_flight() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let state = AppState::new(conn);

        let _sync_guard = state.acquire_sync_guard().unwrap();
        tauri::async_runtime::block_on(async {
            let res = exec_recover_vault_with_key(
                &state,
                Zeroizing::new("PV-AAAA-BBBB-CCCC-DDDD".to_string()),
                Zeroizing::new("NewMaster#123".to_string()),
            )
            .await;
            assert!(matches!(res, Err(CommandError::SyncInProgress)));
        });
    }
}
