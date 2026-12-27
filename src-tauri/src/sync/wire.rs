// ============================================================================
// File: wire.rs
// Description: Encrypted `.pvsync` checkpoint and `.pvdelta` delta envelopes
//              with AAD-bound XChaCha20-Poly1305 verification and manifest schema.
// ============================================================================

use serde::{Deserialize, Serialize};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use crate::crypto::{
    cipher, CryptoError, KdfParams, MAX_KDF_ITERATIONS, MAX_KDF_MEMORY_KIB, MAX_KDF_PARALLELISM,
};
use crate::db::{RawAttachmentRow, RawCategoryRow, RawEntryRow};
use super::encoding::{base64_decode, base64_encode};
use super::SyncError;

// ============================================================================
// Constants & Remote Manifest Schema
// ============================================================================

pub const SYNC_FORMAT_VERSION: u32 = 1;
pub const PVSYNC_FORMAT_ID: &str = "passvisor-pvsync";
pub const PVDELTA_FORMAT_ID: &str = "passvisor-pvdelta";

/// Non-secret remote vault header stored in `manifest.json`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RemoteVaultManifest {
    pub format_version: u32,
    pub vault_id: String,
    pub key_version: i64,
    pub salt_b64: String,
    pub kdf_memory: u32,
    pub kdf_iterations: u32,
    pub kdf_parallelism: u32,
    pub verifier_b64: String,
    pub latest_checkpoint_id: Option<String>,
    pub latest_checkpoint_seq: u64,
    pub updated_at: i64,
}

pub fn is_safe_checkpoint_id(id: &str) -> bool {
    let trimmed = id.trim();
    if trimmed.is_empty() || trimmed.len() > 128 || trimmed != id {
        return false;
    }
    if !trimmed.ends_with(".pvsync")
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return false;
    }
    trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.'))
}

impl RemoteVaultManifest {
    // ----------------------------------------------------------------------------
    // 1. validate_and_decode
    // - Validates manifest version, KDF safety bounds, and decodes salt/verifier.
    //
    // Args:
    //   - self: Reference to the parsed RemoteVaultManifest.
    //
    // Return:
    //   - Result<([u8; 16], Vec<u8>, KdfParams), SyncError>: Decoded salt, verifier, and KDF parameters.
    // ----------------------------------------------------------------------------
    pub fn validate_and_decode(&self) -> Result<([u8; 16], Vec<u8>, KdfParams), SyncError> {
        if self.format_version != SYNC_FORMAT_VERSION {
            return Err(SyncError::InvalidFormat(format!(
                "Unsupported remote sync manifest version {}",
                self.format_version
            )));
        }
        if !crate::util::is_safe_vault_id(&self.vault_id) || self.key_version < 1 {
            return Err(SyncError::InvalidFormat(
                "Invalid vault identifier or key_version in remote manifest".to_string(),
            ));
        }
        if let Some(ref ckpt_id) = self.latest_checkpoint_id {
            if !is_safe_checkpoint_id(ckpt_id) {
                return Err(SyncError::InvalidFormat(
                    "Invalid checkpoint identifier in remote manifest".to_string(),
                ));
            }
        }
        if self.kdf_memory == 0
            || self.kdf_memory > MAX_KDF_MEMORY_KIB
            || self.kdf_iterations == 0
            || self.kdf_iterations > MAX_KDF_ITERATIONS
            || self.kdf_parallelism == 0
            || self.kdf_parallelism > MAX_KDF_PARALLELISM
        {
            return Err(SyncError::InvalidFormat(
                "Remote manifest KDF parameters exceed safety bounds".to_string(),
            ));
        }

        let salt_bytes = base64_decode(&self.salt_b64)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid manifest salt: {}", e)))?;
        if salt_bytes.len() != 16 {
            return Err(SyncError::InvalidFormat(
                "Remote manifest salt must be 16 bytes".to_string(),
            ));
        }
        let mut salt = [0u8; 16];
        salt.copy_from_slice(&salt_bytes);

        let verifier = base64_decode(&self.verifier_b64)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid manifest verifier: {}", e)))?;
        if verifier.len() < cipher::MIN_PAYLOAD_LENGTH {
            return Err(SyncError::InvalidFormat(
                "Remote manifest verifier payload is too short".to_string(),
            ));
        }

        Ok((
            salt,
            verifier,
            KdfParams {
                memory_kib: self.kdf_memory,
                iterations: self.kdf_iterations,
                parallelism: self.kdf_parallelism,
            },
        ))
    }
}

