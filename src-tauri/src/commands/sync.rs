// ============================================================================
// File: sync.rs
// Description: Tauri IPC commands for BYOS Cloud Sync configuration, OAuth
//              PKCE sign-in, single-flight sync execution, Device B join, and
//              remote Master Password rotation re-authentication.
// ============================================================================

use std::sync::Arc;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::biometric;
use crate::db::{self, SyncConfig, SyncProviderType};
use crate::sync::{
    self, oauth, JoinSyncResult, RemoteVaultInspectResult, SyncCycleReport, SyncError,
};
use super::error::CommandError;
use super::state::{ensure_window_label, AppState};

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
#[derive(Clone, Deserialize, Zeroize, ZeroizeOnDrop)]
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
    S3Compatible {
        endpoint: String,
        region: String,
        bucket: String,
        #[serde(default)]
        prefix: Option<String>,
        access_key_id: String,
        secret_access_key: String,
        #[serde(default)]
        force_path_style: bool,
    },
    OneDrivePending,
}

impl std::fmt::Debug for RemoteProviderInput {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::LocalFolder { folder_path } => f
                .debug_struct("RemoteProviderInput::LocalFolder")
                .field("folder_path", folder_path)
                .finish(),
            Self::WebDav { url, username, .. } => f
                .debug_struct("RemoteProviderInput::WebDav")
                .field("url", url)
                .field("username", username)
                .field("password", &"[REDACTED]")
                .finish(),
            Self::GDrivePending => f.write_str("RemoteProviderInput::GDrivePending"),
            Self::S3Compatible {
                endpoint,
                region,
                bucket,
                prefix,
                force_path_style,
                ..
            } => f
                .debug_struct("RemoteProviderInput::S3Compatible")
                .field("endpoint", endpoint)
                .field("region", region)
                .field("bucket", bucket)
                .field("prefix", prefix)
                .field("force_path_style", force_path_style)
                .field("credentials", &"[REDACTED]")
                .finish(),
            Self::OneDrivePending => f.write_str("RemoteProviderInput::OneDrivePending"),
        }
    }
}

// ----------------------------------------------------------------------------
// 1. build_status_for_key
// - Assembles a non-secret SyncStatus snapshot from SQLite state and flight flags.
//
// Args:
//   - state: Shared application state holding the SQLite connection and sync flag.
//   - master_key: Optional active master key used to decrypt the public provider label.
//
// Return:
//   - Result<SyncStatus, CommandError>: Sanitized cloud sync status for the UI.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 2. exec_get_sync_status
// - Returns the current cloud sync configuration and pending change count.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//
// Return:
//   - Result<SyncStatus, CommandError>: Current non-secret sync status.
// ----------------------------------------------------------------------------
pub async fn exec_get_sync_status(state: &AppState) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    build_status_for_key(state, Some(&key))
}

/// Tauri IPC wrapper returning current cloud sync status.
#[tauri::command]
pub async fn get_sync_status(state: State<'_, AppState>) -> Result<SyncStatus, CommandError> {
    exec_get_sync_status(&state).await
}

