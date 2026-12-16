// ============================================================================
// File: sync.rs
// Description: Tauri IPC commands for BYOS Cloud Sync configuration, OAuth
//              PKCE sign-in, single-flight sync execution, Device B join, and
//              remote Master Password rotation re-authentication.
// ============================================================================

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use zeroize::Zeroizing;

use crate::biometric::{self, BiometricContext};
use crate::db::{self, SyncConfig, SyncProviderType};
use crate::sync::{
    self, oauth, JoinSyncResult, RemoteVaultInspectResult, SyncCycleReport, SyncError,
};
use super::error::CommandError;
use super::state::AppState;

/// Non-secret sync status returned to the frontend UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncStatus {
    pub configured: bool,
    pub provider_type: SyncProviderType,
    pub provider_label: Option<String>,
    pub last_synced_at: Option<i64>,
    pub last_error: Option<String>,
    pub is_syncing: bool,
    pub pending_changes: usize,
}

/// Provider configuration input accepted from the frontend during Device B join/inspect.
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RemoteProviderInput {
    LocalFolder {
        folder_path: String,
    },
    WebDav {
        url: String,
        username: String,
        password: String,
    },
    GDrivePending,
}

fn build_status_for_key(
    state: &AppState,
    master_key: Option<&[u8; 32]>,
) -> Result<SyncStatus, CommandError> {
    let conn = state
        .db
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    let sync_state = db::get_sync_state(&conn)?;
    let pending_changes = db::count_pending_changes(&conn)?;
    let configured = sync_state.provider_type != SyncProviderType::None;
    let provider_label = if configured {
        if let Some(key) = master_key {
            db::get_decrypted_sync_config(&conn, key)
                .ok()
                .flatten()
                .map(|cfg| cfg.public_label())
        } else {
            None
        }
    } else {
        None
    };

    Ok(SyncStatus {
        configured,
        provider_type: sync_state.provider_type,
        provider_label,
        last_synced_at: sync_state.last_synced_at,
        last_error: sync_state.last_error,
        is_syncing: state.is_sync_in_flight(),
        pending_changes,
    })
}

pub async fn exec_get_sync_status(state: &AppState) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    build_status_for_key(state, Some(&key))
}

#[tauri::command]
pub async fn get_sync_status(state: State<'_, AppState>) -> Result<SyncStatus, CommandError> {
    exec_get_sync_status(&state).await
}

async fn check_and_save_sync_config(
    state: &AppState,
    key: &[u8; 32],
    vault_id: String,
    cfg: Zeroizing<SyncConfig>,
) -> Result<SyncStatus, CommandError> {
    let cfg_check = cfg.clone();
    let local_vid = vault_id.clone();
    let (effective_cfg, mismatch_vault_id) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg_check, Some(local_vid.clone()))?;
        provider.check_connection()?;
        let manifest = provider.read_manifest()?;
        let updated = provider
            .take_updated_config()
            .map(Zeroizing::new)
            .unwrap_or(cfg_check);
        let mismatch = manifest
            .filter(|m| m.vault_id != local_vid)
            .map(|m| m.vault_id);
        Ok::<_, SyncError>((updated, mismatch))
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if let Some(remote_vid) = mismatch_vault_id {
        if let Ok(mut pending) = state.pending_replace_sync.lock() {
            *pending = Some(effective_cfg);
        }
        return Err(CommandError::SyncVaultMismatch(format!(
            "Remote location already hosts another PassVisor vault ({}).",
            remote_vid
        )));
    }

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::save_sync_config(&conn, key, &effective_cfg)?;
    }

    build_status_for_key(state, Some(key))
}

pub async fn exec_configure_sync_local_folder(
    state: &AppState,
    folder_path: String,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let trimmed = folder_path.trim().to_string();
    if trimmed.is_empty() {
        return Err(CommandError::InvalidInput(
            "Sync folder path cannot be empty".to_string(),
        ));
    }

    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    let cfg = Zeroizing::new(SyncConfig::LocalFolder {
        folder_path: trimmed,
    });
    check_and_save_sync_config(state, &key, vault_id, cfg).await
}