// ============================================================================
// Wire Record Types
// ============================================================================

/// Remote delta descriptor returned by provider listing.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RemoteDeltaMeta {
    pub path: String,
    pub name: String,
}

/// Wire representation of a single vault entry (inner secret stays AEAD-encrypted).
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct SyncEntryRecord {
    #[zeroize(skip)]
    pub id: String,
    pub title: String,
    #[zeroize(skip)]
    pub category: String,
    #[zeroize(skip)]
    pub is_favorite: bool,
    pub encrypted_data_b64: String,
    #[zeroize(skip)]
    pub created_at: i64,
    #[zeroize(skip)]
    pub updated_at: i64,
    #[zeroize(skip)]
    pub deleted_at: Option<i64>,
    #[zeroize(skip)]
    pub purged_at: Option<i64>,
    #[zeroize(skip)]
    pub revision: i64,
    #[zeroize(skip)]
    pub updated_by: String,
}

impl SyncEntryRecord {
    // ----------------------------------------------------------------------------
    // 2. from_raw
    // - Converts a database RawEntryRow into a serializable SyncEntryRecord.
    //
    // Args:
    //   - row: Reference to the raw SQLite entry row.
    //
    // Return:
    //   - Self: Wire-formatted entry record with Base64-encoded ciphertext.
    // ----------------------------------------------------------------------------
    pub fn from_raw(row: &RawEntryRow) -> Self {
        Self {
            id: row.id.clone(),
            title: row.title.clone(),
            category: row.category.clone(),
            is_favorite: row.is_favorite,
            encrypted_data_b64: base64_encode(&row.encrypted_data),
            created_at: row.created_at,
            updated_at: row.updated_at,
            deleted_at: row.deleted_at,
            purged_at: row.purged_at,
            revision: row.revision,
            updated_by: row.updated_by.clone(),
        }
    }

    // ----------------------------------------------------------------------------
    // 3. decode_encrypted_data
    // - Decodes the Base64-encoded AEAD ciphertext back into raw bytes.
    //
    // Args:
    //   - self: Reference to the SyncEntryRecord.
    //
    // Return:
    //   - Result<Vec<u8>, SyncError>: Decoded ciphertext bytes (empty if purged).
    // ----------------------------------------------------------------------------
    pub fn decode_encrypted_data(&self) -> Result<Vec<u8>, SyncError> {
        if self.encrypted_data_b64.is_empty() {
            return Ok(Vec::new());
        }
        base64_decode(&self.encrypted_data_b64)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid entry ciphertext base64: {}", e)))
    }
}

/// Wire representation of a custom category or category tombstone.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SyncCategoryRecord {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
    pub revision: i64,
    pub updated_by: String,
}

impl From<&RawCategoryRow> for SyncCategoryRecord {
    fn from(row: &RawCategoryRow) -> Self {
        Self {
            id: row.id.clone(),
            name: row.name.clone(),
            created_at: row.created_at,
            updated_at: row.updated_at,
            deleted_at: row.deleted_at,
            revision: row.revision,
            updated_by: row.updated_by.clone(),
        }
    }
}

/// Wire representation of an encrypted file attachment or tombstone.
#[derive(Clone, Serialize, Deserialize, PartialEq, Eq, Zeroize, ZeroizeOnDrop)]
pub struct SyncAttachmentRecord {
    #[zeroize(skip)]
    pub id: String,
    #[zeroize(skip)]
    pub entry_id: String,
    #[zeroize(skip)]
    pub filename: String,
    #[zeroize(skip)]
    pub mime_type: String,
    #[zeroize(skip)]
    pub size_bytes: usize,
    pub encrypted_blob_b64: String,
    #[zeroize(skip)]
    pub created_at: i64,
    #[zeroize(skip)]
    pub updated_at: i64,
    #[zeroize(skip)]
    pub deleted_at: Option<i64>,
    #[zeroize(skip)]
    pub revision: i64,
    #[zeroize(skip)]
    pub updated_by: String,
}

