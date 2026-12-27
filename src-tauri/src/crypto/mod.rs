// ============================================================================
// File: mod.rs
// Description: Core cryptographic definitions, errors, and comprehensive
//              unit test suite for PassVisor password manager.
// ============================================================================

pub mod cipher;
pub mod health;
pub mod kdf;
pub mod passkey;
pub mod recovery;
pub mod totp;

use thiserror::Error;

// ----------------------------------------------------------------------------
// 1. CryptoError
// - Unified error variants for KDF, AEAD cipher, TOTP, and recovery key routines.
// ----------------------------------------------------------------------------
#[derive(Error, Debug, PartialEq, Eq)]
pub enum CryptoError {
    #[error("Argon2id key derivation failed: {0}")]
    KdfError(String),

    #[error("Encryption failed")]
    EncryptionFailed,

    #[error("Payload is too short to contain valid header, nonce, and tag")]
    PayloadTooShort,

    #[error("Unsupported cipher version: {0:#04x}")]
    UnsupportedVersion(u8),

    #[error("Decryption failed: invalid key or corrupted/tampered payload")]
    DecryptionFailed,

    #[error("Invalid TOTP secret or otpauth URI: {0}")]
    InvalidTotpInput(String),

    #[error("Invalid recovery key: {0}")]
    InvalidRecoveryKey(String),
}

// ----------------------------------------------------------------------------
// 2. Public Re-exports
// - Re-exports core cipher, health, KDF, recovery, and TOTP primitives.
// ----------------------------------------------------------------------------
pub use cipher::{
    decrypt, decrypt_with_aad, encrypt, encrypt_with_aad, CIPHER_VERSION_V1, MIN_PAYLOAD_LENGTH,
    NONCE_LENGTH,
};
pub use health::{
    calculate_password_entropy, parse_hibp_range_count, sha1_hex_split, EphemeralReuseHasher,
    WEAK_PASSWORD_ENTROPY_THRESHOLD,
};
pub use kdf::{
    derive_key, derive_key_with_params, generate_salt, KdfParams,
    ARGON2_ITERATIONS, ARGON2_MEMORY_KIB, ARGON2_PARALLELISM, KEY_LENGTH,
    MAX_KDF_ITERATIONS, MAX_KDF_MEMORY_KIB, MAX_KDF_PARALLELISM,
};
pub use recovery::{
    build_recovery_aad, format_recovery_key, generate_recovery_key, parse_recovery_key,
    unwrap_master_key_with_recovery, wrap_master_key_with_recovery, RECOVERY_KEY_SLOT_TYPE,
};
pub use totp::{
    decode_base32, generate_totp_at, generate_totp_now, parse_totp_input, ParsedTotpUri,
    TotpAlgorithm, TotpCodeResult, TotpConfig,
};

