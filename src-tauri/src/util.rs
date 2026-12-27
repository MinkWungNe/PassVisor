// ============================================================================
// File: util.rs
// Description: Small shared runtime helpers (UTC Unix timestamps and UUID v4).
// ============================================================================

use std::time::{SystemTime, UNIX_EPOCH};

// ----------------------------------------------------------------------------
// 1. unix_now_secs
// - Returns the current UTC Unix timestamp in whole seconds.
//
// Args:
//   - None
//
// Return:
//   - i64: Seconds elapsed since the Unix epoch.
// ----------------------------------------------------------------------------
pub(crate) fn unix_now_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

// ----------------------------------------------------------------------------
// 2. unix_now_millis
// - Returns the current UTC Unix timestamp in milliseconds.
//
// Args:
//   - None
//
// Return:
//   - u128: Milliseconds elapsed since the Unix epoch.
// ----------------------------------------------------------------------------
pub(crate) fn unix_now_millis() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

// ----------------------------------------------------------------------------
// 3. uuid_v4
// - Generates a random RFC 4122 UUID v4 string using the OS CSPRNG.
//
// Args:
//   - None
//
// Return:
//   - String: Lowercase hyphenated UUID v4 string.
// ----------------------------------------------------------------------------
pub(crate) fn uuid_v4() -> String {
    let mut bytes: [u8; 16] = rand::random();
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    format!(
        "{:02x}{:02x}{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}-{:02x}{:02x}{:02x}{:02x}{:02x}{:02x}",
        bytes[0], bytes[1], bytes[2], bytes[3],
        bytes[4], bytes[5],
        bytes[6], bytes[7],
        bytes[8], bytes[9],
        bytes[10], bytes[11], bytes[12], bytes[13], bytes[14], bytes[15]
    )
}
