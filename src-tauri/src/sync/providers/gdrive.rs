// ============================================================================
// File: gdrive.rs
// Description: Google Drive `appDataFolder` BYOS provider over Rust `ureq` TLS
//              with silent OAuth 2.0 refresh-token renewal and multipart upload.
// ============================================================================

use std::collections::HashMap;
use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::db::SyncConfig;
use crate::util::unix_now_secs;
use super::super::encoding::url_encode;
use super::super::oauth::{
    refresh_access_token_with_endpoint, ANDROID_PLAY_SERVICES_REFRESH_SENTINEL, GOOGLE_TOKEN_URL,
};
use super::super::wire::{RemoteDeltaMeta, RemoteVaultManifest};
use super::super::{SyncError, SyncStorageProvider};

// ============================================================================
// Constants & Drive API Models
// ============================================================================

pub const GOOGLE_DRIVE_API_BASE: &str = "https://www.googleapis.com/drive/v3";
pub const GOOGLE_DRIVE_UPLOAD_BASE: &str = "https://www.googleapis.com/upload/drive/v3";
const MAX_BLOB_BYTES: usize = 64 * 1024 * 1024;
const MAX_LIST_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_LIST_PAGES: usize = 200;

#[derive(Deserialize)]
struct DriveFilesListResponse {
    #[serde(rename = "nextPageToken")]
    next_page_token: Option<String>,
    #[serde(default)]
    files: Vec<DriveFileMeta>,
}

#[derive(Deserialize)]
struct DriveFileMeta {
    id: String,
    name: String,
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct GDriveAuthState {
    access_token: String,
    refresh_token: String,
    #[zeroize(skip)]
    expires_at: i64,
    #[zeroize(skip)]
    client_id: String,
    client_secret: Option<String>,
    #[zeroize(skip)]
    account_email: Option<String>,
}

// ============================================================================
// Provider Struct & Auth/HTTP Helpers
// ============================================================================

pub struct GDriveProvider {
    auth: Mutex<GDriveAuthState>,
    updated_config: Mutex<Option<SyncConfig>>,
    files_cache: Mutex<Option<HashMap<String, String>>>,
    api_base_url: String,
    upload_base_url: String,
    token_url: String,
    agent: ureq::Agent,
}

impl GDriveProvider {
    // ----------------------------------------------------------------------------
    // 1. from_config
    // - Builds a GDriveProvider from a decrypted SyncConfig::GDrive variant.
    //
    // Args:
    //   - config: SyncConfig expected to be SyncConfig::GDrive.
    //
    // Return:
    //   - Result<Self, SyncError>: Configured Google Drive storage provider.
    // ----------------------------------------------------------------------------
    pub fn from_config(config: &SyncConfig) -> Result<Self, SyncError> {
        match config {
            SyncConfig::GDrive {
                access_token,
                refresh_token,
                expires_at,
                client_id,
                client_secret,
                account_email,
            } => Self::with_endpoints(
                access_token,
                refresh_token,
                *expires_at,
                client_id,
                client_secret.clone(),
                account_email.clone(),
                GOOGLE_DRIVE_API_BASE,
                GOOGLE_DRIVE_UPLOAD_BASE,
                GOOGLE_TOKEN_URL,
            ),
            _ => Err(SyncError::InvalidConfig(
                "Expected Google Drive sync configuration".to_string(),
            )),
        }
    }

