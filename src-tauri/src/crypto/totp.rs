// ============================================================================
// File: totp.rs
// Description: RFC 6238 Time-Based One-Time Password (TOTP) and RFC 4648 Base32
//              URI/secret parser with strict validation and zeroized buffers.
// ============================================================================

use std::time::{SystemTime, UNIX_EPOCH};

use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sha2::{Sha256, Sha512};
use zeroize::{Zeroize, ZeroizeOnDrop, Zeroizing};

use super::CryptoError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum TotpAlgorithm {
    #[default]
    SHA1,
    SHA256,
    SHA512,
}

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct TotpConfig {
    pub secret_base32: String,
    #[zeroize(skip)]
    pub issuer: Option<String>,
    #[zeroize(skip)]
    pub account: Option<String>,
    #[zeroize(skip)]
    pub algorithm: TotpAlgorithm,
    #[zeroize(skip)]
    pub digits: u32,
    #[zeroize(skip)]
    pub period: u64,
}

#[derive(Clone, PartialEq, Eq, Serialize, Deserialize, Zeroize, ZeroizeOnDrop)]
pub struct ParsedTotpUri {
    pub secret: String,
    #[zeroize(skip)]
    pub issuer: Option<String>,
    #[zeroize(skip)]
    pub account: Option<String>,
    #[zeroize(skip)]
    pub algorithm: TotpAlgorithm,
    #[zeroize(skip)]
    pub digits: u32,
    #[zeroize(skip)]
    pub period: u64,
}

impl std::fmt::Debug for ParsedTotpUri {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ParsedTotpUri")
            .field("secret", &"[REDACTED]")
            .field("issuer", &self.issuer)
            .field("account", &self.account)
            .field("algorithm", &self.algorithm)
            .field("digits", &self.digits)
            .field("period", &self.period)
            .finish()
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TotpCodeResult {
    pub code: String,
    pub digits: u32,
    pub period: u64,
    pub remaining_seconds: u64,
    pub algorithm: TotpAlgorithm,
    pub issuer: Option<String>,
    pub account: Option<String>,
}

fn normalize_base32(raw: &str) -> Zeroizing<String> {
    Zeroizing::new(
        raw.chars()
            .filter(|c| !matches!(c, ' ' | '-' | '\t' | '\r' | '\n'))
            .map(|c| c.to_ascii_uppercase())
            .collect(),
    )
}

fn decode_base32_inner(raw: &str, strict_trailing_bits: bool) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    let cleaned = normalize_base32(raw);
    let trimmed = cleaned.trim_end_matches('=');

    if trimmed.is_empty() {
        return Err(CryptoError::InvalidTotpInput(
            "TOTP secret cannot be empty.".to_string(),
        ));
    }

    let mut out = Zeroizing::new(Vec::with_capacity((trimmed.len() * 5) / 8));
    let mut buffer: u32 = 0;
    let mut bits_left: u8 = 0;

    for ch in trimmed.chars() {
        let val: u32 = match ch.to_ascii_uppercase() {
            'A'..='Z' => (ch.to_ascii_uppercase() as u32) - ('A' as u32),
            '2'..='7' => 26 + ((ch as u32) - ('2' as u32)),
            _ => {
                return Err(CryptoError::InvalidTotpInput(
                    "Invalid Base32 character in TOTP secret.".to_string(),
                ));
            }
        };
        buffer = (buffer << 5) | val;
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xFF) as u8);
        }
    }

    if strict_trailing_bits && bits_left > 0 {
        let trailing_mask = (1u32 << bits_left) - 1;
        if (buffer & trailing_mask) != 0 {
            return Err(CryptoError::InvalidTotpInput(
                "Non-canonical Base32 trailing bits.".to_string(),
            ));
        }
    }

    if out.len() < 8 {
        return Err(CryptoError::InvalidTotpInput(
            "TOTP secret is too short (minimum 8 decoded bytes required).".to_string(),
        ));
    }

    Ok(out)
}

// ----------------------------------------------------------------------------
// 1. decode_base32
// - Decodes an RFC 4648 Base32 secret string into zeroized raw bytes,
//   ignoring whitespace, hyphens, case, and optional `=` padding.
//
// Args:
//   - raw: Base32-encoded TOTP secret string.
//
// Return:
//   - Result<Zeroizing<Vec<u8>>, CryptoError>: Decoded key bytes or validation error.
// ----------------------------------------------------------------------------
pub fn decode_base32(raw: &str) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    decode_base32_inner(raw, false)
}

/// Strict RFC 4648 Base32 decoder that also rejects non-zero trailing padding bits.
pub(crate) fn decode_base32_strict(raw: &str) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    decode_base32_inner(raw, true)
}

