// ============================================================================
// File: s3.rs
// Description: S3-Compatible BYOS storage provider (Cloudflare R2, MinIO, AWS
//              S3, Backblaze B2) implemented in pure Rust with AWS Signature
//              Version 4 (HMAC-SHA256), `ureq` TLS, and `quick-xml` parsing.
// ============================================================================

use std::io::Read;
use std::sync::Mutex;
use std::time::Duration;

use hmac::{Hmac, Mac};
use quick_xml::events::Event;
use quick_xml::Reader;
use sha2::{Digest, Sha256};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::util::unix_now_secs;
use super::super::wire::{RemoteDeltaMeta, RemoteVaultManifest};
use super::super::{SyncError, SyncStorageProvider};

// ============================================================================
// Constants & Provider Struct
// ============================================================================

type HmacSha256 = Hmac<Sha256>;

const S3_TIMEOUT_SECS: u64 = 30;
const MAX_BLOB_BYTES: usize = 64 * 1024 * 1024;
const MAX_LIST_BODY_BYTES: usize = 8 * 1024 * 1024;
const MAX_LIST_PAGES: usize = 200;
const EMPTY_SHA256_HEX: &str = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

#[derive(Zeroize, ZeroizeOnDrop)]
pub struct S3Provider {
    #[zeroize(skip)]
    scheme: String,
    #[zeroize(skip)]
    host_port: String,
    #[zeroize(skip)]
    region: String,
    #[zeroize(skip)]
    bucket: String,
    #[zeroize(skip)]
    base_prefix: String,
    #[zeroize(skip)]
    force_path_style: bool,
    access_key_id: String,
    secret_access_key: String,
    #[zeroize(skip)]
    vault_id: Option<String>,
    #[zeroize(skip)]
    agent: ureq::Agent,
    #[zeroize(skip)]
    vault_prefix_cache: Mutex<Option<String>>,
}

// ============================================================================
// Core S3 Request & Prefix Resolution Helpers
// ============================================================================