// ----------------------------------------------------------------------------
// 3. check_and_save_sync_config
// - Verifies provider connectivity, detects remote vault mismatches, and persists config.
//
// Args:
//   - state: Shared application state holding the DB and pending replace slot.
//   - key: Active 32-byte master key for encrypting the saved sync config.
//   - vault_id: Local vault UUID used to verify remote manifest ownership.
//   - cfg: Zeroized candidate SyncConfig to validate and store.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status or SyncVaultMismatch error.
// ----------------------------------------------------------------------------
async fn check_and_save_sync_config(
    state: &AppState,
    key: &[u8; 32],
    vault_id: String,
    cfg: Zeroizing<SyncConfig>,
) -> Result<SyncStatus, CommandError> {
    let cfg_check = cfg.clone();
    let local_vid = vault_id.clone();
    let (effective_cfg, remote_vault_id) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg_check, Some(local_vid.clone()))?;
        provider.check_connection()?;
        let manifest = provider.read_manifest()?;
        let updated = provider
            .take_updated_config()
            .map(Zeroizing::new)
            .unwrap_or(cfg_check);
        Ok::<_, SyncError>((updated, manifest.map(|m| m.vault_id)))
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    match remote_vault_id {
        Some(remote_vid) if remote_vid != vault_id => {
            if let Ok(mut pending) = state.pending_replace_sync.lock() {
                *pending = Some(effective_cfg);
            }
            return Err(CommandError::SyncVaultMismatch(format!(
                "Remote location already hosts another PassVisor vault ({}).",
                remote_vid
            )));
        }
        None => {
            if let Ok(mut pending) = state.pending_replace_sync.lock() {
                *pending = Some(effective_cfg);
            }
            return Err(CommandError::SyncRemoteEmpty(
                "No PassVisor vault exists at this destination yet. Choose whether to sync your current local vault or create a fresh vault.".to_string(),
            ));
        }
        Some(_) => {}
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

// ----------------------------------------------------------------------------
// 4. exec_configure_sync_local_folder
// - Validates and persists a Local Folder BYOS sync provider configuration.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - folder_path: Filesystem directory path used for encrypted sync files.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status after validation.
// ----------------------------------------------------------------------------
pub async fn exec_configure_sync_local_folder(
    state: &AppState,
    folder_path: String,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let trimmed = folder_path.trim().to_string();
    if trimmed.is_empty() {
        return Err(CommandError::InvalidInput(
            "Sync folder path cannot be empty".to_string(),
        ));
    }
    if crate::util::is_vault_db_directory(state.db_path.as_deref(), &trimmed) {
        return Err(CommandError::InvalidInput(
            "Sync folder cannot be the active PassVisor vault database directory.".to_string(),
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

/// Tauri IPC wrapper configuring Local Folder cloud sync.
#[tauri::command]
pub async fn configure_sync_local_folder(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    folder_path: String,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_configure_sync_local_folder(&state, folder_path).await
}

// ----------------------------------------------------------------------------
// 5. exec_configure_sync_webdav
// - Validates and persists a WebDAV BYOS sync provider configuration.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - url: Base WebDAV endpoint URL.
//   - username: WebDAV account username.
//   - password: Zeroized WebDAV password or app token.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status after validation.
// ----------------------------------------------------------------------------
pub async fn exec_configure_sync_webdav(
    state: &AppState,
    url: String,
    username: String,
    password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let clean_url = url.trim().to_string();
    let clean_user = username.trim().to_string();
    if clean_url.is_empty() || clean_user.is_empty() || password.is_empty() {
        return Err(CommandError::InvalidInput(
            "WebDAV URL, username, and password are required".to_string(),
        ));
    }
    crate::util::validate_sync_url(&clean_url, "WebDAV").map_err(CommandError::InvalidInput)?;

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

/// Tauri IPC wrapper configuring WebDAV cloud sync.
#[tauri::command]
pub async fn configure_sync_webdav(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    url: String,
    username: String,
    password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_configure_sync_webdav(&state, url, username, password).await
}

// ----------------------------------------------------------------------------
// 6. exec_configure_sync_s3
// - Validates and persists an S3-compatible BYOS sync provider configuration.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - endpoint: S3 API endpoint URL.
//   - region: Bucket region name (defaults to `auto` when empty).
//   - bucket: Target S3 bucket name.
//   - prefix: Optional object key prefix inside the bucket.
//   - access_key_id: S3 access key ID.
//   - secret_access_key: Zeroized S3 secret access key.
//   - force_path_style: Whether to use path-style bucket URLs.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status after validation.
// ----------------------------------------------------------------------------
#[allow(clippy::too_many_arguments)]
pub async fn exec_configure_sync_s3(
    state: &AppState,
    endpoint: String,
    region: String,
    bucket: String,
    prefix: Option<String>,
    access_key_id: String,
    secret_access_key: Zeroizing<String>,
    force_path_style: bool,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let clean_endpoint = endpoint.trim().to_string();
    let clean_bucket = bucket.trim().to_string();
    let clean_ak = access_key_id.trim().to_string();
    if clean_endpoint.is_empty()
        || clean_bucket.is_empty()
        || clean_ak.is_empty()
        || secret_access_key.trim().is_empty()
    {
        return Err(CommandError::InvalidInput(
            "S3 endpoint, bucket, access key ID, and secret access key are required".to_string(),
        ));
    }
    crate::util::validate_sync_url(&clean_endpoint, "S3").map_err(CommandError::InvalidInput)?;

    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    let clean_prefix = prefix
        .map(|p| p.trim().trim_matches('/').to_string())
        .filter(|p| !p.is_empty());

    let cfg = Zeroizing::new(SyncConfig::S3Compatible {
        endpoint: clean_endpoint,
        region: if region.trim().is_empty() {
            "auto".to_string()
        } else {
            region.trim().to_string()
        },
        bucket: clean_bucket,
        prefix: clean_prefix,
        access_key_id: clean_ak,
        secret_access_key: secret_access_key.trim().to_string(),
        force_path_style,
    });
    check_and_save_sync_config(state, &key, vault_id, cfg).await
}

/// Tauri IPC wrapper configuring S3-compatible cloud sync.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn configure_sync_s3(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    endpoint: String,
    region: String,
    bucket: String,
    prefix: Option<String>,
    access_key_id: String,
    secret_access_key: Zeroizing<String>,
    force_path_style: bool,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_configure_sync_s3(
        &state,
        endpoint,
        region,
        bucket,
        prefix,
        access_key_id,
        secret_access_key,
        force_path_style,
    )
    .await
}

// ----------------------------------------------------------------------------
// 7. run_onedrive_pkce_on_desktop
// - Executes the OneDrive OAuth 2.0 PKCE browser sign-in flow and builds a SyncConfig.
//
// Args:
//   - app: Tauri application handle used to open the browser and refocus the window.
//   - custom_client_id: Optional user-supplied Azure/OneDrive OAuth client ID.
//
// Return:
//   - Result<Zeroizing<SyncConfig>, CommandError>: Authenticated OneDrive sync config.
// ----------------------------------------------------------------------------
async fn run_onedrive_pkce_on_desktop(
    app: &AppHandle,
    custom_client_id: Option<String>,
) -> Result<Zeroizing<SyncConfig>, CommandError> {
    let client_id = oauth::resolve_onedrive_client_id(custom_client_id.as_deref())?;
    let app_handle = app.clone();
    let cid = client_id.clone();
    let flow_res = tauri::async_runtime::spawn_blocking(move || {
        oauth::run_onedrive_pkce_oauth_flow(&cid, |auth_url| {
            open_system_browser(&app_handle, auth_url)
        })
    })
    .await;
    focus_main_window(app);
    let bundle = flow_res.map_err(|e| CommandError::InternalError(e.to_string()))??;

    Ok(Zeroizing::new(SyncConfig::OneDrive {
        access_token: bundle.access_token.clone(),
        refresh_token: bundle.refresh_token.clone(),
        expires_at: bundle.expires_at,
        client_id,
        account_email: bundle.account_email.clone(),
    }))
}

// ----------------------------------------------------------------------------
// 8. start_onedrive_oauth
// - Runs OneDrive OAuth PKCE sign-in and saves the resulting sync configuration.
//
// Args:
//   - app: Tauri application handle for browser OAuth launch.
//   - state: Managed application state requiring an active unlocked session.
//   - custom_client_id: Optional custom OneDrive OAuth client ID.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status after authorization.
// ----------------------------------------------------------------------------
/// Tauri IPC command initiating OneDrive OAuth PKCE sign-in for cloud sync.
#[tauri::command]
pub async fn start_onedrive_oauth(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _oauth_guard = state.acquire_oauth_guard()?;
    let _key = state.get_active_session_key()?;
    state.check_and_mark_oauth_start()?;
    let cfg = run_onedrive_pkce_on_desktop(&app, custom_client_id).await?;

    let active_key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    check_and_save_sync_config(&state, &active_key, vault_id, cfg).await
}

// ----------------------------------------------------------------------------
// 9. start_onedrive_oauth_for_join
// - Runs OneDrive OAuth PKCE sign-in on an uninitialized device and inspects the remote vault.
//
// Args:
//   - app: Tauri application handle for browser OAuth launch.
//   - state: Managed application state holding pending join OAuth config.
//   - custom_client_id: Optional custom OneDrive OAuth client ID.
//
// Return:
//   - Result<RemoteVaultInspectResult, CommandError>: Metadata of the discovered remote vault.
// ----------------------------------------------------------------------------
/// Tauri IPC command authorizing OneDrive to inspect and join an existing remote vault.
#[tauri::command]
pub async fn start_onedrive_oauth_for_join(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
) -> Result<RemoteVaultInspectResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _oauth_guard = state.acquire_oauth_guard()?;
    state.check_and_mark_oauth_start()?;
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    let cfg = run_onedrive_pkce_on_desktop(&app, custom_client_id).await?;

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

// ----------------------------------------------------------------------------
// 10. focus_main_window
// - Unminimizes and focuses the main desktop window after an external OAuth flow.
//
// Args:
//   - _app: Tauri application handle.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 11. open_system_browser
// - Opens an OAuth authorization URL in the user's default system browser on desktop.
//
// Args:
//   - _app: Tauri application handle with opener plugin access.
//   - auth_url: OAuth authorization URL to open.
//
// Return:
//   - Result<(), SyncError>: Ok if the browser launch succeeded.
// ----------------------------------------------------------------------------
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

// ----------------------------------------------------------------------------
// 12. run_gdrive_pkce_on_desktop
// - Executes the Google Drive OAuth 2.0 PKCE browser sign-in flow and builds a SyncConfig.
//
// Args:
//   - app: Tauri application handle used to open the browser and refocus the window.
//   - custom_client_id: Optional user-supplied Google OAuth client ID.
//   - custom_client_secret: Optional user-supplied Google OAuth client secret.
//
// Return:
//   - Result<Zeroizing<SyncConfig>, CommandError>: Authenticated Google Drive sync config.
// ----------------------------------------------------------------------------
async fn run_gdrive_pkce_on_desktop(
    app: &AppHandle,
    custom_client_id: Option<String>,
    custom_client_secret: Option<String>,
) -> Result<Zeroizing<SyncConfig>, CommandError> {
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
    focus_main_window(app);
    let bundle = flow_res.map_err(|e| CommandError::InternalError(e.to_string()))??;

    Ok(Zeroizing::new(SyncConfig::GDrive {
        access_token: bundle.access_token.clone(),
        refresh_token: bundle.refresh_token.clone(),
        expires_at: bundle.expires_at,
        client_id,
        client_secret,
        account_email: bundle.account_email.clone(),
    }))
}

// ----------------------------------------------------------------------------
// 13. start_gdrive_oauth
// - Runs Google Drive OAuth PKCE sign-in and saves the resulting sync configuration.
//
// Args:
//   - app: Tauri application handle for browser OAuth launch.
//   - state: Managed application state requiring an active unlocked session.
//   - custom_client_id: Optional custom Google OAuth client ID.
//   - custom_client_secret: Optional custom Google OAuth client secret.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status after authorization.
// ----------------------------------------------------------------------------
/// Tauri IPC command initiating Google Drive OAuth PKCE sign-in for cloud sync.
#[tauri::command]
pub async fn start_gdrive_oauth(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
    custom_client_secret: Option<String>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _oauth_guard = state.acquire_oauth_guard()?;
    let _key = state.get_active_session_key()?;
    state.check_and_mark_oauth_start()?;
    let cfg = run_gdrive_pkce_on_desktop(&app, custom_client_id, custom_client_secret).await?;

    // Ensure session is still active after user returns from browser and serialize with active sync
    let active_key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    check_and_save_sync_config(&state, &active_key, vault_id, cfg).await
}

// ----------------------------------------------------------------------------
// 14. start_gdrive_oauth_for_join
// - Runs Google Drive OAuth PKCE sign-in on an uninitialized device and inspects the remote vault.
//
// Args:
//   - app: Tauri application handle for browser OAuth launch.
//   - state: Managed application state holding pending join OAuth config.
//   - custom_client_id: Optional custom Google OAuth client ID.
//   - custom_client_secret: Optional custom Google OAuth client secret.
//
// Return:
//   - Result<RemoteVaultInspectResult, CommandError>: Metadata of the discovered remote vault.
// ----------------------------------------------------------------------------
/// Tauri IPC command authorizing Google Drive to inspect and join an existing remote vault.
#[tauri::command]
pub async fn start_gdrive_oauth_for_join(
    window: tauri::WebviewWindow,
    app: AppHandle,
    state: State<'_, AppState>,
    custom_client_id: Option<String>,
    custom_client_secret: Option<String>,
) -> Result<RemoteVaultInspectResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    let _oauth_guard = state.acquire_oauth_guard()?;
    state.check_and_mark_oauth_start()?;
    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if db::is_vault_initialized(&conn)? {
            return Err(CommandError::VaultAlreadyInitialized);
        }
    }

    let cfg = run_gdrive_pkce_on_desktop(&app, custom_client_id, custom_client_secret).await?;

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

// ----------------------------------------------------------------------------
// 15. exec_disconnect_sync
// - Clears local sync credentials and state, invalidating cached Android OAuth tokens.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//
// Return:
//   - Result<SyncStatus, CommandError>: Reset unconfigured sync status.
// ----------------------------------------------------------------------------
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
    {
        let tok_opt = gdrive_token;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            oauth::clear_android_cached_token(tok_opt.as_deref().map(String::as_str));
        })
        .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = gdrive_token;

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    state.clear_sync_backoff();
    build_status_for_key(state, None)
}

/// Tauri IPC wrapper disconnecting the active cloud sync provider.
#[tauri::command]
pub async fn disconnect_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_disconnect_sync(&state).await
}

// ----------------------------------------------------------------------------
// 15b. exec_delete_remote_sync_data
// - Verifies the current Master Password, permanently deletes all remote
//   encrypted vault files (manifest, checkpoints, deltas) from the configured
//   cloud sync provider, then clears local sync state and cached OAuth tokens.
// ----------------------------------------------------------------------------
pub async fn exec_delete_remote_sync_data(
    state: &AppState,
    master_password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    if master_password.is_empty() {
        return Err(CommandError::InvalidMasterPassword);
    }
    state.check_auth_rate_limit()?;
    let _kdf_guard = state.acquire_kdf_guard()?;
    let _sync_guard = state.acquire_sync_guard()?;
    let key = state.get_active_session_key()?;

    let (salt, kdf_params, vault_id, sync_config) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let s = db::get_vault_salt(&conn)?;
        let p = db::get_vault_kdf_params(&conn)?;
        let vid = db::get_vault_id(&conn)?;
        let cfg = db::get_decrypted_sync_config(&conn, &key)?
            .ok_or(CommandError::SyncNotConfigured)?;
        (s, p, vid, cfg)
    };

    let candidate_key = tauri::async_runtime::spawn_blocking(move || {
        crate::crypto::kdf::derive_key_with_params(master_password, &salt, &kdf_params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        if !db::verify_master_key(&conn, &candidate_key)? {
            state.record_auth_failure();
            return Err(CommandError::InvalidMasterPassword);
        }
    }
    state.reset_auth_failures();

    let gdrive_token: Option<Zeroizing<String>> = match &*sync_config {
        SyncConfig::GDrive { access_token, .. } => Some(Zeroizing::new(access_token.clone())),
        _ => None,
    };

    tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&sync_config, Some(vault_id))?;
        provider.delete_all_remote_data()
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::clear_sync_state(&conn)?;
    }

    #[cfg(target_os = "android")]
    {
        let tok_opt = gdrive_token;
        let _ = tauri::async_runtime::spawn_blocking(move || {
            oauth::clear_android_cached_token(tok_opt.as_deref().map(String::as_str));
        })
        .await;
    }
    #[cfg(not(target_os = "android"))]
    let _ = gdrive_token;

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    state.clear_sync_backoff();
    build_status_for_key(state, None)
}