fn percent_decode_utf8(raw: &str) -> Zeroizing<String> {
    let mut out = Zeroizing::new(Vec::with_capacity(raw.len()));
    let bytes = raw.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(h), Some(l)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                out.push((h << 4) | l);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    Zeroizing::new(String::from_utf8_lossy(&out).trim().to_string())
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

// ----------------------------------------------------------------------------
// 2. parse_totp_input
// - Parses either a full `otpauth://totp/...` URI or a raw Base32 secret string
//   into a validated `TotpConfig`.
//
// Args:
//   - raw_input: Raw Base32 secret or `otpauth://totp/` URI string.
//
// Return:
//   - Result<TotpConfig, CryptoError>: Normalized TOTP configuration or parse error.
// ----------------------------------------------------------------------------
pub fn parse_totp_input(raw_input: &str) -> Result<TotpConfig, CryptoError> {
    let trimmed = raw_input.trim();
    if trimmed.is_empty() {
        return Err(CryptoError::InvalidTotpInput(
            "TOTP input cannot be empty.".to_string(),
        ));
    }

    if !trimmed.to_ascii_lowercase().starts_with("otpauth://") {
        // Validate raw Base32 secret directly
        let _decoded = decode_base32(trimmed)?;
        let mut normalized = normalize_base32(trimmed);
        return Ok(TotpConfig {
            secret_base32: std::mem::take(&mut *normalized),
            issuer: None,
            account: None,
            algorithm: TotpAlgorithm::SHA1,
            digits: 6,
            period: 30,
        });
    }

    let body = trimmed
        .get("otpauth://".len()..)
        .ok_or_else(|| CryptoError::InvalidTotpInput("URI scheme must be otpauth://.".to_string()))?;

    let (host, rest) = match body.find('/') {
        Some(idx) => (&body[..idx], &body[idx + 1..]),
        None => {
            return Err(CryptoError::InvalidTotpInput(
                "Invalid otpauth URI path.".to_string(),
            ));
        }
    };

    if !host.eq_ignore_ascii_case("totp") {
        return Err(CryptoError::InvalidTotpInput(
            "Only otpauth://totp/ URIs are supported.".to_string(),
        ));
    }

    let (label_raw, query_raw) = match rest.split_once('?') {
        Some((lbl, q)) => (lbl, q),
        None => (rest, ""),
    };

    let label_decoded = percent_decode_utf8(label_raw.trim_matches('/'));
    let (label_issuer, account) = if let Some((iss, acct)) = label_decoded.split_once(':') {
        let iss_clean = iss.trim();
        let acct_clean = acct.trim();
        (
            if iss_clean.is_empty() { None } else { Some(iss_clean.to_string()) },
            if acct_clean.is_empty() { None } else { Some(acct_clean.to_string()) },
        )
    } else if label_decoded.is_empty() {
        (None, None)
    } else {
        (None, Some((*label_decoded).clone()))
    };

    let mut secret: Option<String> = None;
    let mut query_issuer: Option<String> = None;
    let mut algorithm = TotpAlgorithm::SHA1;
    let mut digits: u32 = 6;
    let mut period: u64 = 30;

    for pair in query_raw.split('&').filter(|s| !s.is_empty()) {
        let (raw_k, raw_v) = pair.split_once('=').unwrap_or((pair, ""));
        let k = raw_k.trim().to_ascii_lowercase();
        let value = percent_decode_utf8(raw_v);
        match k.as_str() {
            "secret" => {
                let _ = decode_base32(&value)?;
                let mut normalized = normalize_base32(&value);
                secret = Some(std::mem::take(&mut *normalized));
            }
            "issuer" => {
                let clean = value.trim();
                if !clean.is_empty() {
                    query_issuer = Some(clean.to_string());
                }
            }
            "algorithm" => {
                algorithm = match value.trim().to_ascii_uppercase().as_str() {
                    "SHA1" => TotpAlgorithm::SHA1,
                    "SHA256" => TotpAlgorithm::SHA256,
                    "SHA512" => TotpAlgorithm::SHA512,
                    other => {
                        return Err(CryptoError::InvalidTotpInput(format!(
                            "Unsupported TOTP algorithm '{}'.",
                            other
                        )));
                    }
                };
            }
            "digits" => {
                let d: u32 = value.trim().parse().map_err(|_| {
                    CryptoError::InvalidTotpInput("Invalid TOTP digits parameter.".to_string())
                })?;
                if d != 6 && d != 8 {
                    return Err(CryptoError::InvalidTotpInput(
                        "TOTP digits must be 6 or 8.".to_string(),
                    ));
                }
                digits = d;
            }
            "period" => {
                let p: u64 = value.trim().parse().map_err(|_| {
                    CryptoError::InvalidTotpInput("Invalid TOTP period parameter.".to_string())
                })?;
                if !(15..=120).contains(&p) {
                    return Err(CryptoError::InvalidTotpInput(
                        "TOTP period must be between 15 and 120 seconds.".to_string(),
                    ));
                }
                period = p;
            }
            _ => {}
        }
    }

    let secret_base32 = secret.ok_or_else(|| {
        CryptoError::InvalidTotpInput("Missing 'secret' parameter in otpauth URI.".to_string())
    })?;

    Ok(TotpConfig {
        secret_base32,
        issuer: query_issuer.or(label_issuer),
        account,
        algorithm,
        digits,
        period,
    })
}

// ----------------------------------------------------------------------------
// 3. compute_hmac_digest
// - Computes the HMAC digest of an 8-byte big-endian time counter using the
//   configured SHA-1, SHA-256, or SHA-512 hash algorithm.
//
// Args:
//   - algorithm: HMAC hash algorithm (`SHA1`, `SHA256`, or `SHA512`).
//   - key: Decoded TOTP secret key bytes.
//   - counter_bytes: 8-byte big-endian RFC 6238 time-step counter.
//
// Return:
//   - Result<Zeroizing<Vec<u8>>, CryptoError>: Zeroized HMAC digest bytes or error.
// ----------------------------------------------------------------------------
fn compute_hmac_digest(
    algorithm: TotpAlgorithm,
    key: &[u8],
    counter_bytes: &[u8; 8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    match algorithm {
        TotpAlgorithm::SHA1 => {
            let mut mac = Hmac::<Sha1>::new_from_slice(key)
                .map_err(|e| CryptoError::InvalidTotpInput(e.to_string()))?;
            mac.update(counter_bytes);
            Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
        }
        TotpAlgorithm::SHA256 => {
            let mut mac = Hmac::<Sha256>::new_from_slice(key)
                .map_err(|e| CryptoError::InvalidTotpInput(e.to_string()))?;
            mac.update(counter_bytes);
            Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
        }
        TotpAlgorithm::SHA512 => {
            let mut mac = Hmac::<Sha512>::new_from_slice(key)
                .map_err(|e| CryptoError::InvalidTotpInput(e.to_string()))?;
            mac.update(counter_bytes);
            Ok(Zeroizing::new(mac.finalize().into_bytes().to_vec()))
        }
    }
}

// ----------------------------------------------------------------------------
// 4. generate_totp_at
// - Generates a formatted RFC 6238 TOTP code and remaining validity window for
//   the given Unix timestamp in seconds.
//
// Args:
//   - config: Validated `TotpConfig` parameters and Base32 secret.
//   - unix_timestamp: UTC Unix timestamp in seconds.
//
// Return:
//   - Result<TotpCodeResult, CryptoError>: Zero-padded OTP code and metadata.
// ----------------------------------------------------------------------------
pub fn generate_totp_at(
    config: &TotpConfig,
    unix_timestamp: u64,
) -> Result<TotpCodeResult, CryptoError> {
    let secret_bytes = decode_base32(&config.secret_base32)?;
    let counter = unix_timestamp / config.period;
    let remaining_seconds = config.period - (unix_timestamp % config.period);
    let counter_bytes = counter.to_be_bytes();

    let digest = compute_hmac_digest(config.algorithm, &secret_bytes, &counter_bytes)?;
    let offset = (digest[digest.len() - 1] & 0x0f) as usize;
    let binary = (((digest[offset] & 0x7f) as u32) << 24)
        | ((digest[offset + 1] as u32) << 16)
        | ((digest[offset + 2] as u32) << 8)
        | (digest[offset + 3] as u32);

    let modulo = 10u32.pow(config.digits);
    let otp = binary % modulo;
    let code = format!("{:0width$}", otp, width = config.digits as usize);

    Ok(TotpCodeResult {
        code,
        digits: config.digits,
        period: config.period,
        remaining_seconds,
        algorithm: config.algorithm,
        issuer: config.issuer.clone(),
        account: config.account.clone(),
    })
}

// ----------------------------------------------------------------------------
// 5. generate_totp_now
// - Generates a live RFC 6238 TOTP code using the current system UTC clock.
//
// Args:
//   - config: Validated `TotpConfig` parameters and Base32 secret.
//
// Return:
//   - Result<TotpCodeResult, CryptoError>: Zero-padded OTP code and metadata.
// ----------------------------------------------------------------------------
pub fn generate_totp_now(config: &TotpConfig) -> Result<TotpCodeResult, CryptoError> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    generate_totp_at(config, now)
}
