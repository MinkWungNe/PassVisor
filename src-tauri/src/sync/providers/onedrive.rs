// ============================================================================
// File: onedrive.rs
// Description: Microsoft OneDrive `App Folder` (`special/approot`) BYOS sync
//              provider over Rust `ureq` TLS with silent OAuth 2.0 refresh.
// ============================================================================

use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;

use serde::Deserialize;
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::db::SyncConfig;
use crate::util::unix_now_secs;
use super::super::encoding::url_encode;
use super::super::oauth::{refresh_onedrive_access_token_with_endpoint, ONEDRIVE_TOKEN_URL};
use super::super::wire::{RemoteDeltaMeta, RemoteVaultManifest};
use super::super::{SyncError, SyncStorageProvider};

// ============================================================================
// Constants & Microsoft Graph API Models
// ============================================================================

pub const ONEDRIVE_GRAPH_APPROOT_BASE: &str = "https://graph.microsoft.com/v1.0/me/drive/special/approot";
pub const ONEDRIVE_WARNING_README_NAME: &str = "README-DO-NOT-DELETE.txt";
const ONEDRIVE_WARNING_README_BODY: &str = "\
============================================================
PASSVISOR SYNC FOLDER — DO NOT DELETE
THƯ MỤC ĐỒNG BỘ PASSVISOR — KHÔNG ĐƯỢC XÓA
============================================================

[EN]
This folder stores your encrypted PassVisor password vault
sync files. If you delete this folder or any files inside it,
your synced vault data on OneDrive will be permanently lost.

Only delete this folder if you are no longer using PassVisor
OneDrive sync and have another safe backup of your vault.

[VI]
Thư mục này lưu các tệp đồng bộ kho mật khẩu đã mã hóa của
ứng dụng PassVisor. Nếu bạn xóa thư mục này hoặc các tệp bên
trong, dữ liệu đồng bộ trên OneDrive sẽ bị mất vĩnh viễn.

Chỉ xóa thư mục này khi bạn không còn dùng đồng bộ OneDrive
của PassVisor và đã có bản sao lưu an toàn khác.
";
const MAX_BLOB_BYTES: usize = 64 * 1024 * 1024;
const MAX_LIST_PAGES: usize = 200;
const MAX_LIST_RESPONSE_BYTES: usize = 8 * 1024 * 1024;
/// Microsoft Graph simple PUT `/content` limit is 4 MiB; use upload sessions above 3.5 MiB.
const SIMPLE_UPLOAD_MAX_BYTES: usize = 3_500_000;
/// Microsoft Graph upload session chunks must be multiples of 320 KiB (327,680 bytes).
const UPLOAD_SESSION_CHUNK_BYTES: usize = 10 * 320 * 1024;

#[derive(Deserialize)]
struct UploadSessionResponse {
    #[serde(rename = "uploadUrl")]
    upload_url: String,
}

#[derive(Deserialize)]
struct GraphChildrenResponse {
    #[serde(default)]
    value: Vec<GraphDriveItem>,
    #[serde(rename = "@odata.nextLink")]
    next_link: Option<String>,
}

#[derive(Deserialize)]
struct GraphDriveItem {
    name: String,
}

#[derive(Zeroize, ZeroizeOnDrop)]
struct OneDriveAuthState {
    access_token: String,
    refresh_token: String,
    #[zeroize(skip)]
    expires_at: i64,
    #[zeroize(skip)]
    client_id: String,
    #[zeroize(skip)]
    account_email: Option<String>,
}

// ============================================================================
// Provider Struct & Auth/HTTP Helpers
// ============================================================================

pub struct OneDriveProvider {
    auth: Mutex<OneDriveAuthState>,
    updated_config: Mutex<Option<SyncConfig>>,
    approot_base_url: String,
    token_url: String,
    agent: ureq::Agent,
}

