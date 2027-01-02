// ============================================================================
// File: local_folder.rs
// Description: Local / Cloud-synced folder BYOS provider (OneDrive, iCloud,
//              Dropbox, Syncthing, NAS mount) with atomic temp+rename writes.
// ============================================================================

use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};

use zeroize::Zeroizing;

use super::super::wire::{RemoteDeltaMeta, RemoteVaultManifest};
use super::super::{SyncError, SyncStorageProvider};

// ============================================================================
// Provider Struct & Filesystem Helpers
// ============================================================================

const MAX_MANIFEST_BYTES: usize = 1024 * 1024; // 1 MiB
const MAX_SYNC_BLOB_BYTES: usize = 64 * 1024 * 1024; // 64 MiB

pub struct LocalFolderProvider {
    base_dir: PathBuf,
    vault_id: Option<String>,
}

impl LocalFolderProvider {
    // ----------------------------------------------------------------------------
    // 1. new
    // - Creates a LocalFolderProvider targeting the given sync directory path.
    //
    // Args:
    //   - folder_path: Base directory path for sync storage.
    //   - vault_id: Optional vault ID (None enables remote discovery mode).
    //
    // Return:
    //   - Result<Self, SyncError>: Validated LocalFolderProvider instance.
    // ----------------------------------------------------------------------------
    pub fn new(folder_path: &str, vault_id: Option<String>) -> Result<Self, SyncError> {
        let trimmed = folder_path.trim();
        if trimmed.is_empty() {
            return Err(SyncError::InvalidConfig(
                "Sync folder path cannot be empty".to_string(),
            ));
        }
        if let Some(ref vid) = vault_id {
            if !crate::util::is_safe_vault_id(vid) {
                return Err(SyncError::InvalidConfig(
                    "Unsafe vault identifier for local folder sync".to_string(),
                ));
            }
        }
        Ok(Self {
            base_dir: PathBuf::from(trimmed),
            vault_id,
        })
    }

    // ----------------------------------------------------------------------------
    // 2. validate_relative_path
    // - Ensures a remote blob path is strictly relative without traversal segments.
    //
    // Args:
    //   - remote_path: Relative blob path (e.g. "deltas/0001.pvdelta").
    //
    // Return:
    //   - Result<PathBuf, SyncError>: Sanitized relative PathBuf.
    // ----------------------------------------------------------------------------
    fn validate_relative_path(remote_path: &str) -> Result<PathBuf, SyncError> {
        let p = Path::new(remote_path);
        if p.is_absolute() {
            return Err(SyncError::InvalidConfig(
                "Remote path must be relative".to_string(),
            ));
        }
        let mut clean = PathBuf::new();
        for comp in p.components() {
            match comp {
                Component::Normal(part) => clean.push(part),
                _ => {
                    return Err(SyncError::InvalidConfig(format!(
                        "Unsafe remote path component in '{}'",
                        remote_path
                    )))
                }
            }
        }
        if clean.as_os_str().is_empty() {
            return Err(SyncError::InvalidConfig(
                "Remote path cannot be empty".to_string(),
            ));
        }
        Ok(clean)
    }

