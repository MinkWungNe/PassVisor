// ============================================================================
// File: util.rs
// Description: Small shared runtime helpers (UTC Unix timestamps and UUID v4).
// ============================================================================

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

// ----------------------------------------------------------------------------
// 1. unix_now_secs
// - Returns the current UTC Unix timestamp in whole seconds.
//
// Args:
//   - None
//
// Return:
//   - i64: Seconds elapsed since the Unix epoch.
// ----------------------------------------------------------------------------
pub(crate) fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

// ----------------------------------------------------------------------------
// 2. unix_now_millis
// - Returns the current UTC Unix timestamp in milliseconds.
//
// Args:
//   - None
//
// Return:
//   - u128: Milliseconds elapsed since the Unix epoch.
// ----------------------------------------------------------------------------
pub(crate) fn unix_now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

// ----------------------------------------------------------------------------
// 3. uuid_v4
// - Generates a random RFC 4122 UUID v4 string using the OS CSPRNG.
//
// Args:
//   - None
//
// Return:
//   - String: Lowercase hyphenated UUID v4 string.
// ----------------------------------------------------------------------------
pub(crate) fn uuid_v4() -> String {
    let mut bytes: [u8; 16] = rand::random();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
    )
}

/// Validates that a vault_id is a safe single path segment (`[A-Za-z0-9_-]`, 1..=64 chars).
pub(crate) fn is_safe_vault_id(vault_id: &str) -> bool {
    let len = vault_id.len();
    (1..=64).contains(&len)
        && vault_id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Reads at most `max_bytes` from `reader`, failing with `InvalidData` if the stream exceeds the cap.
pub(crate) fn read_reader_bounded<R: Read>(reader: R, max_bytes: usize) -> io::Result<Vec<u8>> {
    let limit = (max_bytes as u64).saturating_add(1);
    let mut buf = Vec::new();
    reader.take(limit).read_to_end(&mut buf)?;
    if buf.len() > max_bytes {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("File exceeds maximum allowed size of {} bytes.", max_bytes),
        ));
    }
    Ok(buf)
}

/// Opens `path` and reads at most `max_bytes` without TOCTOU or unbounded heap allocation.
pub(crate) fn read_file_bounded(path: &Path, max_bytes: usize) -> io::Result<Vec<u8>> {
    let file = File::open(path)?;
    read_reader_bounded(file, max_bytes)
}

/// Persists `bytes` to `target` via sibling temp file + `sync_all()` + OS-native atomic replace.
pub(crate) fn atomic_write_file(
    target: &Path,
    bytes: &[u8],
    allow_overwrite: bool,
) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)?;
        }
    }

    let rand_suffix: u64 = rand::random();
    let file_name = target
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("blob");
    let tmp_path = target.with_file_name(format!(
        ".{}.tmp.{}.{:016x}",
        file_name,
        std::process::id(),
        rand_suffix
    ));

    {
        let mut f = File::create(&tmp_path)?;
        if let Err(e) = f.write_all(bytes).and_then(|_| f.sync_all()) {
            let _ = fs::remove_file(&tmp_path);
            return Err(e);
        }
    }

    #[cfg(target_os = "windows")]
    let replace_res = {
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::{
            MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH,
        };

        let src_wide: Vec<u16> = tmp_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let dst_wide: Vec<u16> = target
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();
        let flags = if allow_overwrite {
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH
        } else {
            MOVEFILE_WRITE_THROUGH
        };
        // SAFETY: Both `src_wide` and `dst_wide` are valid null-terminated UTF-16 buffers
        // that remain alive for the entire duration of the synchronous `MoveFileExW` call.
        let win_res = unsafe {
            MoveFileExW(
                PCWSTR(src_wide.as_ptr()),
                PCWSTR(dst_wide.as_ptr()),
                flags,
            )
        };
        match win_res {
            Ok(()) => Ok(()),
            Err(e) => {
                if !allow_overwrite && target.exists() {
                    Err(io::Error::new(
                        io::ErrorKind::AlreadyExists,
                        format!("Immutable file '{}' already exists", target.display()),
                    ))
                } else {
                    Err(io::Error::other(e.to_string()))
                }
            }
        }
    };

    #[cfg(not(target_os = "windows"))]
    let replace_res = if allow_overwrite {
        fs::rename(&tmp_path, target).map(|()| {
            if let Some(parent) = target.parent() {
                if let Ok(dir) = File::open(parent) {
                    let _ = dir.sync_all();
                }
            }
        })
    } else {
        fs::hard_link(&tmp_path, target).map(|()| {
            let _ = fs::remove_file(&tmp_path);
            if let Some(parent) = target.parent() {
                if let Ok(dir) = File::open(parent) {
                    let _ = dir.sync_all();
                }
            }
        })
    };

    if let Err(e) = replace_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(e);
    }

    Ok(())
}