impl SyncAttachmentRecord {
    // ----------------------------------------------------------------------------
    // 4. from_raw
    // - Converts a database RawAttachmentRow into a serializable SyncAttachmentRecord.
    //
    // Args:
    //   - row: Reference to the raw SQLite attachment row.
    //
    // Return:
    //   - Self: Wire-formatted attachment record with Base64-encoded blob.
    // ----------------------------------------------------------------------------
    pub fn from_raw(row: &RawAttachmentRow) -> Self {
        Self {
            id: row.id.clone(),
            entry_id: row.entry_id.clone(),
            filename: row.filename.clone(),
            mime_type: row.mime_type.clone(),
            size_bytes: row.size_bytes,
            encrypted_blob_b64: base64_encode(&row.encrypted_blob),
            created_at: row.created_at,
            updated_at: row.updated_at,
            deleted_at: row.deleted_at,
            revision: row.revision,
            updated_by: row.updated_by.clone(),
        }
    }

    // ----------------------------------------------------------------------------
    // 5. decode_encrypted_blob
    // - Decodes the Base64-encoded attachment ciphertext into raw bytes.
    //
    // Args:
    //   - self: Reference to the SyncAttachmentRecord.
    //
    // Return:
    //   - Result<Vec<u8>, SyncError>: Decoded ciphertext bytes (empty if deleted).
    // ----------------------------------------------------------------------------
    pub fn decode_encrypted_blob(&self) -> Result<Vec<u8>, SyncError> {
        if self.encrypted_blob_b64.is_empty() {
            return Ok(Vec::new());
        }
        base64_decode(&self.encrypted_blob_b64)
            .map_err(|e| SyncError::InvalidFormat(format!("Invalid attachment blob base64: {}", e)))
    }
}

// ============================================================================
// Sync Payloads & AEAD Envelope Sealing
// ============================================================================

/// Full checkpoint payload encrypted inside `.pvsync`.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct SyncCheckpointPayload {
    #[zeroize(skip)]
    pub vault_id: String,
    #[zeroize(skip)]
    pub key_version: i64,
    #[zeroize(skip)]
    pub checkpoint_seq: u64,
    #[zeroize(skip)]
    pub created_at: i64,
    pub entries: Vec<SyncEntryRecord>,
    #[zeroize(skip)]
    pub categories: Vec<SyncCategoryRecord>,
    #[serde(default)]
    pub attachments: Vec<SyncAttachmentRecord>,
}

/// Incremental append-only delta payload encrypted inside `.pvdelta`.
#[derive(Clone, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct SyncDeltaPayload {
    #[zeroize(skip)]
    pub vault_id: String,
    #[zeroize(skip)]
    pub key_version: i64,
    #[zeroize(skip)]
    pub device_id: String,
    #[zeroize(skip)]
    pub seq: u64,
    #[zeroize(skip)]
    pub created_at: i64,
    pub entries: Vec<SyncEntryRecord>,
    #[zeroize(skip)]
    pub categories: Vec<SyncCategoryRecord>,
    #[serde(default)]
    pub attachments: Vec<SyncAttachmentRecord>,
}

/// Public envelope header wrapping AEAD-encrypted sync blobs.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncBlobEnvelope {
    pub format: String,
    pub version: u32,
    pub vault_id: String,
    pub key_version: i64,
    pub ciphertext_b64: String,
}

fn build_envelope_aad(format: &str, version: u32, vault_id: &str, key_version: i64) -> Vec<u8> {
    format!("{}|v{}|{}|kv{}", format, version, vault_id, key_version).into_bytes()
}

// ----------------------------------------------------------------------------
// 6. peek_envelope_header
// - Parses and version-checks the unencrypted outer sync envelope header.
//
// Args:
//   - raw_bytes: Raw JSON-encoded envelope bytes.
//
// Return:
//   - Result<SyncBlobEnvelope, SyncError>: Parsed envelope header metadata.
// ----------------------------------------------------------------------------
pub fn peek_envelope_header(raw_bytes: &[u8]) -> Result<SyncBlobEnvelope, SyncError> {
    let env: SyncBlobEnvelope = serde_json::from_slice(raw_bytes)
        .map_err(|e| SyncError::InvalidFormat(format!("Malformed sync envelope: {}", e)))?;
    if env.version != SYNC_FORMAT_VERSION {
        return Err(SyncError::InvalidFormat(format!(
            "Unsupported sync blob version {}",
            env.version
        )));
    }
    Ok(env)
}

