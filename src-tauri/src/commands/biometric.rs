// ============================================================================
// File: biometric.rs
// Description: IPC commands managing hardware biometric key wrapping and unlock
//              lifecycle using Schema v2 key_slots and OS hardware backends.
// ============================================================================

use std::sync::Arc;
use serde::{Deserialize, Serialize};
use tauri::State;

use crate::biometric::{default_backend, BiometricBackend, BiometricContext, BiometricError};
use crate::db;
use crate::storage::StorageMode;
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

const MAX_BIOMETRIC_PROMPT_CHARS: usize = 128;

fn sanitize_prompt_text(raw: Option<String>, default_val: &str) -> String {
    raw.map(|s| {
        s.chars()
            .filter(|c| !c.is_control())
            .take(MAX_BIOMETRIC_PROMPT_CHARS)
            .collect::<String>()
            .trim()
            .to_string()
    })
    .filter(|s| !s.is_empty())
    .unwrap_or_else(|| default_val.to_string())
}

/// Frontend-safe snapshot describing whether hardware biometric unlock can be used.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BiometricStatus {
    pub available: bool,
    pub enabled: bool,
    pub blocked_by_portable: bool,
    pub platform: String,
    pub reason: Option<String>,
}

/// Reads active OS biometric key metadata before a rotation/replace wipes `key_slots`.
pub(crate) fn read_os_bio_cleanup_info(
    conn: &rusqlite::Connection,
    backend: &dyn BiometricBackend,
) -> Option<(BiometricContext, String)> {
    let slot_meta = db::get_valid_key_slot(conn, backend.slot_type())
        .ok()
        .flatten()
        .map(|s| s.metadata)?;
    let vault_id = db::get_vault_id(conn).ok()?;
    let device_id = db::get_or_create_local_device_id(conn).ok()?;
    Some((build_context(vault_id, device_id, None, None, None, None), slot_meta))
}

fn build_context(
    vault_id: String,
    device_id: String,
    window_handle: Option<isize>,
    prompt_title: Option<String>,
    prompt_subtitle: Option<String>,
    prompt_cancel: Option<String>,
) -> BiometricContext {
    BiometricContext {
        vault_id,
        device_id,
        prompt_title: sanitize_prompt_text(prompt_title, "PassVisor"),
        prompt_subtitle: sanitize_prompt_text(
            prompt_subtitle,
            "Verify your identity to unlock your vault",
        ),
        prompt_cancel: sanitize_prompt_text(prompt_cancel, "Cancel"),
        window_handle,
    }
}

fn map_biometric_error(err: BiometricError) -> CommandError {
    match err {
        BiometricError::Unavailable(msg) => CommandError::BiometricUnavailable(msg),
        BiometricError::Cancelled => CommandError::BiometricCancelled,
        BiometricError::KeyInvalidated(msg) => CommandError::BiometricInvalidated(msg),
        BiometricError::Failed(msg) => CommandError::CryptoError(msg),
    }
}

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
// 1. exec_get_biometric_status_with_backend
// - Returns device availability, enrollment status, and Portable Mode block state.
//   Allowed both while locked (for LockScreen) and while unlocked (for Settings).
//
// Args:
//   - state: Shared AppState reference.
//   - backend: Platform or mock biometric backend.
//
// Return:
//   - Result<BiometricStatus, CommandError>: Current biometric readiness summary.
// ----------------------------------------------------------------------------
pub async fn exec_get_biometric_status_with_backend(
    state: &AppState,
    backend: &dyn BiometricBackend,
) -> Result<BiometricStatus, CommandError> {
    // Step 1. Block hardware key binding immediately in True Portable Mode
    if state.storage_mode == StorageMode::Portable {
        return Ok(BiometricStatus {
            available: false,
            enabled: false,
            blocked_by_portable: true,
            platform: backend.platform_id().to_string(),
            reason: Some("portable_mode".to_string()),
        });
    }

    // Step 2. Check whether this vault is initialized and holds a valid key_slot
    let enabled = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            db::has_valid_key_slot(&conn, backend.slot_type())?
        } else {
            false
        }
    };

    // Step 3. Query OS hardware readiness
    let availability = backend.check_availability();
    Ok(BiometricStatus {
        available: availability.available,
        enabled,
        blocked_by_portable: false,
        platform: backend.platform_id().to_string(),
        reason: availability.reason,
    })
}

/// Tauri IPC wrapper querying hardware biometric unlock availability and enrollment.
#[tauri::command]
pub async fn get_biometric_status(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<BiometricStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let backend = default_backend();
    exec_get_biometric_status_with_backend(&state, backend.as_ref()).await
}