/// Tauri IPC wrapper deleting remote cloud sync backup data and disconnecting sync.
#[tauri::command]
pub async fn delete_remote_sync_data(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_delete_remote_sync_data(&state, master_password).await
}

// ----------------------------------------------------------------------------
// 16. exec_sync_now
// - Runs a single-flight bidirectional cloud sync cycle on a blocking worker thread.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//
// Return:
//   - Result<SyncCycleReport, CommandError>: Summary of pushed, pulled, and compacted changes.
// ----------------------------------------------------------------------------
pub async fn exec_sync_now(state: &AppState) -> Result<SyncCycleReport, CommandError> {
    let key = state.get_active_session_key()?;
    state.check_sync_backoff()?;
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
    let sync_result = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&sync_config, Some(vault_id))?;
        sync::run_sync_cycle(&db, &key, provider.as_ref())
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))?;

    let report = match sync_result {
        Ok(r) => {
            state.clear_sync_backoff();
            r
        }
        Err(SyncError::RateLimited(msg)) => {
            state.set_sync_backoff_secs(15);
            return Err(CommandError::RateLimited(msg));
        }
        Err(e) => return Err(CommandError::from(e)),
    };

    // Refresh session activity timestamp after successful sync
    let _ = state.get_active_session_key();
    Ok(report)
}

