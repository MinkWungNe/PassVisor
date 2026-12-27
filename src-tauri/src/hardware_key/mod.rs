// ============================================================================
// File: mod.rs
// Description: Zero-Knowledge hardware security key (FIDO2 / WebAuthn
//              hmac-secret) abstraction for unlocking PassVisor vaults using
//              physical keys (YubiKey, SoloKey, Nitrokey) via `key_slots`.
// ============================================================================

#[cfg(target_os = "windows")]
pub mod windows;

use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use thiserror::Error;
use zeroize::Zeroizing;

use crate::crypto::cipher;

type HmacSha256 = Hmac<Sha256>;

pub const FIDO2_SLOT_TYPE: &str = "fido2_hmac_secret";
pub const FIDO2_RP_ID: &str = "passvisor.local";
pub const FIDO2_RP_NAME: &str = "PassVisor Vault";
pub const MAX_HARDWARE_KEYS: usize = 5;

#[derive(Debug, Error)]
pub enum HardwareKeyError {
    #[error("Hardware security key authentication is unavailable: {0}")]
    Unavailable(String),

    #[error("Hardware security key prompt was cancelled by the user")]
    Cancelled,

    #[error("Security key does not support FIDO2 hmac-secret / PRF extension")]
    UnsupportedExtension,

    #[error("Hardware security key operation failed: {0}")]
    Failed(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HardwareKeyAvailability {
    pub available: bool,
    pub reason: Option<String>,
}

/// Non-secret metadata stored in `key_slots.metadata` for a registered FIDO2 key.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HardwareKeySlotMeta {
    pub credential_id_b64: String,
    pub hmac_salt_b64: String,
    pub label: String,
    pub rp_id: String,
    pub created_at: i64,
}

/// Safe summary exposed to the frontend UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HardwareKeySummary {
    pub id: String,
    pub label: String,
    pub created_at: i64,
}

/// Output returned after registering a new FIDO2 credential with `hmac-secret`.
pub struct RegisteredFido2Key {
    pub credential_id: Vec<u8>,
    pub hmac_secret: Zeroizing<[u8; 32]>,
}

/// Input candidate passed when unlocking with any of the enrolled FIDO2 keys.
#[derive(Debug, Clone)]
pub struct Fido2AssertionCandidate {
    pub slot_id: String,
    pub credential_id: Vec<u8>,
    pub hmac_salt: [u8; 32],
}

/// Output returned after a successful FIDO2 assertion.
pub struct Fido2AssertionOutput {
    pub credential_id: Vec<u8>,
    pub hmac_secret: Zeroizing<[u8; 32]>,
}

// ----------------------------------------------------------------------------
// 1. HardwareKeyBackend
// - Platform abstraction for FIDO2 `hmac-secret` hardware security key
//   availability checks, registration, and assertion.
// ----------------------------------------------------------------------------
pub trait HardwareKeyBackend: Send + Sync {
    fn platform_id(&self) -> &'static str;
    fn check_availability(&self) -> HardwareKeyAvailability;

    fn register_hmac_key(
        &self,
        window_handle: Option<isize>,
        user_id: &[u8],
        label: &str,
        hmac_salt: &[u8; 32],
    ) -> Result<RegisteredFido2Key, HardwareKeyError>;

    fn get_hmac_secret(
        &self,
        window_handle: Option<isize>,
        candidates: &[Fido2AssertionCandidate],
    ) -> Result<Fido2AssertionOutput, HardwareKeyError>;
}

pub struct UnsupportedHardwareKeyBackend;

impl HardwareKeyBackend for UnsupportedHardwareKeyBackend {
    fn platform_id(&self) -> &'static str {
        "unsupported"
    }

    fn check_availability(&self) -> HardwareKeyAvailability {
        HardwareKeyAvailability {
            available: false,
            reason: Some("FIDO2 hardware key unlock is currently supported on Windows 10/11.".to_string()),
        }
    }

    fn register_hmac_key(
        &self,
        _window_handle: Option<isize>,
        _user_id: &[u8],
        _label: &str,
        _hmac_salt: &[u8; 32],
    ) -> Result<RegisteredFido2Key, HardwareKeyError> {
        Err(HardwareKeyError::Unavailable("unsupported_platform".to_string()))
    }

    fn get_hmac_secret(
        &self,
        _window_handle: Option<isize>,
        _candidates: &[Fido2AssertionCandidate],
    ) -> Result<Fido2AssertionOutput, HardwareKeyError> {
        Err(HardwareKeyError::Unavailable("unsupported_platform".to_string()))
    }
}