// ----------------------------------------------------------------------------
// 2. exec_enable_biometric_unlock_with_backend
// - Requires an active unlocked session, prompts OS biometric authentication,
//   wraps the active 32-byte master key, and persists it into `key_slots`.
// ----------------------------------------------------------------------------
pub async fn exec_enable_biometric_unlock_with_backend(
    state: &AppState,
    backend: Arc<dyn BiometricBackend>,
    window_handle: Option<isize>,
    prompt_title: Option<String>,
    prompt_subtitle: Option<String>,
    prompt_cancel: Option<String>,
) -> Result<BiometricStatus, CommandError> {
    if state.storage_mode == StorageMode::Portable {
        return Err(CommandError::BiometricUnavailable(
            "Biometric unlock is disabled in Portable Mode".to_string(),
        ));
    }

    let availability = backend.check_availability();
    if !availability.available {
        return Err(CommandError::BiometricUnavailable(
            availability
                .reason
                .unwrap_or_else(|| "Hardware biometrics are unavailable".to_string()),
        ));
    }

    // Step 1. Require active unlocked session and clone zeroizing master key
    let master_key = state.get_active_session_key()?;

    // Step 2. Load vault_id, current key_version, and stable device identifier
    let (vault_id, key_version, device_id) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        (
            db::get_vault_id(&conn)?,
            db::get_vault_key_version(&conn)?,
            db::get_or_create_local_device_id(&conn)?,
        )
    };

    let ctx = build_context(
        vault_id,
        device_id,
        window_handle,
        prompt_title,
        prompt_subtitle,
        prompt_cancel,
    );

    // Step 3. Run OS prompt and hardware key wrapping off the async executor thread
    let backend_for_wrap = Arc::clone(&backend);
    let wrapped = tauri::async_runtime::spawn_blocking(move || {
        backend_for_wrap.wrap_master_key(&ctx, &master_key)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?
    .map_err(map_biometric_error)?;

    // Step 4. Verify session stayed unlocked and store wrapped key atomically
    let _still_unlocked = state.get_active_session_key()?;
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::upsert_key_slot(
            &conn,
            backend.slot_type(),
            &wrapped.wrapped_key,
            &wrapped.metadata,
            key_version,
        )?;
    }

    exec_get_biometric_status_with_backend(state, backend.as_ref()).await
}

/// Tauri IPC wrapper enabling hardware biometric unlock for the active vault.
#[tauri::command]
pub async fn enable_biometric_unlock(
    window: tauri::Window,
    state: State<'_, AppState>,
    prompt_title: Option<String>,
    prompt_subtitle: Option<String>,
    prompt_cancel: Option<String>,
) -> Result<BiometricStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let backend: Arc<dyn BiometricBackend> = Arc::from(default_backend());
    let hwnd = extract_window_handle(&window);
    exec_enable_biometric_unlock_with_backend(
        &state,
        backend,
        hwnd,
        prompt_title,
        prompt_subtitle,
        prompt_cancel,
    )
    .await
}

// ----------------------------------------------------------------------------
// 3. exec_disable_biometric_unlock_with_backend
// - Requires unlocked session, removes stored key slot row, and cleans up OS key.
// ----------------------------------------------------------------------------
pub async fn exec_disable_biometric_unlock_with_backend(
    state: &AppState,
    backend: &dyn BiometricBackend,
) -> Result<BiometricStatus, CommandError> {
    let _active_key = state.get_active_session_key()?;

    let (ctx, metadata) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let slot_meta = db::get_valid_key_slot(&conn, backend.slot_type())?
            .map(|s| s.metadata)
            .unwrap_or_else(|| "{}".to_string());
        db::delete_key_slot_by_type(&conn, backend.slot_type())?;

        let vault_id = db::get_vault_id(&conn)?;
        let device_id = db::get_or_create_local_device_id(&conn)?;
        (
            build_context(vault_id, device_id, None, None, None, None),
            slot_meta,
        )
    };

    let _ = backend.delete_os_key(&ctx, &metadata);
    exec_get_biometric_status_with_backend(state, backend).await
}

/// Tauri IPC wrapper disabling hardware biometric unlock and clearing key material.
#[tauri::command]
pub async fn disable_biometric_unlock(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<BiometricStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let backend = default_backend();
    exec_disable_biometric_unlock_with_backend(&state, backend.as_ref()).await
}