    // ----------------------------------------------------------------------------
    // 3. resolve_vault_root
    // - Resolves the active vault folder or discovers the newest remote vault.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //
    // Return:
    //   - Result<PathBuf, SyncError>: Vault root directory containing manifest.json.
    // ----------------------------------------------------------------------------
    fn resolve_vault_root(&self) -> Result<PathBuf, SyncError> {
        // Support selecting either the base sync folder or directly the <vault_id> folder containing manifest.json
        if self.base_dir.join("manifest.json").is_file() {
            return Ok(self.base_dir.clone());
        }
        let sync_parent = self.base_dir.join("PassVisorSync");
        if let Some(ref vid) = self.vault_id {
            return Ok(sync_parent.join(vid));
        }
        // Discovery mode (Device B): find the newest PassVisorSync/<vault_id>/manifest.json
        if sync_parent.is_dir() {
            let mut best: Option<(i64, PathBuf)> = None;
            if let Ok(entries) = fs::read_dir(&sync_parent) {
                for entry in entries.flatten() {
                    let candidate = entry.path();
                    let manifest_path = candidate.join("manifest.json");
                    if manifest_path.is_file() {
                        if let Ok(bytes) = crate::util::read_file_bounded(&manifest_path, MAX_MANIFEST_BYTES) {
                            if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&bytes) {
                                if best.as_ref().map(|b| m.updated_at > b.0).unwrap_or(true) {
                                    best = Some((m.updated_at, candidate));
                                }
                            }
                        }
                    }
                }
            }
            if let Some((_, dir)) = best {
                return Ok(dir);
            }
        }
        Err(SyncError::RemoteNotFound)
    }

    fn find_foreign_manifest(&self, expected_vault_id: &str) -> Option<RemoteVaultManifest> {
        let sync_parent = self.base_dir.join("PassVisorSync");
        let entries = fs::read_dir(&sync_parent).ok()?;
        for entry in entries.flatten() {
            let candidate = entry.path();
            let manifest_path = candidate.join("manifest.json");
            if manifest_path.is_file() {
                if let Ok(bytes) = crate::util::read_file_bounded(&manifest_path, MAX_MANIFEST_BYTES) {
                    if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&bytes) {
                        if m.vault_id != expected_vault_id {
                            return Some(m);
                        }
                    }
                }
            }
        }
        None
    }

    // ----------------------------------------------------------------------------
    // 4. atomic_write
    // - Persists bytes via temp file + fsync + Windows-safe atomic rename.
    //
    // Args:
    //   - target: Destination file path.
    //   - bytes: File payload bytes to write.
    //   - allow_overwrite: Whether replacing an existing target file is permitted.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on atomic commit or Provider error on failure.
    // ----------------------------------------------------------------------------
    fn atomic_write(target: &Path, bytes: &[u8], allow_overwrite: bool) -> Result<(), SyncError> {
        crate::util::atomic_write_file(target, bytes, allow_overwrite).map_err(|e| {
            SyncError::Provider(format!("Failed to write '{}': {}", target.display(), e))
        })
    }

    fn list_files_in_subdir(&self, subdir: &str, ext: &str) -> Result<Vec<String>, SyncError> {
        let root = match self.resolve_vault_root() {
            Ok(r) => r,
            Err(SyncError::RemoteNotFound) => return Ok(Vec::new()),
            Err(e) => return Err(e),
        };
        let dir = root.join(subdir);
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let entries = fs::read_dir(&dir)
            .map_err(|e| SyncError::Provider(format!("Failed to list '{}': {}", dir.display(), e)))?;
        let mut names = Vec::new();
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_file() {
                if let Some(name) = p.file_name().and_then(|s| s.to_str()) {
                    if !name.starts_with('.') && name.ends_with(ext) {
                        names.push(name.to_string());
                    }
                }
            }
        }
        names.sort();
        Ok(names)
    }
}

// ============================================================================
// SyncStorageProvider Implementation
// ============================================================================

impl SyncStorageProvider for LocalFolderProvider {
    // ----------------------------------------------------------------------------
    // 5. check_connection
    // - Verifies the base directory exists and is writable via a temp probe file.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //
    // Return:
    //   - Result<(), SyncError>: Ok if directory is accessible and writable.
    // ----------------------------------------------------------------------------
    fn check_connection(&self) -> Result<(), SyncError> {
        fs::create_dir_all(&self.base_dir).map_err(|e| {
            SyncError::Provider(format!(
                "Cannot access folder '{}': {}",
                self.base_dir.display(),
                e
            ))
        })?;
        let probe = self
            .base_dir
            .join(format!(".passvisor_probe_{:016x}.tmp", rand::random::<u64>()));
        {
            let mut f = File::create(&probe).map_err(|e| {
                SyncError::Provider(format!(
                    "Sync folder '{}' is not writable: {}",
                    self.base_dir.display(),
                    e
                ))
            })?;
            f.write_all(b"ok")
                .map_err(|e| SyncError::Provider(format!("Write probe failed: {}", e)))?;
        }
        let _ = fs::remove_file(&probe);
        Ok(())
    }

