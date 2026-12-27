// ============================================================================
// File: passkey.rs
// Description: WebAuthn Level 2/3 Passkey cryptographic engine (ES256 / P-256)
//              using `ring`, minimal RFC 8949 CBOR encoding for COSE keys and
//              `attestationObject`, and strict RP ID anti-phishing checks.
// ============================================================================

use rand::RngCore;
use ring::rand::SystemRandom;
use ring::signature::{EcdsaKeyPair, KeyPair, ECDSA_P256_SHA256_ASN1_SIGNING};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::models::PasskeyCredential;
use crate::sync::encoding::{base64_decode, base64_encode, base64url_encode};
use crate::util::unix_now_secs;

/// COSE algorithm identifier for ECDSA w/ SHA-256 (P-256).
pub const COSE_ALG_ES256: i32 = -7;

/// Authenticator data flags:
/// UP (0x01) | UV (0x04) | BE (0x08) | BS (0x10) = 0x1D (assertion)
/// UP (0x01) | UV (0x04) | BE (0x08) | BS (0x10) | AT (0x40) = 0x5D (attestation)
const FLAG_ASSERTION: u8 = 0x01 | 0x04 | 0x08 | 0x10;
const FLAG_ATTESTATION: u8 = FLAG_ASSERTION | 0x40;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PasskeyCreateResponse {
    pub credential_id: String,
    pub attestation_object: String,
    pub authenticator_data: String,
    pub public_key_spki: String,
    pub algorithm: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PasskeyAssertionResponse {
    pub credential_id: String,
    pub authenticator_data: String,
    pub signature: String,
    pub user_handle: String,
}

// ----------------------------------------------------------------------------
// 1. validate_rp_id_for_origin
// - Validates that `rp_id` is legitimately allowed for `origin` per WebAuthn
//   anti-phishing rules (requiring HTTPS except for localhost).
//
// Args:
//   - rp_id: Requested Relying Party domain identifier.
//   - origin: Calling origin URL (e.g., `https://github.com`).
//
// Return:
//   - Result<String, String>: Normalized lowercase RP ID or validation error.
// ----------------------------------------------------------------------------
pub fn validate_rp_id_for_origin(rp_id: &str, origin: &str) -> Result<String, String> {
    let clean_rp = rp_id.trim().trim_end_matches('.').to_ascii_lowercase();
    if clean_rp.is_empty() || clean_rp.contains('/') || clean_rp.contains(':') {
        return Err("Invalid RP ID".to_string());
    }

    let trimmed_origin = origin.trim();
    let (is_https, rest) = if let Some(r) = trimmed_origin.strip_prefix("https://") {
        (true, r)
    } else if let Some(r) = trimmed_origin.strip_prefix("http://") {
        (false, r)
    } else {
        return Err("Unsupported origin scheme".to_string());
    };

    let authority = rest.split('/').next().unwrap_or("");
    let host = authority
        .split(':')
        .next()
        .unwrap_or("")
        .trim_end_matches('.')
        .to_ascii_lowercase();

    if host.is_empty() {
        return Err("Origin host is empty".to_string());
    }

    let is_localhost = host == "localhost" || host == "127.0.0.1";
    if !is_https && !is_localhost {
        return Err("Passkeys require HTTPS (except localhost)".to_string());
    }

    if host == clean_rp {
        return Ok(clean_rp);
    }

    // Subdomain match: host must end with ".<rp_id>" and rp_id must contain a dot
    if clean_rp.contains('.') && host.ends_with(&format!(".{}", clean_rp)) {
        return Ok(clean_rp);
    }

    Err(format!(
        "RP ID '{}' is not valid for origin '{}'",
        clean_rp, trimmed_origin
    ))
}

// ----------------------------------------------------------------------------
// 2. create_passkey_credential
// - Generates a new ES256 (P-256) Passkey keypair and encodes the WebAuthn
//   `attestationObject`, `authenticatorData`, and SPKI public key response.
//
// Args:
//   - rp_id: Relying Party domain identifier.
//   - rp_name: Relying Party display name.
//   - user_handle_b64url: Base64URL-encoded WebAuthn user handle.
//   - user_name: Account username.
//   - user_display_name: Account display name.
//
// Return:
//   - Result<(PasskeyCredential, PasskeyCreateResponse), String>: Stored credential and WebAuthn response.
// ----------------------------------------------------------------------------
pub fn create_passkey_credential(
    rp_id: &str,
    rp_name: &str,
    user_handle_b64url: &str,
    user_name: &str,
    user_display_name: &str,
) -> Result<(PasskeyCredential, PasskeyCreateResponse), String> {
    let clean_rp = rp_id.trim().to_ascii_lowercase();
    if clean_rp.is_empty() {
        return Err("RP ID cannot be empty".to_string());
    }

    let rng = SystemRandom::new();
    let pkcs8_doc = EcdsaKeyPair::generate_pkcs8(&ECDSA_P256_SHA256_ASN1_SIGNING, &rng)
        .map_err(|_| "Failed to generate P-256 keypair".to_string())?;
    let key_pair = EcdsaKeyPair::from_pkcs8(
        &ECDSA_P256_SHA256_ASN1_SIGNING,
        pkcs8_doc.as_ref(),
        &rng,
    )
    .map_err(|_| "Failed to parse generated P-256 keypair".to_string())?;

    // Uncompressed SEC1 public key: 0x04 || X (32 bytes) || Y (32 bytes)
    let pub_bytes = key_pair.public_key().as_ref();
    if pub_bytes.len() != 65 || pub_bytes[0] != 0x04 {
        return Err("Unexpected P-256 public key format".to_string());
    }
    let x = &pub_bytes[1..33];
    let y = &pub_bytes[33..65];

    let mut cred_id = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut cred_id);

    let cose_key = encode_cose_ec2_p256_public_key(x, y);
    let auth_data = build_attestation_auth_data(&clean_rp, &cred_id, &cose_key);
    let attestation_object = encode_none_attestation_object(&auth_data);
    let spki_der = build_p256_spki_der(pub_bytes);

    let pkcs8_b64 = Zeroizing::new(base64_encode(pkcs8_doc.as_ref()));
    let cred_id_b64url = base64url_encode(&cred_id);
    let now = unix_now_secs();

    let credential = PasskeyCredential {
        credential_id: cred_id_b64url.clone(),
        rp_id: clean_rp,
        rp_name: if rp_name.trim().is_empty() {
            rp_id.trim().to_string()
        } else {
            rp_name.trim().to_string()
        },
        user_handle: user_handle_b64url.to_string(),
        user_name: user_name.trim().to_string(),
        user_display_name: if user_display_name.trim().is_empty() {
            user_name.trim().to_string()
        } else {
            user_display_name.trim().to_string()
        },
        algorithm: COSE_ALG_ES256,
        private_key_pkcs8_b64: pkcs8_b64.to_string(),
        sign_count: 0,
        created_at: now,
        last_used_at: None,
    };

    let response = PasskeyCreateResponse {
        credential_id: cred_id_b64url,
        attestation_object: base64url_encode(&attestation_object),
        authenticator_data: base64url_encode(&auth_data),
        public_key_spki: base64url_encode(&spki_der),
        algorithm: COSE_ALG_ES256,
    };

    Ok((credential, response))
}

