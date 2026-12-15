// ============================================================================
// File: mod.rs
// Description: Platform-agnostic hardware biometric wrapping abstraction for
//              Windows Hello and Android BiometricPrompt + AndroidKeyStore.
// ============================================================================

#[cfg(target_os = "android")]
pub mod android;
#[cfg(target_os = "windows")]
pub mod windows;

use thiserror::Error;
use zeroize::Zeroizing;

/// Errors returned by OS biometric verification and hardware key wrapping.
#[derive(Debug, Error)]
pub enum BiometricError {
    #[error("Hardware biometric authentication is unavailable: {0}")]
    Unavailable(String),

    #[error("Biometric verification was cancelled by the user")]
    Cancelled,

    #[error("Stored biometric key was invalidated or revoked: {0}")]
    KeyInvalidated(String),

    #[error("Biometric operation failed: {0}")]
    Failed(String),
}

/// Snapshot of device hardware biometric readiness.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BiometricAvailability {
    pub available: bool,
    pub reason: Option<String>,
}

/// Wrapped 32-byte master key blob plus non-secret provider metadata JSON.
#[derive(Debug, Clone)]
pub struct WrappedKeyOutput {
    pub wrapped_key: Vec<u8>,
    pub metadata: String,
}

/// Runtime parameters passed to OS biometric prompt and key binding layers.
#[derive(Debug, Clone)]
pub struct BiometricContext {
    pub vault_id: String,
    pub device_id: String,
    pub prompt_title: String,
    pub prompt_subtitle: String,
    pub prompt_cancel: String,
    pub window_handle: Option<isize>,
}

/// Trait implemented per OS (and mocked in unit tests) for wrapping/unwrapping
/// the 32-byte master key behind hardware authentication.
pub trait BiometricBackend: Send + Sync {
    /// Returns the short frontend platform identifier ("windows", "android", "unsupported").
    fn platform_id(&self) -> &'static str;

    /// Returns the `key_slots.slot_type` value stored in SQLite.
    fn slot_type(&self) -> &'static str;

    /// Checks whether strong hardware biometric authentication is ready on this device.
    fn check_availability(&self) -> BiometricAvailability;

    /// Prompts the OS biometric UI and wraps the 32-byte master key for storage.
    fn wrap_master_key(
        &self,
        ctx: &BiometricContext,
        master_key: &[u8; 32],
    ) -> Result<WrappedKeyOutput, BiometricError>;

    /// Prompts the OS biometric UI and unwraps the stored 32-byte master key.
    fn unwrap_master_key(
        &self,
        ctx: &BiometricContext,
        wrapped_key: &[u8],
        metadata: &str,
    ) -> Result<Zeroizing<[u8; 32]>, BiometricError>;

    /// Deletes any OS-managed hardware key material (best-effort cleanup).
    fn delete_os_key(&self, ctx: &BiometricContext, metadata: &str) -> Result<(), BiometricError>;
}

// ----------------------------------------------------------------------------
// 1. default_backend
// - Returns the compiled platform biometric backend for the host OS.
//
// Args:
//   - None.
//
// Return:
//   - Box<dyn BiometricBackend>: Platform backend implementation.
// ----------------------------------------------------------------------------
pub fn default_backend() -> Box<dyn BiometricBackend> {
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsBiometricBackend)
    }
    #[cfg(target_os = "android")]
    {
        Box::new(android::AndroidBiometricBackend)
    }
    #[cfg(not(any(target_os = "windows", target_os = "android")))]
    {
        Box::new(UnsupportedBiometricBackend)
    }
}

// ----------------------------------------------------------------------------
// 2. key_alias_for_vault
// - Builds a deterministic, filesystem/keystore-safe key alias bound to `vault_id`.
//
// Args:
//   - vault_id: Persistent UUID v4 identifier from vault_meta.
//
// Return:
//   - String: Sanitized deterministic key alias.
// ----------------------------------------------------------------------------
pub fn key_alias_for_vault(vault_id: &str) -> String {
    let sanitized: String = vault_id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if sanitized.is_empty() {
        "passvisor_bio_default".to_string()
    } else {
        format!("passvisor_bio_{}", sanitized)
    }
}

#[cfg(not(any(target_os = "windows", target_os = "android")))]
struct UnsupportedBiometricBackend;

#[cfg(not(any(target_os = "windows", target_os = "android")))]
impl BiometricBackend for UnsupportedBiometricBackend {
    fn platform_id(&self) -> &'static str {
        "unsupported"
    }

    fn slot_type(&self) -> &'static str {
        "unsupported"
    }

    fn check_availability(&self) -> BiometricAvailability {
        BiometricAvailability {
            available: false,
            reason: Some("unsupported_platform".to_string()),
        }
    }

    fn wrap_master_key(
        &self,
        _ctx: &BiometricContext,
        _master_key: &[u8; 32],
    ) -> Result<WrappedKeyOutput, BiometricError> {
        Err(BiometricError::Unavailable(
            "Biometric unlock is not supported on this platform".to_string(),
        ))
    }

    fn unwrap_master_key(
        &self,
        _ctx: &BiometricContext,
        _wrapped_key: &[u8],
        _metadata: &str,
    ) -> Result<Zeroizing<[u8; 32]>, BiometricError> {
        Err(BiometricError::Unavailable(
            "Biometric unlock is not supported on this platform".to_string(),
        ))
    }

    fn delete_os_key(&self, _ctx: &BiometricContext, _metadata: &str) -> Result<(), BiometricError> {
        Ok(())
    }
}