fn seal_envelope<T: Serialize>(
    format_id: &str,
    vault_id: &str,
    key_version: i64,
    master_key: &[u8; 32],
    payload: &T,
) -> Result<Vec<u8>, SyncError> {
    let plaintext = Zeroizing::new(
        serde_json::to_vec(payload)
            .map_err(|e| SyncError::InvalidFormat(format!("Serialize failed: {}", e)))?,
    );
    let aad = build_envelope_aad(format_id, SYNC_FORMAT_VERSION, vault_id, key_version);
    let encrypted = cipher::encrypt_with_aad(master_key, &plaintext, &aad)?;
    let envelope = SyncBlobEnvelope {
        format: format_id.to_string(),
        version: SYNC_FORMAT_VERSION,
        vault_id: vault_id.to_string(),
        key_version,
        ciphertext_b64: base64_encode(&encrypted),
    };
    serde_json::to_vec(&envelope)
        .map_err(|e| SyncError::InvalidFormat(format!("Envelope serialize failed: {}", e)))
}

fn open_envelope<T: for<'de> Deserialize<'de>>(
    expected_format: &str,
    expected_vault_id: &str,
    expected_key_version: i64,
    master_key: &[u8; 32],
    raw_bytes: &[u8],
) -> Result<T, SyncError> {
    let envelope = peek_envelope_header(raw_bytes)?;
    if envelope.format != expected_format {
        return Err(SyncError::InvalidFormat(format!(
            "Expected sync format '{}', found '{}'",
            expected_format, envelope.format
        )));
    }
    if envelope.vault_id != expected_vault_id {
        return Err(SyncError::VaultMismatch(format!(
            "Remote blob belongs to vault '{}', expected '{}'",
            envelope.vault_id, expected_vault_id
        )));
    }
    if envelope.key_version > expected_key_version {
        return Err(SyncError::MasterPasswordChangedRemotely(format!(
            "Remote blob uses key_version {} (local is {})",
            envelope.key_version, expected_key_version
        )));
    }
    if envelope.key_version != expected_key_version {
        return Err(SyncError::InvalidFormat(format!(
            "Stale sync blob key_version {} (expected {})",
            envelope.key_version, expected_key_version
        )));
    }

    let ciphertext = base64_decode(&envelope.ciphertext_b64)
        .map_err(|e| SyncError::InvalidFormat(format!("Invalid envelope ciphertext: {}", e)))?;
    let aad = build_envelope_aad(
        expected_format,
        envelope.version,
        &envelope.vault_id,
        envelope.key_version,
    );
    let plaintext = cipher::decrypt_with_aad(master_key, &ciphertext, &aad).map_err(|e| match e {
        CryptoError::DecryptionFailed => {
            SyncError::Crypto("Failed to authenticate remote sync blob".to_string())
        }
        other => SyncError::Crypto(other.to_string()),
    })?;

    let decoded: T = serde_json::from_slice(&plaintext)
        .map_err(|e| SyncError::InvalidFormat(format!("Malformed decrypted sync payload: {}", e)))?;
    Ok(decoded)
}

// ----------------------------------------------------------------------------
// 7. seal_checkpoint
// - Encrypts and authenticates a SyncCheckpointPayload into a `.pvsync` envelope.
//
// Args:
//   - master_key: 32-byte vault master key.
//   - payload: Full checkpoint payload to seal.
//
// Return:
//   - Result<Vec<u8>, SyncError>: JSON-serialized AEAD envelope bytes.
// ----------------------------------------------------------------------------
pub fn seal_checkpoint(
    master_key: &[u8; 32],
    payload: &SyncCheckpointPayload,
) -> Result<Vec<u8>, SyncError> {
    seal_envelope(
        PVSYNC_FORMAT_ID,
        &payload.vault_id,
        payload.key_version,
        master_key,
        payload,
    )
}

// ----------------------------------------------------------------------------
// 8. open_checkpoint
// - Authenticates, decrypts, and validates a `.pvsync` checkpoint envelope.
//
// Args:
//   - master_key: 32-byte vault master key.
//   - expected_vault_id: Expected vault identifier bound in AAD.
//   - expected_key_version: Expected key version bound in AAD.
//   - raw_bytes: Raw `.pvsync` envelope bytes.
//
// Return:
//   - Result<SyncCheckpointPayload, SyncError>: Verified checkpoint payload.
// ----------------------------------------------------------------------------
pub fn open_checkpoint(
    master_key: &[u8; 32],
    expected_vault_id: &str,
    expected_key_version: i64,
    raw_bytes: &[u8],
) -> Result<SyncCheckpointPayload, SyncError> {
    let payload = open_envelope::<SyncCheckpointPayload>(
        PVSYNC_FORMAT_ID,
        expected_vault_id,
        expected_key_version,
        master_key,
        raw_bytes,
    )?;
    if payload.vault_id != expected_vault_id || payload.key_version != expected_key_version {
        return Err(SyncError::InvalidFormat(
            "Inner checkpoint metadata does not match envelope header".to_string(),
        ));
    }
    Ok(payload)
}