impl OneDriveProvider {
    // ----------------------------------------------------------------------------
    // 1. from_config
    // - Builds a OneDriveProvider from a decrypted SyncConfig::OneDrive variant.
    //
    // Args:
    //   - config: SyncConfig expected to be SyncConfig::OneDrive.
    //
    // Return:
    //   - Result<Self, SyncError>: Configured OneDrive storage provider.
    // ----------------------------------------------------------------------------
    pub fn from_config(config: &SyncConfig) -> Result<Self, SyncError> {
        match config {
            SyncConfig::OneDrive {
                access_token,
                refresh_token,
                expires_at,
                client_id,
                account_email,
            } => Self::with_endpoints(
                access_token,
                refresh_token,
                *expires_at,
                client_id,
                account_email.clone(),
                ONEDRIVE_GRAPH_APPROOT_BASE,
                ONEDRIVE_TOKEN_URL,
            ),
            _ => Err(SyncError::InvalidConfig(
                "Expected OneDrive sync configuration".to_string(),
            )),
        }
    }

    // ----------------------------------------------------------------------------
    // 2. with_endpoints
    // - Constructs a OneDriveProvider with explicit Graph AppRoot and token endpoints.
    //
    // Args:
    //   - access_token: Current OAuth access token.
    //   - refresh_token: OAuth refresh token.
    //   - expires_at: Access token expiry Unix timestamp.
    //   - client_id: OneDrive OAuth Client ID.
    //   - account_email: Optional connected Microsoft account email.
    //   - approot_base_url: Graph API `special/approot` base URL.
    //   - token_url: Microsoft OAuth token endpoint URL.
    //
    // Return:
    //   - Result<Self, SyncError>: Initialized OneDriveProvider instance.
    // ----------------------------------------------------------------------------
    pub fn with_endpoints(
        access_token: &str,
        refresh_token: &str,
        expires_at: i64,
        client_id: &str,
        account_email: Option<String>,
        approot_base_url: &str,
        token_url: &str,
    ) -> Result<Self, SyncError> {
        if refresh_token.trim().is_empty() || client_id.trim().is_empty() {
            return Err(SyncError::InvalidConfig(
                "OneDrive credentials are incomplete".to_string(),
            ));
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(30))
            .build();

        Ok(Self {
            auth: Mutex::new(OneDriveAuthState {
                access_token: access_token.to_string(),
                refresh_token: refresh_token.to_string(),
                expires_at,
                client_id: client_id.to_string(),
                account_email,
            }),
            updated_config: Mutex::new(None),
            approot_base_url: approot_base_url.trim_end_matches('/').to_string(),
            token_url: token_url.to_string(),
            agent,
        })
    }

    // ----------------------------------------------------------------------------
    // 3. current_access_token
    // - Returns a valid Bearer token, silently refreshing and staging updated config if expired.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //   - force_refresh: Forces token renewal regardless of local expiry timestamp.
    //
    // Return:
    //   - Result<Zeroizing<String>, SyncError>: Valid access token in zeroized memory.
    // ----------------------------------------------------------------------------
    fn current_access_token(&self, force_refresh: bool) -> Result<Zeroizing<String>, SyncError> {
        let now = unix_now_secs();
        let (needs_refresh, token, refresh_tok, client_id, account_email) = {
            let guard = self
                .auth
                .lock()
                .map_err(|_| SyncError::Provider("OneDrive auth lock poisoned".to_string()))?;
            let expired = force_refresh || guard.access_token.is_empty() || guard.expires_at <= now + 60;
            (
                expired,
                Zeroizing::new(guard.access_token.clone()),
                Zeroizing::new(guard.refresh_token.clone()),
                guard.client_id.clone(),
                guard.account_email.clone(),
            )
        };

        if !needs_refresh {
            return Ok(token);
        }

        let (new_access, new_refresh_opt, new_expires_at) =
            refresh_onedrive_access_token_with_endpoint(
                &self.token_url,
                &client_id,
                refresh_tok.as_str(),
            )?;

        let final_refresh = new_refresh_opt.unwrap_or_else(|| refresh_tok.clone());

        {
            let mut guard = self
                .auth
                .lock()
                .map_err(|_| SyncError::Provider("OneDrive auth lock poisoned".to_string()))?;
            guard.access_token.zeroize();
            guard.refresh_token.zeroize();
            guard.access_token = new_access.to_string();
            guard.refresh_token = final_refresh.to_string();
            guard.expires_at = new_expires_at;
        }
        if let Ok(mut updated) = self.updated_config.lock() {
            *updated = Some(SyncConfig::OneDrive {
                access_token: new_access.to_string(),
                refresh_token: final_refresh.to_string(),
                expires_at: new_expires_at,
                client_id,
                account_email,
            });
        }

        Ok(new_access)
    }

