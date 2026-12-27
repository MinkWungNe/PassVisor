// ============================================================================
// File: storage.rs
// Description: Deterministic desktop Portable vs Installed storage resolution
//              and startup write-permission probing for PassVisor SQLite DB.
// ============================================================================

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StorageMode {
    Portable,
    Installed,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StorageLocation {
    pub mode: StorageMode,
    pub data_dir: PathBuf,
    pub db_path: PathBuf,
}

// ----------------------------------------------------------------------------
// 1. has_portable_marker
// - Checks whether a directory contains a `portable.flag` file or `data/` folder.
//
// Args:
//   - dir: Executable directory to inspect.
//
// Return:
//   - bool: `true` if Portable mode markers are present.
// ----------------------------------------------------------------------------
fn has_portable_marker(dir: &Path) -> bool {
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            if let Some(name) = entry.file_name().to_str() {
                if name.eq_ignore_ascii_case("portable.flag") && entry.path().is_file() {
                    return true;
                }
            }
        }
    }
    dir.join("data").is_dir()
}

// ----------------------------------------------------------------------------
// 2. resolve_desktop_storage_location
// - Resolves whether PassVisor runs in True Portable mode (`<exe_dir>/data/vault.db`)
//   or standard Installed mode (`<app_data_dir>/vault.db`).
//
// Args:
//   - exe_dir: Optional directory containing the running executable.
//   - app_data_dir: OS-managed application data directory for Installed mode.
//
// Return:
//   - StorageLocation: Resolved storage mode, data directory, and SQLite DB path.
// ----------------------------------------------------------------------------
pub fn resolve_desktop_storage_location(
    exe_dir: Option<&Path>,
    app_data_dir: &Path,
) -> StorageLocation {
    if let Some(dir) = exe_dir {
        if has_portable_marker(dir) {
            let data_dir = dir.join("data");
            let db_path = data_dir.join("vault.db");
            return StorageLocation {
                mode: StorageMode::Portable,
                data_dir,
                db_path,
            };
        }
    }

    StorageLocation {
        mode: StorageMode::Installed,
        data_dir: app_data_dir.to_path_buf(),
        db_path: app_data_dir.join("vault.db"),
    }
}

// ----------------------------------------------------------------------------
// 3. resolve_portable_webview_dir
// - Resolves `<exe_dir>/data/webview` when running in Portable mode so desktop
//   WebView2 cache and preferences stay inside the portable folder.
//
// Args:
//   - exe_dir: Optional directory containing the running executable.
//
// Return:
//   - Option<PathBuf>: Portable WebView data directory, or `None` in Installed mode.
// ----------------------------------------------------------------------------
pub fn resolve_portable_webview_dir(exe_dir: Option<&Path>) -> Option<PathBuf> {
    exe_dir.filter(|dir| has_portable_marker(dir)).map(|dir| dir.join("data").join("webview"))
}

// ----------------------------------------------------------------------------
// 4. ensure_writable_storage_dir
// - Creates the storage directory if absent and verifies real write permissions
//   using a temporary probe file before opening SQLite.
//
// Args:
//   - location: Resolved `StorageLocation` whose `data_dir` will be probed.
//
// Return:
//   - Result<(), String>: `Ok(())` if writable, or an actionable error message.
// ----------------------------------------------------------------------------
pub fn ensure_writable_storage_dir(location: &StorageLocation) -> Result<(), String> {
    if let Err(err) = fs::create_dir_all(&location.data_dir) {
        return Err(format!(
            "Cannot create PassVisor storage directory '{}': {}. Move Portable app to a writable folder or use Installed mode.",
            location.data_dir.display(),
            err
        ));
    }

    let probe_path = location.data_dir.join(format!(
        ".passvisor_write_probe_{}_{:016x}",
        std::process::id(),
        rand::random::<u64>()
    ));
    if let Err(err) = fs::write(&probe_path, b"ok") {
        return Err(format!(
            "PassVisor storage directory '{}' is not writable: {}. Move Portable folder out of protected system directories.",
            location.data_dir.display(),
            err
        ));
    }
    let _ = fs::remove_file(&probe_path);

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("passvisor_{}_{}_{}", label, std::process::id(), nanos));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn test_portable_flag_triggers_portable_mode() {
        let exe_dir = make_temp_dir("pflag");
        let app_data = make_temp_dir("appdata1");
        fs::write(exe_dir.join("PORTABLE.FLAG"), b"").unwrap();

        let loc = resolve_desktop_storage_location(Some(&exe_dir), &app_data);
        assert_eq!(loc.mode, StorageMode::Portable);
        assert_eq!(loc.data_dir, exe_dir.join("data"));
        assert_eq!(loc.db_path, exe_dir.join("data").join("vault.db"));

        let _ = fs::remove_dir_all(&exe_dir);
        let _ = fs::remove_dir_all(&app_data);
    }

    #[test]
    fn test_existing_data_dir_triggers_portable_mode() {
        let exe_dir = make_temp_dir("pdatadir");
        let app_data = make_temp_dir("appdata2");
        fs::create_dir_all(exe_dir.join("data")).unwrap();

        let loc = resolve_desktop_storage_location(Some(&exe_dir), &app_data);
        assert_eq!(loc.mode, StorageMode::Portable);
        assert_eq!(loc.db_path, exe_dir.join("data").join("vault.db"));

        let _ = fs::remove_dir_all(&exe_dir);
        let _ = fs::remove_dir_all(&app_data);
    }

    #[test]
    fn test_clean_exe_dir_falls_back_to_installed_mode() {
        let exe_dir = make_temp_dir("installed");
        let app_data = make_temp_dir("appdata3");

        let loc = resolve_desktop_storage_location(Some(&exe_dir), &app_data);
        assert_eq!(loc.mode, StorageMode::Installed);
        assert_eq!(loc.data_dir, app_data);
        assert_eq!(loc.db_path, app_data.join("vault.db"));

        let _ = fs::remove_dir_all(&exe_dir);
        let _ = fs::remove_dir_all(&app_data);
    }

    #[test]
    fn test_ensure_writable_storage_dir_detects_blocked_path() {
        let dir = make_temp_dir("writable");
        let ok_loc = StorageLocation {
            mode: StorageMode::Portable,
            data_dir: dir.join("data"),
            db_path: dir.join("data").join("vault.db"),
        };
        assert!(ensure_writable_storage_dir(&ok_loc).is_ok());

        let blocked_file = dir.join("blocked_data");
        fs::write(&blocked_file, b"not a directory").unwrap();
        let bad_loc = StorageLocation {
            mode: StorageMode::Portable,
            data_dir: blocked_file.clone(),
            db_path: blocked_file.join("vault.db"),
        };
        assert!(ensure_writable_storage_dir(&bad_loc).is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_resolve_portable_webview_dir() {
        let exe_dir = make_temp_dir("webview_portable");
        assert_eq!(resolve_portable_webview_dir(Some(&exe_dir)), None);

        fs::write(exe_dir.join("portable.flag"), b"").unwrap();
        assert_eq!(
            resolve_portable_webview_dir(Some(&exe_dir)),
            Some(exe_dir.join("data").join("webview"))
        );

        let _ = fs::remove_dir_all(&exe_dir);
    }
}