impl S3Provider {
    // ----------------------------------------------------------------------------
    // 1. new
    // - Constructs and validates an S3Provider for S3-compatible object storage.
    //
    // Args:
    //   - endpoint: S3 endpoint URL starting with https:// or http://.
    //   - region: AWS/R2 region string (defaults to "auto" if empty).
    //   - bucket: Target S3 bucket name.
    //   - prefix: Optional base key prefix inside the bucket.
    //   - access_key_id: S3 Access Key ID.
    //   - secret_access_key: Zeroized S3 Secret Access Key.
    //   - force_path_style: Whether to use path-style URLs instead of virtual-hosted style.
    //   - vault_id: Optional vault ID (None enables remote discovery mode).
    //
    // Return:
    //   - Result<Self, SyncError>: Configured S3Provider instance.
    // ----------------------------------------------------------------------------
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        endpoint: &str,
        region: &str,
        bucket: &str,
        prefix: Option<&str>,
        access_key_id: &str,
        secret_access_key: Zeroizing<String>,
        force_path_style: bool,
        vault_id: Option<String>,
    ) -> Result<Self, SyncError> {
        let trimmed = endpoint.trim().trim_end_matches('/');
        let parsed =
            crate::util::validate_sync_url(trimmed, "S3").map_err(SyncError::InvalidConfig)?;
        let scheme = parsed.scheme().to_string();
        let host = parsed.host_str().unwrap_or("").trim();
        let host_port = match parsed.port() {
            Some(p) => format!("{}:{}", host, p),
            None => host.to_string(),
        };
        if host_port.is_empty() {
            return Err(SyncError::InvalidConfig(
                "S3 endpoint host is empty".to_string(),
            ));
        }

        let clean_bucket = bucket.trim().trim_matches('/').to_string();
        if clean_bucket.is_empty() {
            return Err(SyncError::InvalidConfig(
                "S3 bucket name is required".to_string(),
            ));
        }

        let clean_region = {
            let r = region.trim();
            if r.is_empty() {
                "auto".to_string()
            } else {
                r.to_string()
            }
        };

        let clean_ak = access_key_id.trim().to_string();
        if clean_ak.is_empty() || secret_access_key.trim().is_empty() {
            return Err(SyncError::InvalidConfig(
                "S3 access key ID and secret access key are required".to_string(),
            ));
        }

        let clean_prefix = prefix
            .unwrap_or("")
            .trim()
            .trim_matches('/')
            .to_string();

        if let Some(ref vid) = vault_id {
            if !crate::util::is_safe_vault_id(vid) {
                return Err(SyncError::InvalidConfig(
                    "Invalid S3 vault identifier".to_string(),
                ));
            }
        }

        let agent = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(S3_TIMEOUT_SECS))
            .build();

        Ok(Self {
            scheme,
            host_port,
            region: clean_region,
            bucket: clean_bucket,
            base_prefix: clean_prefix,
            force_path_style,
            access_key_id: clean_ak,
            secret_access_key: secret_access_key.trim().to_string(),
            vault_id,
            agent,
            vault_prefix_cache: Mutex::new(None),
        })
    }

    fn request_host_and_uri(&self, object_key: Option<&str>) -> (String, String) {
        let encoded_key = object_key
            .map(|k| encode_s3_path(k.trim_start_matches('/')))
            .unwrap_or_default();

        if self.force_path_style {
            let uri = if encoded_key.is_empty() {
                format!("/{}", encode_s3_segment(&self.bucket))
            } else {
                format!("/{}/{}", encode_s3_segment(&self.bucket), encoded_key)
            };
            (self.host_port.clone(), uri)
        } else {
            let host = format!("{}.{}", self.bucket, self.host_port);
            let uri = format!("/{}", encoded_key);
            (host, uri)
        }
    }

    fn full_key(&self, rel: &str) -> String {
        let clean = rel.trim_start_matches('/');
        if self.base_prefix.is_empty() {
            clean.to_string()
        } else if clean.is_empty() {
            self.base_prefix.clone()
        } else {
            format!("{}/{}", self.base_prefix, clean)
        }
    }

    fn map_ureq_err(err: Box<ureq::Error>) -> SyncError {
        match *err {
            ureq::Error::Status(401 | 403, resp) => SyncError::AuthExpired(format!(
                "S3 authentication or permission rejected (HTTP {})",
                resp.status()
            )),
            ureq::Error::Status(code, resp) => SyncError::Provider(format!(
                "S3 server returned HTTP {} {}",
                code,
                resp.status_text()
            )),
            ureq::Error::Transport(t) => SyncError::Network(format!("S3 network error: {}", t)),
        }
    }

    // ----------------------------------------------------------------------------
    // 2. execute_signed
    // - Builds and executes an AWS SigV4-signed HTTP request against the S3 endpoint.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - method: HTTP verb ("GET", "PUT", "DELETE").
    //   - object_key: Optional full object key (None targets the bucket root).
    //   - query_params: Query parameters included in the canonical query string.
    //   - payload: Raw request body bytes (empty slice for GET/DELETE).
    //   - content_type: Optional Content-Type header value.
    //
    // Return:
    //   - Result<ureq::Response, ureq::Error>: Raw HTTP response or transport/status error.
    // ----------------------------------------------------------------------------
    fn execute_signed(
        &self,
        method: &str,
        object_key: Option<&str>,
        query_params: &[(&str, &str)],
        payload: &[u8],
        content_type: Option<&str>,
    ) -> Result<ureq::Response, Box<ureq::Error>> {
        let (host, canonical_uri) = self.request_host_and_uri(object_key);
        let canonical_query = build_canonical_query(query_params);
        let url = if canonical_query.is_empty() {
            format!("{}://{}{}", self.scheme, host, canonical_uri)
        } else {
            format!(
                "{}://{}{}?{}",
                self.scheme, host, canonical_uri, canonical_query
            )
        };

        let now = unix_now_secs().max(0) as u64;
        let (amz_date, date_stamp) = format_sigv4_timestamps(now);
        let payload_hash = if payload.is_empty() {
            EMPTY_SHA256_HEX.to_string()
        } else {
            sha256_hex(payload)
        };

        let auth_header = sign_sigv4(
            method,
            &canonical_uri,
            &canonical_query,
            &host,
            &amz_date,
            &date_stamp,
            &self.region,
            "s3",
            &payload_hash,
            &self.access_key_id,
            &self.secret_access_key,
        );

        let mut req = self
            .agent
            .request(method, &url)
            .set("Host", &host)
            .set("x-amz-date", &amz_date)
            .set("x-amz-content-sha256", &payload_hash)
            .set("Authorization", &auth_header);

        if let Some(ct) = content_type {
            req = req.set("Content-Type", ct);
        }

        if payload.is_empty() {
            req.call().map_err(Box::new)
        } else {
            req.send_bytes(payload).map_err(Box::new)
        }
    }

    fn get_object_optional(&self, key: &str) -> Result<Option<Zeroizing<Vec<u8>>>, SyncError> {
        match self.execute_signed("GET", Some(key), &[], &[], None) {
            Ok(resp) => {
                let mut buf = Vec::new();
                resp.into_reader()
                    .take((MAX_BLOB_BYTES + 1) as u64)
                    .read_to_end(&mut buf)
                    .map_err(|e| SyncError::Network(format!("Failed reading S3 object: {}", e)))?;
                if buf.len() > MAX_BLOB_BYTES {
                    return Err(SyncError::InvalidFormat(
                        "Remote S3 blob exceeds maximum size".to_string(),
                    ));
                }
                Ok(Some(Zeroizing::new(buf)))
            }
            Err(err) if matches!(*err, ureq::Error::Status(404 | 410, _)) => Ok(None),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    fn put_object(&self, key: &str, bytes: &[u8], content_type: &str) -> Result<(), SyncError> {
        self.execute_signed("PUT", Some(key), &[], bytes, Some(content_type))
            .map_err(Self::map_ureq_err)?;
        Ok(())
    }

    fn delete_object(&self, key: &str) -> Result<(), SyncError> {
        match self.execute_signed("DELETE", Some(key), &[], &[], None) {
            Ok(_) => Ok(()),
            Err(err) if matches!(*err, ureq::Error::Status(404 | 410, _)) => Ok(()),
            Err(e) => Err(Self::map_ureq_err(e)),
        }
    }

    // ----------------------------------------------------------------------------
    // 3. list_objects
    // - Lists object keys matching `key_prefix` via paginated ListObjectsV2 XML calls.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - key_prefix: S3 key prefix filter.
    //   - max_keys: Optional single-page maximum key limit (used for connection probes).
    //
    // Return:
    //   - Result<Vec<String>, SyncError>: Collected object keys matching the prefix.
    // ----------------------------------------------------------------------------
    fn list_objects(&self, key_prefix: &str, max_keys: Option<usize>) -> Result<Vec<String>, SyncError> {
        let mut all_keys = Vec::new();
        let mut continuation: Option<String> = None;
        let mut page_count = 0usize;

        loop {
            page_count += 1;
            if page_count > MAX_LIST_PAGES {
                return Err(SyncError::InvalidFormat(
                    "S3 object listing exceeded maximum page limit".to_string(),
                ));
            }
            let mut params: Vec<(&str, String)> = vec![("list-type", "2".to_string())];
            if !key_prefix.is_empty() {
                params.push(("prefix", key_prefix.to_string()));
            }
            if let Some(mk) = max_keys {
                params.push(("max-keys", mk.to_string()));
            }
            if let Some(ref token) = continuation {
                params.push(("continuation-token", token.clone()));
            }

            let param_refs: Vec<(&str, &str)> =
                params.iter().map(|(k, v)| (*k, v.as_str())).collect();

            let resp = self
                .execute_signed("GET", None, &param_refs, &[], None)
                .map_err(Self::map_ureq_err)?;
            let xml_bytes = crate::util::read_reader_bounded(
                resp.into_reader(),
                MAX_LIST_BODY_BYTES,
            )
            .map_err(|e| SyncError::Network(format!("Failed reading S3 list XML: {}", e)))?;
            let xml = String::from_utf8(xml_bytes)
                .map_err(|e| SyncError::InvalidFormat(format!("Invalid UTF-8 in S3 list XML: {}", e)))?;

            let page = parse_list_objects_v2_xml(&xml)?;
            all_keys.extend(page.keys);

            if max_keys.is_some() || !page.is_truncated || page.next_continuation_token.is_none() {
                break;
            }
            continuation = page.next_continuation_token;
        }

        Ok(all_keys)
    }

    // ----------------------------------------------------------------------------
    // 4. resolve_vault_rel_prefix
    // - Resolves and caches the relative `PassVisorSync/<vault_id>` prefix or discovers the newest vault.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //
    // Return:
    //   - Result<String, SyncError>: Relative vault key prefix inside base_prefix.
    // ----------------------------------------------------------------------------
    fn resolve_vault_rel_prefix(&self) -> Result<String, SyncError> {
        if let Ok(cache) = self.vault_prefix_cache.lock() {
            if let Some(ref p) = *cache {
                return Ok(p.clone());
            }
        }

        let resolved = if let Some(ref vid) = self.vault_id {
            format!("PassVisorSync/{}", vid)
        } else {
            let scan_prefix = self.full_key("PassVisorSync/");
            let keys = self.list_objects(&scan_prefix, None)?;
            let mut best: Option<(i64, String)> = None;
            for key in keys {
                if !key.ends_with("/manifest.json") {
                    continue;
                }
                if let Some(bytes) = self.get_object_optional(&key)? {
                    if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&bytes) {
                        let rel = key
                            .strip_prefix(&self.base_prefix)
                            .unwrap_or(&key)
                            .trim_start_matches('/')
                            .trim_end_matches("/manifest.json")
                            .to_string();
                        if best.as_ref().map(|b| m.updated_at > b.0).unwrap_or(true) {
                            best = Some((m.updated_at, rel));
                        }
                    }
                }
            }
            best.map(|(_, p)| p).ok_or(SyncError::RemoteNotFound)?
        };

        if let Ok(mut cache) = self.vault_prefix_cache.lock() {
            *cache = Some(resolved.clone());
        }
        Ok(resolved)
    }

    fn object_key_for(&self, vault_prefix: &str, rel_path: &str) -> String {
        let rel = if vault_prefix.is_empty() {
            rel_path.trim_start_matches('/').to_string()
        } else {
            format!(
                "{}/{}",
                vault_prefix.trim_matches('/'),
                rel_path.trim_start_matches('/')
            )
        };
        self.full_key(&rel)
    }
}