    fn map_ureq_err(err: ureq::Error) -> SyncError {
        match err {
            ureq::Error::Status(401 | 403, _) => SyncError::AuthExpired(
                "OneDrive session expired or permission revoked. Please sign in again.".to_string(),
            ),
            ureq::Error::Status(429, resp) => {
                let retry_after = resp
                    .header("Retry-After")
                    .and_then(|v| v.trim().parse::<u64>().ok())
                    .map(|s| format!(" Retry after {}s.", s))
                    .unwrap_or_default();
                SyncError::RateLimited(format!(
                    "OneDrive API rate limit exceeded (HTTP 429).{}",
                    retry_after
                ))
            }
            ureq::Error::Status(code, resp) => SyncError::Provider(format!(
                "OneDrive Graph API returned HTTP {} {}",
                code,
                resp.status_text()
            )),
            ureq::Error::Transport(t) => SyncError::Network(format!("OneDrive network error: {}", t)),
        }
    }

    fn with_bearer_retry<T, F>(&self, mut op: F) -> Result<T, SyncError>
    where
        F: FnMut(&str) -> Result<T, Box<ureq::Error>>,
    {
        let token = self.current_access_token(false)?;
        match op(token.as_str()) {
            Ok(v) => Ok(v),
            Err(err) if matches!(*err, ureq::Error::Status(401, _)) => {
                let refreshed = self.current_access_token(true)?;
                op(refreshed.as_str()).map_err(|e| Self::map_ureq_err(*e))
            }
            Err(e) => Err(Self::map_ureq_err(*e)),
        }
    }

    fn url_origin(url: &str) -> Option<&str> {
        let scheme_end = url.find("://")?;
        let after_scheme = &url[scheme_end + 3..];
        let auth_end = after_scheme
            .find(['/', '?', '#'])
            .unwrap_or(after_scheme.len());
        if auth_end == 0 {
            return None;
        }
        Some(&url[..scheme_end + 3 + auth_end])
    }

