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
                        if let Ok(bytes) = fs::read(&manifest_path) {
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
                if let Ok(bytes) = fs::read(&manifest_path) {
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
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent).map_err(|e| {
                SyncError::Provider(format!("Failed to create directory '{}': {}", parent.display(), e))
            })?;
        }

        let rand_suffix: u64 = rand::random();
        let file_name = target
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or("blob");
        let tmp_path = target.with_file_name(format!(".{}.tmp.{:016x}", file_name, rand_suffix));

        {
            let mut f = File::create(&tmp_path).map_err(|e| {
                SyncError::Provider(format!("Failed to create temp file '{}': {}", tmp_path.display(), e))
            })?;
            f.write_all(bytes).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                SyncError::Provider(format!("Failed to write temp file: {}", e))
            })?;
            f.sync_all().map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                SyncError::Provider(format!("Failed to flush temp file: {}", e))
            })?;
        }

        if !target.exists() {
            return fs::rename(&tmp_path, target).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                SyncError::Provider(format!("Failed to finalize '{}': {}", target.display(), e))
            });
        }

        if !allow_overwrite {
            let _ = fs::remove_file(&tmp_path);
            return Err(SyncError::Provider(format!(
                "Immutable blob '{}' already exists",
                target.display()
            )));
        }

        // Windows-safe atomic overwrite using backup swap
        let bak_path = target.with_file_name(format!(".{}.bak.{:016x}", file_name, rand_suffix));
        fs::rename(target, &bak_path).map_err(|e| {
            let _ = fs::remove_file(&tmp_path);
            SyncError::Provider(format!("Failed to rotate target '{}': {}", target.display(), e))
        })?;
        match fs::rename(&tmp_path, target) {
            Ok(()) => {
                let _ = fs::remove_file(&bak_path);
                Ok(())
            }
            Err(e) => {
                let _ = fs::rename(&bak_path, target);
                let _ = fs::remove_file(&tmp_path);
                Err(SyncError::Provider(format!(
                    "Failed to replace '{}': {}",
                    target.display(),
                    e
                )))
            }
        }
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
            let bytes = fs::read(&direct).map_err(|e| {
                SyncError::Provider(format!("Failed to read manifest: {}", e))
            })?;
            let manifest: RemoteVaultManifest = serde_json::from_slice(&bytes)
                .map_err(|e| SyncError::InvalidFormat(format!("Invalid manifest.json: {}", e)))?;
            return Ok(Some(manifest));
        }

        if let Some(ref vid) = self.vault_id {
            let expected = self.base_dir.join("PassVisorSync").join(vid).join("manifest.json");
            if expected.is_file() {
                let bytes = fs::read(&expected).map_err(|e| {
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
                let bytes = fs::read(&mp).map_err(|e| {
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
        let bytes = fs::read(&full).map_err(|e| {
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
}