/// Normalizes a path by canonicalizing its existing parent directory while keeping the filename.
fn normalize_path_for_compare(path: &Path) -> std::path::PathBuf {
    if let Ok(canon) = fs::canonicalize(path) {
        return canon;
    }
    if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
        if let Ok(canon_parent) = fs::canonicalize(parent) {
            return canon_parent.join(name);
        }
    }
    path.to_path_buf()
}

/// Returns `true` if `dest_path` resolves to the active `vault.db` (or its `-wal`/`-shm` sidecars).
pub(crate) fn is_protected_vault_db_path(db_path: Option<&Path>, dest_path: &str) -> bool {
    let Some(db) = db_path else {
        return false;
    };
    if dest_path.starts_with("content://") {
        return false;
    }
    let candidate = if dest_path.starts_with("file://") {
        match tauri::Url::parse(dest_path)
            .ok()
            .and_then(|u| u.to_file_path().ok())
        {
            Some(p) => p,
            None => return false,
        }
    } else {
        std::path::PathBuf::from(dest_path)
    };

    let norm_candidate = normalize_path_for_compare(&candidate);
    let base_name = db.file_name().and_then(|n| n.to_str()).unwrap_or("vault.db");
    let protected = [
        normalize_path_for_compare(db),
        normalize_path_for_compare(&db.with_file_name(format!("{}-wal", base_name))),
        normalize_path_for_compare(&db.with_file_name(format!("{}-shm", base_name))),
    ];

    #[cfg(target_os = "windows")]
    {
        let cand_lower = norm_candidate.to_string_lossy().to_ascii_lowercase();
        protected
            .iter()
            .any(|p| p.to_string_lossy().to_ascii_lowercase() == cand_lower)
    }
    #[cfg(not(target_os = "windows"))]
    {
        protected.iter().any(|p| *p == norm_candidate)
    }
}

/// Returns `true` if `parsed` refers to a loopback, private LAN, Tailscale/CGNAT,
/// link-local, or single-label local network host where cleartext `http://` is permitted
/// for self-hosted NAS/MinIO deployments.
fn is_private_or_local_sync_host(parsed: &tauri::Url) -> bool {
    let Some(raw_host) = parsed.host_str() else {
        return false;
    };
    let unbracketed = raw_host
        .strip_prefix('[')
        .and_then(|s| s.strip_suffix(']'))
        .unwrap_or(raw_host);

    if let Ok(ip) = unbracketed.parse::<std::net::IpAddr>() {
        return match ip {
            std::net::IpAddr::V4(v4) => {
                let octets = v4.octets();
                let is_cgnat = octets[0] == 100 && (octets[1] & 0b1100_0000) == 64;
                v4.is_loopback() || v4.is_private() || v4.is_link_local() || is_cgnat
            }
            std::net::IpAddr::V6(v6) => {
                let seg0 = v6.segments()[0];
                let is_ula = (seg0 & 0xfe00) == 0xfc00;
                let is_link_local = (seg0 & 0xffc0) == 0xfe80;
                v6.is_loopback() || is_ula || is_link_local
            }
        };
    }

    let d = unbracketed.trim_end_matches('.').to_ascii_lowercase();
    if d.is_empty() {
        return false;
    }
    d == "localhost"
        || d.ends_with(".localhost")
        || d.ends_with(".local")
        || d.ends_with(".lan")
        || d.ends_with(".home.arpa")
        || d.ends_with(".internal")
        || !d.contains('.')
}

/// Validates a remote sync URL (WebDAV / S3): requires `https://` for public hosts,
/// allows `http://` only for local/private network hosts (LAN NAS/MinIO/Tailscale),
/// and rejects control characters or embedded URL userinfo credentials.
pub(crate) fn validate_sync_url(raw: &str, label: &str) -> Result<tauri::Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return Err(format!("Invalid {} URL", label));
    }
    let parsed = tauri::Url::parse(trimmed).map_err(|_| format!("Invalid {} URL", label))?;
    if !matches!(parsed.scheme(), "https" | "http") {
        return Err(format!("{} URL must start with https:// or http://", label));
    }
    if parsed.host_str().map(str::is_empty).unwrap_or(true) {
        return Err(format!("{} URL host is empty", label));
    }
    if parsed.scheme() == "http" && !is_private_or_local_sync_host(&parsed) {
        return Err(format!(
            "{} URL must use https:// for public endpoints (http:// is only allowed for local/private network hosts such as LAN NAS or MinIO)",
            label
        ));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() {
        return Err(format!(
            "{} URL must not embed credentials; enter them in the dedicated fields",
            label
        ));
    }
    Ok(parsed)
}