#[tauri::command]
pub async fn configure_sync_local_folder(
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<SyncStatus, CommandError> {
    exec_configure_sync_local_folder(&state, folder_path).await
}

pub async fn exec_configure_sync_webdav(
    state: &AppState,
    url: String,
    username: String,
    password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let clean_url = url.trim().to_string();
    let clean_user = username.trim().to_string();
    if clean_url.is_empty() || clean_user.is_empty() || password.is_empty() {
        return Err(CommandError::InvalidInput(
            "WebDAV URL, username, and password are required".to_string(),
        ));
    }

    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    let cfg = Zeroizing::new(SyncConfig::WebDav {
        url: clean_url,
        username: clean_user,
        password: password.to_string(),
    });
    check_and_save_sync_config(state, &key, vault_id, cfg).await
}

#[tauri::command]
pub async fn configure_sync_webdav(
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    exec_configure_sync_webdav(&state, url, username, password).await
}

fn focus_main_window(_app: &AppHandle) {
    #[cfg(not(target_os = "android"))]
    {
        use tauri::Manager;
        if let Some(win) = _app.get_webview_window("main") {
            let _ = win.unminimize();
            let _ = win.set_focus();
        }
    }
}

fn open_system_browser(_app: &AppHandle, auth_url: &str) -> Result<(), SyncError> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_opener::OpenerExt;
        _app.opener()
            .open_url(auth_url, None::<&str>)
            .map_err(|e| SyncError::Provider(format!("Failed to open browser: {}", e)))?;
    }
    #[cfg(target_os = "android")]
    {
        let _ = auth_url;
    }
    Ok(())
}

#[tauri::command]
pub async fn start_gdrive_oauth(
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
    custom_client_secret: Option<String>,
) -> Result<SyncStatus, CommandError> {
    let _key = state.get_active_session_key()?;
    let (client_id, client_secret) = oauth::resolve_client_credentials(
        custom_client_id.as_deref(),
        custom_client_secret.as_deref(),
    )?;

    let app_handle = app.clone();
    let cid = client_id.clone();
    let csec = client_secret.clone();
    let flow_res = tauri::async_runtime::spawn_blocking(move || {
        oauth::run_pkce_oauth_flow(&cid, csec.as_deref(), |auth_url| {
            open_system_browser(&app_handle, auth_url)
        })
    })
    .await;
    focus_main_window(&app);
    let bundle = flow_res.map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Ensure session is still active after user returns from browser
    let active_key = state.get_active_session_key()?;
    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };
    let cfg = Zeroizing::new(SyncConfig::GDrive {
        access_token: bundle.access_token.clone(),
        refresh_token: bundle.refresh_token.clone(),
        expires_at: bundle.expires_at,
        client_id,
        client_secret,
        account_email: bundle.account_email.clone(),
    });

    check_and_save_sync_config(&state, &active_key, vault_id, cfg).await
}

#[tauri::command]
pub async fn start_gdrive_oauth_for_join(
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
    custom_client_secret: Option<String>,
) -> Result<RemoteVaultInspectResult, CommandError> {
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    let (client_id, client_secret) = oauth::resolve_client_credentials(
        custom_client_id.as_deref(),
        custom_client_secret.as_deref(),
    )?;

    let app_handle = app.clone();
    let cid = client_id.clone();
    let csec = client_secret.clone();
    let flow_res = tauri::async_runtime::spawn_blocking(move || {
        oauth::run_pkce_oauth_flow(&cid, csec.as_deref(), |auth_url| {
            open_system_browser(&app_handle, auth_url)
        })
    })
    .await;
    focus_main_window(&app);
    let bundle = flow_res.map_err(|e| CommandError::InternalError(e.to_string()))??;

    let cfg = Zeroizing::new(SyncConfig::GDrive {
        access_token: bundle.access_token.clone(),
        refresh_token: bundle.refresh_token.clone(),
        expires_at: bundle.expires_at,
        client_id,
        client_secret,
        account_email: bundle.account_email.clone(),
    });

    let cfg_inspect = cfg.clone();
    let inspect_res = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg_inspect, None)?;
        let res = sync::inspect_remote_vault(provider.as_ref())?;
        Ok::<_, SyncError>((res, provider.take_updated_config()))
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    let final_cfg = inspect_res.1.map(Zeroizing::new).unwrap_or(cfg);
    {
        let mut pending = state
            .pending_join_oauth
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        *pending = Some(final_cfg);
    }

    Ok(inspect_res.0)
}