// ============================================================================
// SyncStorageProvider Implementation
// ============================================================================

impl SyncStorageProvider for S3Provider {
    // ----------------------------------------------------------------------------
    // 5. check_connection
    // - Verifies bucket credentials and reachability with a 1-key ListObjectsV2 call.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //
    // Return:
    //   - Result<(), SyncError>: Ok if bucket listing succeeds.
    // ----------------------------------------------------------------------------
    fn check_connection(&self) -> Result<(), SyncError> {
        let _ = self.list_objects(&self.base_prefix, Some(1))?;
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 6. read_manifest
    // - Downloads and parses `manifest.json` from the active S3 vault prefix.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //
    // Return:
    //   - Result<Option<RemoteVaultManifest>, SyncError>: Parsed manifest or None if absent.
    // ----------------------------------------------------------------------------
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
        let prefix = match self.resolve_vault_rel_prefix() {
            Ok(p) => p,
            Err(SyncError::RemoteNotFound) => return Ok(None),
            Err(e) => return Err(e),
        };
        let key = self.object_key_for(&prefix, "manifest.json");
        let Some(bytes) = self.get_object_optional(&key)? else {
            return Ok(None);
        };
        let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid S3 manifest JSON: {}", e)))?;
        Ok(Some(manifest))
    }