// ----------------------------------------------------------------------------
// 4. exec_unlock_vault_with_biometric_with_backend
// - Unlocks the vault using a valid `key_slots` record after OS biometric prompt
//   verification, cleaning up invalidated slots automatically.
// ----------------------------------------------------------------------------
pub async fn exec_unlock_vault_with_biometric_with_backend(
    state: &AppState,
    backend: Arc<dyn BiometricBackend>,
    window_handle: Option<isize>,
    prompt_title: Option<String>,
    prompt_subtitle: Option<String>,
    prompt_cancel: Option<String>,
) -> Result<(), CommandError> {
    let _kdf_guard = state.acquire_kdf_guard()?;

    if state.storage_mode == StorageMode::Portable {
        return Err(CommandError::BiometricUnavailable(
            "Biometric unlock is disabled in Portable Mode".to_string(),
        ));
    }

    // Step 1. Fetch vault metadata and valid key_slot matching current key_version
    let (vault_id, device_id, slot) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultUninitialized);
        }
        let slot_opt = db::get_valid_key_slot(&conn, backend.slot_type())?;
        let slot = slot_opt.ok_or_else(|| {
            CommandError::BiometricInvalidated(
                "Biometric unlock is not enabled or has expired".to_string(),
            )
        })?;
        let vault_id = db::get_vault_id(&conn)?;
        let device_id = db::get_or_create_local_device_id(&conn)?;
        (vault_id, device_id, slot)
    };

    let ctx = build_context(
        vault_id,
        device_id,
        window_handle,
        prompt_title,
        prompt_subtitle,
        prompt_cancel,
    );

    // Step 2. Prompt OS biometrics & unwrap 32-byte master key on worker thread
    let backend_for_unwrap = Arc::clone(&backend);
    let ctx_for_unwrap = ctx.clone();
    let wrapped_blob = slot.wrapped_key.clone();
    let slot_metadata = slot.metadata.clone();
    let unwrap_result = tauri::async_runtime::spawn_blocking(move || {
        backend_for_unwrap.unwrap_master_key(&ctx_for_unwrap, &wrapped_blob, &slot_metadata)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?;

    let candidate_key = match unwrap_result {
        Ok(key) => key,
        Err(BiometricError::KeyInvalidated(msg)) => {
            if let Ok(conn) = state.db.lock() {
                let _ = db::delete_key_slot_by_type(&conn, backend.slot_type());
            }
            let _ = backend.delete_os_key(&ctx, &slot.metadata);
            return Err(CommandError::BiometricInvalidated(msg));
        }
        Err(other) => return Err(map_biometric_error(other)),
    };

    // Step 3. Verify unwrapped key against SQLite AEAD verifier and purge expired trash
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let is_valid = db::verify_master_key(&conn, &candidate_key)?;
        if !is_valid {
            let _ = db::delete_key_slot_by_type(&conn, backend.slot_type());
            let _ = backend.delete_os_key(&ctx, &slot.metadata);
            return Err(CommandError::BiometricInvalidated(
                "Stored biometric key does not match the vault".to_string(),
            ));
        }
        let _ = db::auto_purge_expired_trash(&conn, db::TRASH_RETENTION_SECS);
    }

    // Step 4. Unlock VaultSession in RAM
    let mut session = state.write_session()?;
    session.unlock(candidate_key);

    Ok(())
}

/// Tauri IPC wrapper unlocking the vault via hardware biometric verification.
#[tauri::command]
pub async fn unlock_vault_with_biometric(
    window: tauri::Window,
    state: State<'_, AppState>,
    prompt_title: Option<String>,
    prompt_subtitle: Option<String>,
    prompt_cancel: Option<String>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    let backend: Arc<dyn BiometricBackend> = Arc::from(default_backend());
    let hwnd = extract_window_handle(&window);
    exec_unlock_vault_with_biometric_with_backend(
        &state,
        backend,
        hwnd,
        prompt_title,
        prompt_subtitle,
        prompt_cancel,
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::{sanitize_prompt_text, MAX_BIOMETRIC_PROMPT_CHARS};

    #[test]
    fn test_biometric_prompt_text_strips_controls_and_caps_length() {
        let oversized = format!("Pass\x00Visor\r\n{}", "A".repeat(300));
        let cleaned = sanitize_prompt_text(Some(oversized), "Default");
        assert_eq!(cleaned.chars().count(), MAX_BIOMETRIC_PROMPT_CHARS);
        assert!(!cleaned.chars().any(|c| c.is_control()));
        assert_eq!(
            sanitize_prompt_text(Some("\n\t  ".to_string()), "Default"),
            "Default"
        );
    }
}