pub async fn exec_disconnect_sync(state: &AppState) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let gdrive_token: Option<Zeroizing<String>> = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let tok = match db::get_decrypted_sync_config(&conn, &key).ok().flatten() {
            Some(cfg) => match &*cfg {
                SyncConfig::GDrive { access_token, .. } => {
                    Some(Zeroizing::new(access_token.clone()))
                }
                _ => None,
            },
            None => None,
        };
        db::clear_sync_state(&conn)?;
        tok
    };
    #[cfg(target_os = "android")]
    if let Some(tok) = gdrive_token {
        let _ = tauri::async_runtime::spawn_blocking(move || {
            oauth::clear_android_cached_token(&tok);
        })
        .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = gdrive_token;

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    build_status_for_key(state, None)
}

#[tauri::command]
pub async fn disconnect_sync(state: State<'_, AppState>) -> Result<SyncStatus, CommandError> {
    exec_disconnect_sync(&state).await
}

pub async fn exec_sync_now(state: &AppState) -> Result<SyncCycleReport, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;

    let (vault_id, sync_config) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let vid = db::get_vault_id(&conn)?;
        let cfg = db::get_decrypted_sync_config(&conn, &key)?
            .ok_or(CommandError::SyncNotConfigured)?;
        (vid, cfg)
    };

    let db = Arc::clone(&state.db);
    let report = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&sync_config, Some(vault_id))?;
        sync::run_sync_cycle(&db, &key, provider.as_ref())
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    // Refresh session activity timestamp after successful sync
    let _ = state.get_active_session_key();
    Ok(report)
}

#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>) -> Result<SyncCycleReport, CommandError> {
    exec_sync_now(&state).await
}

fn resolve_join_config(
    state: &AppState,
    input: RemoteProviderInput,
) -> Result<Zeroizing<SyncConfig>, CommandError> {
    match input {
        RemoteProviderInput::LocalFolder { folder_path } => {
            let trimmed = folder_path.trim().to_string();
            if trimmed.is_empty() {
                return Err(CommandError::InvalidInput(
                    "Sync folder path cannot be empty".to_string(),
                ));
            }
            Ok(Zeroizing::new(SyncConfig::LocalFolder {
                folder_path: trimmed,
            }))
        }
        RemoteProviderInput::WebDav {
            url,
            username,
            password,
        } => {
            let clean_url = url.trim().to_string();
            let clean_user = username.trim().to_string();
            if clean_url.is_empty() || clean_user.is_empty() || password.is_empty() {
                return Err(CommandError::InvalidInput(
                    "WebDAV URL, username, and password are required".to_string(),
                ));
            }
            Ok(Zeroizing::new(SyncConfig::WebDav {
                url: clean_url,
                username: clean_user,
                password,
            }))
        }
        RemoteProviderInput::GDrivePending => {
            let pending = state
                .pending_join_oauth
                .lock()
                .map_err(|e| CommandError::InternalError(e.to_string()))?;
            pending.clone().ok_or_else(|| {
                CommandError::InvalidInput(
                    "Please sign in with Google Drive first".to_string(),
                )
            })
        }
    }
}

pub async fn exec_inspect_remote_sync_vault(
    state: &AppState,
    provider_input: RemoteProviderInput,
) -> Result<RemoteVaultInspectResult, CommandError> {
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    let cfg = resolve_join_config(state, provider_input)?;
    let res = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg, None)?;
        sync::inspect_remote_vault(provider.as_ref())
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    Ok(res)
}