    // ----------------------------------------------------------------------------
    // 7. write_manifest
    // - Uploads pretty-printed `manifest.json` to the active S3 vault prefix.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - manifest: RemoteVaultManifest to serialize and upload.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful PUT.
    // ----------------------------------------------------------------------------
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        let key = self.object_key_for(&prefix, "manifest.json");
        let bytes = serde_json::to_vec_pretty(manifest)
            .map_err(|e| SyncError::InvalidFormat(e.to_string()))?;
        self.put_object(&key, &bytes, "application/json")
    }

    // ----------------------------------------------------------------------------
    // 8. list_deltas
    // - Lists all `.pvdelta` objects under the vault's `deltas/` key prefix.
    //
    // Args:
    //   - self: Reference to the S3Provider.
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
        let dir_prefix = format!("{}/", self.object_key_for(&prefix, "deltas"));
        let keys = self.list_objects(&dir_prefix, None)?;
        let mut out = Vec::new();
        for key in keys {
            let Some(filename) = key.rsplit('/').next() else {
                continue;
            };
            if filename.ends_with(".pvdelta") {
                out.push(RemoteDeltaMeta {
                    name: filename.to_string(),
                    path: format!("deltas/{}", filename),
                });
            }
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 9. list_checkpoints
    // - Lists all `.pvsync` objects under the vault's `checkpoints/` key prefix.
    //
    // Args:
    //   - self: Reference to the S3Provider.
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
        let dir_prefix = format!("{}/", self.object_key_for(&prefix, "checkpoints"));
        let keys = self.list_objects(&dir_prefix, None)?;
        let mut out = Vec::new();
        for key in keys {
            let Some(filename) = key.rsplit('/').next() else {
                continue;
            };
            if filename.ends_with(".pvsync") {
                out.push(format!("checkpoints/{}", filename));
            }
        }
        out.sort();
        Ok(out)
    }

    // ----------------------------------------------------------------------------
    // 10. download_blob
    // - Downloads an encrypted sync object from S3 into a zeroized byte buffer.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - remote_path: Relative blob path inside the vault prefix.
    //
    // Return:
    //   - Result<Zeroizing<Vec<u8>>, SyncError>: Raw object bytes in zeroized memory.
    // ----------------------------------------------------------------------------
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        let key = self.object_key_for(&prefix, remote_path);
        self.get_object_optional(&key)?
            .ok_or(SyncError::RemoteNotFound)
    }

    // ----------------------------------------------------------------------------
    // 11. upload_blob_immutable
    // - Uploads an immutable sync object to S3 via signed HTTP PUT.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - remote_path: Relative destination key inside the vault prefix.
    //   - bytes: Encrypted blob payload bytes.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful upload.
    // ----------------------------------------------------------------------------
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        let key = self.object_key_for(&prefix, remote_path);
        self.put_object(&key, bytes, "application/octet-stream")
    }

    // ----------------------------------------------------------------------------
    // 12. delete_old_blobs
    // - Best-effort deletion of superseded delta and checkpoint objects from S3.
    //
    // Args:
    //   - self: Reference to the S3Provider.
    //   - paths: Slice of relative object paths to delete.
    //
    // Return:
    //   - Result<(), SyncError>: Ok after issuing all deletes.
    // ----------------------------------------------------------------------------
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
        let prefix = self.resolve_vault_rel_prefix()?;
        for p in paths {
            let key = self.object_key_for(&prefix, p);
            let _ = self.delete_object(&key);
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
            let key = self.object_key_for(&prefix, p);
            self.delete_object(&key)?;
        }
        Ok(())
    }
}