/// Returns `true` if `folder_path` resolves to the same directory that stores `vault.db`.
pub(crate) fn is_vault_db_directory(db_path: Option<&Path>, folder_path: &str) -> bool {
    let Some(db_dir) = db_path.and_then(|p| p.parent()) else {
        return false;
    };
    let norm_db_dir = normalize_path_for_compare(db_dir);
    let norm_folder = normalize_path_for_compare(Path::new(folder_path.trim()));
    #[cfg(target_os = "windows")]
    {
        norm_db_dir
            .to_string_lossy()
            .eq_ignore_ascii_case(&norm_folder.to_string_lossy())
    }
    #[cfg(not(target_os = "windows"))]
    {
        norm_db_dir == norm_folder
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn make_temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "passvisor_util_{}_{}_{:016x}",
            label,
            std::process::id(),
            rand::random::<u64>()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_read_file_bounded_rejects_oversized_and_reads_within_limit() {
        let dir = make_temp_dir("bounded");
        let file_path = dir.join("sample.bin");
        fs::write(&file_path, vec![0xABu8; 64]).unwrap();

        let ok = read_file_bounded(&file_path, 64).unwrap();
        assert_eq!(ok.len(), 64);

        let err = read_file_bounded(&file_path, 63).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::InvalidData);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_is_safe_vault_id_and_protected_vault_db_path() {
        assert!(is_safe_vault_id("550e8400-e29b-41d4-a716-446655440000"));
        assert!(is_safe_vault_id("vault_01"));
        assert!(!is_safe_vault_id(""));
        assert!(!is_safe_vault_id("../escape"));
        assert!(!is_safe_vault_id("a/b"));
        assert!(!is_safe_vault_id("a\\b"));
        assert!(!is_safe_vault_id(".."));
        assert!(!is_safe_vault_id(&"a".repeat(65)));

        let dir = make_temp_dir("dbguard");
        let db = dir.join("vault.db");
        fs::write(&db, b"dummy").unwrap();

        assert!(is_protected_vault_db_path(Some(&db), &db.to_string_lossy()));
        assert!(is_protected_vault_db_path(
            Some(&db),
            &dir.join("vault.db-wal").to_string_lossy()
        ));
        assert!(is_protected_vault_db_path(
            Some(&db),
            &dir.join("vault.db-shm").to_string_lossy()
        ));
        assert!(!is_protected_vault_db_path(
            Some(&db),
            &dir.join("backup.pvbackup").to_string_lossy()
        ));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_atomic_write_file_overwrite_and_immutable_rejection() {
        let dir = make_temp_dir("atomic");
        let target = dir.join("manifest.json");

        atomic_write_file(&target, b"{\"v\":1}", false).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"{\"v\":1}");

        // Immutable write must refuse to overwrite an existing file
        let err = atomic_write_file(&target, b"{\"v\":2}", false).unwrap_err();
        assert_eq!(err.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&target).unwrap(), b"{\"v\":1}");

        // Overwrite replaces atomically and leaves no leftover temp files
        atomic_write_file(&target, b"{\"v\":2}", true).unwrap();
        assert_eq!(fs::read(&target).unwrap(), b"{\"v\":2}");
        let entries: Vec<_> = fs::read_dir(&dir).unwrap().flatten().collect();
        assert_eq!(entries.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_validate_sync_url_and_vault_db_directory() {
        assert!(validate_sync_url("https://dav.example.test/remote.php/dav", "WebDAV").is_ok());
        assert!(validate_sync_url("http://192.168.1.10:9000", "S3").is_ok());
        assert!(validate_sync_url("http://10.0.0.5:5005/dav", "WebDAV").is_ok());
        assert!(validate_sync_url("http://100.64.1.20:9000", "S3").is_ok());
        assert!(validate_sync_url("http://nas.local:5005", "WebDAV").is_ok());
        assert!(validate_sync_url("http://minio:9000", "S3").is_ok());
        assert!(validate_sync_url("http://127.0.0.1:9000", "S3").is_ok());
        assert!(validate_sync_url("http://[::1]:9000", "S3").is_ok());
        // Public cleartext HTTP must be rejected
        assert!(validate_sync_url("http://dav.example.test/remote.php/dav", "WebDAV").is_err());
        assert!(validate_sync_url("http://8.8.8.8:9000", "S3").is_err());
        assert!(validate_sync_url("file:///etc/passwd", "WebDAV").is_err());
        assert!(validate_sync_url("https://user:pass@dav.example.test", "WebDAV").is_err());
        assert!(validate_sync_url("https://dav.example.test/\r\nX-Injected: 1", "WebDAV").is_err());
        assert!(validate_sync_url("https://", "S3").is_err());

        let dir = make_temp_dir("syncdir");
        let db = dir.join("vault.db");
        fs::write(&db, b"dummy").unwrap();
        assert!(is_vault_db_directory(Some(&db), &dir.to_string_lossy()));
        let other = dir.join("sub");
        fs::create_dir_all(&other).unwrap();
        assert!(!is_vault_db_directory(Some(&db), &other.to_string_lossy()));
        let _ = fs::remove_dir_all(&dir);
    }
}