/// Tauri IPC wrapper triggering an immediate cloud sync cycle.
#[tauri::command]
pub async fn sync_now(state: State<'_, AppState>) -> Result<SyncCycleReport, CommandError> {
    exec_sync_now(&state).await
}

// ----------------------------------------------------------------------------
// 17. resolve_join_config
// - Converts frontend RemoteProviderInput into a validated Zeroizing<SyncConfig>.
//
// Args:
//   - state: Shared application state holding any staged pending OAuth config.
//   - input: Provider parameters supplied by the Device B join flow.
//
// Return:
//   - Result<Zeroizing<SyncConfig>, CommandError>: Validated provider configuration.
// ----------------------------------------------------------------------------
fn resolve_join_config(
    state: &AppState,
    mut input: RemoteProviderInput,
) -> Result<Zeroizing<SyncConfig>, CommandError> {
    match &mut input {
        RemoteProviderInput::LocalFolder { folder_path } => {
            let trimmed = folder_path.trim().to_string();
            if trimmed.is_empty() {
                return Err(CommandError::InvalidInput(
                    "Sync folder path cannot be empty".to_string(),
                ));
            }
            if crate::util::is_vault_db_directory(state.db_path.as_deref(), &trimmed) {
                return Err(CommandError::InvalidInput(
                    "Sync folder cannot be the active PassVisor vault database directory."
                        .to_string(),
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
            crate::util::validate_sync_url(&clean_url, "WebDAV")
                .map_err(CommandError::InvalidInput)?;
            Ok(Zeroizing::new(SyncConfig::WebDav {
                url: clean_url,
                username: clean_user,
                password: std::mem::take(password),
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
        RemoteProviderInput::S3Compatible {
            endpoint,
            region,
            bucket,
            prefix,
            access_key_id,
            secret_access_key,
            force_path_style,
        } => {
            let clean_endpoint = endpoint.trim().to_string();
            let clean_bucket = bucket.trim().to_string();
            let clean_ak = access_key_id.trim().to_string();
            if clean_endpoint.is_empty()
                || clean_bucket.is_empty()
                || clean_ak.is_empty()
                || secret_access_key.trim().is_empty()
            {
                return Err(CommandError::InvalidInput(
                    "S3 endpoint, bucket, access key ID, and secret access key are required"
                        .to_string(),
                ));
            }
            crate::util::validate_sync_url(&clean_endpoint, "S3")
                .map_err(CommandError::InvalidInput)?;
            Ok(Zeroizing::new(SyncConfig::S3Compatible {
                endpoint: clean_endpoint,
                region: if region.trim().is_empty() {
                    "auto".to_string()
                } else {
                    region.trim().to_string()
                },
                bucket: clean_bucket,
                prefix: prefix
                    .as_deref()
                    .map(|p| p.trim().trim_matches('/').to_string())
                    .filter(|p| !p.is_empty()),
                access_key_id: clean_ak,
                secret_access_key: secret_access_key.trim().to_string(),
                force_path_style: *force_path_style,
            }))
        }
        RemoteProviderInput::OneDrivePending => {
            let pending = state
                .pending_join_oauth
                .lock()
                .map_err(|e| CommandError::InternalError(e.to_string()))?;
            pending.clone().ok_or_else(|| {
                CommandError::InvalidInput("Please sign in with OneDrive first".to_string())
            })
        }
    }
}

// ----------------------------------------------------------------------------
// 18. exec_inspect_remote_sync_vault
// - Inspects a remote provider for an existing PassVisor sync manifest before joining.
//
// Args:
//   - state: Shared application state (must be uninitialized).
//   - provider_input: Remote provider connection parameters.
//
// Return:
//   - Result<RemoteVaultInspectResult, CommandError>: Remote manifest metadata.
// ----------------------------------------------------------------------------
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

    let is_pending_oauth = matches!(
        provider_input,
        RemoteProviderInput::OneDrivePending | RemoteProviderInput::GDrivePending
    );
    let cfg = resolve_join_config(state, provider_input)?;
    let (res, updated_cfg) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg, None)?;
        let inspect_out = sync::inspect_remote_vault(provider.as_ref());
        let updated = provider.take_updated_config().map(Zeroizing::new);
        Ok::<_, SyncError>((inspect_out, updated))
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if is_pending_oauth {
        if let Some(new_cfg) = updated_cfg {
            if let Ok(mut pending) = state.pending_join_oauth.lock() {
                *pending = Some(new_cfg);
            }
        }
    }

    Ok(res?)
}

/// Tauri IPC wrapper inspecting a remote sync vault prior to Device B join.
#[tauri::command]
pub async fn inspect_remote_sync_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    provider: RemoteProviderInput,
) -> Result<RemoteVaultInspectResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_inspect_remote_sync_vault(&state, provider).await
}

// ----------------------------------------------------------------------------
// 19. exec_join_remote_sync_vault
// - Downloads, decrypts, and initializes a local vault from a remote sync provider.
//
// Args:
//   - state: Shared application state (must be uninitialized).
//   - provider_input: Remote provider connection parameters.
//   - master_password: Zeroized remote vault Master Password.
//
// Return:
//   - Result<JoinSyncResult, CommandError>: Imported entry/category counts and unlocked session.
// ----------------------------------------------------------------------------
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

/// Tauri IPC wrapper joining an existing remote sync vault on a new device.
#[tauri::command]
pub async fn join_remote_sync_vault(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    provider: RemoteProviderInput,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_join_remote_sync_vault(&state, provider, master_password).await
}

// ----------------------------------------------------------------------------
// 20. exec_reauth_sync_master_password
// - Re-authenticates after a remote Master Password rotation, re-keying local data and syncing.
//
// Args:
//   - state: Shared application state requiring an active unlocked session.
//   - new_master_password: Zeroized rotated Master Password from the remote vault.
//
// Return:
//   - Result<SyncCycleReport, CommandError>: Sync cycle report after local re-keying.
// ----------------------------------------------------------------------------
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

    let bio_backend = biometric::default_backend();
    let (vault_id, sync_config, old_bio_cleanup) = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        let vid = db::get_vault_id(&conn)?;
        let cfg = db::get_decrypted_sync_config(&conn, &old_key)?
            .ok_or(CommandError::SyncNotConfigured)?;
        let bio_cleanup = super::biometric::read_os_bio_cleanup_info(&conn, bio_backend.as_ref());
        (vid, cfg, bio_cleanup)
    };

    let db = Arc::clone(&state.db);
    let (new_key, report) = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&sync_config, Some(vault_id))?;
        sync::reauth_remote_key_rotation(&db, provider.as_ref(), &old_key, new_master_password)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if let Some((ctx, meta)) = old_bio_cleanup {
        let _ = bio_backend.delete_os_key(&ctx, &meta);
    }

    let mut session = state.write_session()?;
    session.unlock(new_key);
    Ok(report)
}