    // ----------------------------------------------------------------------------
    // 6. read_manifest
    // - Reads and parses `manifest.json` from the vault root or foreign vault dir.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //
    // Return:
    //   - Result<Option<RemoteVaultManifest>, SyncError>: Parsed manifest or None if empty.
    // ----------------------------------------------------------------------------
    fn read_manifest(&self) -> Result<Option<RemoteVaultManifest>, SyncError> {
        let direct = self.base_dir.join("manifest.json");
        if direct.is_file() {
            let bytes = crate::util::read_file_bounded(&direct, MAX_MANIFEST_BYTES).map_err(|e| {
                SyncError::Provider(format!("Failed to read manifest: {}", e))
            })?;
            let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
                .map_err(|e| SyncError::InvalidFormat(format!("Invalid manifest.json: {}", e)))?;
            return Ok(Some(manifest));
        }

        if let Some(ref vid) = self.vault_id {
            let expected = self.base_dir.join("PassVisorSync").join(vid).join("manifest.json");
            if expected.is_file() {
                let bytes = crate::util::read_file_bounded(&expected, MAX_MANIFEST_BYTES).map_err(|e| {
                    SyncError::Provider(format!("Failed to read manifest: {}", e))
                })?;
                let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes).map_err(|e| {
                    SyncError::InvalidFormat(format!("Invalid manifest.json: {}", e))
                })?;
                return Ok(Some(manifest));
            }
            if let Some(foreign) = self.find_foreign_manifest(vid) {
                return Ok(Some(foreign));
            }
            return Ok(None);
        }