    fn is_allowed_next_link(&self, next_link: &str) -> bool {
        if next_link.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return false;
        }
        let Some(base_origin) = Self::url_origin(&self.approot_base_url) else {
            return false;
        };
        let Some(next_origin) = Self::url_origin(next_link) else {
            return false;
        };
        next_origin.eq_ignore_ascii_case(base_origin)
    }

    fn is_allowed_upload_session_url(&self, upload_url: &str) -> bool {
        if upload_url.chars().any(|c| c.is_control() || c.is_whitespace()) {
            return false;
        }
        if upload_url.starts_with("https://") {
            return true;
        }
        self.is_allowed_next_link(upload_url)
    }

    fn encode_rel_path(rel_path: &str) -> Result<String, SyncError> {
        if rel_path.contains('\\') || rel_path.contains('\0') {
            return Err(SyncError::InvalidFormat(
                "Invalid OneDrive relative path".to_string(),
            ));
        }
        let mut encoded_segments = Vec::new();
        for seg in rel_path.trim_matches('/').split('/') {
            if seg.is_empty() {
                continue;
            }
            if seg == "." || seg == ".." {
                return Err(SyncError::InvalidFormat(
                    "Path traversal segment not allowed in OneDrive path".to_string(),
                ));
            }
            encoded_segments.push(url_encode(seg));
        }
        Ok(encoded_segments.join("/"))
    }

    fn content_url(&self, rel_path: &str) -> Result<String, SyncError> {
        Ok(format!(
            "{}:/{}:/content",
            self.approot_base_url,
            Self::encode_rel_path(rel_path)?
        ))
    }

    fn item_url(&self, rel_path: &str) -> Result<String, SyncError> {
        Ok(format!(
            "{}:/{}",
            self.approot_base_url,
            Self::encode_rel_path(rel_path)?
        ))
    }

    fn children_url(&self, rel_dir: &str) -> Result<String, SyncError> {
        let encoded = Self::encode_rel_path(rel_dir)?;
        if encoded.is_empty() {
            Ok(format!("{}/children?$select=name&$top=200", self.approot_base_url))
        } else {
            Ok(format!("{}:/{}:/children?$select=name&$top=200", self.approot_base_url, encoded))
        }
    }

    fn upload_blob_immutable_with_limits(
        &self,
        remote_path: &str,
        bytes: &[u8],
        simple_limit: usize,
        chunk_size: usize,
    ) -> Result<(), SyncError> {
        let encoded = Self::encode_rel_path(remote_path)?;
        if bytes.len() <= simple_limit {
            let url = format!(
                "{}:/{}:/content?@microsoft.graph.conflictBehavior=fail",
                self.approot_base_url, encoded
            );
            self.with_bearer_retry(|tok| {
                let auth = Zeroizing::new(format!("Bearer {}", tok));
                self.agent
                    .put(&url)
                    .set("Authorization", auth.as_str())
                    .set("Content-Type", "application/octet-stream")
                    .send_bytes(bytes)
                    .map_err(Box::new)
            })?;
            return Ok(());
        }

        // Resumable upload session for blobs exceeding Graph's 4 MiB simple PUT limit
        let session_url = format!("{}:/{}:/createUploadSession", self.approot_base_url, encoded);
        let session_body = r#"{"item":{"@microsoft.graph.conflictBehavior":"fail"}}"#;
        let resp = self.with_bearer_retry(|tok| {
            let auth = Zeroizing::new(format!("Bearer {}", tok));
            self.agent
                .post(&session_url)
                .set("Authorization", auth.as_str())
                .set("Content-Type", "application/json")
                .send_string(session_body)
                .map_err(Box::new)
        })?;
        let raw_session = crate::util::read_reader_bounded(resp.into_reader(), 64 * 1024)
            .map_err(|e| SyncError::Network(format!("Failed reading OneDrive upload session: {}", e)))?;
        let parsed: UploadSessionResponse = serde_json::from_slice(&raw_session)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid upload session JSON: {}", e)))?;
        if !self.is_allowed_upload_session_url(&parsed.upload_url) {
            return Err(SyncError::InvalidFormat(
                "OneDrive upload session URL is invalid".to_string(),
            ));
        }

        let total = bytes.len();
        let step = chunk_size.max(1);
        let mut offset = 0usize;
        while offset < total {
            let end = (offset + step).min(total);
            let chunk = &bytes[offset..end];
            let content_range = format!("bytes {}-{}/{}", offset, end - 1, total);
            // Do NOT send Authorization header to pre-authenticated Graph uploadUrl
            self.agent
                .put(&parsed.upload_url)
                .set("Content-Range", &content_range)
                .set("Content-Type", "application/octet-stream")
                .send_bytes(chunk)
                .map_err(Self::map_ureq_err)?;
            offset = end;
        }
        Ok(())
    }

    fn get_bytes_optional(&self, rel_path: &str) -> Result<Option<Zeroizing<Vec<u8>>>, SyncError> {
        let url = self.content_url(rel_path)?;
        let res = self.with_bearer_retry(|tok| {
            let auth = Zeroizing::new(format!("Bearer {}", tok));
            match self.agent.get(&url).set("Authorization", auth.as_str()).call() {
                Ok(resp) => Ok(Some(resp)),
                Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
                Err(e) => Err(Box::new(e)),
            }
        })?;

        let Some(resp) = res else {
            return Ok(None);
        };
        let mut buf = Vec::new();
        resp.into_reader()
            .take((MAX_BLOB_BYTES + 1) as u64)
            .read_to_end(&mut buf)
            .map_err(|e| SyncError::Network(format!("Failed reading OneDrive blob: {}", e)))?;
        if buf.len() > MAX_BLOB_BYTES {
            return Err(SyncError::InvalidFormat(
                "Remote OneDrive blob exceeds maximum size".to_string(),
            ));
        }
        Ok(Some(Zeroizing::new(buf)))
    }

    fn list_folder_names(&self, rel_dir: &str) -> Result<Vec<String>, SyncError> {
        let mut names = Vec::new();
        let mut next_url = Some(self.children_url(rel_dir)?);
        let mut pages = 0usize;

        while let Some(url) = next_url.take() {
            pages += 1;
            if pages > MAX_LIST_PAGES {
                return Err(SyncError::InvalidFormat(
                    "OneDrive folder listing exceeded pagination limit".to_string(),
                ));
            }
            let resp_opt = self.with_bearer_retry(|tok| {
                let auth = Zeroizing::new(format!("Bearer {}", tok));
                match self.agent.get(&url).set("Authorization", auth.as_str()).call() {
                    Ok(resp) => Ok(Some(resp)),
                    Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
                    Err(e) => Err(Box::new(e)),
                }
            })?;

            let Some(resp) = resp_opt else {
                break;
            };
            let raw = crate::util::read_reader_bounded(resp.into_reader(), MAX_LIST_RESPONSE_BYTES)
                .map_err(|e| SyncError::Network(format!("Failed reading OneDrive listing: {}", e)))?;
            let parsed: GraphChildrenResponse = serde_json::from_slice(&raw)
                .map_err(|e| SyncError::InvalidFormat(format!("Invalid OneDrive JSON: {}", e)))?;
            for item in parsed.value {
                if !item.name.is_empty() {
                    names.push(item.name);
                }
            }
            if let Some(link) = parsed.next_link {
                if !self.is_allowed_next_link(&link) {
                    return Err(SyncError::InvalidFormat(
                        "OneDrive @odata.nextLink points outside allowed Graph origin".to_string(),
                    ));
                }
                next_url = Some(link);
            }
        }

        Ok(names)
    }
    fn write_warning_readme_best_effort(&self) {
        let Ok(url) = self.content_url(ONEDRIVE_WARNING_README_NAME) else {
            return;
        };
        let _ = self.with_bearer_retry(|tok| {
            let auth = Zeroizing::new(format!("Bearer {}", tok));
            self.agent
                .put(&url)
                .set("Authorization", auth.as_str())
                .set("Content-Type", "text/plain; charset=utf-8")
                .send_bytes(ONEDRIVE_WARNING_README_BODY.as_bytes())
                .map_err(Box::new)
        });
    }
}