// ----------------------------------------------------------------------------
// 3. sign_passkey_assertion
// - Signs a WebAuthn assertion over `authenticatorData || SHA-256(clientDataJSON)`
//   using the stored P-256 PKCS#8 private key.
//
// Args:
//   - cred: Stored `PasskeyCredential` containing the private key and metadata.
//   - client_data_json: Raw `clientDataJSON` bytes provided by the relying party.
//
// Return:
//   - Result<PasskeyAssertionResponse, String>: Signed assertion payload or error.
// ----------------------------------------------------------------------------
pub fn sign_passkey_assertion(
    cred: &PasskeyCredential,
    client_data_json: &[u8],
) -> Result<PasskeyAssertionResponse, String> {
    let pkcs8_bytes = Zeroizing::new(
        base64_decode(&cred.private_key_pkcs8_b64)
            .map_err(|_| "Corrupted passkey private key encoding".to_string())?,
    );

    let rng = SystemRandom::new();
    let key_pair = EcdsaKeyPair::from_pkcs8(
        &ECDSA_P256_SHA256_ASN1_SIGNING,
        pkcs8_bytes.as_slice(),
        &rng,
    )
    .map_err(|_| "Failed to load P-256 passkey private key".to_string())?;

    let mut auth_data = Vec::with_capacity(37);
    let rp_hash = Sha256::digest(cred.rp_id.as_bytes());
    auth_data.extend_from_slice(&rp_hash);
    auth_data.push(FLAG_ASSERTION);
    auth_data.extend_from_slice(&cred.sign_count.to_be_bytes());

    let client_data_hash = Sha256::digest(client_data_json);
    let mut signed_payload = Vec::with_capacity(auth_data.len() + 32);
    signed_payload.extend_from_slice(&auth_data);
    signed_payload.extend_from_slice(&client_data_hash);

    let sig = key_pair
        .sign(&rng, &signed_payload)
        .map_err(|_| "Failed to sign passkey assertion".to_string())?;

    Ok(PasskeyAssertionResponse {
        credential_id: cred.credential_id.clone(),
        authenticator_data: base64url_encode(&auth_data),
        signature: base64url_encode(sig.as_ref()),
        user_handle: cred.user_handle.clone(),
    })
}