        match self.resolve_vault_root() {
            Ok(root) => {
                let mp = root.join("manifest.json");
                let bytes = crate::util::read_file_bounded(&mp, MAX_MANIFEST_BYTES).map_err(|e| {
                    SyncError::Provider(format!("Failed to read manifest: {}", e))
                })?;
                let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes).map_err(|e| {
                    SyncError::InvalidFormat(format!("Invalid manifest.json: {}", e))
                })?;
                Ok(Some(manifest))
            }
            Err(SyncError::RemoteNotFound) => Ok(None),
            Err(e) => Err(e),
        }
    }

    // ----------------------------------------------------------------------------
    // 7. write_manifest
    // - Atomically writes pretty-printed `manifest.json` to the vault directory.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //   - manifest: RemoteVaultManifest to serialize and persist.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful atomic overwrite.
    // ----------------------------------------------------------------------------
    fn write_manifest(&self, manifest: &RemoteVaultManifest) -> Result<(), SyncError> {
        if !crate::util::is_safe_vault_id(&manifest.vault_id) {
            return Err(SyncError::InvalidConfig(
                "Unsafe vault identifier in manifest".to_string(),
            ));
        }
        let root = if self.base_dir.join("manifest.json").is_file() {
            self.base_dir.clone()
        } else {
            self.base_dir.join("PassVisorSync").join(&manifest.vault_id)
        };
        let bytes = serde_json::to_vec_pretty(manifest)
            .map_err(|e| SyncError::Provider(format!("Failed to serialize manifest: {}", e)))?;
        Self::atomic_write(&root.join("manifest.json"), &bytes, true)
    }

    // ----------------------------------------------------------------------------
    // 8. list_deltas
    // - Lists all `.pvdelta` files under the vault's `deltas/` subdirectory.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //
    // Return:
    //   - Result<Vec<RemoteDeltaMeta>, SyncError>: Sorted list of delta descriptors.
    // ----------------------------------------------------------------------------
    fn list_deltas(&self) -> Result<Vec<RemoteDeltaMeta>, SyncError> {
        let names = self.list_files_in_subdir("deltas", ".pvdelta")?;
        Ok(names
            .into_iter()
            .map(|name| RemoteDeltaMeta {
                path: format!("deltas/{}", name),
                name,
            })
            .collect())
    }

    // ----------------------------------------------------------------------------
    // 9. list_checkpoints
    // - Lists all `.pvsync` files under the vault's `checkpoints/` subdirectory.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //
    // Return:
    //   - Result<Vec<String>, SyncError>: Sorted relative checkpoint paths.
    // ----------------------------------------------------------------------------
    fn list_checkpoints(&self) -> Result<Vec<String>, SyncError> {
        let names = self.list_files_in_subdir("checkpoints", ".pvsync")?;
        Ok(names
            .into_iter()
            .map(|name| format!("checkpoints/{}", name))
            .collect())
    }

    // ----------------------------------------------------------------------------
    // 10. download_blob
    // - Reads a sync blob file into a zeroized byte buffer.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //   - remote_path: Relative blob path inside the vault directory.
    //
    // Return:
    //   - Result<Zeroizing<Vec<u8>>, SyncError>: Raw blob contents in zeroized memory.
    // ----------------------------------------------------------------------------
    fn download_blob(&self, remote_path: &str) -> Result<Zeroizing<Vec<u8>>, SyncError> {
        let rel = Self::validate_relative_path(remote_path)?;
        let root = self.resolve_vault_root()?;
        let full = root.join(rel);
        let bytes = crate::util::read_file_bounded(&full, MAX_SYNC_BLOB_BYTES).map_err(|e| {
            SyncError::Provider(format!("Failed to read '{}': {}", full.display(), e))
        })?;
        Ok(Zeroizing::new(bytes))
    }

    // ----------------------------------------------------------------------------
    // 11. upload_blob_immutable
    // - Atomically writes a new immutable sync blob without overwriting existing files.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //   - remote_path: Relative destination path inside the vault directory.
    //   - bytes: Encrypted blob payload bytes.
    //
    // Return:
    //   - Result<(), SyncError>: Ok on successful write.
    // ----------------------------------------------------------------------------
    fn upload_blob_immutable(&self, remote_path: &str, bytes: &[u8]) -> Result<(), SyncError> {
        let rel = Self::validate_relative_path(remote_path)?;
        let root = self.resolve_vault_root().or_else(|e| match e {
            SyncError::RemoteNotFound => {
                if let Some(ref vid) = self.vault_id {
                    Ok(self.base_dir.join("PassVisorSync").join(vid))
                } else {
                    Err(SyncError::RemoteNotFound)
                }
            }
            other => Err(other),
        })?;
        let full = root.join(rel);
        Self::atomic_write(&full, bytes, false)
    }

    // ----------------------------------------------------------------------------
    // 12. delete_old_blobs
    // - Best-effort removal of superseded delta and checkpoint files.
    //
    // Args:
    //   - self: Reference to the LocalFolderProvider.
    //   - paths: Slice of relative blob paths to delete.
    //
    // Return:
    //   - Result<(), SyncError>: Ok after processing all paths.
    // ----------------------------------------------------------------------------
    fn delete_old_blobs(&self, paths: &[String]) -> Result<(), SyncError> {
        let root = self.resolve_vault_root()?;
        for p in paths {
            let rel = Self::validate_relative_path(p)?;
            let full = root.join(rel);
            if full.exists() {
                let _ = fs::remove_file(&full);
            }
        }
        Ok(())
    }

    fn delete_all_remote_data(&self) -> Result<(), SyncError> {
        let root = self.resolve_vault_root()?;
        let mut paths = Vec::new();
        for delta in self.list_deltas()? {
            paths.push(delta.path);
        }
        paths.extend(self.list_checkpoints()?);
        paths.push("manifest.json".to_string());
        for p in &paths {
            let rel = Self::validate_relative_path(p)?;
            let full = root.join(rel);
            match fs::remove_file(&full) {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    return Err(SyncError::Provider(format!(
                        "Failed to delete local sync file '{}': {}",
                        p, e
                    )));
                }
            }
        }
        let _ = fs::remove_dir(root.join("deltas"));
        let _ = fs::remove_dir(root.join("checkpoints"));
        let _ = fs::remove_dir(&root);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_local_folder_rejects_path_traversal_vault_id() {
        let dir = std::env::temp_dir().join(format!(
            "passvisor_lf_test_{}_{:016x}",
            std::process::id(),
            rand::random::<u64>()
        ));
        fs::create_dir_all(&dir).unwrap();

        assert!(matches!(
            LocalFolderProvider::new(&dir.to_string_lossy(), Some("../escape".to_string())),
            Err(SyncError::InvalidConfig(_))
        ));

        let provider = LocalFolderProvider::new(&dir.to_string_lossy(), None).unwrap();
        let bad_manifest = RemoteVaultManifest {
            format_version: 1,
            vault_id: "../escape".to_string(),
            key_version: 1,
            salt_b64: String::new(),
            kdf_memory: 65536,
            kdf_iterations: 3,
            kdf_parallelism: 2,
            verifier_b64: String::new(),
            latest_checkpoint_id: None,
            latest_checkpoint_seq: 0,
            updated_at: 1_700_000_000,
        };
        assert!(matches!(
            provider.write_manifest(&bad_manifest),
            Err(SyncError::InvalidConfig(_))
        ));

        let _ = fs::remove_dir_all(&dir);
    }
}