// ============================================================================
// SyncStorageProvider Implementation
// ============================================================================

impl SyncStorageProvider for OneDriveProvider {
    // ----------------------------------------------------------------------------
    // 4. check_connection
    // - Verifies OneDrive App Folder access by querying `special/approot` metadata.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //
    // Return:
    //   - Result<(), SyncError>: Ok if credentials and Graph API access succeed.
    // ----------------------------------------------------------------------------
    fn check_connection(&self) -> Result<(), SyncError> {
        let url = format!("{}?$select=id,name", self.approot_base_url);
        let _ = self.with_bearer_retry(|tok| {
            let auth = Zeroizing::new(format!("Bearer {}", tok));
            self.agent
                .get(&url)
                .set("Authorization", auth.as_str())
                .call()
                .map_err(Box::new)
        })?;
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 5. read_manifest
    // - Downloads and parses `manifest.json` from OneDrive App Folder if present.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //
    // Return:
    //   - Result<Option<RemoteVaultManifest>, SyncError>: Parsed manifest or None if absent.
    // ----------------------------------------------------------------------------
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
        let Some(bytes) = self.get_bytes_optional("manifest.json")? else {
            return Ok(None);
        };
        let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid OneDrive manifest JSON: {}", e)))?;
        Ok(Some(manifest))
    }