/// Tauri IPC wrapper re-authenticating sync after a remote Master Password change.
#[tauri::command]
pub async fn reauth_sync_master_password(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    new_master_password: Zeroizing<String>,
) -> Result<SyncCycleReport, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_reauth_sync_master_password(&state, new_master_password).await
}

// ----------------------------------------------------------------------------
// 21. exec_replace_local_vault_with_pending_sync
// - Atomically replaces the local vault with the staged mismatched remote sync vault.
//
// Args:
//   - state: Shared application state holding a staged `pending_replace_sync` config.
//   - master_password: Zeroized Master Password of the remote vault to adopt.
//
// Return:
//   - Result<JoinSyncResult, CommandError>: Imported counts after replacing local data.
// ----------------------------------------------------------------------------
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
        super::biometric::read_os_bio_cleanup_info(&conn, bio_backend.as_ref())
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

/// Tauri IPC wrapper replacing the local vault with a staged mismatched remote sync vault.
#[tauri::command]
pub async fn replace_local_vault_with_pending_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    master_password: Zeroizing<String>,
) -> Result<JoinSyncResult, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_replace_local_vault_with_pending_sync(&state, master_password).await
}

// ----------------------------------------------------------------------------
// 21b. exec_overwrite_remote_vault_with_pending_sync
// - Permanently deletes the mismatched remote vault on the staged sync provider,
//   resets local sync cursors so all local records are marked dirty, and binds
//   the staged provider to the current local vault.
//
// Args:
//   - state: Shared application state holding a staged `pending_replace_sync` config.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status bound to the local vault.
// ----------------------------------------------------------------------------
pub async fn exec_overwrite_remote_vault_with_pending_sync(
    state: &AppState,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;

    let cfg = {
        let pending = state
            .pending_replace_sync
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        pending.clone().ok_or(CommandError::SyncNotConfigured)?
    };

    let vault_id = {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::get_vault_id(&conn)?
    };

    let cfg_exec = cfg.clone();
    let effective_cfg = tauri::async_runtime::spawn_blocking(move || {
        let provider = sync::build_provider(&cfg_exec, Some(vault_id))?;
        provider.delete_all_remote_data()?;
        let updated = provider
            .take_updated_config()
            .map(Zeroizing::new)
            .unwrap_or(cfg_exec);
        Ok::<_, SyncError>(updated)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        // Clear any prior sync state so save_sync_config always resets cursors and marks all local rows dirty.
        db::clear_sync_state(&conn)?;
        db::save_sync_config(&conn, &key, &effective_cfg)?;
    }

    build_status_for_key(state, Some(&key))
}

/// Tauri IPC wrapper deleting the mismatched remote vault and binding the local vault to it.
#[tauri::command]
pub async fn overwrite_remote_vault_with_pending_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_overwrite_remote_vault_with_pending_sync(&state).await
}