// ----------------------------------------------------------------------------
// 2. default_backend
// - Returns the compiled platform-specific `HardwareKeyBackend` implementation
//   (Windows WebAuthn on Windows, unsupported stub on other platforms).
//
// Args:
//   - None
//
// Return:
//   - Box<dyn HardwareKeyBackend>: Active hardware security key backend.
// ----------------------------------------------------------------------------
pub fn default_backend() -> Box<dyn HardwareKeyBackend> {
    #[cfg(target_os = "windows")]
    {
        Box::new(windows::WindowsWebAuthnBackend)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Box::new(UnsupportedHardwareKeyBackend)
    }
}

// ----------------------------------------------------------------------------
// 3. derive_fido2_kek
// - Derives a 32-byte Key Encryption Key (KEK) from a FIDO2 `hmac-secret`
//   output via HKDF-SHA256 bound to `vault_id` and `slot_id`.
//
// Args:
//   - hmac_secret: 32-byte secret output from the hardware security key.
//   - vault_id: Unique vault identifier used as HKDF salt.
//   - slot_id: Key slot identifier bound into HKDF info.
//
// Return:
//   - Zeroizing<[u8; 32]>: Derived 32-byte KEK in zeroized memory.
// ----------------------------------------------------------------------------
pub fn derive_fido2_kek(
    hmac_secret: &[u8; 32],
    vault_id: &str,
    slot_id: &str,
) -> Zeroizing<[u8; 32]> {
    // HKDF-Extract(salt = vault_id, IKM = hmac_secret)
    let mut extract = HmacSha256::new_from_slice(vault_id.as_bytes()).expect("HMAC accepts any key");
    extract.update(hmac_secret);
    let mut prk = Zeroizing::new([0u8; 32]);
    prk.copy_from_slice(&extract.finalize().into_bytes());

    // HKDF-Expand(PRK, info = "passvisor-fido2-slot-v1|" || slot_id || 0x01, L = 32)
    let mut expand = HmacSha256::new_from_slice(&*prk).expect("HMAC accepts any key");
    expand.update(b"passvisor-fido2-slot-v1|");
    expand.update(slot_id.as_bytes());
    expand.update(&[0x01]);
    let okm = expand.finalize().into_bytes();

    let mut kek = Zeroizing::new([0u8; 32]);
    kek.copy_from_slice(&okm);
    kek
}

fn slot_aad(vault_id: &str, slot_id: &str, key_version: i64) -> Vec<u8> {
    format!("passvisor:fido2:v1|{}|{}|{}", vault_id, slot_id, key_version).into_bytes()
}

// ----------------------------------------------------------------------------
// 4. wrap_master_key_with_fido2
// - Wraps the 32-byte Vault Master Key using XChaCha20-Poly1305 with a FIDO2-
//   derived KEK and AAD bound to `vault_id`, `slot_id`, and `key_version`.
//
// Args:
//   - hmac_secret: 32-byte FIDO2 `hmac-secret` output.
//   - master_key: 32-byte vault master key to wrap.
//   - vault_id: Vault identifier bound into KEK and AAD.
//   - slot_id: Hardware key slot identifier.
//   - key_version: Active vault key version bound into AAD.
//
// Return:
//   - Result<Vec<u8>, HardwareKeyError>: Encrypted key-slot envelope or error.
// ----------------------------------------------------------------------------
pub fn wrap_master_key_with_fido2(
    hmac_secret: &[u8; 32],
    master_key: &[u8; 32],
    vault_id: &str,
    slot_id: &str,
    key_version: i64,
) -> Result<Vec<u8>, HardwareKeyError> {
    let kek = derive_fido2_kek(hmac_secret, vault_id, slot_id);
    let aad = slot_aad(vault_id, slot_id, key_version);
    cipher::encrypt_with_aad(&kek, master_key, &aad)
        .map_err(|e| HardwareKeyError::Failed(e.to_string()))
}