#[tauri::command]
pub async fn inspect_remote_sync_vault(
    state: State<'_, AppState>,
    provider: RemoteProviderInput,
) -> Result<RemoteVaultInspectResult, CommandError> {
    exec_inspect_remote_sync_vault(&state, provider).await
}

pub async fn exec_join_remote_sync_vault(
    state: &AppState,
    provider_input: RemoteProviderInput,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    let cfg = resolve_join_config(state, provider_input)?;
    let db = Arc::clone(&state.db);

    let (master_key, join_res) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg, None)?;
        sync::join_remote_vault(&db, provider.as_ref(), &cfg, master_password)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if let Ok(mut pending) = state.pending_join_oauth.lock() {
        pending.take();
    }

    let mut session = state.write_session()?;
    session.unlock(master_key);
    Ok(join_res)
}

#[tauri::command]
pub async fn join_remote_sync_vault(
    state: State<'_, AppState>,
    provider: RemoteProviderInput,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    exec_join_remote_sync_vault(&state, provider, master_password).await
}

pub async fn exec_reauth_sync_master_password(
    state: &AppState,
    new_master_password: Zeroizing<String>,
) -> Result<SyncCycleReport, CommandError> {
    if new_master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let old_key = state.get_active_session_key()?;

    let (vault_id, sync_config) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let vid = db::get_vault_id(&conn)?;
        let cfg = db::get_decrypted_sync_config(&conn, &old_key)?
            .ok_or(CommandError::SyncNotConfigured)?;
        (vid, cfg)
    };

    let db = Arc::clone(&state.db);
    let (new_key, report) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&sync_config, Some(vault_id))?;
        sync::reauth_remote_key_rotation(&db, provider.as_ref(), &old_key, new_master_password)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    let mut session = state.write_session()?;
    session.unlock(new_key);
    Ok(report)
}

#[tauri::command]
pub async fn reauth_sync_master_password(
    state: State<'_, AppState>,
    new_master_password: Zeroizing<String>,
) -> Result<SyncCycleReport, CommandError> {
    exec_reauth_sync_master_password(&state, new_master_password).await
}

pub async fn exec_replace_local_vault_with_pending_sync(
    state: &AppState,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let _active_key = state.get_active_session_key()?;

    let cfg = {
        let pending = state
            .pending_replace_sync
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        pending.clone().ok_or(CommandError::SyncNotConfigured)?
    };

    let bio_backend = biometric::default_backend();
    let old_bio_cleanup = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let slot_meta = db::get_valid_key_slot(&conn, bio_backend.slot_type())?
            .map(|s| s.metadata);
        match slot_meta {
            Some(meta) => {
                let vault_id = db::get_vault_id(&conn)?;
                let device_id = db::get_or_create_local_device_id(&conn)?;
                Some((
                    BiometricContext {
                        vault_id,
                        device_id,
                        prompt_title: "PassVisor".to_string(),
                        prompt_subtitle: String::new(),
                        prompt_cancel: "Cancel".to_string(),
                        window_handle: None,
                    },
                    meta,
                ))
            }
            None => None,
        }
    };

    let db = Arc::clone(&state.db);
    let (new_master_key, replace_res) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg, None)?;
        sync::replace_local_vault_with_remote(&db, provider.as_ref(), &cfg, master_password)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    if let Some((ctx, meta)) = old_bio_cleanup {
        let _ = bio_backend.delete_os_key(&ctx, &meta);
    }

    let mut session = state.write_session()?;
    session.unlock(new_master_key);
    Ok(replace_res)
}

#[tauri::command]
pub async fn replace_local_vault_with_pending_sync(
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    exec_replace_local_vault_with_pending_sync(&state, master_password).await
}

pub fn exec_cancel_pending_replace_sync(state: &AppState) -> Result<(), CommandError> {
    let mut pending = state
        .pending_replace_sync
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    pending.take();
    Ok(())
}

#[tauri::command]
pub fn cancel_pending_replace_sync(state: State<'_, AppState>) -> Result<(), CommandError> {
    exec_cancel_pending_replace_sync(&state)
}