// ----------------------------------------------------------------------------
// 3. Unit Tests
// - Cryptographic roundtrip, RFC 6238 TOTP, entropy/HIBP, AAD, and recovery tests.
// ----------------------------------------------------------------------------
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_generate_salt_validity() {
        let salt1 = generate_salt();
        let salt2 = generate_salt();
        assert_eq!(salt1.len(), 16);
        assert_eq!(salt2.len(), 16);
        assert_ne!(salt1, salt2, "Two random salts must not be identical");
    }

    #[test]
    fn test_argon2id_deterministic() {
        let salt = [42u8; 16];

        let p1 = zeroize::Zeroizing::new("SuperSecretMasterPassword!2026".to_string());
        let p2 = zeroize::Zeroizing::new("SuperSecretMasterPassword!2026".to_string());

        let key1 = derive_key(p1, &salt).expect("Key derivation 1 failed");
        let key2 = derive_key(p2, &salt).expect("Key derivation 2 failed");

        assert_eq!(*key1, *key2, "Identical password and salt must produce the exact same key");
        assert_eq!(key1.len(), 32, "Derived key length must be 32 bytes (256-bit)");
    }

    #[test]
    fn test_argon2id_different_salts_produce_different_keys() {
        let salt1 = [1u8; 16];
        let salt2 = [2u8; 16];

        let p1 = zeroize::Zeroizing::new("SuperSecretMasterPassword!2026".to_string());
        let p2 = zeroize::Zeroizing::new("SuperSecretMasterPassword!2026".to_string());

        let key1 = derive_key(p1, &salt1).expect("Key derivation 1 failed");
        let key2 = derive_key(p2, &salt2).expect("Key derivation 2 failed");

        assert_ne!(*key1, *key2, "Different salts must produce distinct symmetric keys");
    }

    #[test]
    fn test_encrypt_decrypt_roundtrip() {
        let key = [0x5au8; 32];
        let secret_message = b"My Banking PIN: 849201 & Secret Note: Antigravity";

        let encrypted = encrypt(&key, secret_message).expect("Encryption failed");
        assert!(encrypted.len() >= MIN_PAYLOAD_LENGTH + secret_message.len());

        let decrypted = decrypt(&key, &encrypted).expect("Decryption failed");
        assert_eq!(&*decrypted, secret_message, "Decrypted data must match the original plaintext exactly");
    }

    #[test]
    fn test_envelope_structure_and_random_nonces() {
        let key = [0x7bu8; 32];
        let message = b"Confidential Password";

        let enc1 = encrypt(&key, message).expect("Encryption 1 failed");
        let enc2 = encrypt(&key, message).expect("Encryption 2 failed");

        assert_eq!(enc1[0], CIPHER_VERSION_V1, "First byte must match CIPHER_VERSION_V1 (0x01)");
        assert_eq!(enc2[0], CIPHER_VERSION_V1, "First byte must match CIPHER_VERSION_V1 (0x01)");

        assert_ne!(enc1, enc2, "Identical plaintext must yield different ciphertexts due to random nonces");

        assert_eq!(&*decrypt(&key, &enc1).unwrap(), message);
        assert_eq!(&*decrypt(&key, &enc2).unwrap(), message);
    }

    #[test]
    fn test_tampered_ciphertext_fails() {
        let key = [0x33u8; 32];
        let message = b"Critical security payload";

        let mut encrypted = encrypt(&key, message).expect("Encryption failed");

        // Simulate attacker flipping a single bit in the ciphertext
        let last_idx = encrypted.len() - 1;
        encrypted[last_idx] ^= 0xff;

        let result = decrypt(&key, &encrypted);
        assert_eq!(
            result.err(),
            Some(CryptoError::DecryptionFailed),
            "Poly1305 MAC tag must detect tampering and reject decryption"
        );
    }

    #[test]
    fn test_unsupported_version_fails() {
        let key = [0x12u8; 32];
        let mut encrypted = encrypt(&key, b"Test version byte").unwrap();

        // Tamper version byte to 0x99
        encrypted[0] = 0x99;

        let result = decrypt(&key, &encrypted);
        assert_eq!(
            result.err(),
            Some(CryptoError::UnsupportedVersion(0x99)),
            "Must return UnsupportedVersion error when encountering unknown version byte"
        );
    }

    #[test]
    fn test_payload_too_short_fails() {
        let key = [0x12u8; 32];
        let short_payload = vec![0x01, 0x02, 0x03]; // Only 3 bytes, under minimum 41 bytes

        let result = decrypt(&key, &short_payload);
        assert_eq!(
            result.err(),
            Some(CryptoError::PayloadTooShort),
            "Must return PayloadTooShort error when payload length is under 41 bytes"
        );
    }

    #[test]
    fn test_wrong_key_fails_decrypt() {
        let key1 = [0x11u8; 32];
        let key2 = [0x22u8; 32];

        let encrypted = encrypt(&key1, b"Secret").unwrap();
        let result = decrypt(&key2, &encrypted);

        assert_eq!(
            result.err(),
            Some(CryptoError::DecryptionFailed),
            "Decryption with wrong key must fail with DecryptionFailed error"
        );
    }

    #[test]
    fn test_rfc6238_official_vectors_and_uri_parsing() {
        // RFC 6238 Appendix B official SHA-1, SHA-256, SHA-512 8-digit vectors
        let sha1_cfg = TotpConfig {
            secret_base32: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ".to_string(),
            issuer: None,
            account: None,
            algorithm: TotpAlgorithm::SHA1,
            digits: 8,
            period: 30,
        };
        assert_eq!(generate_totp_at(&sha1_cfg, 59).unwrap().code, "94287082");
        assert_eq!(generate_totp_at(&sha1_cfg, 1_111_111_109).unwrap().code, "07081804");
        assert_eq!(generate_totp_at(&sha1_cfg, 1_234_567_890).unwrap().code, "89005924");
        assert_eq!(generate_totp_at(&sha1_cfg, 2_000_000_000).unwrap().code, "69279037");
        assert_eq!(generate_totp_at(&sha1_cfg, 20_000_000_000).unwrap().code, "65353130");

        let sha256_cfg = TotpConfig {
            secret_base32: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZA====".to_string(),
            issuer: None,
            account: None,
            algorithm: TotpAlgorithm::SHA256,
            digits: 8,
            period: 30,
        };
        assert_eq!(generate_totp_at(&sha256_cfg, 59).unwrap().code, "46119246");
        assert_eq!(generate_totp_at(&sha256_cfg, 1_234_567_890).unwrap().code, "91819424");

        let sha512_cfg = TotpConfig {
            secret_base32: "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQGEZDGNA=".to_string(),
            issuer: None,
            account: None,
            algorithm: TotpAlgorithm::SHA512,
            digits: 8,
            period: 30,
        };
        assert_eq!(generate_totp_at(&sha512_cfg, 59).unwrap().code, "90693936");
        assert_eq!(generate_totp_at(&sha512_cfg, 1_234_567_890).unwrap().code, "93441116");

        // Valid otpauth URI parsing + raw Base32 spaces/lowercase normalization
        let parsed_uri = parse_totp_input(
            "otpauth://totp/GitHub:alice%40example.com?secret=jbsw y3dp ehp k3pxp&issuer=GitHub&algorithm=SHA256&digits=6&period=60",
        )
        .unwrap();
        assert_eq!(parsed_uri.secret_base32, "JBSWY3DPEHPK3PXP");
        assert_eq!(parsed_uri.issuer.as_deref(), Some("GitHub"));
        assert_eq!(parsed_uri.account.as_deref(), Some("alice@example.com"));
        assert_eq!(parsed_uri.algorithm, TotpAlgorithm::SHA256);
        assert_eq!(parsed_uri.digits, 6);
        assert_eq!(parsed_uri.period, 60);

        let raw = parse_totp_input("jbsw y3dp-ehpk3pxp").unwrap();
        assert_eq!(raw.secret_base32, "JBSWY3DPEHPK3PXP");
        assert_eq!(raw.digits, 6);
        assert_eq!(raw.period, 30);

        // Reject HOTP and invalid Base32 characters
        assert!(matches!(
            parse_totp_input("otpauth://hotp/Test?secret=JBSWY3DPEHPK3PXP"),
            Err(CryptoError::InvalidTotpInput(_))
        ));
        assert!(matches!(
            parse_totp_input("INVALID!189"),
            Err(CryptoError::InvalidTotpInput(_))
        ));
    }

    #[test]
    fn test_password_entropy_ephemeral_hasher_and_hibp_helpers() {
        assert_eq!(calculate_password_entropy(""), 0);
        assert!(calculate_password_entropy("abc") < WEAK_PASSWORD_ENTROPY_THRESHOLD);
        assert!(calculate_password_entropy("V3ry$tr0ngP@ssword!2026") >= 80);

        let hasher_a = EphemeralReuseHasher::new();
        let hasher_b = EphemeralReuseHasher::new();
        assert_eq!(
            hasher_a.fingerprint("SamePassword!1"),
            hasher_a.fingerprint("SamePassword!1")
        );
        assert_ne!(
            hasher_a.fingerprint("SamePassword!1"),
            hasher_a.fingerprint("OtherPassword!2")
        );
        // Ephemeral CSPRNG key differs per audit run
        assert_ne!(
            hasher_a.fingerprint("SamePassword!1"),
            hasher_b.fingerprint("SamePassword!1")
        );

        // Known SHA-1 vector for "password" -> 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
        let (prefix, suffix) = sha1_hex_split("password");
        assert_eq!(prefix, "5BAA6");
        assert_eq!(&*suffix, "1E4C9B93F3F0682250B6CF8331B7EE68FD8");

        let sample_hibp = "00000000000000000000000000000000000:0\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:3861493\r\n";
        assert_eq!(parse_hibp_range_count(sample_hibp, &suffix), 3_861_493);
        assert_eq!(
            parse_hibp_range_count(sample_hibp, "00000000000000000000000000000000000"),
            0
        );
        assert_eq!(
            parse_hibp_range_count(sample_hibp, "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF"),
            0
        );
    }

    #[test]
    fn test_encrypt_decrypt_with_aad_roundtrip_and_tamper_rejection() {
        let key = [0x4au8; 32];
        let aad = b"passvisor-pvsync|v1|vault-123|kv1";
        let secret = b"Zero-knowledge sync checkpoint payload";

        let encrypted = encrypt_with_aad(&key, secret, aad).expect("AAD encryption failed");
        let decrypted = decrypt_with_aad(&key, &encrypted, aad).expect("AAD decryption failed");
        assert_eq!(&*decrypted, secret);

        // Wrong AAD must fail Poly1305 tag authentication immediately
        let wrong_aad_res = decrypt_with_aad(&key, &encrypted, b"passvisor-pvsync|v1|vault-999|kv1");
        assert_eq!(wrong_aad_res.err(), Some(CryptoError::DecryptionFailed));

        // Empty AAD must also fail authentication
        assert_eq!(decrypt(&key, &encrypted).err(), Some(CryptoError::DecryptionFailed));
    }

    #[test]
    fn test_recovery_key_format_parse_and_aad_wrapping() {
        let (raw, formatted, hint) = generate_recovery_key();
        assert!(formatted.starts_with("PV-"));
        assert_eq!(hint.len(), 4);

        // Exact roundtrip, lowercase without prefix, and spaces ignored
        let parsed1 = parse_recovery_key(&formatted).unwrap();
        assert_eq!(*parsed1, *raw);
        let lower_stripped = formatted.strip_prefix("PV-").unwrap().to_lowercase().replace('-', " ");
        let parsed2 = parse_recovery_key(&lower_stripped).unwrap();
        assert_eq!(*parsed2, *raw);

        // Reject invalid characters and wrong length
        assert!(parse_recovery_key("PV-INVALID!189").is_err());
        assert!(parse_recovery_key("PV-AAAA-BBBB").is_err());

        // AAD-bound wrap/unwrap & tamper rejection
        let master_key = [0x99u8; 32];
        let wrapped = wrap_master_key_with_recovery(&raw, &master_key, "vault-abc", 1).unwrap();
        let unwrapped = unwrap_master_key_with_recovery(&raw, &wrapped, "vault-abc", 1).unwrap();
        assert_eq!(*unwrapped, master_key);

        assert!(unwrap_master_key_with_recovery(&raw, &wrapped, "vault-other", 1).is_err());
        assert!(unwrap_master_key_with_recovery(&raw, &wrapped, "vault-abc", 2).is_err());
        let wrong_key = [0x11u8; 32];
        assert!(unwrap_master_key_with_recovery(&wrong_key, &wrapped, "vault-abc", 1).is_err());
    }

    #[test]
    fn test_derive_key_with_params_rejects_out_of_bounds_and_bad_salt() {
        let valid_salt = [0x11u8; 16];
        let short_salt = [0x11u8; 8];

        // Bad salt length
        assert!(matches!(
            derive_key_with_params(
                zeroize::Zeroizing::new("DummyPassword!1".to_string()),
                &short_salt,
                &KdfParams::default(),
            ),
            Err(CryptoError::KdfError(_))
        ));

        // Memory exceeds MAX_KDF_MEMORY_KIB
        let bad_mem = KdfParams {
            memory_kib: MAX_KDF_MEMORY_KIB + 1,
            iterations: 1,
            parallelism: 1,
        };
        assert!(matches!(
            derive_key_with_params(
                zeroize::Zeroizing::new("DummyPassword!1".to_string()),
                &valid_salt,
                &bad_mem,
            ),
            Err(CryptoError::KdfError(_))
        ));

        // Zero iterations
        let bad_iter = KdfParams {
            memory_kib: 1024,
            iterations: 0,
            parallelism: 1,
        };
        assert!(matches!(
            derive_key_with_params(
                zeroize::Zeroizing::new("DummyPassword!1".to_string()),
                &valid_salt,
                &bad_iter,
            ),
            Err(CryptoError::KdfError(_))
        ));

        // Parallelism exceeds MAX_KDF_PARALLELISM
        let bad_par = KdfParams {
            memory_kib: 1024,
            iterations: 1,
            parallelism: MAX_KDF_PARALLELISM + 1,
        };
        assert!(matches!(
            derive_key_with_params(
                zeroize::Zeroizing::new("DummyPassword!1".to_string()),
                &valid_salt,
                &bad_par,
            ),
            Err(CryptoError::KdfError(_))
        ));
    }

    #[test]
    fn test_recovery_key_rejects_nonzero_trailing_base32_bits() {
        let (_raw, formatted, _hint) = generate_recovery_key();
        // Last char of a 52-char Base32 key for 32 bytes has 4 trailing zero bits (only 'A' or 'Q' are valid).
        // Flip the final character to 'B' (00001) or 'R' (10001) to set a non-zero trailing bit.
        let mut tampered = (*formatted).clone();
        let last = tampered.pop().unwrap();
        let bad_last = if last == 'A' { 'B' } else { 'R' };
        tampered.push(bad_last);

        assert!(matches!(
            parse_recovery_key(&tampered),
            Err(CryptoError::InvalidRecoveryKey(_))
        ));
    }

    #[test]
    fn test_parsed_totp_uri_debug_redacts_secret() {
        let uri = ParsedTotpUri {
            secret: "JBSWY3DPEHPK3PXP".to_string(),
            issuer: Some("Example".to_string()),
            account: Some("alice@example.test".to_string()),
            algorithm: TotpAlgorithm::SHA1,
            digits: 6,
            period: 30,
        };
        let dbg = format!("{:?}", uri);
        assert!(!dbg.contains("JBSWY3DPEHPK3PXP"));
        assert!(dbg.contains("[REDACTED]"));
    }
}