    // ----------------------------------------------------------------------------
    // 2. with_endpoints
    // - Constructs a GDriveProvider with explicit API, upload, and token endpoints.
    //
    // Args:
    //   - access_token: Current OAuth access token.
    //   - refresh_token: OAuth refresh token (or Android Play Services sentinel).
    //   - expires_at: Access token expiry Unix timestamp.
    //   - client_id: Google OAuth Client ID.
    //   - client_secret: Optional Google OAuth Client Secret.
    //   - account_email: Optional connected Google account email.
    //   - api_base_url: Drive v3 REST API base URL.
    //   - upload_base_url: Drive v3 upload API base URL.
    //   - token_url: OAuth token refresh endpoint URL.
    //
    // Return:
    //   - Result<Self, SyncError>: Initialized GDriveProvider instance.
    // ----------------------------------------------------------------------------
    #[allow(clippy::too_many_arguments)]
    pub fn with_endpoints(
        access_token: &str,
        refresh_token: &str,
        expires_at: i64,
        client_id: &str,
        client_secret: Option<String>,
        account_email: Option<String>,
        api_base_url: &str,
        upload_base_url: &str,
        token_url: &str,
    ) -> Result<Self, SyncError> {
        if refresh_token.trim().is_empty() || client_id.trim().is_empty() {
            return Err(SyncError::InvalidConfig(
                "Google Drive credentials are incomplete".to_string(),
            ));
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build();

        Ok(Self {
            auth: Mutex::new(GDriveAuthState {
                access_token: access_token.to_string(),
                refresh_token: refresh_token.to_string(),
                expires_at,
                client_id: client_id.to_string(),
                client_secret,
                account_email,
            }),
            updated_config: Mutex::new(None),
            files_cache: Mutex::new(None),
            api_base_url: api_base_url.trim_end_matches('/').to_string(),
            upload_base_url: upload_base_url.trim_end_matches('/').to_string(),
            token_url: token_url.to_string(),
            agent,
        })
    }

    // ----------------------------------------------------------------------------
    // 3. ensure_valid_token
    // - Returns a valid Bearer token, silently refreshing and staging updated config if expired.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //   - force_refresh: Forces a token refresh regardless of local expiry timestamp.
    //
    // Return:
    //   - Result<Zeroizing<String>, SyncError>: Valid access token in zeroized memory.
    // ----------------------------------------------------------------------------
    fn ensure_valid_token(&self, force_refresh: bool) -> Result<Zeroizing<String>, SyncError> {
        let mut guard = self
            .auth
            .lock()
            .map_err(|e| SyncError::Provider(format!("Auth mutex poisoned: {}", e)))?;
        let now = unix_now_secs();

        if !force_refresh && !guard.access_token.is_empty() && now + 60 < guard.expires_at {
            return Ok(Zeroizing::new(guard.access_token.clone()));
        }

        let (new_access, new_exp) =
            if guard.refresh_token == ANDROID_PLAY_SERVICES_REFRESH_SENTINEL {
                #[cfg(target_os = "android")]
                {
                    let clear_tok = if force_refresh && !guard.access_token.is_empty() {
                        Some(guard.access_token.as_str())
                    } else {
                        None
                    };
                    super::super::oauth::refresh_android_play_services_token(
                        clear_tok,
                        guard.account_email.as_deref(),
                    )?
                }
                #[cfg(not(target_os = "android"))]
                {
                    return Err(SyncError::AuthExpired(
                        "Google Drive session must be re-authorized on this device".to_string(),
                    ));
                }
            } else {
                refresh_access_token_with_endpoint(
                    &self.token_url,
                    &guard.client_id,
                    guard.client_secret.as_deref(),
                    &guard.refresh_token,
                )?
            };
        guard.access_token.zeroize();
        guard.access_token = new_access.to_string();
        guard.expires_at = new_exp;

        if let Ok(mut cfg_guard) = self.updated_config.lock() {
            *cfg_guard = Some(SyncConfig::GDrive {
                access_token: guard.access_token.clone(),
                refresh_token: guard.refresh_token.clone(),
                expires_at: guard.expires_at,
                client_id: guard.client_id.clone(),
                client_secret: guard.client_secret.clone(),
                account_email: guard.account_email.clone(),
            });
        }

        Ok(new_access)
    }

    fn call_with_auth_retry<F, T>(&self, mut op: F) -> Result<T, SyncError>
    where
        F: FnMut(&str) -> Result<T, SyncError>,
    {
        let token = self.ensure_valid_token(false)?;
        match op(token.as_str()) {
            Ok(v) => Ok(v),
            Err(SyncError::AuthExpired(_)) => {
                let refreshed = self.ensure_valid_token(true)?;
                op(refreshed.as_str())
            }
            Err(e) => Err(e),
        }
    }

    fn map_ureq_err(err: ureq::Error) -> SyncError {
        match err {
            ureq::Error::Status(401 | 403, resp) => SyncError::AuthExpired(format!(
                "Google Drive authorization rejected (HTTP {})",
                resp.status()
            )),
            ureq::Error::Status(429, resp) => {
                let retry_after = resp
                    .header("Retry-After")
                    .and_then(|v| v.trim().parse::<u64>().ok())
                    .map(|s| format!(" Retry after {}s.", s))
                    .unwrap_or_default();
                SyncError::RateLimited(format!(
                    "Google Drive API rate limit exceeded (HTTP 429).{}",
                    retry_after
                ))
            }
            ureq::Error::Status(code, resp) => SyncError::Provider(format!(
                "Google Drive API error HTTP {} {}",
                code,
                resp.status_text()
            )),
            ureq::Error::Transport(t) => {
                SyncError::Network(format!("Google Drive network error: {}", t))
            }
        }
    }

    fn invalidate_files_cache(&self) {
        if let Ok(mut cache) = self.files_cache.lock() {
            *cache = None;
        }
    }

    // ----------------------------------------------------------------------------
    // 4. list_appdata_files
    // - Lists and caches filename-to-file_id mappings in Google Drive `appDataFolder`.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Result<HashMap<String, String>, SyncError>: Map of remote path names to Drive file IDs.
    // ----------------------------------------------------------------------------
    fn list_appdata_files(&self) -> Result<HashMap<String, String>, SyncError> {
        if let Ok(cache) = self.files_cache.lock() {
            if let Some(ref map) = *cache {
                return Ok(map.clone());
            }
        }

        let mut map = HashMap::new();
        let mut page_token: Option<String> = None;
        let mut page_count = 0usize;

        loop {
            page_count += 1;
            if page_count > MAX_LIST_PAGES {
                return Err(SyncError::InvalidFormat(
                    "Google Drive file listing exceeded maximum page limit".to_string(),
                ));
            }
            let mut url = format!(
                "{}/files?spaces=appDataFolder&fields=nextPageToken,files(id,name)&pageSize=1000",
                self.api_base_url
            );
            if let Some(ref pt) = page_token {
                url.push_str("&pageToken=");
                url.push_str(&url_encode(pt));
            }

            let parsed: DriveFilesListResponse = self.call_with_auth_retry(|token| {
                let auth = Zeroizing::new(format!("Bearer {}", token));
                let resp = self
                    .agent
                    .get(&url)
                    .set("Authorization", auth.as_str())
                    .call()
                    .map_err(Self::map_ureq_err)?;
                let body_bytes = crate::util::read_reader_bounded(
                    resp.into_reader(),
                    MAX_LIST_BODY_BYTES,
                )
                .map_err(|e| SyncError::Network(format!("Failed reading Drive file list: {}", e)))?;
                serde_json::from_slice::<DriveFilesListResponse>(&body_bytes).map_err(|e| {
                    SyncError::InvalidFormat(format!("Invalid Drive file list JSON: {}", e))
                })
            })?;

            for file in parsed.files {
                map.entry(file.name).or_insert(file.id);
            }

            match parsed.next_page_token {
                Some(next) if !next.is_empty() => page_token = Some(next),
                _ => break,
            }
        }

        if let Ok(mut cache) = self.files_cache.lock() {
            *cache = Some(map.clone());
        }
        Ok(map)
    }

    fn download_by_file_id(&self, file_id: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        let url = format!("{}/files/{}?alt=media", self.api_base_url, url_encode(file_id));
        self.call_with_auth_retry(|token| {
            let auth = Zeroizing::new(format!("Bearer {}", token));
            let resp = self
                .agent
                .get(&url)
                .set("Authorization", auth.as_str())
                .call()
                .map_err(Self::map_ureq_err)?;
            let mut buf = Vec::new();
            resp.into_reader()
                .take((MAX_BLOB_BYTES + 1) as u64)
                .read_to_end(&mut buf)
                .map_err(|e| SyncError::Network(format!("Read error: {}", e)))?;
            if buf.len() > MAX_BLOB_BYTES {
                return Err(SyncError::InvalidFormat(
                    "Remote Drive file exceeds size limit".to_string(),
                ));
            }
            Ok(Zeroizing::new(buf))
        })
    }

    fn upload_multipart_create(
        &self,
        remote_name: &str,
        bytes: &[u8],
        content_type: &str,
    ) -> Result<(), SyncError> {
        let boundary = format!("passvisor_{:016x}", rand::random::<u64>());
        let metadata_json = serde_json::json!({
            "name": remote_name,
            "parents": ["appDataFolder"]
        })
        .to_string();

        let mut body = Vec::with_capacity(metadata_json.len() + bytes.len() + 256);
        body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
        body.extend_from_slice(b"Content-Type: application/json; charset=UTF-8\r\n\r\n");
        body.extend_from_slice(metadata_json.as_bytes());
        body.extend_from_slice(b"\r\n");
        body.extend_from_slice(format!("--{}\r\n", boundary).as_bytes());
        body.extend_from_slice(format!("Content-Type: {}\r\n\r\n", content_type).as_bytes());
        body.extend_from_slice(bytes);
        body.extend_from_slice(format!("\r\n--{}--\r\n", boundary).as_bytes());

        let url = format!("{}/files?uploadType=multipart", self.upload_base_url);
        let ctype = format!("multipart/related; boundary={}", boundary);

        self.call_with_auth_retry(|token| {
            let auth = Zeroizing::new(format!("Bearer {}", token));
            self.agent
                .post(&url)
                .set("Authorization", auth.as_str())
                .set("Content-Type", &ctype)
                .send_bytes(&body)
                .map_err(Self::map_ureq_err)?;
            Ok(())
        })
    }

    fn upload_media_patch(
        &self,
        file_id: &str,
        bytes: &[u8],
        content_type: &str,
    ) -> Result<(), SyncError> {
        let url = format!(
            "{}/files/{}?uploadType=media",
            self.upload_base_url,
            url_encode(file_id)
        );
        self.call_with_auth_retry(|token| {
            let auth = Zeroizing::new(format!("Bearer {}", token));
            self.agent
                .request("PATCH", &url)
                .set("Authorization", auth.as_str())
                .set("Content-Type", content_type)
                .send_bytes(bytes)
                .map_err(Self::map_ureq_err)?;
            Ok(())
        })
    }
}

// ============================================================================
// SyncStorageProvider Implementation
// ============================================================================

impl SyncStorageProvider for GDriveProvider {
    // ----------------------------------------------------------------------------
    // 5. check_connection
    // - Verifies Drive `appDataFolder` access with a minimal 1-item files list probe.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Result<(), SyncError>: Ok if credentials and Drive API access succeed.
    // ----------------------------------------------------------------------------
    fn check_connection(&self) -> Result<(), SyncError> {
        let url = format!(
            "{}/files?spaces=appDataFolder&fields=files(id)&pageSize=1",
            self.api_base_url
        );
        self.call_with_auth_retry(|token| {
            let auth = Zeroizing::new(format!("Bearer {}", token));
            self.agent
                .get(&url)
                .set("Authorization", auth.as_str())
                .call()
                .map_err(Self::map_ureq_err)?;
            Ok(())
        })
    }

