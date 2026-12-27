// ============================================================================
// File: recovery.rs
// Description: High-entropy 256-bit offline Recovery Key generation, grouped
//              Base32 encoding/decoding, and AAD-bound master key wrapping.
// ============================================================================

use rand::RngCore;
use zeroize::{Zeroize, Zeroizing};

use super::cipher::{decrypt_with_aad, encrypt_with_aad};
use super::kdf::KEY_LENGTH;
use super::totp::decode_base32_strict;
use super::CryptoError;

pub const RECOVERY_KEY_SLOT_TYPE: &str = "recovery_key";
const RECOVERY_KEY_PREFIX: &str = "PV-";
const BASE32_ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

// ----------------------------------------------------------------------------
// 1. encode_base32_nopad
// - Encodes arbitrary bytes to uppercase RFC 4648 Base32 without '=' padding.
//
// Args:
//   - input: Raw byte slice to encode.
//
// Return:
//   - Zeroizing<String>: Encoded Base32 characters wrapped in Zeroizing.
// ----------------------------------------------------------------------------
fn encode_base32_nopad(input: &[u8]) -> Zeroizing<String> {
    if input.is_empty() {
        return Zeroizing::new(String::new());
    }
    let mut out = Zeroizing::new(String::with_capacity((input.len() * 8).div_ceil(5)));
    let mut buffer: u32 = 0;
    let mut bits_left: u8 = 0;

    for &byte in input {
        buffer = (buffer << 8) | (byte as u32);
        bits_left += 8;
        while bits_left >= 5 {
            bits_left -= 5;
            let idx = ((buffer >> bits_left) & 0x1f) as usize;
            out.push(BASE32_ALPHABET[idx] as char);
        }
    }
    if bits_left > 0 {
        let idx = ((buffer << (5 - bits_left)) & 0x1f) as usize;
        out.push(BASE32_ALPHABET[idx] as char);
    }
    out
}

// ----------------------------------------------------------------------------
// 2. format_recovery_key
// - Formats a 32-byte recovery key into human-readable grouped Base32 blocks:
//   `PV-XXXX-XXXX-...` (52 Base32 characters in 13 groups of 4).
//
// Args:
//   - raw_key: 32-byte CSPRNG recovery key.
//
// Return:
//   - Zeroizing<String>: Formatted recovery key string.
// ----------------------------------------------------------------------------
pub fn format_recovery_key(raw_key: &[u8; KEY_LENGTH]) -> Zeroizing<String> {
    let encoded = encode_base32_nopad(raw_key);
    let mut formatted = Zeroizing::new(String::with_capacity(
        RECOVERY_KEY_PREFIX.len() + encoded.len() + encoded.len() / 4,
    ));
    formatted.push_str(RECOVERY_KEY_PREFIX);
    for (idx, ch) in encoded.chars().enumerate() {
        if idx > 0 && idx % 4 == 0 {
            formatted.push('-');
        }
        formatted.push(ch);
    }
    formatted
}

// ----------------------------------------------------------------------------
// 3. generate_recovery_key
// - Generates a fresh 256-bit recovery key from the OS CSPRNG along with its
//   formatted representation and non-secret 4-character trailing hint.
//
// Args:
//   - None.
//
// Return:
//   - (Zeroizing<[u8; 32]>, Zeroizing<String>, String): Raw bytes, formatted
//     recovery key, and last-4-char display hint.
// ----------------------------------------------------------------------------
pub fn generate_recovery_key() -> (Zeroizing<[u8; KEY_LENGTH]>, Zeroizing<String>, String) {
    let mut raw = Zeroizing::new([0u8; KEY_LENGTH]);
    rand::rngs::OsRng.fill_bytes(&mut *raw);
    let formatted = format_recovery_key(&raw);
    let hint: String = formatted
        .chars()
        .filter(|c| *c != '-')
        .rev()
        .take(4)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    (raw, formatted, hint)
}

// ----------------------------------------------------------------------------
// 4. parse_recovery_key
// - Parses a user-entered formatted recovery key back into exact 32 raw bytes.
//
// Args:
//   - input: User-entered key (case-insensitive, optional `PV-` prefix, spaces/dashes ignored).
//
// Return:
//   - Result<Zeroizing<[u8; 32]>, CryptoError>: Decoded 32-byte key or error.
// ----------------------------------------------------------------------------
pub fn parse_recovery_key(input: &str) -> Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Err(CryptoError::InvalidRecoveryKey(
            "Recovery key cannot be empty.".to_string(),
        ));
    }

    let stripped = if trimmed.len() >= 3 && trimmed.as_bytes()[..3].eq_ignore_ascii_case(b"pv-") {
        &trimmed[3..]
    } else {
        trimmed
    };

    let decoded = decode_base32_strict(stripped).map_err(|_| {
        CryptoError::InvalidRecoveryKey(
            "Recovery key contains invalid characters.".to_string(),
        )
    })?;

    if decoded.len() != KEY_LENGTH {
        return Err(CryptoError::InvalidRecoveryKey(
            "Recovery key length is invalid.".to_string(),
        ));
    }

    let mut key = Zeroizing::new([0u8; KEY_LENGTH]);
    key.copy_from_slice(&decoded);
    Ok(key)
}

// ----------------------------------------------------------------------------
// 5. build_recovery_aad
// - Builds domain-separated AAD binding a wrapped key slot to vault_id & key_version.
// ----------------------------------------------------------------------------
pub fn build_recovery_aad(vault_id: &str, key_version: i64) -> Vec<u8> {
    format!("passvisor-recovery-key|v1|{}|kv{}", vault_id, key_version).into_bytes()
}

// ----------------------------------------------------------------------------
// 6. wrap_master_key_with_recovery
// - Encrypts the 32-byte master key under the 32-byte recovery key using
//   XChaCha20-Poly1305 bound to vault_id and key_version.
// ----------------------------------------------------------------------------
pub fn wrap_master_key_with_recovery(
    recovery_key: &[u8; KEY_LENGTH],
    master_key: &[u8; KEY_LENGTH],
    vault_id: &str,
    key_version: i64,
) -> Result<Vec<u8>, CryptoError> {
    let aad = build_recovery_aad(vault_id, key_version);
    encrypt_with_aad(recovery_key, master_key, &aad)
}

// ----------------------------------------------------------------------------
// 7. unwrap_master_key_with_recovery
// - Decrypts and authenticates a wrapped master key using the recovery key and
//   expected vault_id / key_version AAD.
// ----------------------------------------------------------------------------
pub fn unwrap_master_key_with_recovery(
    recovery_key: &[u8; KEY_LENGTH],
    wrapped_key: &[u8],
    vault_id: &str,
    key_version: i64,
) -> Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError> {
    let aad = build_recovery_aad(vault_id, key_version);
    let mut plain = decrypt_with_aad(recovery_key, wrapped_key, &aad)?;
    if plain.len() != KEY_LENGTH {
        plain.zeroize();
        return Err(CryptoError::DecryptionFailed);
    }
    let mut out = Zeroizing::new([0u8; KEY_LENGTH]);
    out.copy_from_slice(&plain);
    plain.zeroize();
    Ok(out)
}