// ============================================================================
// AWS Signature Version 4 & XML Helpers (Zero External SDK Dependencies)
// ============================================================================

fn sha256_hex(data: &[u8]) -> String {
    hex_lower(&Sha256::digest(data))
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key size");
    mac.update(data);
    let result = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    out
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

// ----------------------------------------------------------------------------
// 13. format_sigv4_timestamps
// - Converts a Unix timestamp (seconds) into AWS SigV4 `(amz_date, date_stamp)` UTC strings.
//
// Args:
//   - unix_secs: Seconds elapsed since Unix epoch.
//
// Return:
//   - (String, String): Tuple of `(YYYYMMDDTHHMMSSZ, YYYYMMDD)` UTC strings.
// ----------------------------------------------------------------------------
pub(crate) fn format_sigv4_timestamps(unix_secs: u64) -> (String, String) {
    let secs_of_day = unix_secs % 86_400;
    let days = (unix_secs / 86_400) as i64;
    let hour = secs_of_day / 3600;
    let minute = (secs_of_day % 3600) / 60;
    let second = secs_of_day % 60;

    // Howard Hinnant's civil_from_days algorithm (exact proleptic Gregorian calendar)
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };

    let date_stamp = format!("{:04}{:02}{:02}", year, month, day);
    let amz_date = format!("{}T{:02}{:02}{:02}Z", date_stamp, hour, minute, second);
    (amz_date, date_stamp)
}

