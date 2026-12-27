// ============================================================================
// File: mod.rs
// Description: BYOS storage provider registry and factory builder.
// ============================================================================

pub mod gdrive;
pub mod local_folder;
pub mod onedrive;
pub mod s3;
pub mod webdav;

use zeroize::Zeroizing;

use crate::db::SyncConfig;
use super::{SyncError, SyncStorageProvider};
use gdrive::GDriveProvider;
use local_folder::LocalFolderProvider;
use onedrive::OneDriveProvider;
use s3::S3Provider;
use webdav::WebDavProvider;

// ----------------------------------------------------------------------------
// 1. build_provider
// - Instantiates a boxed SyncStorageProvider matching the active SyncConfig.
//
// Args:
//   - config: Decrypted provider configuration enum.
//   - vault_id: Optional local vault ID (None during Device B discovery).
//
// Return:
//   - Result<Box<dyn SyncStorageProvider>, SyncError>: Ready storage provider instance.
// ----------------------------------------------------------------------------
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
        SyncConfig::S3Compatible {
            endpoint,
            region,
            bucket,
            prefix,
            access_key_id,
            secret_access_key,
            force_path_style,
        } => Ok(Box::new(S3Provider::new(
            endpoint,
            region,
            bucket,
            prefix.as_deref(),
            access_key_id,
            Zeroizing::new(secret_access_key.clone()),
            *force_path_style,
            vault_id,
        )?)),
        SyncConfig::OneDrive { .. } => Ok(Box::new(OneDriveProvider::from_config(config)?)),
    }
}
