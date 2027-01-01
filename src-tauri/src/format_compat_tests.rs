// ============================================================================
// File: format_compat_tests.rs
// Description: Format freeze golden compatibility tests (Schema v2, .pvbackup,
//              .pvsync/.pvdelta), deterministic parser stress/fuzz tests
//              (KeePass XML, 1PUX, CSV, otpauth://, RemoteVaultManifest, CBOR),
//              and 1,000+ entry large-vault performance benchmarks.
// ============================================================================

use std::time::Instant;

use rusqlite::Connection;

use crate::crypto::{cipher, kdf, passkey, totp, KdfParams};
use crate::db::backup::{
    open_backup_envelope, BackupEnvelope, VaultBackupPayload, BACKUP_FORMAT_ID,
};
use crate::db::{self, ConflictMode};
use crate::models::{CustomField, FieldType, VaultEntry, VaultItemPayload};
use crate::sync::wire::{
    open_checkpoint, open_delta, seal_checkpoint, seal_delta, RemoteVaultManifest,
    SyncCheckpointPayload, SyncDeltaPayload,
};

/// Deterministic LCG PRNG for reproducible fuzz/stress inputs without external crates.
struct DetRng(u64);

impl DetRng {
    fn new(seed: u64) -> Self {
        Self(seed)
    }
    fn next_u64(&mut self) -> u64 {
        self.0 = self
            .0
            .wrapping_mul(6364136223846793005)
            .wrapping_add(1442695040888963407);
        self.0
    }
    fn next_bytes(&mut self, len: usize) -> Vec<u8> {
        let mut out = Vec::with_capacity(len);
        for _ in 0..len {
            out.push((self.next_u64() >> 32) as u8);
        }
        out
    }
    fn next_ascii_str(&mut self, max_len: usize) -> String {
        let len = (self.next_u64() as usize) % (max_len + 1);
        let alphabet = b"abcdefghijklmnopqrstuvwxyz0123456789:/?&=<>\"'\\,-_+%!@#\n\r\t";
        (0..len)
            .map(|_| alphabet[(self.next_u64() as usize) % alphabet.len()] as char)
            .collect()
    }
}

#[test]
fn test_golden_v08_payload_and_backup_envelope_backward_compatibility() {
    // 1. Minimal v0.1-v0.8 VaultItemPayload JSON missing newer optional fields must deserialize cleanly
    let legacy_payload_json = r#"{
        "fields": [
            {"id": "f1", "label": "Username", "field_type": "text", "value": "alice@example.com"},
            {"id": "f2", "label": "Password", "field_type": "concealed", "value": "S3cr3t!Pass"}
        ],
        "notes": "legacy note"
    }"#;
    let parsed: VaultItemPayload = serde_json::from_str(legacy_payload_json)
        .expect("Legacy VaultItemPayload JSON must remain deserializable");
    assert_eq!(parsed.fields.len(), 2);
    assert!(parsed.password_history.is_empty());
    assert!(parsed.categories.is_empty());
    assert!(parsed.passkeys.is_empty());
    assert!(parsed.android_packages.is_empty());

    // 2. Frozen .pvbackup v1 envelope seal/open roundtrip with fixed key & params
    let master_key = [0x42u8; 32];
    let salt = [0x19u8; 16];
    let params = KdfParams {
        memory_kib: 1024,
        iterations: 1,
        parallelism: 1,
    };
    let backup_payload = VaultBackupPayload {
        exported_at: 1_760_000_000,
        categories: vec![],
        entries: vec![VaultEntry {
            id: "golden-entry-1".to_string(),
            title: "Golden Login".to_string(),
            category: "login".to_string(),
            is_favorite: true,
            fields: parsed.fields.clone(),
            notes: parsed.notes.clone(),
            password_history: vec![],
            password_updated_at: Some(1_760_000_000),
            android_packages: vec![],
            categories: vec![],
            template: Some("login".to_string()),
            icon: None,
            created_at: 1_760_000_000,
            updated_at: 1_760_000_000,
        }],
        attachments: vec![],
    };

    let sealed_bytes = db::seal_backup_payload(&backup_payload, &master_key, salt, params)
        .expect("seal_backup_payload must succeed");
    let envelope: BackupEnvelope =
        serde_json::from_slice(&sealed_bytes).expect("envelope JSON must parse");
    assert_eq!(envelope.format, BACKUP_FORMAT_ID);
    assert_eq!(envelope.version, 1);
    let opened = open_backup_envelope(&envelope, None, &master_key)
        .expect("open_backup_envelope must decrypt frozen v1 envelope");
    assert_eq!(opened.entries.len(), 1);
    assert_eq!(opened.entries[0].id, "golden-entry-1");

    // 3. Frozen .pvsync / .pvdelta AAD wire format roundtrip
    let ckpt = SyncCheckpointPayload {
        vault_id: "golden_vault_v1".to_string(),
        key_version: 1,
        checkpoint_seq: 1,
        created_at: 1_760_000_000,
        entries: vec![],
        categories: vec![],
        attachments: vec![],
    };
    let sealed_ckpt = seal_checkpoint(&master_key, &ckpt).expect("seal_checkpoint");
    let opened_ckpt =
        open_checkpoint(&master_key, "golden_vault_v1", 1, &sealed_ckpt).expect("open_checkpoint");
    assert_eq!(opened_ckpt.vault_id, "golden_vault_v1");

    let delta = SyncDeltaPayload {
        vault_id: "golden_vault_v1".to_string(),
        key_version: 1,
        device_id: "dev-1".to_string(),
        seq: 1,
        created_at: 1_760_000_001,
        entries: vec![],
        categories: vec![],
        attachments: vec![],
    };
    let sealed_delta = seal_delta(&master_key, &delta).expect("seal_delta");
    let opened_delta =
        open_delta(&master_key, "golden_vault_v1", 1, &sealed_delta).expect("open_delta");
    assert_eq!(opened_delta.device_id, "dev-1");
}