fn build_attestation_auth_data(rp_id: &str, cred_id: &[u8], cose_pub_key: &[u8]) -> Vec<u8> {
    let rp_hash = Sha256::digest(rp_id.as_bytes());
    let mut out = Vec::with_capacity(37 + 16 + 2 + cred_id.len() + cose_pub_key.len());
    out.extend_from_slice(&rp_hash);
    out.push(FLAG_ATTESTATION);
    out.extend_from_slice(&0u32.to_be_bytes()); // signCount = 0 (synced passkey)
    out.extend_from_slice(&[0u8; 16]); // AAGUID = zeroed
    out.extend_from_slice(&(cred_id.len() as u16).to_be_bytes());
    out.extend_from_slice(cred_id);
    out.extend_from_slice(cose_pub_key);
    out
}

/// SubjectPublicKeyInfo DER header for uncompressed EC P-256 public key (RFC 5480).
fn build_p256_spki_der(uncompressed_point: &[u8]) -> Vec<u8> {
    const P256_SPKI_PREFIX: &[u8] = &[
        0x30, 0x59, 0x30, 0x13, 0x06, 0x07, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x02, 0x01, 0x06, 0x08,
        0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07, 0x03, 0x42, 0x00,
    ];
    let mut der = Vec::with_capacity(P256_SPKI_PREFIX.len() + uncompressed_point.len());
    der.extend_from_slice(P256_SPKI_PREFIX);
    der.extend_from_slice(uncompressed_point);
    der
}

// ----------------------------------------------------------------------------
// 4. Minimal RFC 8949 CBOR Encoder
// - Compact CBOR encoding helpers for COSE EC2 P-256 public keys and
//   WebAuthn `none` attestation objects.
// ----------------------------------------------------------------------------

fn cbor_push_uint(buf: &mut Vec<u8>, major: u8, val: usize) {
    let prefix = major << 5;
    if val < 24 {
        buf.push(prefix | (val as u8));
    } else if val <= 0xFF {
        buf.push(prefix | 24);
        buf.push(val as u8);
    } else if val <= 0xFFFF {
        buf.push(prefix | 25);
        buf.extend_from_slice(&(val as u16).to_be_bytes());
    } else {
        buf.push(prefix | 26);
        buf.extend_from_slice(&(val as u32).to_be_bytes());
    }
}

fn cbor_push_int(buf: &mut Vec<u8>, val: i64) {
    if val >= 0 {
        cbor_push_uint(buf, 0, val as usize);
    } else {
        cbor_push_uint(buf, 1, (-1 - val) as usize);
    }
}

fn cbor_push_bytes(buf: &mut Vec<u8>, data: &[u8]) {
    cbor_push_uint(buf, 2, data.len());
    buf.extend_from_slice(data);
}

fn cbor_push_text(buf: &mut Vec<u8>, text: &str) {
    cbor_push_uint(buf, 3, text.len());
    buf.extend_from_slice(text.as_bytes());
}

