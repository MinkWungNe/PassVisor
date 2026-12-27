// ============================================================================
// File: hardware_key.rs
// Description: Tauri IPC commands for FIDO2 hardware security key enrollment,
//              listing, revocation, and Zero-Knowledge vault unlock.
// ============================================================================

use rand::RngCore;
use serde::{Deserialize, Serialize};
use tauri::State;
use zeroize::Zeroizing;

use crate::crypto::kdf;
use crate::db;
use crate::hardware_key::{
    default_backend, unwrap_master_key_with_fido2, wrap_master_key_with_fido2,
    Fido2AssertionCandidate, HardwareKeyError, HardwareKeySlotMeta, HardwareKeySummary,
    FIDO2_RP_ID, FIDO2_SLOT_TYPE, MAX_HARDWARE_KEYS,
};
use crate::sync::encoding::{base64_decode, base64_encode};
use crate::util::{unix_now_secs, uuid_v4};
use super::error::CommandError;
use super::state::AppState;

/// Platform availability and enrollment summary for FIDO2 hardware security keys.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct HardwareKeyStatus {
    pub available: bool,
    pub enabled: bool,
    pub count: usize,
    pub platform: String,
    pub reason: Option<String>,
}

// ----------------------------------------------------------------------------
// 1. extract_window_handle
// - Extracts the native parent HWND on Windows for FIDO2 WebAuthn UI dialogs.
//
// Args:
//   - _window: Tauri window handle invoking the hardware key operation.
//
// Return:
//   - Option<isize>: Native HWND value on Windows, or None on other platforms.
// ----------------------------------------------------------------------------
fn extract_window_handle(_window: &tauri::Window) -> Option<isize> {
    #[cfg(target_os = "windows")]
    {
        _window.hwnd().ok().map(|h| h.0 as isize)
    }
    #[cfg(not(target_os = "windows"))]
    {
        None
    }
}

// ----------------------------------------------------------------------------
// 2. map_hw_err
// - Maps backend HardwareKeyError variants into structured IPC CommandError values.
//
// Args:
//   - err: Hardware key backend error.
//
// Return:
//   - CommandError: Corresponding IPC error for the frontend.
// ----------------------------------------------------------------------------
fn map_hw_err(err: HardwareKeyError) -> CommandError {
    match err {
        HardwareKeyError::Unavailable(m) => CommandError::InvalidInput(m),
        HardwareKeyError::Cancelled => CommandError::BiometricCancelled,
        HardwareKeyError::UnsupportedExtension => CommandError::InvalidInput(
            "Security key does not support FIDO2 hmac-secret / PRF extension.".to_string(),
        ),
        HardwareKeyError::Failed(m) => CommandError::CryptoError(m),
    }
}

// ----------------------------------------------------------------------------
// 3. get_hardware_key_status
// - Queries FIDO2 platform availability and the count of enrolled security keys.
//
// Args:
//   - state: Managed application state holding the SQLite connection.
//
// Return:
//   - Result<HardwareKeyStatus, CommandError>: Availability, enrollment count, and platform info.
// ----------------------------------------------------------------------------
/// Tauri IPC command returning FIDO2 hardware key availability and enrollment status.
#[tauri::command]
pub async fn get_hardware_key_status(
    state: State<'_, AppState>,
) -> Result<HardwareKeyStatus, CommandError> {
    let backend = default_backend();
    let avail = backend.check_availability();

    let count = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE)?.len()
        } else {
            0
        }
    };

    Ok(HardwareKeyStatus {
        available: avail.available,
        enabled: count > 0,
        count,
        platform: backend.platform_id().to_string(),
        reason: avail.reason,
    })
}