// ----------------------------------------------------------------------------
// 5. unwrap_master_key_with_fido2
// - Unwraps and authenticates the 32-byte Vault Master Key using a FIDO2-
//   derived KEK and AAD bound to `vault_id`, `slot_id`, and `key_version`.
//
// Args:
//   - hmac_secret: 32-byte FIDO2 `hmac-secret` output.
//   - wrapped_key: Encrypted key-slot envelope bytes.
//   - vault_id: Vault identifier bound into KEK and AAD.
//   - slot_id: Hardware key slot identifier.
//   - key_version: Expected vault key version bound into AAD.
//
// Return:
//   - Result<Zeroizing<[u8; 32]>, HardwareKeyError>: Unwrapped 32-byte master key or error.
// ----------------------------------------------------------------------------
pub fn unwrap_master_key_with_fido2(
    hmac_secret: &[u8; 32],
    wrapped_key: &[u8],
    vault_id: &str,
    slot_id: &str,
    key_version: i64,
) -> Result<Zeroizing<[u8; 32]>, HardwareKeyError> {
    let kek = derive_fido2_kek(hmac_secret, vault_id, slot_id);
    let aad = slot_aad(vault_id, slot_id, key_version);
    let raw = cipher::decrypt_with_aad(&kek, wrapped_key, &aad)
        .map_err(|e| HardwareKeyError::Failed(e.to_string()))?;
    if raw.len() != 32 {
        return Err(HardwareKeyError::Failed(
            "Invalid unwrapped master key length".to_string(),
        ));
    }
    let mut out = Zeroizing::new([0u8; 32]);
    out.copy_from_slice(&raw);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use crate::crypto::KdfParams;
    use crate::db;

    #[test]
    fn test_fido2_kek_wrap_unwrap_and_aad_binding() {
        let secret = [0xABu8; 32];
        let master_key = [0x42u8; 32];
        let wrapped =
            wrap_master_key_with_fido2(&secret, &master_key, "vault-1", "slot-1", 1).unwrap();

        let unwrapped =
            unwrap_master_key_with_fido2(&secret, &wrapped, "vault-1", "slot-1", 1).unwrap();
        assert_eq!(*unwrapped, master_key);

        // Wrong secret rejected
        assert!(unwrap_master_key_with_fido2(&[0xCDu8; 32], &wrapped, "vault-1", "slot-1", 1).is_err());
        // Wrong key_version (AAD mismatch) rejected
        assert!(unwrap_master_key_with_fido2(&secret, &wrapped, "vault-1", "slot-1", 2).is_err());
        // Wrong slot_id rejected
        assert!(unwrap_master_key_with_fido2(&secret, &wrapped, "vault-1", "slot-2", 1).is_err());
    }

    #[test]
    fn test_multi_slot_hardware_keys_and_key_version_revocation() {
        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let master_key = [0x11u8; 32];
        db::initialize_vault(&conn, &master_key, &[0x22u8; 16], &KdfParams::default()).unwrap();

        db::insert_key_slot(&conn, "hw-1", FIDO2_SLOT_TYPE, &[1, 2, 3], r#"{"label":"YubiKey 1"}"#, 1).unwrap();
        db::insert_key_slot(&conn, "hw-2", FIDO2_SLOT_TYPE, &[4, 5, 6], r#"{"label":"YubiKey 2"}"#, 1).unwrap();
        // Coexists cleanly with biometric slot
        db::upsert_key_slot(&conn, "windows_hello", &[7, 8, 9], "{}", 1).unwrap();

        let slots = db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE).unwrap();
        assert_eq!(slots.len(), 2);

        assert!(db::delete_key_slot_by_id(&conn, "hw-1", FIDO2_SLOT_TYPE).unwrap());
        assert_eq!(db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE).unwrap().len(), 1);

        // Rotating master key bumps key_version and invalidates stale slots
        db::rotate_master_key(&conn, &master_key, &[0x99u8; 32], &[0x33u8; 16], &KdfParams::default()).unwrap();
        assert!(db::list_valid_key_slots(&conn, FIDO2_SLOT_TYPE).unwrap().is_empty());
    }
}
