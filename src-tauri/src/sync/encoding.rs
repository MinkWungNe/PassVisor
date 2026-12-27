// ============================================================================
// File: encoding.rs
// Description: Zero-dependency RFC 4648 Base64, Base64url, and URL percent
//              encoding/decoding helpers for sync envelopes and OAuth/HTTP.
// ============================================================================

const B64_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const B64URL_ALPHABET: &[u8; 64] =
    b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

fn encode_with_alphabet(input: &[u8], alphabet: &[u8; 64], pad: bool) -> String {
    if input.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity(input.len().div_ceil(3).saturating_mul(4));
    let mut i = 0;
    while i < input.len() {
        let b0 = input[i] as u32;
        let b1 = if i + 1 < input.len() {
            input[i + 1] as u32
        } else {
            0
        };
        let b2 = if i + 2 < input.len() {
            input[i + 2] as u32
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;

        out.push(alphabet[((triple >> 18) & 0x3f) as usize] as char);
        out.push(alphabet[((triple >> 12) & 0x3f) as usize] as char);
        if i + 1 < input.len() {
            out.push(alphabet[((triple >> 6) & 0x3f) as usize] as char);
        } else if pad {
            out.push('=');
        }
        if i + 2 < input.len() {
            out.push(alphabet[(triple & 0x3f) as usize] as char);
        } else if pad {
            out.push('=');
        }
        i += 3;
    }
    out
}

// ----------------------------------------------------------------------------
// 1. base64_encode
// - Encodes bytes into standard RFC 4648 Base64 with '=' padding.
//
// Args:
//   - input: Raw byte slice to encode.
//
// Return:
//   - String: Standard padded Base64 string.
// ----------------------------------------------------------------------------
pub fn base64_encode(input: &[u8]) -> String {
    encode_with_alphabet(input, B64_ALPHABET, true)
}

// ----------------------------------------------------------------------------
// 2. base64url_encode
// - Encodes bytes into unpadded RFC 4648 Base64url format (for PKCE/OAuth).
//
// Args:
//   - input: Raw byte slice to encode.
//
// Return:
//   - String: URL-safe Base64 string without padding.
// ----------------------------------------------------------------------------
pub fn base64url_encode(input: &[u8]) -> String {
    encode_with_alphabet(input, B64URL_ALPHABET, false)
}

fn decode_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' | b'-' => Some(62),
        b'/' | b'_' => Some(63),
        _ => None,
    }
}

// ----------------------------------------------------------------------------
// 3. base64_decode
// - Decodes standard Base64 or Base64url strings into raw bytes.
//
// Args:
//   - input: Encoded Base64 or Base64url string (whitespace ignored).
//
// Return:
//   - Result<Vec<u8>, String>: Decoded byte vector or validation error.
// ----------------------------------------------------------------------------
pub fn base64_decode(input: &str) -> Result<Vec<u8>, String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let clean: Vec<u8> = trimmed
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if clean.len() % 4 == 1 {
        return Err("Invalid base64 length".to_string());
    }

    let mut out = Vec::with_capacity((clean.len() / 4).saturating_mul(3).saturating_add(3));
    let mut i = 0;
    while i < clean.len() {
        let c0 = clean[i];
        let c1 = *clean.get(i + 1).ok_or("Truncated base64 block")?;
        let c2 = *clean.get(i + 2).unwrap_or(&b'=');
        let c3 = *clean.get(i + 3).unwrap_or(&b'=');

        let v0 = decode_val(c0).ok_or("Invalid base64 character")? as u32;
        let v1 = decode_val(c1).ok_or("Invalid base64 character")? as u32;

        if c2 == b'=' {
            if c3 != b'=' || i + 4 < clean.len() {
                return Err("Invalid base64 padding".to_string());
            }
            out.push((((v0 << 6) | v1) >> 4) as u8);
            break;
        }
        let v2 = decode_val(c2).ok_or("Invalid base64 character")? as u32;

        if c3 == b'=' {
            if i + 4 < clean.len() {
                return Err("Invalid base64 padding".to_string());
            }
            let val = (v0 << 12) | (v1 << 6) | v2;
            out.push((val >> 10) as u8);
            out.push(((val >> 2) & 0xff) as u8);
            break;
        }
        let v3 = decode_val(c3).ok_or("Invalid base64 character")? as u32;

        let val = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
        out.push((val >> 16) as u8);
        out.push(((val >> 8) & 0xff) as u8);
        out.push((val & 0xff) as u8);
        i += 4;
    }
    Ok(out)
}

// ----------------------------------------------------------------------------
// 4. url_encode
// - Percent-encodes a string according to RFC 3986 unreserved characters.
//
// Args:
//   - input: UTF-8 string slice to percent-encode.
//
// Return:
//   - String: Percent-encoded URL component string.
// ----------------------------------------------------------------------------
pub fn url_encode(input: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push('%');
            out.push(HEX[(byte >> 4) as usize] as char);
            out.push(HEX[(byte & 0x0f) as usize] as char);
        }
    }
    out
}

// ----------------------------------------------------------------------------
// 5. url_decode
// - Decodes percent-encoded URL strings (converting '+' to spaces).
//
// Args:
//   - input: Percent-encoded string slice.
//
// Return:
//   - Result<String, String>: Decoded UTF-8 string or format error.
// ----------------------------------------------------------------------------
pub fn url_decode(input: &str) -> Result<String, String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' => {
                if i + 2 >= bytes.len() {
                    return Err("Invalid percent-encoding".to_string());
                }
                let hi = (bytes[i + 1] as char)
                    .to_digit(16)
                    .ok_or("Invalid hex digit")?;
                let lo = (bytes[i + 2] as char)
                    .to_digit(16)
                    .ok_or("Invalid hex digit")?;
                out.push(((hi << 4) | lo) as u8);
                i += 3;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8(out).map_err(|_| "Invalid UTF-8 in URL string".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_base64_roundtrip_and_invalid_inputs() {
        let payload = b"PassVisor-dummy-sync-bytes-0123456789";
        let enc = base64_encode(payload);
        assert_eq!(base64_decode(&enc).unwrap(), payload);
        assert!(base64_decode("A").is_err());
        assert!(base64_decode("@@@@").is_err());
    }
}
