// ============================================================================
// File: webdav.rs
// Description: Self-hosted WebDAV BYOS storage provider (Nextcloud, OwnCloud,
//              Synology NAS, Caddy WebDAV) over Rust `ureq` TLS with HTTP Basic
//              auth in zeroized buffers and lightweight XML href parsing.
// ============================================================================

use std::collections::HashSet;
use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;

use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use super::super::encoding::{base64_encode, url_decode};
use super::super::wire::{RemoteDeltaMeta, RemoteVaultManifest};
use super::super::{SyncError, SyncStorageProvider};

// ============================================================================
// Constants & Provider Struct
// ============================================================================

const WEBDAV_TIMEOUT_SECS: u64 = 30;
const MAX_BLOB_BYTES: usize = 64 * 1024 * 1024;
const MAX_PROPFIND_BYTES: usize = 8 * 1024 * 1024;

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct WebDavProvider {
    #[zeroize(skip)]
    base_url: String,
    #[zeroize(skip)]
    vault_id: Option<String>,
    auth_header: String,
    #[zeroize(skip)]
    agent: ureq::Agent,
    #[zeroize(skip)]
    prefix_cache: Mutex<Option<String>>,
}

impl WebDavProvider {
    // ----------------------------------------------------------------------------
    // 1. new
    // - Constructs a WebDavProvider with HTTP Basic authentication in zeroized memory.
    //
    // Args:
    //   - url: Base WebDAV collection URL (https:// or http://).
    //   - username: WebDAV account username.
    //   - password: WebDAV password in zeroized memory.
    //   - vault_id: Optional vault ID (None enables remote discovery mode).
    //
    // Return:
    //   - Result<Self, SyncError>: Validated WebDavProvider instance.
    // ----------------------------------------------------------------------------
    pub fn new(
        url: &str,
        username: &str,
        password: Zeroizing<String>,
        vault_id: Option<String>,
    ) -> Result<Self, SyncError> {
        let trimmed = url.trim().trim_end_matches('/').to_string();
        crate::util::validate_sync_url(&trimmed, "WebDAV").map_err(SyncError::InvalidConfig)?;
        if let Some(ref vid) = vault_id {
            if !crate::util::is_safe_vault_id(vid) {
                return Err(SyncError::InvalidConfig(
                    "Invalid WebDAV vault identifier".to_string(),
                ));
            }
        }

        let creds = Zeroizing::new(format!("{}:{}", username.trim(), password.as_str()));
        let encoded = Zeroizing::new(base64_encode(creds.as_bytes()));
        let auth_header = format!("Basic {}", encoded.as_str());

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(WEBDAV_TIMEOUT_SECS))
            .build();

