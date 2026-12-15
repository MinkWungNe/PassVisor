// ============================================================================
// File: health.rs
// Description: Password entropy calculation, ephemeral HMAC-SHA256 reuse
//              fingerprinting, and SHA-1 k-Anonymity helpers for Vault Health.
// ============================================================================

use hmac::{Hmac, Mac};
use rand::RngCore;
use sha1::{Digest as Sha1Digest, Sha1};
use sha2::Sha256;
use zeroize::Zeroizing;

pub const WEAK_PASSWORD_ENTROPY_THRESHOLD: u32 = 50;

type HmacSha256 = Hmac<Sha256>;

/// Ephemeral per-audit HMAC-SHA256 hasher for grouping reused passwords without
/// ever storing plaintext passwords in memory maps.
pub struct EphemeralReuseHasher {
    key: Zeroizing<[u8; 32]>,
}

impl Default for EphemeralReuseHasher {
    fn default() -> Self {
        Self::new()
    }
}

impl EphemeralReuseHasher {
    // ------------------------------------------------------------------------
    // 1. new
    // - Generates a fresh 32-byte CSPRNG HMAC key valid only for a single audit pass.
    //
    // Args:
    //   - None.
    //
    // Return:
    //   - Self: Initialized EphemeralReuseHasher instance.
    // ------------------------------------------------------------------------
    pub fn new() -> Self {
        let mut key = Zeroizing::new([0u8; 32]);
        rand::thread_rng().fill_bytes(&mut *key);
        Self { key }
    }

    // ------------------------------------------------------------------------
    // 2. fingerprint
    // - Computes an ephemeral HMAC-SHA256 tag for duplicate password detection.
    //
    // Args:
    //   - secret: Plaintext password slice to fingerprint.
    //
    // Return:
    //   - [u8; 32]: 32-byte keyed digest unusable outside this scan.
    // ------------------------------------------------------------------------
    pub fn fingerprint(&self, secret: &str) -> [u8; 32] {
        let mut mac = HmacSha256::new_from_slice(&*self.key)
            .expect("HMAC-SHA256 accepts 32-byte key");
        mac.update(secret.as_bytes());
        let bytes = mac.finalize().into_bytes();
        let mut out = [0u8; 32];
        out.copy_from_slice(&bytes);
        out
    }
}

// ----------------------------------------------------------------------------
// 3. calculate_password_entropy
// - Estimates password entropy bits matching frontend `calculatePasswordStrength`.
//
// Args:
//   - password: Plaintext password slice to evaluate.
//
// Return:
//   - u32: Rounded Shannon-style entropy bits (`L * log2(R)`).
// ----------------------------------------------------------------------------
pub fn calculate_password_entropy(password: &str) -> u32 {
    if password.is_empty() {
        return 0;
    }

    // Step 1. Determine character pool size (R) matching src/services/passwordGen.ts
    let mut has_lower = false;
    let mut has_upper = false;
    let mut has_digit = false;
    let mut has_symbol = false;

    for ch in password.chars() {
        if ch.is_ascii_lowercase() {
            has_lower = true;
        } else if ch.is_ascii_uppercase() {
            has_upper = true;
        } else if ch.is_ascii_digit() {
            has_digit = true;
        } else {
            has_symbol = true;
        }
    }

    let mut pool_size: u32 = 0;
    if has_lower {
        pool_size += 26;
    }
    if has_upper {
        pool_size += 26;
    }
    if has_digit {
        pool_size += 10;
    }
    if has_symbol {
        pool_size += 33;
    }
    if pool_size == 0 {
        pool_size = 26;
    }

    // Step 2. Compute E = L * log2(R) rounded to nearest integer
    let length = password.chars().count() as f64;
    (length * (pool_size as f64).log2()).round() as u32
}

// ----------------------------------------------------------------------------
// 4. sha1_hex_split
// - Computes uppercase SHA-1 hex digest and splits into 5-char k-Anonymity prefix
//   and zeroized 35-char suffix.
//
// Args:
//   - password: Plaintext password slice to hash.
//
// Return:
//   - (String, Zeroizing<String>): `(prefix5, suffix35)` uppercase hex pair.
// ----------------------------------------------------------------------------
pub fn sha1_hex_split(password: &str) -> (String, Zeroizing<String>) {
    let mut hasher = Sha1::new();
    hasher.update(password.as_bytes());
    let digest = hasher.finalize();

    let mut full_hex = Zeroizing::new(String::with_capacity(40));
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut *full_hex, "{:02X}", byte);
    }

    let prefix5 = full_hex[..5].to_string();
    let suffix35 = Zeroizing::new(full_hex[5..].to_string());
    (prefix5, suffix35)
}

// ----------------------------------------------------------------------------
// 5. parse_hibp_range_count
// - Parses a HaveIBeenPwned `/range/{prefix5}` response body for a matching suffix.
//
// Args:
//   - body: Plaintext HIBP range response lines (`SUFFIX:COUNT`).
//   - suffix35: 35-character uppercase SHA-1 suffix to match.
//
// Return:
//   - u64: Occurrence count if matched (`0` for absent or padded `:0` lines).
// ----------------------------------------------------------------------------
pub fn parse_hibp_range_count(body: &str, suffix35: &str) -> u64 {
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some((candidate_suffix, count_str)) = trimmed.split_once(':') {
            if candidate_suffix.trim().eq_ignore_ascii_case(suffix35) {
                if let Ok(count) = count_str.trim().parse::<u64>() {
                    return count;
                }
            }
        }
    }
    0
}
