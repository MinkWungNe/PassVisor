// ============================================================================
// File: mod.rs
// Description: BYOS storage provider registry and factory builder.
// ============================================================================

pub mod gdrive;
pub mod local_folder;
pub mod webdav;

use zeroize::Zeroizing;

use crate::db::SyncConfig;
use super::{SyncError, SyncStorageProvider};
use gdrive::GDriveProvider;
use local_folder::LocalFolderProvider;
use webdav::WebDavProvider;

pub fn build_provider(
    config: &SyncConfig,
    vault_id: Option<String>,
) -> Result<Box<dyn SyncStorageProvider>, SyncError> {
    match config {
        SyncConfig::LocalFolder { folder_path } => {
            Ok(Box::new(LocalFolderProvider::new(folder_path, vault_id)?))
        }
        SyncConfig::WebDav {
            url,
            username,
            password,
        } => Ok(Box::new(WebDavProvider::new(
            url,
            username,
            Zeroizing::new(password.clone()),
            vault_id,
        )?)),
        SyncConfig::GDrive { .. } => Ok(Box::new(GDriveProvider::from_config(config)?)),
    }
}