fn encode_s3_segment(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{:02X}", b));
        }
    }
    out
}

fn encode_s3_path(path: &str) -> String {
    path.split('/')
        .map(encode_s3_segment)
        .collect::<Vec<_>>()
        .join("/")
}

fn build_canonical_query(params: &[(&str, &str)]) -> String {
    let mut encoded: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (encode_s3_segment(k), encode_s3_segment(v)))
        .collect();
    encoded.sort();
    encoded
        .into_iter()
        .map(|(k, v)| format!("{}={}", k, v))
        .collect::<Vec<_>>()
        .join("&")
}

// ----------------------------------------------------------------------------
// 14. sign_sigv4
// - Computes an AWS Signature Version 4 `Authorization` header using HMAC-SHA256.
//
// Args:
//   - method: HTTP method string.
//   - canonical_uri: URI-encoded request path.
//   - canonical_query: Sorted, URI-encoded query string.
//   - host: Target Host header value.
//   - amz_date: ISO8601 basic UTC timestamp (`YYYYMMDDTHHMMSSZ`).
//   - date_stamp: UTC date stamp (`YYYYMMDD`).
//   - region: AWS/S3 region name.
//   - service: Target service name (e.g. "s3").
//   - payload_hash: Lowercase hex SHA-256 hash of the request payload.
//   - access_key_id: S3 Access Key ID.
//   - secret_access_key: S3 Secret Access Key.
//
// Return:
//   - String: Formatted `AWS4-HMAC-SHA256 ...` Authorization header value.
// ----------------------------------------------------------------------------
#[allow(clippy::too_many_arguments)]
pub(crate) fn sign_sigv4(
    method: &str,
    canonical_uri: &str,
    canonical_query: &str,
    host: &str,
    amz_date: &str,
    date_stamp: &str,
    region: &str,
    service: &str,
    payload_hash: &str,
    access_key_id: &str,
    secret_access_key: &str,
) -> String {
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";
    let canonical_headers = format!(
        "host:{}\nx-amz-content-sha256:{}\nx-amz-date:{}\n",
        host.trim(),
        payload_hash,
        amz_date
    );
    let canonical_request = format!(
        "{}\n{}\n{}\n{}\n{}\n{}",
        method,
        canonical_uri,
        canonical_query,
        canonical_headers,
        signed_headers,
        payload_hash
    );

    let credential_scope = format!("{}/{}/{}/aws4_request", date_stamp, region, service);
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{}\n{}\n{}",
        amz_date,
        credential_scope,
        sha256_hex(canonical_request.as_bytes())
    );

    let k_secret = Zeroizing::new(format!("AWS4{}", secret_access_key));
    let k_date = hmac_sha256(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let signature = hex_lower(&hmac_sha256(&k_signing, string_to_sign.as_bytes()));

    format!(
        "AWS4-HMAC-SHA256 Credential={}/{}, SignedHeaders={}, Signature={}",
        access_key_id, credential_scope, signed_headers, signature
    )
}

#[derive(Debug, Default)]
pub(crate) struct ListObjectsPage {
    pub keys: Vec<String>,
    pub is_truncated: bool,
    pub next_continuation_token: Option<String>,
}