// ----------------------------------------------------------------------------
// 22. exec_cancel_pending_replace_sync
// - Clears any staged `pending_replace_sync` configuration without modifying the local vault.
//
// Args:
//   - state: Shared application state holding the staged sync config.
//
// Return:
//   - Result<(), CommandError>: Ok once the pending replacement is cleared.
// ----------------------------------------------------------------------------
pub fn exec_cancel_pending_replace_sync(state: &AppState) -> Result<(), CommandError> {
    let mut pending = state
        .pending_replace_sync
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    pending.take();
    Ok(())
}

/// Tauri IPC wrapper cancelling a pending remote-vault replacement.
#[tauri::command]
pub fn cancel_pending_replace_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_cancel_pending_replace_sync(&state)
}

/// Clears any staged `pending_join_oauth` configuration held in RAM during Device B join.
pub fn exec_cancel_pending_join_oauth(state: &AppState) -> Result<(), CommandError> {
    let mut pending = state
        .pending_join_oauth
        .lock()
        .map_err(|e| CommandError::InternalError(e.to_string()))?;
    pending.take();
    Ok(())
}

/// Tauri IPC wrapper cancelling a staged Device B join OAuth session.
#[tauri::command]
pub fn cancel_pending_join_oauth(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<(), CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_cancel_pending_join_oauth(&state)
}

// ----------------------------------------------------------------------------
// 23. exec_confirm_use_local_vault_for_pending_sync
// - Commits a staged empty-remote sync provider to the current local vault.
//
// Args:
//   - state: Shared application state holding a staged `pending_replace_sync` config.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status bound to the local vault.
// ----------------------------------------------------------------------------
pub async fn exec_confirm_use_local_vault_for_pending_sync(
    state: &AppState,
) -> Result<SyncStatus, CommandError> {
    let key = state.get_active_session_key()?;
    let _sync_guard = state.acquire_sync_guard()?;

    let cfg = {
        let mut pending = state
            .pending_replace_sync
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        pending.take().ok_or(CommandError::SyncNotConfigured)?
    };

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::save_sync_config(&conn, &key, &cfg)?;
    }

    build_status_for_key(state, Some(&key))
}