// ----------------------------------------------------------------------------
// 9. seal_delta
// - Encrypts and authenticates a SyncDeltaPayload into a `.pvdelta` envelope.
//
// Args:
//   - master_key: 32-byte vault master key.
//   - payload: Incremental delta payload to seal.
//
// Return:
//   - Result<Vec<u8>, SyncError>: JSON-serialized AEAD envelope bytes.
// ----------------------------------------------------------------------------
pub fn seal_delta(master_key: &[u8; 32], payload: &SyncDeltaPayload) -> Result<Vec<u8>, SyncError> {
    seal_envelope(
        PVDELTA_FORMAT_ID,
        &payload.vault_id,
        payload.key_version,
        master_key,
        payload,
    )
}

// ----------------------------------------------------------------------------
// 10. open_delta
// - Authenticates, decrypts, and validates a `.pvdelta` incremental envelope.
//
// Args:
//   - master_key: 32-byte vault master key.
//   - expected_vault_id: Expected vault identifier bound in AAD.
//   - expected_key_version: Expected key version bound in AAD.
//   - raw_bytes: Raw `.pvdelta` envelope bytes.
//
// Return:
//   - Result<SyncDeltaPayload, SyncError>: Verified incremental delta payload.
// ----------------------------------------------------------------------------
pub fn open_delta(
    master_key: &[u8; 32],
    expected_vault_id: &str,
    expected_key_version: i64,
    raw_bytes: &[u8],
) -> Result<SyncDeltaPayload, SyncError> {
    let payload = open_envelope::<SyncDeltaPayload>(
        PVDELTA_FORMAT_ID,
        expected_vault_id,
        expected_key_version,
        master_key,
        raw_bytes,
    )?;
    if payload.vault_id != expected_vault_id || payload.key_version != expected_key_version {
        return Err(SyncError::InvalidFormat(
            "Inner delta metadata does not match envelope header".to_string(),
        ));
    }
    Ok(payload)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_manifest_rejects_traversal_vault_id() {
        let mut manifest = RemoteVaultManifest {
            format_version: SYNC_FORMAT_VERSION,
            vault_id: "../../evil".to_string(),
            key_version: 1,
            salt_b64: base64_encode(&[0x11u8; 16]),
            kdf_memory: 65536,
            kdf_iterations: 3,
            kdf_parallelism: 2,
            verifier_b64: base64_encode(&[0x22u8; 64]),
            latest_checkpoint_id: None,
            latest_checkpoint_seq: 0,
            updated_at: 1_700_000_000,
        };
        assert!(matches!(
            manifest.validate_and_decode(),
            Err(SyncError::InvalidFormat(_))
        ));

        manifest.vault_id = "C:\\Windows\\System32".to_string();
        assert!(matches!(
            manifest.validate_and_decode(),
            Err(SyncError::InvalidFormat(_))
        ));

        manifest.vault_id = "550e8400-e29b-41d4-a716-446655440000".to_string();
        assert!(manifest.validate_and_decode().is_ok());

        // SYNC-06: latest_checkpoint_id must reject path traversal & malformed filenames
        for bad_ckpt in [
            "../manifest.json",
            "../../etc/passwd.pvsync",
            "sub/ckpt_000001.pvsync",
            "ckpt_000001.txt",
            "..\\.pvsync",
            "",
        ] {
            manifest.latest_checkpoint_id = Some(bad_ckpt.to_string());
            assert!(
                matches!(manifest.validate_and_decode(), Err(SyncError::InvalidFormat(_))),
                "expected invalid checkpoint_id to fail: {}",
                bad_ckpt
            );
        }
        manifest.latest_checkpoint_id =
            Some("ckpt_000001_550e8400-e29b-41d4-a716-446655440000.pvsync".to_string());
        assert!(manifest.validate_and_decode().is_ok());
    }
}