/// Encodes COSE EC2 P-256 public key map: `{ 1: 2, 3: -7, -1: 1, -2: x, -3: y }`.
fn encode_cose_ec2_p256_public_key(x: &[u8], y: &[u8]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(80);
    cbor_push_uint(&mut buf, 5, 5); // map(5)
    cbor_push_int(&mut buf, 1);
    cbor_push_int(&mut buf, 2); // kty: EC2
    cbor_push_int(&mut buf, 3);
    cbor_push_int(&mut buf, COSE_ALG_ES256 as i64); // alg: ES256 (-7)
    cbor_push_int(&mut buf, -1);
    cbor_push_int(&mut buf, 1); // crv: P-256
    cbor_push_int(&mut buf, -2);
    cbor_push_bytes(&mut buf, x);
    cbor_push_int(&mut buf, -3);
    cbor_push_bytes(&mut buf, y);
    buf
}

/// Encodes WebAuthn `attestationObject`: `{ "fmt": "none", "attStmt": {}, "authData": bstr }`.
fn encode_none_attestation_object(auth_data: &[u8]) -> Vec<u8> {
    let mut buf = Vec::with_capacity(auth_data.len() + 48);
    cbor_push_uint(&mut buf, 5, 3); // map(3)
    cbor_push_text(&mut buf, "fmt");
    cbor_push_text(&mut buf, "none");
    cbor_push_text(&mut buf, "attStmt");
    cbor_push_uint(&mut buf, 5, 0); // map(0)
    cbor_push_text(&mut buf, "authData");
    cbor_push_bytes(&mut buf, auth_data);
    buf
}

#[cfg(test)]
mod tests {
    use super::*;
    use ring::signature::{UnparsedPublicKey, ECDSA_P256_SHA256_ASN1};
    use crate::models::VaultItemPayload;

    fn base64url_decode(input: &str) -> Result<Vec<u8>, String> {
        let mut s = input.replace('-', "+").replace('_', "/");
        while !s.len().is_multiple_of(4) {
            s.push('=');
        }
        base64_decode(&s).map_err(|e| e.to_string())
    }

    #[test]
    fn test_validate_rp_id_for_origin_anti_phishing() {
        assert_eq!(
            validate_rp_id_for_origin("github.com", "https://github.com").unwrap(),
            "github.com"
        );
        assert_eq!(
            validate_rp_id_for_origin("github.com", "https://gist.github.com:443").unwrap(),
            "github.com"
        );
        assert_eq!(
            validate_rp_id_for_origin("localhost", "http://localhost:3000").unwrap(),
            "localhost"
        );

        // Reject unrelated domain, HTTP downgrade, and single-label suffix spoofing
        assert!(validate_rp_id_for_origin("github.com", "https://evil-github.com").is_err());
        assert!(validate_rp_id_for_origin("github.com", "http://github.com").is_err());
        assert!(validate_rp_id_for_origin("com", "https://github.com").is_err());
    }

    #[test]
    fn test_passkey_create_and_assertion_ecdsa_p256_verify() {
        let (cred, create_resp) = create_passkey_credential(
            "example.com",
            "Example",
            "dXNlci0x",
            "alice@example.com",
            "Alice",
        )
        .unwrap();

        assert_eq!(cred.rp_id, "example.com");
        assert_eq!(create_resp.algorithm, COSE_ALG_ES256);
        assert!(!create_resp.attestation_object.is_empty());

        let client_data = br#"{"type":"webauthn.get","challenge":"abc","origin":"https://example.com"}"#;
        let assertion = sign_passkey_assertion(&cred, client_data).unwrap();
        assert_eq!(assertion.credential_id, cred.credential_id);

        // Verify signature using the exported SPKI public key point
        let spki = base64url_decode(&create_resp.public_key_spki).unwrap();
        let pub_point = &spki[spki.len() - 65..];
        let auth_data = base64url_decode(&assertion.authenticator_data).unwrap();
        let sig = base64url_decode(&assertion.signature).unwrap();

        let mut signed_msg = Vec::new();
        signed_msg.extend_from_slice(&auth_data);
        signed_msg.extend_from_slice(&Sha256::digest(client_data));

        let verifier = UnparsedPublicKey::new(&ECDSA_P256_SHA256_ASN1, pub_point);
        verifier
            .verify(&signed_msg, &sig)
            .expect("Passkey ES256 assertion signature must verify cleanly");
    }

    #[test]
    fn test_legacy_payload_without_passkeys_deserializes_cleanly() {
        let legacy_json = r#"{"payload_version":1,"fields":[],"notes":null}"#;
        let payload: VaultItemPayload = serde_json::from_str(legacy_json).unwrap();
        assert!(payload.passkeys.is_empty());
    }
}