    // ----------------------------------------------------------------------------
    // 6. write_manifest
    // - Uploads `manifest.json` and writes a best-effort warning README to App Folder.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //   - manifest: RemoteVaultManifest to serialize and upload.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful upload.
    // ----------------------------------------------------------------------------
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
        let bytes = serde_json::to_vec_pretty(manifest)
            .map_err(|e| SyncError::InvalidFormat(e.to_string()))?;
        let url = self.content_url("manifest.json")?;
        self.with_bearer_retry(|tok| {
            let auth = Zeroizing::new(format!("Bearer {}", tok));
            self.agent
                .put(&url)
                .set("Authorization", auth.as_str())
                .set("Content-Type", "application/json")
                .send_bytes(&bytes)
                .map_err(Box::new)
        })?;
        self.write_warning_readme_best_effort();
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 7. list_deltas
    // - Lists all `.pvdelta` files under the OneDrive `deltas/` subfolder.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //
    // Return:
    //   - Result<Vec<RemoteDeltaMeta>, SyncError>: Sorted list of remote delta descriptors.
    // ----------------------------------------------------------------------------
    fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
        let names = self.list_folder_names("deltas")?;
        let mut out = Vec::new();
        for name in names {
            if name.ends_with(".pvdelta") {
                out.push(RemoteDeltaMeta {
                    name: name.clone(),
                    path: format!("deltas/{}", name),
                });
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 8. list_checkpoints
    // - Lists all `.pvsync` files under the OneDrive `checkpoints/` subfolder.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //
    // Return:
    //   - Result<Vec<String>, SyncError>: Sorted list of checkpoint paths.
    // ----------------------------------------------------------------------------
    fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
        let names = self.list_folder_names("checkpoints")?;
        let mut out: Vec<String> = names
            .into_iter()
            .filter(|n| n.ends_with(".pvsync"))
            .map(|n| format!("checkpoints/{}", n))
            .collect();
        out.sort();
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 9. download_blob
    // - Downloads a OneDrive App Folder blob into a zeroized byte buffer.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //   - remote_path: Relative path inside App Folder.
    //
    // Return:
    //   - Result<Zeroizing<Vec<u8>>, SyncError>: Raw blob bytes in zeroized memory.
    // ----------------------------------------------------------------------------
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        self.get_bytes_optional(remote_path)?
            .ok_or(SyncError::RemoteNotFound)
    }

    // ----------------------------------------------------------------------------
    // 10. upload_blob_immutable
    // - Uploads an immutable sync blob to OneDrive App Folder via HTTP PUT.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //   - remote_path: Relative destination path inside App Folder.
    //   - bytes: Encrypted blob payload bytes.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful upload.
    // ----------------------------------------------------------------------------
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
        self.upload_blob_immutable_with_limits(
            remote_path,
            bytes,
            SIMPLE_UPLOAD_MAX_BYTES,
            UPLOAD_SESSION_CHUNK_BYTES,
        )
    }