        Ok(Self {
            base_url: trimmed,
            vault_id,
            auth_header,
            agent,
            prefix_cache: Mutex::new(None),
        })
    }

    fn join_url(&self, rel: &str) -> String {
        let clean = rel.trim_start_matches('/');
        if clean.is_empty() {
            self.base_url.clone()
        } else {
            format!("{}/{}", self.base_url, clean)
        }
    }

    fn map_ureq_err(err: ureq::Error) -> SyncError {
        match err {
            ureq::Error::Status(401 | 403, resp) => SyncError::AuthExpired(format!(
                "WebDAV authentication rejected (HTTP {})",
                resp.status()
            )),
            ureq::Error::Status(code, resp) => SyncError::Provider(format!(
                "WebDAV server returned HTTP {} {}",
                code,
                resp.status_text()
            )),
            ureq::Error::Transport(t) => SyncError::Network(format!("WebDAV network error: {}", t)),
        }
    }

    fn get_bytes_optional(&self, url: &str) -> Result<Option<Zeroizing<Vec<u8>>>, SyncError> {
        match self
            .agent
            .get(url)
            .set("Authorization", &self.auth_header)
            .call()
        {
            Ok(resp) => {
                let mut buf = Vec::new();
                resp.into_reader()
                    .take((MAX_BLOB_BYTES + 1) as u64)
                    .read_to_end(&mut buf)
                    .map_err(|e| SyncError::Network(format!("Failed reading WebDAV response: {}", e)))?;
                if buf.len() > MAX_BLOB_BYTES {
                    return Err(SyncError::InvalidFormat(
                        "Remote WebDAV blob exceeds maximum size".to_string(),
                    ));
                }
                Ok(Some(Zeroizing::new(buf)))
            }
            Err(ureq::Error::Status(404 | 410, _)) => Ok(None),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    fn put_bytes(&self, url: &str, bytes: &[u8], content_type: &str) -> Result<(), SyncError> {
        self.agent
            .put(url)
            .set("Authorization", &self.auth_header)
            .set("Content-Type", content_type)
            .send_bytes(bytes)
            .map_err(Self::map_ureq_err)?;
        Ok(())
    }

    fn delete_url(&self, url: &str) -> Result<(), SyncError> {
        match self
            .agent
            .delete(url)
            .set("Authorization", &self.auth_header)
            .call()
        {
            Ok(_) => Ok(()),
            Err(ureq::Error::Status(404 | 410, _)) => Ok(()),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    fn mkcol(&self, url: &str) -> Result<(), SyncError> {
        match self
            .agent
            .request("MKCOL", url)
            .set("Authorization", &self.auth_header)
            .call()
        {
            Ok(_) => Ok(()),
            // 405 Method Not Allowed / 301 / 409 when collection already exists on WebDAV servers
            Err(ureq::Error::Status(405 | 301, _)) => Ok(()),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    fn ensure_collection_path(&self, rel_dir: &str) -> Result<(), SyncError> {
        let mut current = self.base_url.clone();
        for seg in rel_dir.split('/').filter(|s| !s.is_empty()) {
            current = format!("{}/{}", current, seg);
            self.mkcol(&current)?;
        }
        Ok(())
    }

    fn propfind_depth1(&self, url: &str) -> Result<Vec<String>, SyncError> {
        let body = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>"#;
        match self
            .agent
            .request("PROPFIND", url)
            .set("Authorization", &self.auth_header)
            .set("Depth", "1")
            .set("Content-Type", "application/xml; charset=utf-8")
            .send_string(body)
        {
            Ok(resp) => {
                let xml_bytes = crate::util::read_reader_bounded(
                    resp.into_reader(),
                    MAX_PROPFIND_BYTES,
                )
                .map_err(|e| {
                    SyncError::Network(format!("Failed reading PROPFIND response: {}", e))
                })?;
                let xml = String::from_utf8_lossy(&xml_bytes);
                Ok(parse_propfind_hrefs(&xml))
            }
            Err(ureq::Error::Status(404 | 410, _)) => Ok(Vec::new()),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    // ----------------------------------------------------------------------------
    // 2. resolve_vault_rel_prefix
    // - Resolves and caches the vault's relative WebDAV prefix or discovers the newest vault.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //
    // Return:
    //   - Result<String, SyncError>: Relative collection prefix (empty if manifest is at root).
    // ----------------------------------------------------------------------------
    fn resolve_vault_rel_prefix(&self) -> Result<String, SyncError> {
        if let Ok(cache) = self.prefix_cache.lock() {
            if let Some(ref prefix) = *cache {
                return Ok(prefix.clone());
            }
        }

        let resolved = if self
            .get_bytes_optional(&self.join_url("manifest.json"))?
            .is_some()
        {
            String::new()
        } else if let Some(ref vid) = self.vault_id {
            format!("PassVisorSync/{}", vid)
        } else {
            // Discovery mode (Device B): scan PassVisorSync/<vault_id>/manifest.json
            let hrefs = self.propfind_depth1(&self.join_url("PassVisorSync"))?;
            let mut best: Option<(i64, String)> = None;
            for href in hrefs {
                let trimmed = href.trim_end_matches('/');
                let Some(seg) = trimmed.rsplit('/').next() else {
                    continue;
                };
                if seg.is_empty()
                    || seg.eq_ignore_ascii_case("PassVisorSync")
                    || !crate::util::is_safe_vault_id(seg)
                {
                    continue;
                }
                let prefix = format!("PassVisorSync/{}", seg);
                if let Some(bytes) =
                    self.get_bytes_optional(&self.join_url(&format!("{}/manifest.json", prefix)))?
                {
                    if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&bytes) {
                        if best.as_ref().map(|b| m.updated_at > b.0).unwrap_or(true) {
                            best = Some((m.updated_at, prefix));
                        }
                    }
                }
            }
            best.map(|(_, p)| p).ok_or(SyncError::RemoteNotFound)?
        };

        if let Ok(mut cache) = self.prefix_cache.lock() {
            *cache = Some(resolved.clone());
        }
        Ok(resolved)
    }

    fn manifest_url_for_prefix(&self, prefix: &str) -> String {
        if prefix.is_empty() {
            self.join_url("manifest.json")
        } else {
            self.join_url(&format!("{}/manifest.json", prefix))
        }
    }

    fn blob_url_for_prefix(&self, prefix: &str, remote_path: &str) -> String {
        let clean = remote_path.trim_start_matches('/');
        if prefix.is_empty() {
            self.join_url(clean)
        } else {
            self.join_url(&format!("{}/{}", prefix, clean))
        }
    }
}

// ============================================================================
// WebDAV XML Parsing Helper
// ============================================================================

// ----------------------------------------------------------------------------
// 3. parse_propfind_hrefs
// - Extracts URL-decoded `<href>` values from WebDAV PROPFIND XML regardless of namespace prefix.
//
// Args:
//   - xml: Raw WebDAV 207 Multi-Status XML response string.
//
// Return:
//   - Vec<String>: Decoded href paths found in the response.
// ----------------------------------------------------------------------------
pub fn parse_propfind_hrefs(xml: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = xml.to_ascii_lowercase();
    let mut cursor = 0usize;

    while let Some(rel_start) = lower[cursor..].find("href") {
        let tag_search_pos = cursor + rel_start;
        // Confirm it's an opening tag `<href` or `<ns:href`
        let open_bracket = xml[..tag_search_pos].rfind('<');
        let Some(lt_idx) = open_bracket else {
            cursor = tag_search_pos + 4;
            continue;
        };
        let tag_prefix = xml[lt_idx + 1..tag_search_pos].trim();
        let valid_open = tag_prefix.is_empty() || tag_prefix.ends_with(':');
        if !valid_open || xml[lt_idx + 1..].starts_with('/') {
            cursor = tag_search_pos + 4;
            continue;
        }
        let Some(gt_rel) = xml[tag_search_pos..].find('>') else {
            break;
        };
        let content_start = tag_search_pos + gt_rel + 1;
        // Find matching closing tag `</...href>`
        let mut end_search = content_start;
        let mut found_end = None;
        while let Some(close_rel) = lower[end_search..].find("</") {
            let close_pos = end_search + close_rel;
            if let Some(close_gt_rel) = xml[close_pos..].find('>') {
                let tag_inner = lower[close_pos + 2..close_pos + close_gt_rel].trim();
                if tag_inner == "href" || tag_inner.ends_with(":href") {
                    found_end = Some((close_pos, close_pos + close_gt_rel + 1));
                    break;
                }
                end_search = close_pos + close_gt_rel + 1;
            } else {
                break;
            }
        }
        if let Some((val_end, next_cursor)) = found_end {
            let raw_href = xml[content_start..val_end].trim();
            if !raw_href.is_empty() {
                let decoded = url_decode(raw_href).unwrap_or_else(|_| raw_href.to_string());
                out.push(decoded);
            }
            cursor = next_cursor;
        } else {
            break;
        }
    }

    out
}

// ============================================================================
// SyncStorageProvider Implementation
// ============================================================================

impl SyncStorageProvider for WebDavProvider {
    // ----------------------------------------------------------------------------
    // 4. check_connection
    // - Verifies WebDAV reachability and credentials via Depth:0 PROPFIND (with HEAD fallback).
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //
    // Return:
    //   - Result<(), SyncError>: Ok if server accepts authenticated probe.
    // ----------------------------------------------------------------------------
    fn check_connection(&self) -> Result<(), SyncError> {
        let body = r#"<?xml version="1.0" encoding="utf-8"?><d:propfind xmlns:d="DAV:"><d:prop><d:resourcetype/></d:prop></d:propfind>"#;
        let res = self
            .agent
            .request("PROPFIND", &self.base_url)
            .set("Authorization", &self.auth_header)
            .set("Depth", "0")
            .set("Content-Type", "application/xml; charset=utf-8")
            .send_string(body);
        match res {
            Ok(_) => Ok(()),
            // Some minimal WebDAV servers return 405 on PROPFIND root; try GET/HEAD
            Err(ureq::Error::Status(405 | 501, _)) => match self
                .agent
                .head(&self.base_url)
                .set("Authorization", &self.auth_header)
                .call()
            {
                Ok(_) | Err(ureq::Error::Status(404, _)) => Ok(()),
                Err(e) => Err(Self::map_ureq_err(e)),
            },
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    // ----------------------------------------------------------------------------
    // 5. read_manifest
    // - Downloads and parses `manifest.json` from root, active vault dir, or foreign vault dir.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //
    // Return:
    //   - Result<Option<RemoteVaultManifest>, SyncError>: Parsed manifest or None if empty.
    // ----------------------------------------------------------------------------
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
        if let Some(bytes) = self.get_bytes_optional(&self.join_url("manifest.json"))? {
            let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
                .map_err(|e| SyncError::InvalidFormat(format!("Invalid remote manifest: {}", e)))?;
            return Ok(Some(manifest));
        }

        if let Some(ref vid) = self.vault_id {
            let expected_url = self.join_url(&format!("PassVisorSync/{}/manifest.json", vid));
            if let Some(bytes) = self.get_bytes_optional(&expected_url)? {
                let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes).map_err(|e| {
                    SyncError::InvalidFormat(format!("Invalid remote manifest: {}", e))
                })?;
                return Ok(Some(manifest));
            }

            // Check if a different vault already occupies PassVisorSync/
            let hrefs = self.propfind_depth1(&self.join_url("PassVisorSync"))?;
            for href in hrefs {
                let seg = href.trim_end_matches('/').rsplit('/').next().unwrap_or("");
                if seg.is_empty()
                    || seg == vid
                    || seg.eq_ignore_ascii_case("PassVisorSync")
                    || !crate::util::is_safe_vault_id(seg)
                {
                    continue;
                }
                let url = self.join_url(&format!("PassVisorSync/{}/manifest.json", seg));
                if let Some(bytes) = self.get_bytes_optional(&url)? {
                    if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&bytes) {
                        return Ok(Some(m));
                    }
                }
            }
            return Ok(None);
        }

        match self.resolve_vault_rel_prefix() {
            Ok(prefix) => {
                let Some(bytes) = self.get_bytes_optional(&self.manifest_url_for_prefix(&prefix))? else {
                    return Ok(None);
                };
                let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes).map_err(|e| {
                    SyncError::InvalidFormat(format!("Invalid remote manifest: {}", e))
                })?;
                Ok(Some(manifest))
            }
            Err(SyncError::RemoteNotFound) => Ok(None),
            Err(e) => Err(e),
        }
    }

    // ----------------------------------------------------------------------------
    // 6. write_manifest
    // - Ensures target collections exist and uploads `manifest.json` via HTTP PUT.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //   - manifest: RemoteVaultManifest to serialize and upload.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful PUT.
    // ----------------------------------------------------------------------------
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
        let prefix = if self
            .get_bytes_optional(&self.join_url("manifest.json"))?
            .is_some()
        {
            String::new()
        } else {
            let p = format!("PassVisorSync/{}", manifest.vault_id);
            self.ensure_collection_path(&p)?;
            p
        };
        let bytes = serde_json::to_vec_pretty(manifest)
            .map_err(|e| SyncError::Provider(format!("Failed to serialize manifest: {}", e)))?;
        self.put_bytes(&self.manifest_url_for_prefix(&prefix), &bytes, "application/json")?;
        if let Ok(mut cache) = self.prefix_cache.lock() {
            *cache = Some(prefix);
        }
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 7. list_deltas
    // - Lists all `.pvdelta` files inside the vault's `deltas/` WebDAV collection.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //
    // Return:
    //   - Result<Vec<RemoteDeltaMeta>, SyncError>: Sorted list of remote delta descriptors.
    // ----------------------------------------------------------------------------
    fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
        let prefix = match self.resolve_vault_rel_prefix() {
            Ok(p) => p,
            Err(SyncError::RemoteNotFound) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let url = self.blob_url_for_prefix(&prefix, "deltas");
        let hrefs = self.propfind_depth1(&url)?;
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for href in hrefs {
            let name = href.trim_end_matches('/').rsplit('/').next().unwrap_or("");
            if name.ends_with(".pvdelta") && seen.insert(name.to_string()) {
                out.push(RemoteDeltaMeta {
                    path: format!("deltas/{}", name),
                    name: name.to_string(),
                });
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 8. list_checkpoints
    // - Lists all `.pvsync` files inside the vault's `checkpoints/` WebDAV collection.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //
    // Return:
    //   - Result<Vec<String>, SyncError>: Sorted list of relative checkpoint paths.
    // ----------------------------------------------------------------------------
    fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
        let prefix = match self.resolve_vault_rel_prefix() {
            Ok(p) => p,
            Err(SyncError::RemoteNotFound) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let url = self.blob_url_for_prefix(&prefix, "checkpoints");
        let hrefs = self.propfind_depth1(&url)?;
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for href in hrefs {
            let name = href.trim_end_matches('/').rsplit('/').next().unwrap_or("");
            if name.ends_with(".pvsync") && seen.insert(name.to_string()) {
                out.push(format!("checkpoints/{}", name));
            }
        }
        out.sort();
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 9. download_blob
    // - Downloads a remote WebDAV sync blob into a zeroized byte buffer.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //   - remote_path: Relative blob path inside the vault collection.
    //
    // Return:
    //   - Result<Zeroizing<Vec<u8>>, SyncError>: Raw blob contents in zeroized memory.
    // ----------------------------------------------------------------------------
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        let url = self.blob_url_for_prefix(&prefix, remote_path);
        self.get_bytes_optional(&url)?
            .ok_or_else(|| SyncError::Provider(format!("Remote blob '{}' not found", remote_path)))
    }

    // ----------------------------------------------------------------------------
    // 10. upload_blob_immutable
    // - Creates parent collections via MKCOL and uploads an immutable sync blob via PUT.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //   - remote_path: Relative destination path inside the vault collection.
    //   - bytes: Encrypted blob payload bytes.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful upload.
    // ----------------------------------------------------------------------------
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
        let prefix = match self.resolve_vault_rel_prefix() {
            Ok(p) => p,
            Err(SyncError::RemoteNotFound) => {
                let vid = self
                    .vault_id
                    .as_deref()
                    .ok_or(SyncError::RemoteNotFound)?;
                format!("PassVisorSync/{}", vid)
            }
            Err(e) => return Err(e),
        };
        if let Some((parent, _)) = remote_path.rsplit_once('/') {
            let dir = if prefix.is_empty() {
                parent.to_string()
            } else {
                format!("{}/{}", prefix, parent)
            };
            self.ensure_collection_path(&dir)?;
        } else if !prefix.is_empty() {
            self.ensure_collection_path(&prefix)?;
        }

        let url = self.blob_url_for_prefix(&prefix, remote_path);
        self.put_bytes(&url, bytes, "application/octet-stream")
    }

    // ----------------------------------------------------------------------------
    // 11. delete_old_blobs
    // - Best-effort HTTP DELETE of superseded delta and checkpoint blobs.
    //
    // Args:
    //   - self: Reference to the WebDavProvider.
    //   - paths: Slice of relative blob paths to remove.
    //
    // Return:
    //   - Result<(), SyncError>: Ok after processing all paths.
    // ----------------------------------------------------------------------------
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        for p in paths {
            let url = self.blob_url_for_prefix(&prefix, p);
            let _ = self.delete_url(&url);
        }
        Ok(())
    }

    fn delete_all_remote_data(&self) -> Result<(), SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        let mut paths = Vec::new();
        for delta in self.list_deltas()? {
            paths.push(delta.path);
        }
        paths.extend(self.list_checkpoints()?);
        paths.push("manifest.json".to_string());
        for p in &paths {
            let url = self.blob_url_for_prefix(&prefix, p);
            self.delete_url(&url)?;
        }
        for dir in ["deltas", "checkpoints"] {
            let url = self.blob_url_for_prefix(&prefix, dir);
            let _ = self.delete_url(&url);
        }
        Ok(())
    }
}