/// Tauri IPC wrapper committing the current local vault to a newly connected empty remote.
#[tauri::command]
pub async fn confirm_use_local_vault_for_pending_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_confirm_use_local_vault_for_pending_sync(&state).await
}

// ----------------------------------------------------------------------------
// 24. exec_reset_and_create_vault_for_pending_sync
// - Atomically erases the local vault, initializes a brand-new vault with a
//   fresh master password and vault_id, and binds the staged empty remote sync.
//
// Args:
//   - state: Shared application state holding a staged `pending_replace_sync` config.
//   - new_master_password: Zeroized Master Password for the brand-new vault.
//
// Return:
//   - Result<SyncStatus, CommandError>: Updated sync status for the new vault.
// ----------------------------------------------------------------------------
pub async fn exec_reset_and_create_vault_for_pending_sync(
    state: &AppState,
    new_master_password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    super::vault::validate_new_master_password(&new_master_password)?;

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
        super::biometric::read_os_bio_cleanup_info(&conn, bio_backend.as_ref())
    };

    let salt = crate::crypto::kdf::generate_salt();
    let params = crate::crypto::KdfParams::default();
    let new_master_key = tauri::async_runtime::spawn_blocking(move || {
        crate::crypto::kdf::derive_key_with_params(new_master_password, &salt, &params)
    })
    .await
    .map_err(|e| CommandError::InternalError(e.to_string()))??;

    {
        let conn = state
            .db
            .lock()
            .map_err(|e| CommandError::InternalError(e.to_string()))?;
        db::reset_and_initialize_vault_with_sync(&conn, &new_master_key, &salt, &params, &cfg)?;
    }

    if let Ok(mut pending) = state.pending_replace_sync.lock() {
        pending.take();
    }
    if let Some((ctx, meta)) = old_bio_cleanup {
        let _ = bio_backend.delete_os_key(&ctx, &meta);
    }

    {
        let mut session = state.write_session()?;
        session.unlock(new_master_key.clone());
    }

    build_status_for_key(state, Some(&new_master_key))
}

/// Tauri IPC wrapper erasing the local vault and creating a fresh vault bound to a staged remote.
#[tauri::command]
pub async fn reset_and_create_vault_for_pending_sync(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    new_master_password: Zeroizing<String>,
) -> Result<SyncStatus, CommandError> {
    ensure_window_label(window.label(), "main")?;
    exec_reset_and_create_vault_for_pending_sync(&state, new_master_password).await
}

#[cfg(test)]
mod tests {
    use super::RemoteProviderInput;

    #[test]
    fn test_remote_provider_input_debug_redacts_secrets() {
        let webdav = RemoteProviderInput::WebDav {
            url: "https://dav.example.test".to_string(),
            username: "alice".to_string(),
            password: "DUMMY_WEBDAV_SECRET_999".to_string(),
        };
        let webdav_dbg = format!("{:?}", webdav);
        assert!(!webdav_dbg.contains("DUMMY_WEBDAV_SECRET_999"));
        assert!(webdav_dbg.contains("[REDACTED]"));

        let s3 = RemoteProviderInput::S3Compatible {
            endpoint: "https://s3.example.test".to_string(),
            region: "auto".to_string(),
            bucket: "vault-bucket".to_string(),
            prefix: None,
            access_key_id: "DUMMY_AK_123".to_string(),
            secret_access_key: "DUMMY_S3_SECRET_777".to_string(),
            force_path_style: true,
        };
        let s3_dbg = format!("{:?}", s3);
        assert!(!s3_dbg.contains("DUMMY_S3_SECRET_777"));
        assert!(!s3_dbg.contains("DUMMY_AK_123"));
        assert!(s3_dbg.contains("[REDACTED]"));
    }

