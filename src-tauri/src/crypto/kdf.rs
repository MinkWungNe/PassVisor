// ============================================================================
// File: kdf.rs
// Description: Argon2id Key Derivation Function (RFC 9106) implementation
//              for deriving 256-bit symmetric keys from master passwords.
// ============================================================================

use argon2::{Algorithm, Argon2, Params, Version};
use rand::RngCore;
use zeroize::Zeroizing;

use super::CryptoError;

pub const ARGON2_MEMORY_KIB: u32 = 64 * 1024; // 64 MiB memory cost (RFC 9106 recommended)
pub const ARGON2_ITERATIONS: u32 = 3;         // 3 iterations (time cost)
pub const ARGON2_PARALLELISM: u32 = 2;        // 2 degrees of parallelism (balanced for mobile multi-core responsiveness)
pub const KEY_LENGTH: usize = 32;             // 256-bit symmetric key length in bytes
pub const MAX_KDF_MEMORY_KIB: u32 = 512 * 1024; // 512 MiB anti-DoS cap for remote/imported envelopes
pub const MAX_KDF_ITERATIONS: u32 = 20;
pub const MAX_KDF_PARALLELISM: u32 = 16;

/// Tunable parameters for Argon2id key derivation, stored per-vault for long-term compatibility.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct KdfParams {
    pub memory_kib: u32,
    pub iterations: u32,
    pub parallelism: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            memory_kib: ARGON2_MEMORY_KIB,
            iterations: ARGON2_ITERATIONS,
            parallelism: ARGON2_PARALLELISM,
        }
    }
}

// ----------------------------------------------------------------------------
// 1. generate_salt
// - Generates a secure 16-byte random cryptographic salt using OS CSPRNG.
//
// Args:
//   - None
//
// Return:
//   - [u8; 16]: A 16-byte cryptographically secure random salt array.
// ----------------------------------------------------------------------------
pub fn generate_salt() -> [u8; 16] {
    let mut salt = [0u8; 16];
    rand::rngs::OsRng.fill_bytes(&mut salt);
    salt
}

// ----------------------------------------------------------------------------
// 2. derive_key
// - Derives a 256-bit symmetric key from master password using default parameters.
//
// Args:
//   - password: Sensitive plaintext password wrapped in Zeroizing<String> (consumed).
//   - salt: Cryptographic salt byte slice (expected 16 bytes).
//
// Return:
//   - Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError>: 32-byte derived key or error.
// ----------------------------------------------------------------------------
pub fn derive_key(password: Zeroizing<String>, salt: &[u8]) -> Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError> {
    derive_key_with_params(password, salt, &KdfParams::default())
}

// ----------------------------------------------------------------------------
// 3. derive_key_with_params
// - Derives a 256-bit symmetric key using specified custom KdfParams.
//
// Args:
//   - password: Sensitive plaintext password wrapped in Zeroizing<String> (consumed).
//   - salt: Cryptographic salt byte slice (expected 16 bytes).
//   - params: Reference to KdfParams (memory, iterations, parallelism).
//
// Return:
//   - Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError>: 32-byte derived key or error.
// ----------------------------------------------------------------------------
pub fn derive_key_with_params(
    password: Zeroizing<String>,
    salt: &[u8],
    params: &KdfParams,
) -> Result<Zeroizing<[u8; KEY_LENGTH]>, CryptoError> {
    if salt.len() != 16 {
        return Err(CryptoError::KdfError(
            "KDF salt must be exactly 16 bytes".to_string(),
        ));
    }
    if params.memory_kib == 0
        || params.memory_kib > MAX_KDF_MEMORY_KIB
        || params.iterations == 0
        || params.iterations > MAX_KDF_ITERATIONS
        || params.parallelism == 0
        || params.parallelism > MAX_KDF_PARALLELISM
    {
        return Err(CryptoError::KdfError(
            "KDF parameters exceed safety bounds".to_string(),
        ));
    }

    // Step 1. Configure Argon2id hashing parameters
    let argon2_params = Params::new(
        params.memory_kib,
        params.iterations,
        params.parallelism,
        Some(KEY_LENGTH),
    )
    .map_err(|e| CryptoError::KdfError(e.to_string()))?;

    // Step 2. Initialize Argon2id context
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, argon2_params);

    // Step 3. Compute derived key into zeroized memory buffer
    let mut key = Zeroizing::new([0u8; KEY_LENGTH]);
    argon2
        .hash_password_into(password.as_bytes(), salt, &mut *key)
        .map_err(|e| CryptoError::KdfError(e.to_string()))?;

    // Password is automatically dropped and zeroized from RAM upon function return.
    Ok(key)
}