    // ----------------------------------------------------------------------------
    // 6. read_manifest
    // - Downloads and parses `manifest.json` from `appDataFolder` if present.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Result<Option<RemoteVaultManifest>, SyncError>: Parsed manifest or None if absent.
    // ----------------------------------------------------------------------------
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
        let files = self.list_appdata_files()?;
        let Some(file_id) = files.get("manifest.json") else {
            return Ok(None);
        };
        let bytes = self.download_by_file_id(file_id)?;
        let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid Drive manifest: {}", e)))?;
        Ok(Some(manifest))
    }

    // ----------------------------------------------------------------------------
    // 7. write_manifest
    // - Creates or patches `manifest.json` inside `appDataFolder`.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //   - manifest: RemoteVaultManifest to serialize and upload.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful upload.
    // ----------------------------------------------------------------------------
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
        let bytes = serde_json::to_vec_pretty(manifest)
            .map_err(|e| SyncError::Provider(format!("Failed serializing manifest: {}", e)))?;
        let files = self.list_appdata_files()?;
        if let Some(existing_id) = files.get("manifest.json") {
            self.upload_media_patch(existing_id, &bytes, "application/json")
        } else {
            self.upload_multipart_create("manifest.json", &bytes, "application/json")?;
            self.invalidate_files_cache();
            Ok(())
        }
    }