    // ----------------------------------------------------------------------------
    // 11. delete_old_blobs
    // - Best-effort deletion of superseded blobs from OneDrive App Folder.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //   - paths: Slice of relative blob paths to delete.
    //
    // Return:
    //   - Result<(), SyncError>: Ok after processing all paths.
    // ----------------------------------------------------------------------------
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
        for p in paths {
            let Ok(url) = self.item_url(p) else {
                continue;
            };
            let _ = self.with_bearer_retry(|tok| {
                let auth = Zeroizing::new(format!("Bearer {}", tok));
                match self.agent.delete(&url).set("Authorization", auth.as_str()).call() {
                    Ok(r) => Ok(Some(r)),
                    Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
                    Err(e) => Err(Box::new(e)),
                }
            });
        }
        Ok(())
    }

    fn delete_all_remote_data(&self) -> Result<(), SyncError> {
        let mut paths = Vec::new();
        for delta in self.list_deltas()? {
            paths.push(delta.path);
        }
        paths.extend(self.list_checkpoints()?);
        paths.push(ONEDRIVE_WARNING_README_NAME.to_string());
        paths.push("manifest.json".to_string());

        for p in &paths {
            let url = self.item_url(p)?;
            self.with_bearer_retry(|tok| {
                let auth = Zeroizing::new(format!("Bearer {}", tok));
                match self.agent.delete(&url).set("Authorization", auth.as_str()).call() {
                    Ok(r) => Ok(Some(r)),
                    Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
                    Err(e) => Err(Box::new(e)),
                }
            })?;
        }

        // Best-effort cleanup of empty sync subfolders
        for dir in ["deltas", "checkpoints"] {
            if let Ok(url) = self.item_url(dir) {
                let _ = self.with_bearer_retry(|tok| {
                    let auth = Zeroizing::new(format!("Bearer {}", tok));
                    match self.agent.delete(&url).set("Authorization", auth.as_str()).call() {
                        Ok(r) => Ok(Some(r)),
                        Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
                        Err(e) => Err(Box::new(e)),
                    }
                });
            }
        }
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 12. take_updated_config
    // - Returns and clears any refreshed OAuth token config for SQLite persistence.
    //
    // Args:
    //   - self: Reference to the OneDriveProvider.
    //
    // Return:
    //   - Option<SyncConfig>: Updated SyncConfig::OneDrive if tokens were refreshed.
    // ----------------------------------------------------------------------------
    fn take_updated_config(&self) -> Option<SyncConfig> {
        self.updated_config.lock().ok().and_then(|mut g| g.take())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};
    use std::thread;

    #[test]
    fn test_onedrive_rejects_path_traversal_segments_and_foreign_next_link() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base_url = format!("http://{}/approot", addr);

        let handle = thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut reader = BufReader::new(&stream);
                let mut line = String::new();
                let _ = reader.read_line(&mut line);
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
                        break;
                    }
                }
                let body = r#"{"value":[{"name":"a.pvdelta"}],"@odata.nextLink":"https://evil.example.test/steal-token"}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(resp.as_bytes());
                let _ = stream.flush();
            }
        });

        let provider = OneDriveProvider::with_endpoints(
            "DUMMY_ACCESS_TOKEN",
            "DUMMY_REFRESH_TOKEN",
            unix_now_secs() + 3600,
            "dummy-client-id",
            Some("alice@example.test".to_string()),
            &base_url,
            &format!("http://{}/token", addr),
        )
        .unwrap();

        // SYNC-06: path traversal rejected before any network call
        assert!(matches!(
            provider.download_blob("../manifest.json"),
            Err(SyncError::InvalidFormat(_))
        ));
        assert!(matches!(
            provider.upload_blob_immutable("deltas/../../evil.pvdelta", b"x"),
            Err(SyncError::InvalidFormat(_))
        ));

        // SYNC-02: foreign @odata.nextLink rejected immediately
        let list_res = provider.list_deltas();
        assert!(matches!(list_res, Err(SyncError::InvalidFormat(_))));
        let _ = handle.join();
    }

    #[test]
    fn test_onedrive_immutable_upload_conflict_behavior_and_chunked_session() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let base_url = format!("http://{}/approot", addr);
        let session_upload_url = format!("http://{}/upload-session/abc", addr);

        let small_request_path: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
        let reassembled: Arc<Mutex<Vec<u8>>> = Arc::new(Mutex::new(Vec::new()));
        let auth_leaked_to_session: Arc<Mutex<bool>> = Arc::new(Mutex::new(false));

        let small_path_srv = Arc::clone(&small_request_path);
        let reassembled_srv = Arc::clone(&reassembled);
        let auth_leak_srv = Arc::clone(&auth_leaked_to_session);
        let upload_url_srv = session_upload_url.clone();

        let handle = thread::spawn(move || {
            for _ in 0..5 {
                let Ok((mut stream, _)) = listener.accept() else { break };
                let mut reader = BufReader::new(&stream);
                let mut first = String::new();
                if reader.read_line(&mut first).unwrap_or(0) == 0 {
                    continue;
                }
                let mut content_len = 0usize;
                let mut has_auth = false;
                loop {
                    let mut h = String::new();
                    if reader.read_line(&mut h).unwrap_or(0) == 0 || h == "\r\n" || h == "\n" {
                        break;
                    }
                    if let Some((k, v)) = h.split_once(':') {
                        if k.trim().eq_ignore_ascii_case("content-length") {
                            content_len = v.trim().parse::<usize>().unwrap_or(0);
                        } else if k.trim().eq_ignore_ascii_case("authorization") {
                            has_auth = true;
                        }
                    }
                }
                let mut body = vec![0u8; content_len];
                if content_len > 0 {
                    let _ = reader.read_exact(&mut body);
                }
                let mut parts = first.split_whitespace();
                let method = parts.next().unwrap_or("");
                let path = parts.next().unwrap_or("");

                if method == "PUT" && path.contains(":/content") {
                    *small_path_srv.lock().unwrap() = Some(path.to_string());
                    let _ = stream.write_all(
                        b"HTTP/1.1 201 Created\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                } else if method == "POST" && path.ends_with(":/createUploadSession") {
                    let json = serde_json::json!({ "uploadUrl": upload_url_srv }).to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        json.len(),
                        json
                    );
                    let _ = stream.write_all(resp.as_bytes());
                } else if method == "PUT" && path == "/upload-session/abc" {
                    if has_auth {
                        *auth_leak_srv.lock().unwrap() = true;
                    }
                    reassembled_srv.lock().unwrap().extend_from_slice(&body);
                    let _ = stream.write_all(
                        b"HTTP/1.1 202 Accepted\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                    );
                } else {
                    break;
                }
                let _ = stream.flush();
            }
        });

        let provider = OneDriveProvider::with_endpoints(
            "DUMMY_ACCESS_TOKEN",
            "DUMMY_REFRESH_TOKEN",
            unix_now_secs() + 3600,
            "dummy-client-id",
            Some("alice@example.test".to_string()),
            &base_url,
            &format!("http://{}/token", addr),
        )
        .unwrap();

        // 1) Small blob uses simple PUT with conflictBehavior=fail
        provider
            .upload_blob_immutable_with_limits("deltas/small.pvdelta", b"hello-small", 64, 64)
            .unwrap();
        let small_path = small_request_path.lock().unwrap().clone().unwrap();
        assert!(small_path.contains("@microsoft.graph.conflictBehavior=fail"));

        // 2) Large blob (> simple_limit) uses createUploadSession + 3 chunked PUTs without Bearer leak
        let payload: Vec<u8> = (0..150u8).collect();
        provider
            .upload_blob_immutable_with_limits("checkpoints/big.pvsync", &payload, 64, 64)
            .unwrap();
        let _ = handle.join();

        assert_eq!(*reassembled.lock().unwrap(), payload);
        assert!(!*auth_leaked_to_session.lock().unwrap());
    }
}