    #[test]
    fn test_cancel_pending_join_oauth_clears_staged_tokens() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        let state = super::AppState::new(conn);
        *state.pending_join_oauth.lock().unwrap() = Some(zeroize::Zeroizing::new(
            crate::db::SyncConfig::OneDrive {
                access_token: "DUMMY_JOIN_AT".to_string(),
                refresh_token: "DUMMY_JOIN_RT".to_string(),
                expires_at: 9999,
                client_id: "dummy-cid".to_string(),
                account_email: Some("alice@example.test".to_string()),
            },
        ));
        super::exec_cancel_pending_join_oauth(&state).unwrap();
        assert!(state.pending_join_oauth.lock().unwrap().is_none());
    }

    #[test]
    fn test_sync_config_rejects_bad_urls_and_vault_db_folder() {
        let dir = std::env::temp_dir().join(format!(
            "passvisor_sync_val_{}_{:016x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let db_path = dir.join("vault.db");
        std::fs::write(&db_path, b"dummy").unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let state = super::AppState::new(conn).with_db_path(db_path);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(zeroize::Zeroizing::new([0x44u8; 32]));
        }

        tauri::async_runtime::block_on(async {
            // Sync folder matching vault.db directory must be rejected
            let folder_err =
                super::exec_configure_sync_local_folder(&state, dir.to_string_lossy().into_owned())
                    .await;
            assert!(matches!(
                folder_err,
                Err(super::CommandError::InvalidInput(_))
            ));

            // WebDAV URL with embedded credentials must be rejected
            let webdav_err = super::exec_configure_sync_webdav(
                &state,
                "https://user:pass@dav.example.test/dav".to_string(),
                "alice".to_string(),
                zeroize::Zeroizing::new("secret".to_string()),
            )
            .await;
            assert!(matches!(
                webdav_err,
                Err(super::CommandError::InvalidInput(_))
            ));

            // S3 endpoint with CRLF must be rejected
            let s3_err = super::exec_configure_sync_s3(
                &state,
                "https://s3.example.test\r\nEvil: 1".to_string(),
                "auto".to_string(),
                "bucket".to_string(),
                None,
                "ak".to_string(),
                zeroize::Zeroizing::new("sk".to_string()),
                true,
            )
            .await;
            assert!(matches!(s3_err, Err(super::CommandError::InvalidInput(_))));
        });

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_overwrite_remote_vault_with_pending_sync_deletes_old_remote_and_binds_local() {
        let dir = std::env::temp_dir().join(format!(
            "passvisor_sync_overwrite_{}_{:016x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let manifest_path = dir.join("manifest.json");
        let fake_manifest = crate::sync::wire::RemoteVaultManifest {
            format_version: 1,
            vault_id: "other-remote-vault".to_string(),
            key_version: 1,
            salt_b64: "AAAAAAAAAAAAAAAAAAAAAA==".to_string(),
            kdf_memory: 65536,
            kdf_iterations: 3,
            kdf_parallelism: 4,
            verifier_b64: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".to_string(),
            latest_checkpoint_id: None,
            latest_checkpoint_seq: 0,
            updated_at: 1700000000,
        };
        std::fs::write(&manifest_path, serde_json::to_vec(&fake_manifest).unwrap()).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let master_key = zeroize::Zeroizing::new([0x55u8; 32]);
        crate::db::initialize_vault(
            &conn,
            &master_key,
            &[0x11u8; 16],
            &crate::crypto::KdfParams::default(),
        )
        .unwrap();
        let state = super::AppState::new(conn);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(master_key);
        }

        tauri::async_runtime::block_on(async {
            // Connecting to a folder with another vault_id should stage pending_replace_sync
            let err = super::exec_configure_sync_local_folder(
                &state,
                dir.to_string_lossy().into_owned(),
            )
            .await;
            assert!(matches!(err, Err(super::CommandError::SyncVaultMismatch(_))));
            assert!(state.pending_replace_sync.lock().unwrap().is_some());

            // Overwriting remote should remove old manifest.json and bind sync config to local vault
            let status = super::exec_overwrite_remote_vault_with_pending_sync(&state)
                .await
                .unwrap();
            assert!(status.configured);
            assert_eq!(status.provider_type, crate::db::SyncProviderType::LocalFolder);
            assert!(!manifest_path.exists());
            assert!(state.pending_replace_sync.lock().unwrap().is_none());
        });

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_delete_remote_sync_data_requires_master_password_and_removes_all_blobs() {
        let dir = std::env::temp_dir().join(format!(
            "passvisor_sync_delete_{}_{:016x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        std::fs::create_dir_all(&dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let salt = crate::crypto::kdf::generate_salt();
        let params = crate::crypto::KdfParams {
            memory_kib: 8 * 1024,
            iterations: 1,
            parallelism: 1,
        };
        let master_key = crate::crypto::kdf::derive_key_with_params(
            zeroize::Zeroizing::new("CloudDelete#2026".to_string()),
            &salt,
            &params,
        )
        .unwrap();
        crate::db::initialize_vault(&conn, &master_key, &salt, &params).unwrap();
        crate::db::save_sync_config(
            &conn,
            &master_key,
            &crate::db::SyncConfig::LocalFolder {
                folder_path: dir.to_string_lossy().into_owned(),
            },
        )
        .unwrap();
        let vault_id = crate::db::get_vault_id(&conn).unwrap();

        // Populate remote manifest, checkpoint, and delta files under PassVisorSync/<vault_id>
        let vault_dir = dir.join("PassVisorSync").join(&vault_id);
        std::fs::create_dir_all(vault_dir.join("deltas")).unwrap();
        std::fs::create_dir_all(vault_dir.join("checkpoints")).unwrap();
        let manifest_path = vault_dir.join("manifest.json");
        let ckpt_path = vault_dir.join("checkpoints").join("ckpt_0001.pvsync");
        let delta_path = vault_dir.join("deltas").join("0001_dev_000001.pvdelta");
        std::fs::write(&manifest_path, b"{}").unwrap();
        std::fs::write(&ckpt_path, b"ckpt").unwrap();
        std::fs::write(&delta_path, b"delta").unwrap();

        let state = super::AppState::new(conn);
        {
            let mut session = state.write_session().unwrap();
            session.unlock(master_key);
        }

        tauri::async_runtime::block_on(async {
            // Wrong password must fail and leave all remote files untouched
            let wrong = super::exec_delete_remote_sync_data(
                &state,
                zeroize::Zeroizing::new("WrongPassword!".to_string()),
            )
            .await;
            assert!(matches!(wrong, Err(super::CommandError::InvalidMasterPassword)));
            assert!(manifest_path.exists());
            assert!(ckpt_path.exists());
            assert!(delta_path.exists());

            // Valid password deletes manifest, checkpoint, delta, and clears local sync config
            let status = super::exec_delete_remote_sync_data(
                &state,
                zeroize::Zeroizing::new("CloudDelete#2026".to_string()),
            )
            .await
            .unwrap();
            assert!(!status.configured);
            assert_eq!(status.provider_type, crate::db::SyncProviderType::None);
            assert!(!manifest_path.exists());
            assert!(!ckpt_path.exists());
            assert!(!delta_path.exists());
        });

        let _ = std::fs::remove_dir_all(&dir);
    }
}