// ----------------------------------------------------------------------------
// 4. list_hardware_keys
// - Lists all registered FIDO2 hardware security key summaries for the unlocked vault.
//
// Args:
//   - state: Managed application state holding the unlocked session and DB.
//
// Return:
//   - Result<Vec<HardwareKeySummary>, CommandError>: Enrolled hardware key metadata list.
// ----------------------------------------------------------------------------
/// Tauri IPC command listing enrolled FIDO2 hardware security keys.
#[tauri::command]
pub async fn list_hardware_keys(
    state: State<'_, AppState>,
) -> Result<Vec<HardwareKeySummary>, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    let slots = db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE)?;
    let mut out = Vec::with_capacity(slots.len());
    for slot in slots {
        let label = serde_json::from_str::<HardwareKeySlotMeta>(&slot.metadata)
            .map(|m| m.label)
            .unwrap_or_else(|_| "Security Key".to_string());
        out.push(HardwareKeySummary {
            id: slot.id,
            label,
            created_at: slot.created_at,
        });
    }
    Ok(out)
}

// ----------------------------------------------------------------------------
// 5. register_hardware_key
// - Re-verifies the Master Password, registers a FIDO2 hmac-secret key, and stores a wrapped slot.
//
// Args:
//   - window: Tauri window handle for native OS WebAuthn dialog attachment.
//   - state: Managed application state holding the unlocked session and DB.
//   - master_password: Zeroized Master Password for re-authentication.
//   - label: User-assigned display name for the security key (1-64 chars).
//
// Return:
//   - Result<HardwareKeySummary, CommandError>: Summary of the newly enrolled key slot.
// ----------------------------------------------------------------------------
/// Tauri IPC command enrolling a FIDO2 hardware security key for vault unlock.
#[tauri::command]
pub async fn register_hardware_key(
    window: tauri::Window,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
    label: String,
) -> Result<HardwareKeySummary, CommandError> {
    let active_key = state.get_active_session_key()?;
    let _kdf_guard = state.acquire_kdf_guard()?;

    let clean_label = label.trim().to_string();
    if clean_label.is_empty() || clean_label.len() > 64 {
        return Err(CommandError::InvalidInput(
            "Security key name must be between 1 and 64 characters.".to_string(),
        ));
    }

    let (salt, params, vault_id, key_version, existing_count) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let count = db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE)?.len();
        (
            db::get_vault_salt(&conn)?,
            db::get_vault_kdf_params(&conn)?,
            db::get_vault_id(&conn)?,
            db::get_vault_key_version(&conn)?,
            count,
        )
    };

    if existing_count >= MAX_HARDWARE_KEYS {
        return Err(CommandError::InvalidInput(format!(
            "Maximum of {} hardware security keys per vault reached.",
            MAX_HARDWARE_KEYS
        )));
    }

    // Re-authenticate Master Password before enrolling a hardware key
    let candidate_key = tauri::async_runtime::spawn_blocking(move || {
        kdf::derive_key_with_params(master_password, &salt, &params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::verify_master_key(&conn, &candidate_key)? {
            return Err(CommandError::InvalidMasterPassword);
        }
    }

    let slot_id = uuid_v4();
    let mut hmac_salt = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut hmac_salt);
    let hwnd = extract_window_handle(&window);
    let lbl_clone = clean_label.clone();
    let user_id_bytes = slot_id.as_bytes().to_vec();

    let registered = tauri::async_runtime::spawn_blocking(move || {
        let backend = default_backend();
        backend.register_hmac_key(hwnd, &user_id_bytes, &lbl_clone, &hmac_salt)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
    .map_err(map_hw_err)?;

    let wrapped = wrap_master_key_with_fido2(
        &registered.hmac_secret,
        &active_key,
        &vault_id,
        &slot_id,
        key_version,
    )
    .map_err(map_hw_err)?;

    let now = unix_now_secs();
    let meta = HardwareKeySlotMeta {
        credential_id_b64: base64_encode(&registered.credential_id),
        hmac_salt_b64: base64_encode(&hmac_salt),
        label: clean_label.clone(),
        rp_id: FIDO2_RP_ID.to_string(),
        created_at: now,
    };
    let meta_json =
        serde_json::to_string(&meta).map_err(|e| CommandError::InternalError(e.to_string()))?;

    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    let record = db::insert_key_slot(
        &conn,
        &slot_id,
        FIDO2_SLOT_TYPE,
        &wrapped,
        &meta_json,
        key_version,
    )?;

    Ok(HardwareKeySummary {
        id: record.id,
        label: clean_label,
        created_at: record.created_at,
    })
}

// ----------------------------------------------------------------------------
// 6. remove_hardware_key
// - Revokes an enrolled FIDO2 hardware security key slot by ID.
//
// Args:
//   - state: Managed application state holding the unlocked session and DB.
//   - slot_id: Key slot UUID to revoke.
//
// Return:
//   - Result<bool, CommandError>: True if a matching key slot was deleted.
// ----------------------------------------------------------------------------
/// Tauri IPC command removing an enrolled FIDO2 hardware security key slot.
#[tauri::command]
pub async fn remove_hardware_key(
    state: State<'_, AppState>,
    slot_id: String,
) -> Result<bool, CommandError> {
    let _key = state.get_active_session_key()?;
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    Ok(db::delete_key_slot_by_id(&conn, &slot_id, FIDO2_SLOT_TYPE)?)
}

// ----------------------------------------------------------------------------
// 7. unlock_vault_with_hardware_key
// - Authenticates via an enrolled FIDO2 security key to unwrap the master key and unlock the vault.
//
// Args:
//   - window: Tauri window handle for native OS WebAuthn dialog attachment.
//   - state: Managed application state holding the DB and vault session.
//
// Return:
//   - Result<(), CommandError>: Ok once the vault session is unlocked.
// ----------------------------------------------------------------------------
/// Tauri IPC command unlocking the vault with an enrolled FIDO2 hardware security key.
#[tauri::command]
pub async fn unlock_vault_with_hardware_key(
    window: tauri::Window,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    let (vault_id, key_version, slots) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        (
            db::get_vault_id(&conn)?,
            db::get_vault_key_version(&conn)?,
            db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE)?,
        )
    };

    if slots.is_empty() {
        return Err(CommandError::InvalidInput(
            "No hardware security keys are registered for this vault.".to_string(),
        ));
    }

    let mut candidates = Vec::new();
    for slot in &slots {
        if let Ok(meta) = serde_json::from_str::<HardwareKeySlotMeta>(&slot.metadata) {
            if let (Ok(cred_id), Ok(salt_vec)) = (
                base64_decode(&meta.credential_id_b64),
                base64_decode(&meta.hmac_salt_b64),
            ) {
                if salt_vec.len() == 32 {
                    let mut hmac_salt = [0u8; 32];
                    hmac_salt.copy_from_slice(&salt_vec);
                    candidates.push(Fido2AssertionCandidate {
                        slot_id: slot.id.clone(),
                        credential_id: cred_id,
                        hmac_salt,
                    });
                }
            }
        }
    }

    if candidates.is_empty() {
        return Err(CommandError::CryptoError(
            "Stored hardware security key metadata is corrupted.".to_string(),
        ));
    }

    let hwnd = extract_window_handle(&window);
    let cand_clone = candidates.clone();
    let assertion = tauri::async_runtime::spawn_blocking(move || {
        let backend = default_backend();
        backend.get_hmac_secret(hwnd, &cand_clone)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
    .map_err(map_hw_err)?;

    let matched_cand = candidates
        .iter()
        .find(|c| c.credential_id == assertion.credential_id)
        .or_else(|| candidates.first())
        .ok_or_else(|| CommandError::CryptoError("No matching hardware key slot".to_string()))?;

    let matched_slot = slots
        .iter()
        .find(|s| s.id == matched_cand.slot_id)
        .ok_or_else(|| CommandError::CryptoError("Hardware key slot missing".to_string()))?;

    let master_key = unwrap_master_key_with_fido2(
        &assertion.hmac_secret,
        &matched_slot.wrapped_key,
        &vault_id,
        &matched_slot.id,
        key_version,
    )
    .map_err(map_hw_err)?;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::verify_master_key(&conn, &master_key)? {
            return Err(CommandError::InvalidMasterPassword);
        }
        let _ = db::auto_purge_expired_trash(&conn, db::TRASH_RETENTION_SECS);
    }

    let mut session = state.write_session()?;
    session.unlock(master_key);
    Ok(())
}