#[test]
fn test_parser_fuzz_stress_never_panics_on_malformed_inputs() {
    let mut rng = DetRng::new(0x5041_5353_5649_534F);

    // Fuzz all high-risk parsers with 120 deterministic malformed/random payloads each
    for _ in 0..120 {
        let raw_bytes = rng.next_bytes(256);
        let raw_str = rng.next_ascii_str(256);

        // 1. Third-party importers (KeePass XML, 1PUX, CSVs, Bitwarden JSON)
        let _ = db::parse_keepass_xml(&raw_str);
        let _ = db::parse_onepassword_1pux(&raw_bytes);
        let _ = db::parse_chrome_csv(&raw_str);
        let _ = db::parse_firefox_csv(&raw_str);
        let _ = db::parse_bitwarden_json(&raw_str);

        // 2. TOTP URI / secret parser
        let _ = totp::parse_totp_input(&raw_str);
        let _ = totp::parse_totp_input(&format!("otpauth://totp/{}", raw_str));

        // 3. Cipher envelope decryption (must reject corrupted bytes cleanly)
        let key = [0xAAu8; 32];
        let _ = cipher::decrypt(&key, &raw_bytes);

        // 4. RemoteVaultManifest deserialization & validation
        if let Ok(m) = serde_json::from_slice::<RemoteVaultManifest>(&raw_bytes) {
            let _ = m.validate_and_decode();
        }

        // 5. Passkey RP/origin validation
        let _ = passkey::validate_rp_id_for_origin(&raw_str, &format!("https://{}", raw_str));
    }
}

#[test]
fn test_large_vault_1000_entries_benchmark_and_deep_search() {
    let conn = Connection::open_in_memory().expect("open in-memory db");
    db::init_schema(&conn).expect("init_schema");

    let salt = kdf::generate_salt();
    let params = KdfParams {
        memory_kib: 1024,
        iterations: 1,
        parallelism: 1,
    };
    let master_key = [0x33u8; 32];
    db::initialize_vault(&conn, &master_key, &salt, &params).expect("init vault");

    let start_insert = Instant::now();
    let mut entries = Vec::with_capacity(1000);
    for i in 0..1000 {
        let now = 1_760_000_000 + i as i64;
        entries.push(VaultEntry {
            id: format!("bench-entry-{:04}", i),
            title: format!("Service Account #{:04}", i),
            category: if i % 5 == 0 { "card" } else { "login" }.to_string(),
            is_favorite: i % 25 == 0,
            fields: vec![
                CustomField {
                    id: format!("u-{}", i),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: format!("user{:04}@example.com", i),
                },
                CustomField {
                    id: format!("p-{}", i),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: format!("SuperSecretPass!{:04}", i),
                },
                CustomField {
                    id: format!("w-{}", i),
                    label: "Website".to_string(),
                    field_type: FieldType::Url,
                    value: format!("https://app{:04}.example.com", i),
                },
            ],
            notes: if i == 777 {
                Some("needle-in-haystack-benchmark-token".to_string())
            } else {
                None
            },
            password_history: vec![],
            password_updated_at: Some(now),
            android_packages: vec![],
            categories: vec![],
            template: Some("login".to_string()),
            icon: None,
            created_at: now,
            updated_at: now,
        });
    }

    let summary =
        db::apply_vault_import(&conn, &master_key, &[], &entries, ConflictMode::Skip)
            .expect("import");
    let insert_ms = start_insert.elapsed().as_millis();
    assert_eq!(summary.imported, 1000);

    // List all 1,000 headers (must stay fast — no decryption of payloads)
    let start_list = Instant::now();
    let headers = db::list_entry_headers(&conn).expect("list_entry_headers");
    let list_ms = start_list.elapsed().as_millis();
    assert_eq!(headers.len(), 1000);

    // Streaming deep search across 1,000 encrypted entries
    let start_search = Instant::now();
    let deep_hits = db::search_entry_headers_deep(
        &conn,
        &master_key,
        "needle-in-haystack-benchmark-token",
        None,
    )
    .expect("deep search");
    let search_ms = start_search.elapsed().as_millis();
    assert_eq!(deep_hits.len(), 1);
    assert_eq!(deep_hits[0].id, "bench-entry-0777");

    // Ensure concealed passwords remain excluded from deep search even at scale
    let pwd_hits =
        db::search_entry_headers_deep(&conn, &master_key, "SuperSecretPass!0777", None)
            .expect("pwd search");
    assert!(pwd_hits.is_empty());

    // Sanity upper bounds (generous for debug builds on CI runners)
    assert!(
        list_ms < 2_000,
        "Listing 1,000 headers took too long: {}ms (insert={}ms, search={}ms)",
        list_ms,
        insert_ms,
        search_ms
    );
}