    // ----------------------------------------------------------------------------
    // 8. list_deltas
    // - Lists all `deltas/*.pvdelta` files stored in `appDataFolder`.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Result<Vec<RemoteDeltaMeta>, SyncError>: Sorted list of remote delta descriptors.
    // ----------------------------------------------------------------------------
    fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
        let files = self.list_appdata_files()?;
        let mut out: Vec<RemoteDeltaMeta> = files
            .into_keys()
            .filter(|name| name.starts_with("deltas/") && name.ends_with(".pvdelta"))
            .map(|path| {
                let file_name = path
                    .rsplit('/')
                    .next()
                    .unwrap_or(path.as_str())
                    .to_string();
                RemoteDeltaMeta {
                    path,
                    name: file_name,
                }
            })
            .collect();
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 9. list_checkpoints
    // - Lists all `checkpoints/*.pvsync` files stored in `appDataFolder`.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Result<Vec<String>, SyncError>: Sorted list of checkpoint paths.
    // ----------------------------------------------------------------------------
    fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
        let files = self.list_appdata_files()?;
        let mut out: Vec<String> = files
            .into_keys()
            .filter(|name| name.starts_with("checkpoints/") && name.ends_with(".pvsync"))
            .collect();
        out.sort();
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 10. download_blob
    // - Downloads a Drive `appDataFolder` blob by logical remote path into zeroized memory.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //   - remote_path: Logical sync path (e.g. "deltas/0001.pvdelta").
    //
    // Return:
    //   - Result<Zeroizing<Vec<u8>>, SyncError>: Raw blob bytes in zeroized memory.
    // ----------------------------------------------------------------------------
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        let files = self.list_appdata_files()?;
        let file_id = files.get(remote_path).ok_or_else(|| {
            SyncError::Provider(format!("Google Drive blob '{}' not found", remote_path))
        })?;
        self.download_by_file_id(file_id)
    }

    // ----------------------------------------------------------------------------
    // 11. upload_blob_immutable
    // - Uploads a new immutable sync blob into `appDataFolder` via multipart POST.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //   - remote_path: Logical filename stored in `appDataFolder`.
    //   - bytes: Encrypted blob payload bytes.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful creation.
    // ----------------------------------------------------------------------------
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
        self.upload_multipart_create(remote_path, bytes, "application/octet-stream")?;
        self.invalidate_files_cache();
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 12. delete_old_blobs
    // - Best-effort deletion of superseded sync files from `appDataFolder`.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //   - paths: Slice of logical file paths to delete.
    //
    // Return:
    //   - Result<(), SyncError>: Ok after processing all paths and invalidating cache.
    // ----------------------------------------------------------------------------
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
        if paths.is_empty() {
            return Ok(());
        }
        let files = self.list_appdata_files()?;
        for p in paths {
            if let Some(file_id) = files.get(p) {
                let url = format!("{}/files/{}", self.api_base_url, url_encode(file_id));
                let _ = self.call_with_auth_retry(|token| {
                    let auth = Zeroizing::new(format!("Bearer {}", token));
                    match self
                        .agent
                        .delete(&url)
                        .set("Authorization", auth.as_str())
                        .call()
                    {
                        Ok(_) | Err(ureq::Error::Status(404 | 410, _)) => Ok(()),
                        Err(e) => Err(Self::map_ureq_err(e)),
                    }
                });
            }
        }
        self.invalidate_files_cache();
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 12b. delete_all_remote_data
    // - Permanently deletes all PassVisor files stored in Google Drive `appDataFolder`.
    // ----------------------------------------------------------------------------
    fn delete_all_remote_data(&self) -> Result<(), SyncError> {
        self.invalidate_files_cache();
        let files = self.list_appdata_files()?;
        for file_id in files.values() {
            let url = format!("{}/files/{}", self.api_base_url, url_encode(file_id));
            self.call_with_auth_retry(|token| {
                let auth = Zeroizing::new(format!("Bearer {}", token));
                match self
                    .agent
                    .delete(&url)
                    .set("Authorization", auth.as_str())
                    .call()
                {
                    Ok(_) | Err(ureq::Error::Status(404 | 410, _)) => Ok(()),
                    Err(e) => Err(Self::map_ureq_err(e)),
                }
            })?;
        }
        self.invalidate_files_cache();
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 13. take_updated_config
    // - Returns and clears any refreshed OAuth token config for SQLite persistence.
    //
    // Args:
    //   - self: Reference to the GDriveProvider.
    //
    // Return:
    //   - Option<SyncConfig>: Updated SyncConfig::GDrive if tokens were refreshed.
    // ----------------------------------------------------------------------------
    fn take_updated_config(&self) -> Option<SyncConfig> {
        self.updated_config
            .lock()
            .ok()
            .and_then(|mut guard| guard.take())
    }
}