// ----------------------------------------------------------------------------
// 15. parse_list_objects_v2_xml
// - Parses an S3 `ListObjectsV2` XML response into keys and pagination state.
//
// Args:
//   - xml: Raw XML response body from S3.
//
// Return:
//   - Result<ListObjectsPage, SyncError>: Parsed keys, truncation flag, and continuation token.
// ----------------------------------------------------------------------------
pub(crate) fn parse_list_objects_v2_xml(xml: &str) -> Result<ListObjectsPage, SyncError> {
    let mut reader = Reader::from_str(xml);
    reader.config_mut().trim_text(true);

    let mut page = ListObjectsPage::default();
    let mut current_tag = String::new();
    let mut current_val = String::new();
    let mut in_contents = false;

    loop {
        match reader.read_event() {
            Ok(Event::Start(e)) => {
                let name = e.local_name().into_inner().to_string();
                if name == "Contents" {
                    in_contents = true;
                }
                current_tag = name;
                current_val.clear();
            }
            Ok(Event::End(e)) => {
                let name = e.local_name().into_inner();
                let val = current_val.trim().to_string();
                match name {
                    "Key" if in_contents && !val.is_empty() => page.keys.push(val),
                    "IsTruncated" => page.is_truncated = val.eq_ignore_ascii_case("true"),
                    "NextContinuationToken" if !val.is_empty() => {
                        page.next_continuation_token = Some(val);
                    }
                    "Contents" => in_contents = false,
                    _ => {}
                }
                current_tag.clear();
                current_val.clear();
            }
            Ok(Event::Text(e)) => {
                if !current_tag.is_empty() {
                    current_val.push_str(e.as_ref());
                }
            }
            Ok(Event::GeneralRef(e)) => {
                if !current_tag.is_empty() {
                    if let Ok(Some(ch)) = e.resolve_char_ref() {
                        current_val.push(ch);
                    } else {
                        match e.as_ref() {
                            "amp" => current_val.push('&'),
                            "lt" => current_val.push('<'),
                            "gt" => current_val.push('>'),
                            "quot" => current_val.push('"'),
                            "apos" => current_val.push('\''),
                            _ => {}
                        }
                    }
                }
            }
            Ok(Event::Eof) => break,
            Err(e) => {
                return Err(SyncError::InvalidFormat(format!(
                    "Failed parsing S3 ListObjectsV2 XML: {}",
                    e
                )));
            }
            _ => {}
        }
    }

    Ok(page)
}

// ============================================================================
// Unit Tests
// ============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sigv4_timestamps_and_signature_deterministic() {
        let (amz_date, date_stamp) = format_sigv4_timestamps(1_700_000_000);
        assert_eq!(date_stamp, "20231114");
        assert_eq!(amz_date, "20231114T221320Z");

        let auth = sign_sigv4(
            "GET",
            "/my-bucket",
            "list-type=2&max-keys=1",
            "s3.example.com",
            &amz_date,
            &date_stamp,
            "auto",
            "s3",
            EMPTY_SHA256_HEX,
            "AKIAEXAMPLE",
            "SECRETEXAMPLE",
        );
        assert!(auth.starts_with("AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20231114/auto/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature="));
        assert_eq!(auth.rsplit("Signature=").next().unwrap().len(), 64);
    }

    #[test]
    fn test_parse_list_objects_v2_xml() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8"?>
        <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
            <IsTruncated>true</IsTruncated>
            <NextContinuationToken>tok-123</NextContinuationToken>
            <Contents><Key>PassVisorSync/v1/deltas/d1.pvdelta</Key></Contents>
            <Contents><Key>PassVisorSync/v1/deltas/d2.pvdelta</Key></Contents>
        </ListBucketResult>"#;

        let page = parse_list_objects_v2_xml(xml).unwrap();
        assert!(page.is_truncated);
        assert_eq!(page.next_continuation_token.as_deref(), Some("tok-123"));
        assert_eq!(
            page.keys,
            vec![
                "PassVisorSync/v1/deltas/d1.pvdelta".to_string(),
                "PassVisorSync/v1/deltas/d2.pvdelta".to_string(),
            ]
        );
    }
}
