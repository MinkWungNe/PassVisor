// ============================================================================
// File: mod.rs
// Description: Local SQLite encrypted storage module for PassVisor, providing
//              schema migration, dynamic card CRUD, verification, and tests.
// ============================================================================

// ----------------------------------------------------------------------------
// Submodules
// ----------------------------------------------------------------------------

pub mod attachments;
pub mod backup;
pub mod categories;
pub mod entries;
pub mod error;
pub mod health;
pub mod importers;
pub mod key_slots;
pub mod schema;
pub mod settings;
pub mod sync;
pub mod vault;

// ----------------------------------------------------------------------------
// Public Re-exports
// ----------------------------------------------------------------------------

pub use attachments::{
    add_entry_attachment, attachment_aad, delete_entry_attachment, get_entry_attachment_bytes,
    infer_mime_type, list_all_attachments, list_dirty_attachments, list_entry_attachments,
    mark_synced_attachment_revisions, sanitize_attachment_filename, AttachmentMeta,
    RawAttachmentRow, MAX_ATTACHMENTS_PER_ENTRY, MAX_ATTACHMENT_BYTES, MAX_ATTACHMENT_FILENAME_LEN,
};
pub use backup::{
    apply_vault_import, apply_vault_import_with_attachments, collect_vault_backup_payload,
    open_backup_envelope, parse_backup_envelope, preview_entries_against_vault,
    seal_backup_payload, seal_encrypted_json_payload, serialize_vault_plaintext_csv,
    BackupAttachment, BackupEnvelope, BackupPreview, ConflictMode, ExportFormat, ImportResult,
    VaultBackupPayload,
};
pub use categories::{
    create_category, delete_category, list_categories, rename_category, validate_category_name,
    MAX_CATEGORY_NAME_LEN,
};
pub use entries::{
    auto_purge_expired_trash, bulk_move_category, bulk_restore_entries, bulk_soft_delete_entries,
    bulk_update_entry_labels, create_entry, delete_entry_passkey, duplicate_entry, empty_trash,
    find_passkeys_for_rp, get_entry_by_id, link_totp_to_entry, list_entry_headers,
    list_entry_headers_with_meta, list_entry_passkeys, list_totp_summaries, list_trashed_entries,
    purge_entry, restore_entry, sanitize_entry_categories, save_passkey_to_vault,
    search_entry_headers, search_entry_headers_deep, soft_delete_entry,
    sync_payload_categories_change, toggle_favorite, touch_passkey_last_used, update_entry,
    BulkLabelUpdateResult, TotpItemSummary, MAX_CATEGORIES_PER_ENTRY, MAX_PASSWORD_HISTORY_ITEMS,
    TRASH_RETENTION_SECS,
};
pub use error::DbError;
pub use health::{
    analyze_vault_health, check_vault_breaches, check_vault_breaches_with_fetcher,
    BreachCheckReport, VaultHealthItem, VaultHealthReport, HIBP_RANGE_BASE_URL,
    STALE_PASSWORD_THRESHOLD_SECS,
};
pub use importers::{
    parse_apple_csv, parse_bitwarden_csv, parse_bitwarden_json, parse_chrome_csv,
    parse_firefox_csv, parse_google_csv, parse_keepass_xml, parse_onepassword_1pux,
    parse_onepassword_csv, parse_third_party_import, parse_third_party_import_bytes,
    ParsedImportBatch, ThirdPartyFormat, ThirdPartyPreview,
};
pub use key_slots::{
    delete_key_slot_by_id, delete_key_slot_by_type, get_valid_key_slot, has_valid_key_slot,
    insert_key_slot, list_valid_key_slots, upsert_key_slot, KeySlotRecord,
};
pub use schema::{init_schema, SCHEMA_VERSION, VERIFIER_TOKEN_V1};
pub use settings::{
    get_auto_lock_timeout_secs, get_minimize_to_tray, get_or_create_local_device_id, get_setting,
    set_auto_lock_timeout_secs, set_minimize_to_tray, set_setting, ALLOWED_AUTO_LOCK_TIMEOUTS_SECS,
};
pub use sync::{
    clear_sync_state, count_pending_changes, get_decrypted_sync_config, get_sync_state,
    list_all_categories, list_all_entries, list_dirty_categories, list_dirty_entries,
    mark_synced_revisions, record_sync_error, record_sync_success, save_sync_config,
    update_encrypted_sync_config, RawCategoryRow, RawEntryRow, SyncConfig, SyncProviderType,
    SyncStateRecord,
};
pub use vault::{
    get_vault_id, get_vault_kdf_params, get_vault_key_version, get_vault_salt, get_vault_verifier,
    initialize_vault, initialize_vault_from_sync, is_vault_initialized,
    reset_and_initialize_vault_with_sync, reset_local_vault, rotate_master_key, verify_master_key,
};

// ----------------------------------------------------------------------------
// Unit Tests
// ----------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use crate::crypto::{kdf, KdfParams};
    use crate::models::{CustomField, FieldType, PasswordHistoryItem, VaultEntry, PAYLOAD_VERSION_V1};

    // Helper: Creates an in-memory SQLite database initialized with schema.
    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("Failed to create in-memory database");
        init_schema(&conn).expect("Failed to initialize database schema");
        conn
    }

    // ------------------------------------------------------------------------
    // Vault Initialization, Schema & Master Key Verification Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_init_schema_creates_tables() {
        let conn = setup_test_db();
        assert!(!is_vault_initialized(&conn).unwrap());
    }

    #[test]
    fn test_vault_initialization_and_verification() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let master_key = [0x42u8; 32];
        let default_params = KdfParams::default();

        // Step 1. Initialize vault with master key, salt, and KDF params
        initialize_vault(&conn, &master_key, &salt, &default_params).expect("Vault initialization failed");
        assert!(is_vault_initialized(&conn).unwrap());

        // Step 2. Verify master key matches
        let is_valid = verify_master_key(&conn, &master_key).expect("Verification check failed");
        assert!(is_valid, "Correct master key must be verified successfully");

        // Step 3. Retrieve salt and params, verify match
        let retrieved_salt = get_vault_salt(&conn).expect("Failed to get salt");
        assert_eq!(retrieved_salt, salt);

        let retrieved_params = get_vault_kdf_params(&conn).expect("Failed to get KDF params");
        assert_eq!(retrieved_params, default_params);
    }

    #[test]
    fn test_wrong_password_fails_verification() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let master_key = [0x42u8; 32];
        let wrong_key = [0x99u8; 32];

        initialize_vault(&conn, &master_key, &salt, &KdfParams::default()).unwrap();

        let is_valid = verify_master_key(&conn, &wrong_key).expect("Verification check failed");
        assert!(!is_valid, "Wrong candidate key must be rejected by Poly1305 tag");
    }

    #[test]
    fn test_duplicate_initialization_fails() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let master_key = [0x42u8; 32];

        initialize_vault(&conn, &master_key, &salt, &KdfParams::default()).unwrap();
        let result = initialize_vault(&conn, &master_key, &salt, &KdfParams::default());

        assert!(matches!(result, Err(DbError::VaultAlreadyInitialized)));
    }

    #[test]
    fn test_custom_kdf_params_backward_compatibility() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();

        // Custom legacy or custom params: 32 MiB, 2 iterations, 1 parallelism
        let custom_params = KdfParams {
            memory_kib: 32 * 1024,
            iterations: 2,
            parallelism: 1,
        };

        let password = zeroize::Zeroizing::new("CustomKdfMasterPassword#2026".to_string());
        let derived_key = kdf::derive_key_with_params(password, &salt, &custom_params).unwrap();

        // Initialize vault using custom params
        initialize_vault(&conn, &derived_key, &salt, &custom_params).unwrap();

        // Read params back from DB
        let stored_params = get_vault_kdf_params(&conn).unwrap();
        assert_eq!(stored_params, custom_params);

        // Verify key succeeds
        assert!(verify_master_key(&conn, &derived_key).unwrap());
    }

    // ------------------------------------------------------------------------
    // Entry CRUD, Favorites & Search Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_create_and_read_login_entry_with_dynamic_fields() {
        let conn = setup_test_db();
        let master_key = [0x77u8; 32];

        let entry = VaultEntry {
            id: "entry-login-001".to_string(),
            title: "GitHub Account".to_string(),
            category: "login".to_string(),
            is_favorite: true,
            fields: vec![
                CustomField {
                    id: "f-1".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "minkwungne".to_string(),
                },
                CustomField {
                    id: "f-2".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: "SuperSecretToken#2026".to_string(),
                },
                CustomField {
                    id: "f-3".to_string(),
                    label: "Website URL".to_string(),
                    field_type: FieldType::Url,
                    value: "https://github.com".to_string(),
                },
            ],
            notes: Some("Personal developer account".to_string()),
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry).expect("Create entry failed");

        let retrieved = get_entry_by_id(&conn, &master_key, "entry-login-001")
            .expect("Get entry failed")
            .expect("Entry should exist");

        assert_eq!(retrieved.id, "entry-login-001");
        assert_eq!(retrieved.title, "GitHub Account");
        assert_eq!(retrieved.category, "login");
        assert!(retrieved.is_favorite);
        assert_eq!(retrieved.fields.len(), 3);
        assert_eq!(retrieved.fields[0].label, "Username");
        assert_eq!(retrieved.fields[0].value, "minkwungne");
        assert_eq!(retrieved.fields[1].label, "Password");
        assert_eq!(retrieved.fields[1].value, "SuperSecretToken#2026");
        assert_eq!(retrieved.fields[1].field_type, FieldType::Concealed);
        assert_eq!(retrieved.notes, Some("Personal developer account".to_string()));
    }

    #[test]
    fn test_create_bank_card_entry_template() {
        let conn = setup_test_db();
        let master_key = [0x88u8; 32];

        let card_entry = VaultEntry {
            id: "card-vcb-001".to_string(),
            title: "Vietcombank Visa Platinum".to_string(),
            category: "card".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "c-1".to_string(),
                    label: "Cardholder Name".to_string(),
                    field_type: FieldType::Text,
                    value: "MINK WUNG NE".to_string(),
                },
                CustomField {
                    id: "c-2".to_string(),
                    label: "Card Number".to_string(),
                    field_type: FieldType::Concealed,
                    value: "4123 4567 8901 2345".to_string(),
                },
                CustomField {
                    id: "c-3".to_string(),
                    label: "Expiry Date".to_string(),
                    field_type: FieldType::Text,
                    value: "12/28".to_string(),
                },
                CustomField {
                    id: "c-4".to_string(),
                    label: "CVV".to_string(),
                    field_type: FieldType::Concealed,
                    value: "888".to_string(),
                },
                CustomField {
                    id: "c-5".to_string(),
                    label: "ATM PIN".to_string(),
                    field_type: FieldType::Concealed,
                    value: "654321".to_string(),
                },
            ],
            notes: Some("Emergency international card".to_string()),
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &card_entry).unwrap();

        let retrieved = get_entry_by_id(&conn, &master_key, "card-vcb-001").unwrap().unwrap();
        assert_eq!(retrieved.fields.len(), 5);
        assert_eq!(retrieved.fields[3].label, "CVV");
        assert_eq!(retrieved.fields[3].value, "888");
        assert_eq!(retrieved.fields[4].label, "ATM PIN");
        assert_eq!(retrieved.fields[4].value, "654321");
    }

    #[test]
    fn test_update_entry_fields() {
        let conn = setup_test_db();
        let master_key = [0x55u8; 32];

        let mut entry = VaultEntry {
            id: "item-up-01".to_string(),
            title: "Original Title".to_string(),
            category: "custom".to_string(),
            is_favorite: false,
            fields: vec![CustomField {
                id: "f-1".to_string(),
                label: "Custom Key".to_string(),
                field_type: FieldType::Text,
                value: "OldValue".to_string(),
            }],
            notes: None,
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry).unwrap();

        // Update fields and title
        entry.title = "Updated Title".to_string();
        entry.fields[0].value = "NewValue".to_string();
        entry.updated_at = 1775700500;
        update_entry(&conn, &master_key, &entry).expect("Update entry failed");

        let retrieved = get_entry_by_id(&conn, &master_key, "item-up-01").unwrap().unwrap();
        assert_eq!(retrieved.title, "Updated Title");
        assert_eq!(retrieved.fields[0].value, "NewValue");
        assert_eq!(retrieved.updated_at, 1775700500);
    }

    #[test]
    fn test_delete_entry() {
        let conn = setup_test_db();
        let master_key = [0x33u8; 32];

        let entry = VaultEntry {
            id: "item-del-01".to_string(),
            title: "Disposable Item".to_string(),
            category: "note".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: Some("Secret content".to_string()),
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry).unwrap();
        let deleted = purge_entry(&conn, "item-del-01").unwrap();
        assert!(deleted);

        let retrieved = get_entry_by_id(&conn, &master_key, "item-del-01").unwrap();
        assert!(retrieved.is_none());
    }

    #[test]
    fn test_toggle_favorite() {
        let conn = setup_test_db();
        let master_key = [0x22u8; 32];

        let older_entry = VaultEntry {
            id: "fav-01".to_string(),
            title: "Older Entry".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let newer_entry = VaultEntry {
            id: "fav-02".to_string(),
            title: "Newer Entry".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1775700999,
            updated_at: 4_000_000_000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &older_entry).unwrap();
        create_entry(&conn, &master_key, &newer_entry).unwrap();

        // Initially newer_entry is first
        let headers = list_entry_headers(&conn).unwrap();
        assert_eq!(headers[0].id, "fav-02");
        assert_eq!(headers[1].id, "fav-01");

        // Favoriting older_entry pins it to the top
        let is_fav = toggle_favorite(&conn, "fav-01").unwrap();
        assert!(is_fav);
        let headers = list_entry_headers(&conn).unwrap();
        assert_eq!(headers[0].id, "fav-01");

        // Unfavoriting older_entry restores its position below newer_entry and bumps updated_at
        let is_fav2 = toggle_favorite(&conn, "fav-01").unwrap();
        assert!(!is_fav2);
        let headers = list_entry_headers(&conn).unwrap();
        assert_eq!(headers[0].id, "fav-02");
        assert_eq!(headers[1].id, "fav-01");
        assert!(headers[1].updated_at > 1775700000);
    }

    #[test]
    fn test_search_entries_by_title_category_and_field_values() {
        let conn = setup_test_db();
        let master_key = [0x11u8; 32];

        let item1 = VaultEntry {
            id: "s-1".to_string(),
            title: "Amazon Prime".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![CustomField {
                id: "f-1".to_string(),
                label: "Username".to_string(),
                field_type: FieldType::Text,
                value: "buyer@example.com".to_string(),
            }],
            notes: Some("Shopping service".to_string()),
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        let item2 = VaultEntry {
            id: "s-2".to_string(),
            title: "AWS Cloud Console".to_string(),
            category: "cloud".to_string(),
            is_favorite: true,
            fields: vec![CustomField {
                id: "f-2".to_string(),
                label: "IAM User".to_string(),
                field_type: FieldType::Text,
                value: "admin-root".to_string(),
            }],
            notes: Some("DevOps infrastructure".to_string()),
            created_at: 1775700000,
            updated_at: 1775700100,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &item1).unwrap();
        create_entry(&conn, &master_key, &item2).unwrap();

        // 1. Search by title keyword "Amazon"
        let res1 = search_entry_headers_deep(&conn, &master_key, "Amazon", None).unwrap();
        assert_eq!(res1.len(), 1);
        assert_eq!(res1[0].id, "s-1");

        // 2. Search by field value "admin-root"
        let res2 = search_entry_headers_deep(&conn, &master_key, "admin-root", None).unwrap();
        assert_eq!(res2.len(), 1);
        assert_eq!(res2[0].id, "s-2");

        // 3. Search with category filter
        let res3 = search_entry_headers_deep(&conn, &master_key, "", Some("cloud")).unwrap();
        assert_eq!(res3.len(), 1);
        assert_eq!(res3[0].id, "s-2");

        // 4. Search matching both but filtered by category "login"
        let res4 = search_entry_headers_deep(&conn, &master_key, "", Some("login")).unwrap();
        assert_eq!(res4.len(), 1);
        assert_eq!(res4[0].id, "s-1");
    }

    #[test]
    fn test_tampered_encrypted_blob_in_database_fails_authentication() {
        let conn = setup_test_db();
        let master_key = [0x99u8; 32];

        let entry = VaultEntry {
            id: "tamper-01".to_string(),
            title: "Target Card".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: Some("Sensitive data".to_string()),
            created_at: 1775700000,
            updated_at: 1775700000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry).unwrap();

        // Simulate attacker directly corrupting a byte of the encrypted_data column in SQLite
        conn.execute(
            "UPDATE entries
             SET encrypted_data = X'01' || substr(encrypted_data, 2, 24) || X'FF' || substr(encrypted_data, 27)
             WHERE id = 'tamper-01'",
            [],
        ).unwrap();

        // Attempting to read the corrupted entry must fail at cipher authentication
        let result = get_entry_by_id(&conn, &master_key, "tamper-01");
        assert!(result.is_err(), "Tampered encrypted_data must be detected and rejected");
    }

    #[test]
    fn test_list_entry_headers_performance_friendly() {
        let conn = setup_test_db();
        let master_key = [0x55u8; 32];

        let entry1 = VaultEntry {
            id: "hdr-1".to_string(),
            title: "Header Item 1".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![CustomField {
                id: "f-1".to_string(),
                label: "Username".to_string(),
                field_type: FieldType::Text,
                value: "user1".to_string(),
            }],
            notes: Some("Notes 1".to_string()),
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        let entry2 = VaultEntry {
            id: "hdr-2".to_string(),
            title: "Header Item 2 (Favorite)".to_string(),
            category: "card".to_string(),
            is_favorite: true,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry1).unwrap();
        create_entry(&conn, &master_key, &entry2).unwrap();

        // Query headers without passing master key (zero decryption overhead)
        let headers = list_entry_headers(&conn).expect("Failed to list entry headers");
        assert_eq!(headers.len(), 2);

        // Favorite entry must come first
        assert_eq!(headers[0].id, "hdr-2");
        assert_eq!(headers[0].title, "Header Item 2 (Favorite)");
        assert_eq!(headers[0].category, "card");
        assert!(headers[0].is_favorite);
        assert_eq!(headers[0].updated_at, 2000);

        // Second entry
        assert_eq!(headers[1].id, "hdr-1");
        assert_eq!(headers[1].title, "Header Item 1");
        assert!(!headers[1].is_favorite);
        assert_eq!(headers[1].updated_at, 1000);
    }

    #[test]
    fn test_search_entry_headers_fast_sql() {
        let conn = setup_test_db();
        let master_key = [0x77u8; 32];

        let entry1 = VaultEntry {
            id: "fast-1".to_string(),
            title: "GitHub Personal".to_string(),
            category: "login".to_string(),
            is_favorite: true,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        let entry2 = VaultEntry {
            id: "fast-2".to_string(),
            title: "GitLab Work".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1500,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        let entry3 = VaultEntry {
            id: "fast-3".to_string(),
            title: "Bank Card Visa".to_string(),
            category: "card".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry1).unwrap();
        create_entry(&conn, &master_key, &entry2).unwrap();
        create_entry(&conn, &master_key, &entry3).unwrap();

        // 1. Search for "Git" across all categories -> matches fast-1 and fast-2
        let res1 = search_entry_headers(&conn, "Git", None).unwrap();
        assert_eq!(res1.len(), 2);
        assert_eq!(res1[0].id, "fast-1"); // Favorite first
        assert_eq!(res1[1].id, "fast-2");

        // 2. Search for "Git" filtered by category "card" -> 0 matches
        let res2 = search_entry_headers(&conn, "Git", Some("card")).unwrap();
        assert_eq!(res2.len(), 0);

        // 3. Search empty query filtered by category "card" -> matches fast-3
        let res3 = search_entry_headers(&conn, "", Some("card")).unwrap();
        assert_eq!(res3.len(), 1);
        assert_eq!(res3[0].id, "fast-3");
    }

    #[test]
    fn test_search_entry_headers_escapes_like_wildcards() {
        let conn = setup_test_db();
        let master_key = [0x77u8; 32];

        let entry1 = VaultEntry {
            id: "esc-1".to_string(),
            title: "Normal Account".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let entry2 = VaultEntry {
            id: "esc-2".to_string(),
            title: "100% Bonus_Key".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry1).unwrap();
        create_entry(&conn, &master_key, &entry2).unwrap();

        let res_pct = search_entry_headers(&conn, "%", None).unwrap();
        assert_eq!(res_pct.len(), 1);
        assert_eq!(res_pct[0].id, "esc-2");

        let res_under = search_entry_headers(&conn, "_", None).unwrap();
        assert_eq!(res_under.len(), 1);
        assert_eq!(res_under[0].id, "esc-2");
    }

    // ------------------------------------------------------------------------
    // Custom Categories, Deep Search & Settings Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_custom_category_validation_dedup_and_delete() {
        let conn = setup_test_db();
        let master_key = [0x66u8; 32];

        // Valid ASCII + Unicode Vietnamese + _, -, +
        let cat = create_category(&conn, "  Ngân   Hàng_24+7-VIP ").unwrap();
        assert_eq!(cat.name, "Ngân Hàng_24+7-VIP");
        assert_eq!(cat.id.len(), 36);
        assert_ne!(cat.id, "ngân hàng_24+7-vip");

        // Case-insensitive duplicate rejected (including Vietnamese)
        let dup = create_category(&conn, "ngân hàng_24+7-vip");
        assert!(matches!(dup, Err(DbError::CategoryAlreadyExists(_))));

        // Invalid characters, escape chars, control chars, reserved names, >32 chars
        for invalid in [
            "",
            "   ",
            "Dev/Ops",
            "Bad\\Name",
            "XSS<script>",
            "SQL%LIKE",
            "Line\nBreak",
            "Login",
            "all",
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", // 33 chars
        ] {
            let res = create_category(&conn, invalid);
            assert!(
                matches!(res, Err(DbError::InvalidCategoryName(_))),
                "Expected InvalidCategoryName for {:?}",
                invalid
            );
        }

        // Entry assigned to custom category moves to 'note' when category is deleted
        let entry = VaultEntry {
            id: "cat-e1".to_string(),
            title: "Vietcombank".to_string(),
            category: cat.name.clone(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        create_entry(&conn, &master_key, &entry).unwrap();

        let deleted = delete_category(&conn, &cat.id).unwrap();
        assert!(deleted);
        assert!(list_categories(&conn).unwrap().is_empty());

        let updated = get_entry_by_id(&conn, &master_key, "cat-e1").unwrap().unwrap();
        assert_eq!(updated.category, "note");

        // Soft-deleted tombstone allows recreating the exact same category name with a fresh UUID
        let recreated = create_category(&conn, "Ngân Hàng_24+7-VIP").unwrap();
        assert_eq!(recreated.name, "Ngân Hàng_24+7-VIP");
        assert_ne!(recreated.id, cat.id);
        assert_eq!(list_categories(&conn).unwrap().len(), 1);
    }

    #[test]
    fn test_search_entry_headers_deep_matches_metadata_and_excludes_concealed() {
        let conn = setup_test_db();
        let master_key = [0x44u8; 32];

        let entry = VaultEntry {
            id: "deep-1".to_string(),
            title: "GitHub Work".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "username".to_string(),
                    label: "Email".to_string(),
                    field_type: FieldType::Text,
                    value: "dev@company.vn".to_string(),
                },
                CustomField {
                    id: "password".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: "TopSecretPassword!99".to_string(),
                },
                CustomField {
                    id: "url".to_string(),
                    label: "URL".to_string(),
                    field_type: FieldType::Url,
                    value: "https://github.com/org".to_string(),
                },
            ],
            notes: Some("Recovery backup token".to_string()),
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        create_entry(&conn, &master_key, &entry).unwrap();

        assert_eq!(search_entry_headers_deep(&conn, &master_key, "GitHub", None).unwrap().len(), 1);
        assert_eq!(search_entry_headers_deep(&conn, &master_key, "dev@company.vn", None).unwrap().len(), 1);
        assert_eq!(search_entry_headers_deep(&conn, &master_key, "github.com/org", None).unwrap().len(), 1);
        assert_eq!(search_entry_headers_deep(&conn, &master_key, "backup token", None).unwrap().len(), 1);
        assert_eq!(search_entry_headers_deep(&conn, &master_key, "TopSecretPassword", None).unwrap().len(), 0);
    }

    #[test]
    fn test_search_entry_headers_deep_skips_unnecessary_decryption() {
        let conn = setup_test_db();
        let master_key = [0x31u8; 32];

        let entry_title_match = VaultEntry {
            id: "skip-title".to_string(),
            title: "Bank Portal".to_string(),
            category: "login".to_string(),
            is_favorite: true,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let entry_other_cat = VaultEntry {
            id: "skip-cat".to_string(),
            title: "Other".to_string(),
            category: "card".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1500,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let entry_body_match = VaultEntry {
            id: "decrypt-hit".to_string(),
            title: "Personal Storage".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: Some("vault backup seed".to_string()),
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };

        create_entry(&conn, &master_key, &entry_title_match).unwrap();
        create_entry(&conn, &master_key, &entry_other_cat).unwrap();
        create_entry(&conn, &master_key, &entry_body_match).unwrap();

        // Corrupt blobs on entry_title_match & entry_other_cat to prove neither is decrypted when skipped
        conn.execute(
            "UPDATE entries SET encrypted_data = X'010203' WHERE id IN ('skip-title', 'skip-cat')",
            [],
        )
        .unwrap();

        // Title match returns without touching skip-title's blob, and category="login" skips skip-cat
        let res_title = search_entry_headers_deep(&conn, &master_key, "bank", Some("login")).unwrap();
        assert_eq!(res_title.len(), 1);
        assert_eq!(res_title[0].id, "skip-title");

        // Body search across category="login" skips skip-cat cleanly and matches entry_body_match,
        // while skip-title (whose title doesn't match "backup seed") is inspected and triggers CryptoError.
        let res_tampered = search_entry_headers_deep(&conn, &master_key, "backup seed", Some("login"));
        assert!(matches!(res_tampered, Err(DbError::CryptoError(_))));

        // Purging skip-title proves entry_body_match matches under category="login" even with corrupt card blob present
        purge_entry(&conn, "skip-title").unwrap();
        let res_body = search_entry_headers_deep(&conn, &master_key, "backup seed", Some("login")).unwrap();
        assert_eq!(res_body.len(), 1);
        assert_eq!(res_body[0].id, "decrypt-hit");
    }

    #[test]
    fn test_auto_lock_timeout_rejects_corrupted_stored_value_via_allowlist() {
        let conn = setup_test_db();
        conn.execute(
            "INSERT INTO app_settings (key, value) VALUES ('auto_lock_timeout_secs', '999999')",
            [],
        )
        .unwrap();
        assert_eq!(get_auto_lock_timeout_secs(&conn, 300).unwrap(), 300);

        set_auto_lock_timeout_secs(&conn, 900).unwrap();
        assert_eq!(get_auto_lock_timeout_secs(&conn, 300).unwrap(), 900);
    }

    // ------------------------------------------------------------------------
    // Master Key Rotation, Backups & Third-Party Importer Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_rotate_master_key_reencrypts_all_entries_and_invalidates_old_key() {
        let conn = setup_test_db();
        let old_salt = kdf::generate_salt();
        let old_key = [0x12u8; 32];
        let old_params = KdfParams::default();
        initialize_vault(&conn, &old_key, &old_salt, &old_params).unwrap();

        let entry1 = VaultEntry {
            id: "rot-1".to_string(),
            title: "Gmail".to_string(),
            category: "login".to_string(),
            is_favorite: true,
            fields: vec![CustomField {
                id: "pw".to_string(),
                label: "Password".to_string(),
                field_type: FieldType::Concealed,
                value: "OldVaultSecret#1".to_string(),
            }],
            notes: Some("Primary mail".to_string()),
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let entry2 = VaultEntry {
            id: "rot-2".to_string(),
            title: "SSH Root".to_string(),
            category: "note".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: Some("SSH key backup".to_string()),
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        create_entry(&conn, &old_key, &entry1).unwrap();
        create_entry(&conn, &old_key, &entry2).unwrap();

        let blob_before: Vec<u8> = conn
            .query_row("SELECT encrypted_data FROM entries WHERE id = 'rot-1'", [], |r| r.get(0))
            .unwrap();

        let new_salt = kdf::generate_salt();
        let new_key = [0x9Au8; 32];
        let new_params = KdfParams {
            memory_kib: 64 * 1024,
            iterations: 4,
            parallelism: 2,
        };
        rotate_master_key(&conn, &old_key, &new_key, &new_salt, &new_params).unwrap();

        assert!(verify_master_key(&conn, &new_key).unwrap());
        assert!(!verify_master_key(&conn, &old_key).unwrap());
        assert_eq!(get_vault_salt(&conn).unwrap(), new_salt);
        assert_eq!(get_vault_kdf_params(&conn).unwrap(), new_params);

        let blob_after: Vec<u8> = conn
            .query_row("SELECT encrypted_data FROM entries WHERE id = 'rot-1'", [], |r| r.get(0))
            .unwrap();
        assert_ne!(blob_before, blob_after);

        assert!(get_entry_by_id(&conn, &old_key, "rot-1").is_err());
        let decrypted1 = get_entry_by_id(&conn, &new_key, "rot-1").unwrap().unwrap();
        assert_eq!(decrypted1.fields[0].value, "OldVaultSecret#1");
        let decrypted2 = get_entry_by_id(&conn, &new_key, "rot-2").unwrap().unwrap();
        assert_eq!(decrypted2.notes.as_deref(), Some("SSH key backup"));
    }

    #[test]
    fn test_rotate_master_key_rolls_back_atomically_on_corrupted_entry() {
        let conn = setup_test_db();
        let old_salt = kdf::generate_salt();
        let old_key = [0x21u8; 32];
        let old_params = KdfParams::default();
        initialize_vault(&conn, &old_key, &old_salt, &old_params).unwrap();

        let entry1 = VaultEntry {
            id: "rb-1".to_string(),
            title: "First Valid".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![CustomField {
                id: "pw".to_string(),
                label: "Password".to_string(),
                field_type: FieldType::Concealed,
                value: "KeepIntact123!".to_string(),
            }],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        let entry2 = VaultEntry {
            id: "rb-2".to_string(),
            title: "Second Corrupted".to_string(),
            category: "note".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: Some("Broken later".to_string()),
            created_at: 1000,
            updated_at: 2000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        create_entry(&conn, &old_key, &entry1).unwrap();
        create_entry(&conn, &old_key, &entry2).unwrap();

        conn.execute(
            "UPDATE entries SET encrypted_data = X'010203' WHERE id = 'rb-2'",
            [],
        )
        .unwrap();

        let new_salt = kdf::generate_salt();
        let new_key = [0x7Fu8; 32];
        let res = rotate_master_key(&conn, &old_key, &new_key, &new_salt, &KdfParams::default());
        assert!(matches!(res, Err(DbError::CryptoError(_))));

        // Atomicity check: vault_meta and entry1 must still work strictly with old_key
        assert!(verify_master_key(&conn, &old_key).unwrap());
        assert!(!verify_master_key(&conn, &new_key).unwrap());
        assert_eq!(get_vault_salt(&conn).unwrap(), old_salt);
        let recovered = get_entry_by_id(&conn, &old_key, "rb-1").unwrap().unwrap();
        assert_eq!(recovered.fields[0].value, "KeepIntact123!");
    }

    #[test]
    fn test_pvbackup_seal_open_tamper_and_bounds() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let params = KdfParams::default();
        let key = kdf::derive_key_with_params(
            zeroize::Zeroizing::new("VaultPass!1".to_string()),
            &salt,
            &params,
        )
        .unwrap();
        initialize_vault(&conn, &key, &salt, &params).unwrap();
        create_category(&conn, "Finance").unwrap();
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "bk-1".to_string(),
                title: "Brokerage".to_string(),
                category: "finance".to_string(),
                is_favorite: true,
                fields: vec![CustomField {
                    id: "f1".to_string(),
                    label: "PIN".to_string(),
                    field_type: FieldType::Concealed,
                    value: "908070".to_string(),
                }],
                notes: Some("Multi-factor enabled".to_string()),
                created_at: 1000,
                updated_at: 2000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        let (payload, v_salt, v_params) = collect_vault_backup_payload(&conn, &key).unwrap();
        let sealed = seal_backup_payload(&payload, &key, v_salt, v_params).unwrap();

        // Parse and open with matching password and wrong password
        let mut envelope = parse_backup_envelope(&sealed).unwrap();
        let opened = open_backup_envelope(
            &envelope,
            Some(zeroize::Zeroizing::new("VaultPass!1".to_string())),
            &[0u8; 32],
        )
        .unwrap();
        assert_eq!(opened.categories.len(), 1);
        assert_eq!(opened.entries.len(), 1);
        assert_eq!(opened.entries[0].fields[0].value, "908070");

        let wrong_pwd = open_backup_envelope(
            &envelope,
            Some(zeroize::Zeroizing::new("WrongPass!".to_string())),
            &[0u8; 32],
        );
        assert!(matches!(wrong_pwd, Err(DbError::InvalidMasterPassword)));

        // Tamper ciphertext byte -> AEAD MAC must reject
        let last_idx = envelope.ciphertext.len() - 1;
        envelope.ciphertext[last_idx] ^= 0xFF;
        assert!(matches!(
            open_backup_envelope(&envelope, None, &key),
            Err(DbError::InvalidMasterPassword)
        ));

        // Excessive KDF memory claim must be rejected before derivation
        let mut hostile = serde_json::from_slice::<BackupEnvelope>(&sealed).unwrap();
        hostile.kdf_memory_kib = 2 * 1024 * 1024;
        let hostile_bytes = serde_json::to_vec(&hostile).unwrap();
        assert!(matches!(
            parse_backup_envelope(&hostile_bytes),
            Err(DbError::InvalidBackupFormat(_))
        ));
    }

    #[test]
    fn test_third_party_importers_and_conflict_modes() {
        // 1. Bitwarden JSON with folders, login, card, note
        let bw_json = r#"{
          "encrypted": false,
          "folders": [{ "id": "fld-1", "name": "Dev Ops" }],
          "items": [
            {
              "type": 1,
              "folderId": "fld-1",
              "name": "AWS Console",
              "favorite": true,
              "login": {
                "username": "admin@corp.io",
                "password": "bw!SecretLogin",
                "uris": [{ "uri": "https://console.aws.amazon.com" }],
                "totp": "JBSWY3DPEHPK3PXP"
              }
            },
            {
              "type": 3,
              "name": "Corp Visa",
              "card": { "cardholderName": "Jane", "number": "4111222233334444", "expMonth": "08", "expYear": "2028", "code": "999" }
            }
          ]
        }"#;
        let json_batch = parse_bitwarden_json(bw_json).unwrap();
        assert_eq!(json_batch.categories.len(), 1);
        assert_eq!(json_batch.categories[0].name, "Dev Ops");
        assert_eq!(json_batch.entries.len(), 2);
        assert_eq!(json_batch.entries[0].category, "dev ops");
        assert_eq!(json_batch.entries[1].category, "card");

        // Encrypted Bitwarden JSON rejected
        assert!(matches!(
            parse_bitwarden_json(r#"{"encrypted":true,"items":[]}"#),
            Err(DbError::InvalidBackupFormat(_))
        ));

        // 2. Chrome CSV edge cases: quoted comma, missing name -> hostname, invalid empty row
        let chrome_csv = "name,url,username,password,note\n\"GitHub, Inc.\",https://github.com/login,octo,pass1,\"SSH, & key\"\n,https://news.ycombinator.com/login,hn_user,hn_pass,\n,,,,\n";
        let chrome_batch = parse_chrome_csv(chrome_csv).unwrap();
        assert_eq!(chrome_batch.entries.len(), 2);
        assert_eq!(chrome_batch.skipped_rows, 1);
        assert_eq!(chrome_batch.entries[0].title, "GitHub, Inc.");
        assert_eq!(chrome_batch.entries[0].notes.as_deref(), Some("SSH, & key"));
        assert_eq!(chrome_batch.entries[1].title, "news.ycombinator.com");

        // 3. Bitwarden CSV with Unicode & multiline custom fields
        let bw_csv = "folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n\"Tài chính\",1,login,\"Ngân hàng ACB\",\"Ghi chú tiếng Việt\",\"PIN: 123456\nChi nhánh: HCM\",0,https://acb.com.vn,user_vn,PassVN!9,\n";
        let bw_csv_batch = parse_bitwarden_csv(bw_csv).unwrap();
        assert_eq!(bw_csv_batch.entries.len(), 1);
        assert_eq!(bw_csv_batch.entries[0].category, "tài chính");
        assert!(bw_csv_batch.entries[0].is_favorite);
        assert_eq!(bw_csv_batch.entries[0].fields.len(), 5);

        // 4. Atomic apply_vault_import with Skip, Overwrite, KeepBoth
        let conn = setup_test_db();
        let key = [0x3Au8; 32];
        initialize_vault(&conn, &key, &[0x11u8; 16], &KdfParams::default()).unwrap();

        let res1 = apply_vault_import(
            &conn,
            &key,
            &chrome_batch.categories,
            &chrome_batch.entries,
            ConflictMode::Skip,
        )
        .unwrap();
        assert_eq!(res1.imported, 2);

        let skip_res = apply_vault_import(
            &conn,
            &key,
            &chrome_batch.categories,
            &chrome_batch.entries,
            ConflictMode::Skip,
        )
        .unwrap();
        assert_eq!(skip_res.skipped, 2);
        assert_eq!(list_entry_headers(&conn).unwrap().len(), 2);

        let overwrite_res = apply_vault_import(
            &conn,
            &key,
            &chrome_batch.categories,
            &chrome_batch.entries,
            ConflictMode::Overwrite,
        )
        .unwrap();
        assert_eq!(overwrite_res.overwritten, 2);
        assert_eq!(list_entry_headers(&conn).unwrap().len(), 2);

        let both_res = apply_vault_import(
            &conn,
            &key,
            &chrome_batch.categories,
            &chrome_batch.entries,
            ConflictMode::KeepBoth,
        )
        .unwrap();
        assert_eq!(both_res.imported, 2);
        assert_eq!(list_entry_headers(&conn).unwrap().len(), 4);
    }

    #[test]
    fn test_search_entry_headers_deep_excludes_totp() {
        let conn = setup_test_db();
        let key = [0x44u8; 32];
        initialize_vault(&conn, &key, &[0x12u8; 16], &KdfParams::default()).unwrap();

        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "totp-search-1".to_string(),
                title: "Cloudflare".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![
                    CustomField {
                        id: "u1".to_string(),
                        label: "Username".to_string(),
                        field_type: FieldType::Text,
                        value: "ops@passvisor.org".to_string(),
                    },
                    CustomField {
                        id: "t1".to_string(),
                        label: "2FA".to_string(),
                        field_type: FieldType::Totp,
                        value: "otpauth://totp/Cloudflare?secret=JBSWY3DPEHPK3PXP".to_string(),
                    },
                ],
                notes: None,
                created_at: 1000,
                updated_at: 1000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        // Must match non-secret username, must NEVER expose TOTP seed via search
        assert_eq!(
            search_entry_headers_deep(&conn, &key, "passvisor.org", None).unwrap().len(),
            1
        );
        assert!(search_entry_headers_deep(&conn, &key, "JBSWY3DPEHPK3PXP", None)
            .unwrap()
            .is_empty());
    }

    // ------------------------------------------------------------------------
    // TOTP, Sync Metadata & Tombstone Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_list_totp_summaries_and_atomic_linking() {
        let conn = setup_test_db();
        let key = [0x55u8; 32];
        initialize_vault(&conn, &key, &[0x21u8; 16], &KdfParams::default()).unwrap();

        // Reserved check: custom category named "totp" must be rejected
        assert!(matches!(
            validate_category_name("totp"),
            Err(DbError::InvalidCategoryName(_))
        ));

        // 1. Standalone TOTP (starred), Linked card TOTP, and Broken TOTP
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "solo-1".to_string(),
                title: "VPN Work".to_string(),
                category: "totp".to_string(),
                is_favorite: true,
                fields: vec![
                    CustomField {
                        id: "acc".to_string(),
                        label: "Account".to_string(),
                        field_type: FieldType::Text,
                        value: "alice@work.io".to_string(),
                    },
                    CustomField {
                        id: "t-solo".to_string(),
                        label: "2FA".to_string(),
                        field_type: FieldType::Totp,
                        value: "JBSWY3DPEHPK3PXP".to_string(),
                    },
                ],
                notes: None,
                created_at: 1000,
                updated_at: 1000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "login-1".to_string(),
                title: "Acme Login".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "u1".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "bob@acme.com".to_string(),
                }],
                notes: None,
                created_at: 1000,
                updated_at: 1000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "broken-totp".to_string(),
                title: "Broken".to_string(),
                category: "totp".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "t-bad".to_string(),
                    label: "2FA".to_string(),
                    field_type: FieldType::Totp,
                    value: "INVALID!1".to_string(),
                }],
                notes: None,
                created_at: 1000,
                updated_at: 1000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        let summaries = list_totp_summaries(&conn, &key).unwrap();
        assert_eq!(summaries.len(), 2);
        // Starred standalone comes first with valid 6-digit code and account_hint fallback
        assert_eq!(summaries[0].entry_id, "solo-1");
        assert!(summaries[0].is_standalone);
        assert_eq!(summaries[0].account_hint.as_deref(), Some("alice@work.io"));
        assert!(!summaries[0].is_invalid);
        assert_eq!(summaries[0].code.as_ref().unwrap().len(), 6);
        // Broken item isolated cleanly
        assert_eq!(summaries[1].entry_id, "broken-totp");
        assert!(summaries[1].is_invalid);
        assert!(summaries[1].code.is_none());

        // 2. Link standalone solo-1 into login-1 atomically
        assert!(link_totp_to_entry(&conn, &key, "solo-1", "solo-1").is_err());
        link_totp_to_entry(&conn, &key, "solo-1", "login-1").unwrap();

        assert!(get_entry_by_id(&conn, &key, "solo-1").unwrap().is_none());
        let linked = get_entry_by_id(&conn, &key, "login-1").unwrap().unwrap();
        assert!(linked.is_favorite); // Preserved star
        assert_eq!(linked.fields.len(), 2);
        assert_eq!(linked.fields[1].field_type, FieldType::Totp);

        // Now summary points to login-1 as non-standalone with username fallback
        let after = list_totp_summaries(&conn, &key).unwrap();
        let linked_summary = after.iter().find(|s| s.entry_id == "login-1").unwrap();
        assert!(!linked_summary.is_standalone);
        assert_eq!(linked_summary.account_hint.as_deref(), Some("bob@acme.com"));

        // 3. Explicit text field on standalone TOTP overrides original QR URI account hint (and clearing hides it)
        let mut solo_renamed = VaultEntry {
            id: "solo-renamed".to_string(),
            title: "GitHub".to_string(),
            category: "totp".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "acc-r".to_string(),
                    label: "Account".to_string(),
                    field_type: FieldType::Text,
                    value: "renamed@corp.io".to_string(),
                },
                CustomField {
                    id: "t-r".to_string(),
                    label: "2FA Authenticator".to_string(),
                    field_type: FieldType::Totp,
                    value: "otpauth://totp/GitHub:old@example.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub".to_string(),
                },
            ],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
        };
        create_entry(&conn, &key, &solo_renamed).unwrap();
        let with_override = list_totp_summaries(&conn, &key).unwrap();
        let renamed_summary = with_override
            .iter()
            .find(|s| s.entry_id == "solo-renamed")
            .unwrap();
        assert_eq!(
            renamed_summary.account_hint.as_deref(),
            Some("renamed@corp.io")
        );

        // Clearing explicit text field to empty hides account_hint instead of resurrecting URI path
        solo_renamed.fields[0].value.clear();
        update_entry(&conn, &key, &solo_renamed).unwrap();
        let with_cleared = list_totp_summaries(&conn, &key).unwrap();
        let cleared_summary = with_cleared
            .iter()
            .find(|s| s.entry_id == "solo-renamed")
            .unwrap();
        assert_eq!(cleared_summary.account_hint, None);
    }

    #[test]
    fn test_schema_v2_metadata_device_id_and_key_slots_revocation_on_rotate() {
        let conn = setup_test_db();
        assert_eq!(SCHEMA_VERSION, 2);

        let device_id_1 = get_or_create_local_device_id(&conn).unwrap();
        let device_id_2 = get_or_create_local_device_id(&conn).unwrap();
        assert_eq!(device_id_1.len(), 36);
        assert_eq!(device_id_1, device_id_2);

        let old_salt = kdf::generate_salt();
        let old_key = [0x15u8; 32];
        initialize_vault(&conn, &old_key, &old_salt, &KdfParams::default()).unwrap();

        let vault_id = get_vault_id(&conn).unwrap();
        assert_eq!(vault_id.len(), 36);
        assert_eq!(get_vault_key_version(&conn).unwrap(), 1);

        // Create one active entry and one scrubbed purged tombstone
        create_entry(
            &conn,
            &old_key,
            &VaultEntry {
                id: "active-1".to_string(),
                title: "Active Entry".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: Vec::new(),
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();
        create_entry(
            &conn,
            &old_key,
            &VaultEntry {
                id: "purged-1".to_string(),
                title: "Purged Entry".to_string(),
                category: "note".to_string(),
                is_favorite: false,
                fields: Vec::new(),
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();
        assert!(purge_entry(&conn, "purged-1").unwrap());

        // Insert a v1 hardware biometric key slot
        conn.execute(
            "INSERT INTO key_slots (id, slot_type, wrapped_key, metadata, key_version, created_at, updated_at)
             VALUES ('slot-1', 'windows_hello', X'AABBCC', '{}', 1, 1000, 1000)",
            [],
        )
        .unwrap();

        let new_salt = kdf::generate_salt();
        let new_key = [0x9Bu8; 32];
        rotate_master_key(&conn, &old_key, &new_key, &new_salt, &KdfParams::default()).unwrap();

        assert_eq!(get_vault_key_version(&conn).unwrap(), 2);
        let slot_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM key_slots", [], |r| r.get(0))
            .unwrap();
        assert_eq!(slot_count, 0, "Stale key_slots must be revoked atomically on key rotation");
        assert!(get_entry_by_id(&conn, &new_key, "active-1").unwrap().is_some());
        assert!(get_entry_by_id(&conn, &new_key, "purged-1").unwrap().is_none());
    }

    #[test]
    fn test_purge_entry_scrubs_secrets_and_hides_tombstone_from_queries() {
        let conn = setup_test_db();
        let key = [0x34u8; 32];
        initialize_vault(&conn, &key, &[0x11u8; 16], &KdfParams::default()).unwrap();

        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "purge-target".to_string(),
                title: "Secret Bank".to_string(),
                category: "totp".to_string(),
                is_favorite: true,
                fields: vec![CustomField {
                    id: "f-t".to_string(),
                    label: "2FA".to_string(),
                    field_type: FieldType::Totp,
                    value: "JBSWY3DPEHPK3PXP".to_string(),
                }],
                notes: Some("Sensitive bank note".to_string()),
                created_at: 1000,
                updated_at: 1000,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            },
        )
        .unwrap();

        assert!(purge_entry(&conn, "purge-target").unwrap());
        assert!(!purge_entry(&conn, "purge-target").unwrap());

        let (title, is_fav, blob, deleted_at, purged_at, revision, sync_dirty): (
            String,
            i64,
            Vec<u8>,
            Option<i64>,
            Option<i64>,
            i64,
            i64,
        ) = conn
            .query_row(
                "SELECT title, is_favorite, encrypted_data, deleted_at, purged_at, revision, sync_dirty
                 FROM entries WHERE id = 'purge-target'",
                [],
                |r| {
                    Ok((
                        r.get(0)?,
                        r.get(1)?,
                        r.get(2)?,
                        r.get(3)?,
                        r.get(4)?,
                        r.get(5)?,
                        r.get(6)?,
                    ))
                },
            )
            .unwrap();

        assert_eq!(title, "");
        assert_eq!(is_fav, 0);
        assert!(blob.is_empty());
        assert!(deleted_at.is_some());
        assert!(purged_at.is_some());
        assert_eq!(revision, 2);
        assert_eq!(sync_dirty, 1);

        assert!(get_entry_by_id(&conn, &key, "purge-target").unwrap().is_none());
        assert!(list_entry_headers(&conn).unwrap().is_empty());
        assert!(search_entry_headers(&conn, "", None).unwrap().is_empty());
        assert!(search_entry_headers_deep(&conn, &key, "Bank", None).unwrap().is_empty());
        assert!(list_totp_summaries(&conn, &key).unwrap().is_empty());
    }

    #[test]
    fn test_toggle_favorite_and_link_totp_update_revision_and_sync_dirty() {
        let conn = setup_test_db();
        let key = [0x45u8; 32];
        initialize_vault(&conn, &key, &[0x22u8; 16], &KdfParams::default()).unwrap();
        let device_id = get_or_create_local_device_id(&conn).unwrap();

        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "solo-sync".to_string(),
                title: "Solo 2FA".to_string(),
                category: "totp".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "t1".to_string(),
                    label: "2FA".to_string(),
                    field_type: FieldType::Totp,
                    value: "JBSWY3DPEHPK3PXP".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "card-sync".to_string(),
                title: "Target Login".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: Vec::new(),
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();

        conn.execute("UPDATE entries SET sync_dirty = 0", []).unwrap();

        assert!(toggle_favorite(&conn, "card-sync").unwrap());
        let (rev_after_fav, dirty_after_fav, by_after_fav): (i64, i64, String) = conn
            .query_row(
                "SELECT revision, sync_dirty, updated_by FROM entries WHERE id = 'card-sync'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(rev_after_fav, 2);
        assert_eq!(dirty_after_fav, 1);
        assert_eq!(by_after_fav, device_id);

        link_totp_to_entry(&conn, &key, "solo-sync", "card-sync").unwrap();

        // Standalone TOTP row must become a scrubbed purged tombstone rather than vanishing
        let (solo_purged, solo_blob_len, solo_rev): (Option<i64>, i64, i64) = conn
            .query_row(
                "SELECT purged_at, length(encrypted_data), revision FROM entries WHERE id = 'solo-sync'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert!(solo_purged.is_some());
        assert_eq!(solo_blob_len, 0);
        assert_eq!(solo_rev, 2);
    }

    #[test]
    fn test_payload_v2_fields_roundtrip_redacted_and_excluded_from_deep_search() {
        let conn = setup_test_db();
        let key = [0x56u8; 32];
        initialize_vault(&conn, &key, &[0x33u8; 16], &KdfParams::default()).unwrap();

        let hist_item = PasswordHistoryItem {
            field_label: "Password".to_string(),
            value: "HistoricUltraSecret#2025".to_string(),
            changed_at: 1700000000,
        };
        let debug_str = format!("{:?}", hist_item);
        assert!(!debug_str.contains("HistoricUltraSecret#2025"));
        assert!(debug_str.contains("[REDACTED]"));

        assert_eq!(PAYLOAD_VERSION_V1, 1);
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "v2-payload".to_string(),
                title: "GitHub Enterprise".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "u1".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "octocat@enterprise.io".to_string(),
                }],
                notes: Some("Work SSO".to_string()),
                password_history: vec![hist_item.clone()],
                password_updated_at: Some(1775000000),
                android_packages: vec!["com.github.android".to_string()],
                categories: vec![],
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 2000,
            },
        )
        .unwrap();

        let loaded = get_entry_by_id(&conn, &key, "v2-payload").unwrap().unwrap();
        assert_eq!(loaded.password_history, vec![hist_item]);
        assert_eq!(loaded.password_updated_at, Some(1775000000));
        assert_eq!(loaded.android_packages, vec!["com.github.android".to_string()]);

        // Deep search must never match secret values inside password_history
        assert!(search_entry_headers_deep(&conn, &key, "HistoricUltraSecret", None)
            .unwrap()
            .is_empty());
        assert_eq!(
            search_entry_headers_deep(&conn, &key, "octocat@enterprise", None)
                .unwrap()
                .len(),
            1
        );
    }

    // ------------------------------------------------------------------------
    // Trash Lifecycle, Password History & Vault Health Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_trash_lifecycle_soft_delete_restore_empty_and_auto_purge() {
        let conn = setup_test_db();
        let key = [0x67u8; 32];
        initialize_vault(&conn, &key, &[0x44u8; 16], &KdfParams::default()).unwrap();

        let custom_cat = create_category(&conn, "WorkCloud").unwrap();
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "tr-1".to_string(),
                title: "Work AWS".to_string(),
                category: custom_cat.name.clone(),
                is_favorite: true,
                fields: vec![CustomField {
                    id: "t1".to_string(),
                    label: "2FA".to_string(),
                    field_type: FieldType::Totp,
                    value: "JBSWY3DPEHPK3PXP".to_string(),
                }],
                notes: Some("Prod console".to_string()),
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();

        // Soft delete hides from active views & TOTP hub while keeping entry decryptable for Trash detail
        assert!(soft_delete_entry(&conn, "tr-1").unwrap());
        assert!(!soft_delete_entry(&conn, "tr-1").unwrap());
        assert!(list_entry_headers(&conn).unwrap().is_empty());
        assert!(search_entry_headers_deep(&conn, &key, "Prod console", None).unwrap().is_empty());
        assert!(list_totp_summaries(&conn, &key).unwrap().is_empty());
        assert!(get_entry_by_id(&conn, &key, "tr-1").unwrap().is_some());

        let trashed = list_trashed_entries(&conn).unwrap();
        assert_eq!(trashed.len(), 1);
        assert_eq!(trashed[0].id, "tr-1");
        assert!(trashed[0].deleted_at.is_some());

        // Delete the custom category while item is in Trash -> restore must reassign category to 'note'
        assert!(delete_category(&conn, &custom_cat.id).unwrap());
        assert!(restore_entry(&conn, "tr-1").unwrap());

        assert!(list_trashed_entries(&conn).unwrap().is_empty());
        let restored = get_entry_by_id(&conn, &key, "tr-1").unwrap().unwrap();
        assert_eq!(restored.category, "note");
        assert_eq!(list_totp_summaries(&conn, &key).unwrap().len(), 1);

        // Soft delete two items: one expired (>30d), one recent
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "tr-old".to_string(),
                title: "Expired Trash".to_string(),
                category: "note".to_string(),
                is_favorite: false,
                fields: Vec::new(),
                notes: Some("Old secret".to_string()),
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: 1000,
                updated_at: 1000,
            },
        )
        .unwrap();
        assert!(soft_delete_entry(&conn, "tr-1").unwrap());
        assert!(soft_delete_entry(&conn, "tr-old").unwrap());

        // Backdate tr-old beyond 30-day retention window
        conn.execute(
            "UPDATE entries SET deleted_at = 100 WHERE id = 'tr-old'",
            [],
        )
        .unwrap();

        let auto_purged = auto_purge_expired_trash(&conn, TRASH_RETENTION_SECS).unwrap();
        assert_eq!(auto_purged, 1);
        assert!(get_entry_by_id(&conn, &key, "tr-old").unwrap().is_none());
        assert!(get_entry_by_id(&conn, &key, "tr-1").unwrap().is_some());

        // Empty trash scrubs remaining trashed entry into purged tombstone
        let emptied = empty_trash(&conn).unwrap();
        assert_eq!(emptied, 1);
        assert!(list_trashed_entries(&conn).unwrap().is_empty());
        assert!(get_entry_by_id(&conn, &key, "tr-1").unwrap().is_none());
    }

    #[test]
    fn test_password_history_tracks_concealed_changes_caps_at_ten_and_preserves_password_updated_at() {
        let conn = setup_test_db();
        let key = [0x78u8; 32];
        initialize_vault(&conn, &key, &[0x55u8; 16], &KdfParams::default()).unwrap();

        assert!(matches!(
            validate_category_name("trash"),
            Err(DbError::InvalidCategoryName(_))
        ));

        let mut entry = VaultEntry {
            id: "hist-1".to_string(),
            title: "GitHub".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "u".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "octo".to_string(),
                },
                CustomField {
                    id: "p".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: "Secret#0".to_string(),
                },
            ],
            notes: Some("Initial".to_string()),
            password_history: Vec::new(),
            password_updated_at: None,
            android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
            created_at: 1000,
            updated_at: 1000,
        };
        create_entry(&conn, &key, &entry).unwrap();

        let after_create = get_entry_by_id(&conn, &key, "hist-1").unwrap().unwrap();
        assert_eq!(after_create.password_updated_at, Some(1000));
        assert!(after_create.password_history.is_empty());

        // Non-password update must NOT add password history or alter password_updated_at
        entry.title = "GitHub Enterprise".to_string();
        entry.notes = Some("Updated note only".to_string());
        entry.updated_at = 2000;
        update_entry(&conn, &key, &entry).unwrap();

        let after_meta = get_entry_by_id(&conn, &key, "hist-1").unwrap().unwrap();
        assert_eq!(after_meta.password_updated_at, Some(1000));
        assert!(after_meta.password_history.is_empty());

        // Rotate password 12 times -> keeps newest 10 items, updates password_updated_at
        for idx in 1..=12 {
            entry.fields[1].value = format!("Secret#{}", idx);
            entry.updated_at = 2000 + idx * 100;
            update_entry(&conn, &key, &entry).unwrap();
        }

        let after_rotations = get_entry_by_id(&conn, &key, "hist-1").unwrap().unwrap();
        assert_eq!(after_rotations.password_updated_at, Some(3200));
        assert_eq!(after_rotations.password_history.len(), MAX_PASSWORD_HISTORY_ITEMS);
        assert_eq!(after_rotations.password_history[0].value, "Secret#11");
        assert_eq!(after_rotations.password_history[9].value, "Secret#2");

        // Deep search must never expose historic passwords
        assert!(search_entry_headers_deep(&conn, &key, "Secret#11", None)
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_analyze_vault_health_detects_weak_reused_stale_missing_2fa_and_skips_cards_and_trash() {
        let conn = setup_test_db();
        let key = [0x89u8; 32];
        initialize_vault(&conn, &key, &[0x66u8; 16], &KdfParams::default()).unwrap();

        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64;
        let old_ts = now - STALE_PASSWORD_THRESHOLD_SECS - 86_400;

        // 1. Weak + Reused + Stale + Missing 2FA login
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "hl-1".to_string(),
                title: "Legacy Forum".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "p1".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: "12345".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: Some(old_ts),
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: old_ts,
                updated_at: now, // Even though title/notes updated recently, password_updated_at is stale!
            },
        )
        .unwrap();

        // 2. Reused password across login with 2FA
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "hl-2".to_string(),
                title: "Forum Mirror".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![
                    CustomField {
                        id: "p2".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "12345".to_string(),
                    },
                    CustomField {
                        id: "t2".to_string(),
                        label: "2FA".to_string(),
                        field_type: FieldType::Totp,
                        value: "JBSWY3DPEHPK3PXP".to_string(),
                    },
                ],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: Some(now),
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: now,
                updated_at: now,
            },
        )
        .unwrap();

        // 3. Bank card with short CVV/PIN must NOT be flagged as weak password
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "hl-card".to_string(),
                title: "Visa Card".to_string(),
                category: "card".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "cvv".to_string(),
                    label: "CVV".to_string(),
                    field_type: FieldType::Concealed,
                    value: "888".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: now,
                updated_at: now,
            },
        )
        .unwrap();

        // 4. Standalone TOTP must be excluded from total_entries & missing_2fa
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "hl-totp".to_string(),
                title: "Standalone Auth".to_string(),
                category: "totp".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "tt".to_string(),
                    label: "2FA".to_string(),
                    field_type: FieldType::Totp,
                    value: "JBSWY3DPEHPK3PXP".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: now,
                updated_at: now,
            },
        )
        .unwrap();

        // 5. Trashed weak login must be excluded
        create_entry(
            &conn,
            &key,
            &VaultEntry {
                id: "hl-trashed".to_string(),
                title: "Deleted Weak".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "pt".to_string(),
                    label: "Password".to_string(),
                    field_type: FieldType::Concealed,
                    value: "abc".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                created_at: now,
                updated_at: now,
            },
        )
        .unwrap();
        assert!(soft_delete_entry(&conn, "hl-trashed").unwrap());

        let report = analyze_vault_health(&conn, &key).unwrap();
        assert_eq!(report.total_entries, 3); // hl-1, hl-2, hl-card
        assert_eq!(report.login_entries, 2);
        assert_eq!(report.passwords_analyzed, 2);
        assert_eq!(report.weak.len(), 2);
        assert_eq!(report.reused.len(), 2);
        assert_eq!(report.reused[0].reuse_group_size, Some(2));
        assert_eq!(report.stale.len(), 1);
        assert_eq!(report.stale[0].entry_id, "hl-1");
        assert!(report.stale[0].age_days.unwrap() >= 181);
        assert_eq!(report.missing_2fa.len(), 1);
        assert_eq!(report.missing_2fa[0].entry_id, "hl-1");
        assert!(report.score < 100);
    }

    #[test]
    fn test_check_vault_breaches_k_anonymity_prefix_only_dedup_padding_and_offline_error() {
        let conn = setup_test_db();
        let key = [0x90u8; 32];
        initialize_vault(&conn, &key, &[0x77u8; 16], &KdfParams::default()).unwrap();

        for (id, title, pwd) in [
            ("br-1", "Exposed Site", "password"),
            ("br-2", "Duplicate Exposed", "password"),
            ("br-3", "Safe Site", "V3ry$tr0ngUn1quePass#2026!"),
        ] {
            create_entry(
                &conn,
                &key,
                &VaultEntry {
                    id: id.to_string(),
                    title: title.to_string(),
                    category: "login".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "pw".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: pwd.to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: None,
                    android_packages: Vec::new(),
            categories: Vec::new(),
            template: None,
            icon: None,
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .unwrap();
        }

        let mut queried_prefixes = Vec::new();
        let report = check_vault_breaches_with_fetcher(&conn, &key, |prefix5| {
            // Assert strict k-Anonymity: exactly 5 hex chars sent, never full SHA-1 or plaintext
            assert_eq!(prefix5.len(), 5);
            assert!(prefix5.chars().all(|c| c.is_ascii_hexdigit()));
            assert_ne!(prefix5, "password");
            queried_prefixes.push(prefix5.to_string());
            if prefix5 == "5BAA6" {
                Ok("00000000000000000000000000000000000:0\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:99123\n".to_string())
            } else {
                Ok("AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA:0\n".to_string())
            }
        })
        .unwrap();

        assert_eq!(report.checked_passwords, 3);
        // "password" appears twice -> deduplicated into 1 prefix query for 5BAA6 + 1 for Safe Site
        assert_eq!(report.unique_prefixes_queried, 2);
        assert_eq!(queried_prefixes.len(), 2);
        assert_eq!(report.breached.len(), 2);
        assert!(report.breached.iter().all(|b| b.breach_count == Some(99_123)));

        // Offline / network failure propagates cleanly without mutating vault
        let offline = check_vault_breaches_with_fetcher(&conn, &key, |_| {
            Err("dns resolution failed".to_string())
        });
        assert!(matches!(
            offline,
            Err(DbError::InvalidOperation(msg)) if msg.starts_with("NETWORK_ERROR:")
        ));
    }

    // ------------------------------------------------------------------------
    // Key Slots, Sync State & Extended v0.7+ Feature Tests
    // ------------------------------------------------------------------------

    #[test]
    fn test_key_slots_upsert_version_validation_and_delete() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let master_key = [0x42u8; 32];
        let new_key = [0x99u8; 32];
        let params = KdfParams::default();

        initialize_vault(&conn, &master_key, &salt, &params).unwrap();
        let key_ver = get_vault_key_version(&conn).unwrap();
        assert_eq!(key_ver, 1);

        // Insert and replace per slot_type
        let first = upsert_key_slot(
            &conn,
            "windows_hello",
            &[1, 2, 3, 4],
            r#"{"provider":"windows_dpapi"}"#,
            key_ver,
        )
        .unwrap();
        assert_eq!(first.slot_type, "windows_hello");

        let replaced = upsert_key_slot(
            &conn,
            "windows_hello",
            &[5, 6, 7, 8],
            r#"{"provider":"windows_tpm_cng"}"#,
            key_ver,
        )
        .unwrap();
        assert_ne!(replaced.id, first.id);
        assert_eq!(replaced.wrapped_key, vec![5, 6, 7, 8]);
        assert!(has_valid_key_slot(&conn, "windows_hello").unwrap());

        // Add another slot type to verify targeted delete
        upsert_key_slot(&conn, "recovery_key", &[9, 9], "{}", key_ver).unwrap();
        assert!(delete_key_slot_by_type(&conn, "recovery_key").unwrap());
        assert!(!has_valid_key_slot(&conn, "recovery_key").unwrap());
        assert!(has_valid_key_slot(&conn, "windows_hello").unwrap());

        // Stale key_version slot is automatically deleted on read
        upsert_key_slot(&conn, "stale_slot", &[1, 1], "{}", key_ver - 1).unwrap();
        assert!(get_valid_key_slot(&conn, "stale_slot").unwrap().is_none());
        let stale_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM key_slots WHERE slot_type = 'stale_slot'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(stale_count, 0);

        // Rotating master key bumps key_version and revokes all earlier key_slots atomically
        rotate_master_key(&conn, &master_key, &new_key, &salt, &params).unwrap();
        assert_eq!(get_vault_key_version(&conn).unwrap(), 2);
        assert!(!has_valid_key_slot(&conn, "windows_hello").unwrap());
    }

    #[test]
    fn test_sync_state_config_encryption_revision_clearing_and_key_rotation() {
        let conn = setup_test_db();
        let salt = kdf::generate_salt();
        let old_key = [0x11u8; 32];
        let new_key = [0x22u8; 32];
        let params = KdfParams::default();
        initialize_vault(&conn, &old_key, &salt, &params).unwrap();

        let cfg = SyncConfig::WebDav {
            url: "https://user:secret@cloud.example.com/dav".to_string(),
            username: "alice".to_string(),
            password: "webdav-secret-password".to_string(),
        };
        assert_eq!(cfg.public_label(), "https://cloud.example.com/dav");
        assert!(format!("{:?}", cfg).contains("[REDACTED]"));

        save_sync_config(&conn, &old_key, &cfg).unwrap();
        let state = get_sync_state(&conn).unwrap();
        assert_eq!(state.provider_type, SyncProviderType::WebDav);

        let decrypted = get_decrypted_sync_config(&conn, &old_key).unwrap().unwrap();
        assert_eq!(&*decrypted, &cfg);

        // Rotate master key and confirm sync_state.encrypted_config survives under new_key
        rotate_master_key(&conn, &old_key, &new_key, &salt, &params).unwrap();
        assert!(get_decrypted_sync_config(&conn, &old_key).is_err());
        let decrypted_after = get_decrypted_sync_config(&conn, &new_key).unwrap().unwrap();
        assert_eq!(&*decrypted_after, &cfg);

        // Revision-safe dirty clearing keeps concurrently mutated rows dirty
        let entry = VaultEntry {
            id: "sync-rev-1".to_string(),
            title: "Rev Item".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1000,
            updated_at: 1000,
            password_history: vec![],
            password_updated_at: None,
            android_packages: vec![],
            categories: vec![],
            template: None,
            icon: None,
        };
        create_entry(&conn, &new_key, &entry).unwrap();
        assert_eq!(count_pending_changes(&conn).unwrap(), 1);
        // Simulate concurrent update bumping revision to 2 while uploader only uploaded rev 1
        let mut updated = entry.clone();
        updated.title = "Rev Item v2".to_string();
        updated.updated_at = 2000;
        update_entry(&conn, &new_key, &updated).unwrap();
        mark_synced_revisions(&conn, &[("sync-rev-1".to_string(), 1)], &[]).unwrap();
        assert_eq!(count_pending_changes(&conn).unwrap(), 1);

        mark_synced_revisions(&conn, &[("sync-rev-1".to_string(), 2)], &[]).unwrap();
        assert_eq!(count_pending_changes(&conn).unwrap(), 0);
    }

    #[test]
    fn test_rename_category_updates_entries_and_enforces_uniqueness() {
        let conn = setup_test_db();
        let key = [0x77u8; 32];
        let salt = kdf::generate_salt();
        initialize_vault(&conn, &key, &salt, &KdfParams::default()).unwrap();

        let work = create_category(&conn, "Work").unwrap();
        let _personal = create_category(&conn, "Personal").unwrap();

        let entry = VaultEntry {
            id: "cat-rename-1".to_string(),
            title: "Company VPN".to_string(),
            category: "Work".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            password_history: vec![],
            password_updated_at: None,
            android_packages: vec![],
            categories: vec![],
            template: None,
            icon: None,
            created_at: 1000,
            updated_at: 1000,
        };
        create_entry(&conn, &key, &entry).unwrap();

        // Collision with another active category (case-insensitive) must fail
        assert!(matches!(
            rename_category(&conn, &work.id, "personal"),
            Err(DbError::CategoryAlreadyExists(_))
        ));
        // Reserved category name must fail
        assert!(matches!(
            rename_category(&conn, &work.id, "login"),
            Err(DbError::InvalidCategoryName(_))
        ));

        // Valid rename updates category & referencing entries atomically
        let renamed = rename_category(&conn, &work.id, "Office").unwrap();
        assert_eq!(renamed.name, "Office");
        let loaded = get_entry_by_id(&conn, &key, "cat-rename-1").unwrap().unwrap();
        assert_eq!(loaded.category, "Office");
        let dirty: i64 = conn
            .query_row("SELECT sync_dirty FROM entries WHERE id = 'cat-rename-1'", [], |r| r.get(0))
            .unwrap();
        assert_eq!(dirty, 1);
    }

    #[test]
    fn test_firefox_and_onepassword_csv_importers() {
        let ff_csv = "url,username,password,httpRealm,formActionOrigin,guid\n\
                      https://github.com,alice,s3cr3t,,https://github.com,guid-1\n\
                      chrome://FirefoxAccounts,sync,ignored,,,guid-2\n";
        let ff = parse_third_party_import(ff_csv, ThirdPartyFormat::FirefoxCsv).unwrap();
        assert_eq!(ff.entries.len(), 1);
        assert_eq!(ff.skipped_rows, 1);
        assert_eq!(ff.entries[0].title, "github.com");
        assert!(ff.entries[0].fields.iter().any(|f| f.field_type == FieldType::Concealed && f.value == "s3cr3t"));

        let op_csv = "Title,Url,Username,Password,OTPAuth,Notes,Type,Tags\n\
                      GitLab,https://gitlab.com,bob,Pass!123,otpauth://totp/GitLab:bob?secret=JBSWY3DPEHPK3PXP,Work token,Login,\"DevOps,Work\"\n\
                      WiFi, , , , ,home-key,Secure Note,\n";
        let op = parse_third_party_import(op_csv, ThirdPartyFormat::OnePasswordCsv).unwrap();
        assert_eq!(op.entries.len(), 2);
        assert_eq!(op.categories.len(), 1);
        assert_eq!(op.categories[0].name, "DevOps");
        assert!(op.entries[0].fields.iter().any(|f| f.field_type == FieldType::Totp));
        assert_eq!(op.entries[1].category, "note");
    }

    #[test]
    fn test_v070_tags_duplicate_and_bulk_actions() {
        let conn = setup_test_db();
        let key = [0x61u8; 32];
        let salt = kdf::generate_salt();
        initialize_vault(&conn, &key, &salt, &KdfParams::default()).unwrap();

        let e1 = VaultEntry {
            id: "v070-1".to_string(),
            title: "Production SSH".to_string(),
            category: "ssh_key".to_string(),
            is_favorite: true,
            fields: vec![CustomField {
                id: "f1".to_string(),
                label: "Private Key".to_string(),
                field_type: FieldType::Concealed,
                value: "ssh-ed25519-secret-key".to_string(),
            }],
            notes: Some("Primary prod server".to_string()),
            password_history: vec![PasswordHistoryItem {
                field_label: "Private Key".to_string(),
                value: "old-key".to_string(),
                changed_at: 1000,
            }],
            password_updated_at: Some(2000),
            android_packages: vec![],
            categories: vec!["note".to_string(), "Work".to_string(), "work".to_string(), "DevOps".to_string()],
            template: Some("ssh_key".to_string()),
            icon: None,
            created_at: 1000,
            updated_at: 2000,
        };
        create_entry(&conn, &key, &e1).unwrap();

        let loaded = get_entry_by_id(&conn, &key, "v070-1").unwrap().unwrap();
        assert_eq!(loaded.categories, vec!["ssh_key".to_string(), "note".to_string(), "Work".to_string(), "DevOps".to_string()]);

        let headers = list_entry_headers_with_meta(&conn, &key).unwrap();
        assert_eq!(headers.len(), 1);
        assert_eq!(headers[0].categories, vec!["ssh_key".to_string(), "note".to_string(), "Work".to_string(), "DevOps".to_string()]);

        // Deep search matches categories
        let cat_hits = search_entry_headers_deep(&conn, &key, "devops", None).unwrap();
        assert_eq!(cat_hits.len(), 1);
        assert_eq!(cat_hits[0].id, "v070-1");

        // Duplicate creates new UUID, Copy title, copies categories & template, strips password_history
        let dup = duplicate_entry(&conn, &key, "v070-1").unwrap();
        assert_ne!(dup.id, "v070-1");
        assert_eq!(dup.title, "Production SSH (Copy)");
        assert_eq!(dup.categories, loaded.categories);
        assert_eq!(dup.template.as_deref(), Some("ssh_key"));
        assert!(dup.password_history.is_empty());

        // Moving a login card into a custom folder preserves template="login" and Vault Health still audits it
        let work_cat = create_category(&conn, "Work").unwrap();
        let moved = bulk_move_category(&conn, &["v070-1".to_string(), dup.id.clone()], &work_cat.name).unwrap();
        assert_eq!(moved, 2);
        let moved_entry = get_entry_by_id(&conn, &key, "v070-1").unwrap().unwrap();
        assert_eq!(moved_entry.category, "Work");
        assert_eq!(moved_entry.template.as_deref(), Some("ssh_key"));

        let deleted = bulk_soft_delete_entries(&conn, &["v070-1".to_string(), dup.id.clone()]).unwrap();
        assert_eq!(deleted, 2);
        assert!(list_entry_headers(&conn).unwrap().is_empty());

        let restored = bulk_restore_entries(&conn, &["v070-1".to_string(), dup.id.clone()]).unwrap();
        assert_eq!(restored, 2);
        assert_eq!(list_entry_headers(&conn).unwrap().len(), 2);
    }

    #[test]
    fn test_v070_date_field_and_expiration_health() {
        let conn = setup_test_db();
        let key = [0x62u8; 32];
        let salt = kdf::generate_salt();
        initialize_vault(&conn, &key, &salt, &KdfParams::default()).unwrap();

        let now = crate::util::unix_now_secs();
        // Format a date 10 days in the future using simple UTC conversion via health::parse_expiry_timestamp check
        let expired_entry = VaultEntry {
            id: "exp-1".to_string(),
            title: "Old Passport".to_string(),
            category: "identity".to_string(),
            is_favorite: false,
            fields: vec![
                CustomField {
                    id: "d1".to_string(),
                    label: "Expiration Date".to_string(),
                    field_type: FieldType::Date,
                    value: "2020-01-15".to_string(),
                },
                CustomField {
                    id: "d2".to_string(),
                    label: "Birth Date".to_string(),
                    field_type: FieldType::Date,
                    value: "1990-05-01".to_string(),
                },
            ],
            notes: None,
            password_history: vec![],
            password_updated_at: None,
            android_packages: vec![],
            categories: vec![],
            template: None,
            icon: None,
            created_at: now,
            updated_at: now,
        };
        create_entry(&conn, &key, &expired_entry).unwrap();

        let report = analyze_vault_health(&conn, &key).unwrap();
        assert_eq!(report.expired.len(), 1);
        assert_eq!(report.expired[0].entry_id, "exp-1");
        assert_eq!(report.expired[0].field_label.as_deref(), Some("Expiration Date"));
        assert!(report.score < 100);
        // Birth Date must NOT trigger expired alert
        assert!(health::parse_expiry_timestamp("2028-02-29", false).is_some());
        assert!(health::parse_expiry_timestamp("2027-02-29", false).is_none());
        assert!(health::parse_expiry_timestamp("12/29", true).is_some());
    }

    #[test]
    fn test_v070_encrypted_attachments_crud_backup_and_rotation() {
        let conn = setup_test_db();
        let key = [0x63u8; 32];
        let salt = kdf::generate_salt();
        initialize_vault(&conn, &key, &salt, &KdfParams::default()).unwrap();

        let entry = VaultEntry {
            id: "att-entry-1".to_string(),
            title: "SSH Server".to_string(),
            category: "ssh_key".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            password_history: vec![],
            password_updated_at: None,
            android_packages: vec![],
            categories: vec![],
            template: None,
            icon: None,
            created_at: 1000,
            updated_at: 1000,
        };
        create_entry(&conn, &key, &entry).unwrap();

        let secret_file = b"-----BEGIN OPENSSH PRIVATE KEY-----\nSECRET\n-----END OPENSSH PRIVATE KEY-----";
        let meta = add_entry_attachment(&conn, &key, "att-entry-1", "id_ed25519.pem", None, secret_file).unwrap();
        assert_eq!(meta.filename, "id_ed25519.pem");
        assert_eq!(meta.size_bytes, secret_file.len());
        assert_eq!(list_entry_attachments(&conn, "att-entry-1").unwrap().len(), 1);

        let (_m, decrypted) = get_entry_attachment_bytes(&conn, &key, &meta.id).unwrap().unwrap();
        assert_eq!(&*decrypted, secret_file);

        // Rotate master key and verify attachment survives re-encryption
        let new_key = [0x64u8; 32];
        let new_salt = kdf::generate_salt();
        rotate_master_key(&conn, &key, &new_key, &new_salt, &KdfParams::default()).unwrap();
        let (_m2, decrypted2) = get_entry_attachment_bytes(&conn, &new_key, &meta.id).unwrap().unwrap();
        assert_eq!(&*decrypted2, secret_file);

        // Backup & restore into fresh DB preserves attachments
        let (payload, b_salt, b_params) = collect_vault_backup_payload(&conn, &new_key).unwrap();
        assert_eq!(payload.attachments.len(), 1);
        let sealed = seal_backup_payload(&payload, &new_key, b_salt, b_params).unwrap();
        let env = parse_backup_envelope(&sealed).unwrap();
        let opened = open_backup_envelope(&env, None, &new_key).unwrap();

        let conn2 = setup_test_db();
        initialize_vault(&conn2, &new_key, &new_salt, &KdfParams::default()).unwrap();
        apply_vault_import_with_attachments(
            &conn2,
            &new_key,
            &opened.categories,
            &opened.entries,
            &opened.attachments,
            ConflictMode::Skip,
        )
        .unwrap();
        let restored_atts = list_entry_attachments(&conn2, "att-entry-1").unwrap();
        assert_eq!(restored_atts.len(), 1);
        assert_eq!(restored_atts[0].filename, "id_ed25519.pem");

        // Delete attachment creates tombstone
        assert!(delete_entry_attachment(&conn, &meta.id).unwrap());
        assert!(list_entry_attachments(&conn, "att-entry-1").unwrap().is_empty());
    }

    #[test]
    fn test_v070_importers_keepass_xml_1pux_google_apple_and_exports() {
        let kp_xml = r#"<?xml version="1.0" encoding="utf-8"?>
            <KeePassFile><Root><Group><Name>Root</Name>
                <Group><Name>Servers</Name>
                    <Entry>
                        <String><Key>Title</Key><Value>Prod &amp; Staging</Value></String>
                        <String><Key>UserName</Key><Value>root</Value></String>
                        <String><Key>Password</Key><Value Protected="True">KpSecret!9</Value></String>
                        <String><Key>URL</Key><Value>https://prod.example.com</Value></String>
                        <Tags>infra,prod</Tags>
                    </Entry>
                </Group>
            </Group></Root></KeePassFile>"#;
        let kp = parse_keepass_xml(kp_xml).unwrap();
        assert_eq!(kp.entries.len(), 1);
        assert_eq!(kp.entries[0].title, "Prod & Staging");
        assert_eq!(kp.entries[0].category, "servers");
        assert_eq!(kp.categories[0].name, "Servers");

        let apple_csv = "Title,URL,Username,Password,Notes,OTPAuth\n\
                         iCloud,https://icloud.com,me@icloud.com,AppPass!1,Apple note,otpauth://totp/Apple:me?secret=JBSWY3DPEHPK3PXP\n";
        let ap = parse_apple_csv(apple_csv).unwrap();
        assert_eq!(ap.entries.len(), 1);
        assert!(ap.entries[0].fields.iter().any(|f| f.field_type == FieldType::Totp));

        let google_csv = "name,url,username,password,note\nGmail,https://mail.google.com,user@gmail.com,GPass!2,Mail\n";
        let gg = parse_google_csv(google_csv).unwrap();
        assert_eq!(gg.entries.len(), 1);

        let onepux_json = r#"{"accounts":[{"vaults":[{"attrs":{"name":"Work"},"items":[{
            "categoryUuid":"001","favIndex":1,"state":"active",
            "overview":{"title":"Linear","url":"https://linear.app","tags":["team"]},
            "details":{"loginFields":[
                {"designation":"username","value":"dev@co.io"},
                {"designation":"password","value":"LinPass!3"}
            ],"notesPlain":"Work tracker","sections":[]}
        }]}]}]}"#;
        let op = parse_onepassword_1pux(onepux_json.as_bytes()).unwrap();
        assert_eq!(op.entries.len(), 1);
        assert_eq!(op.entries[0].title, "Linear");
        assert!(op.entries[0].is_favorite);

        // Encrypted JSON envelope & Plaintext CSV export
        let csv_bytes = serialize_vault_plaintext_csv(&op.entries).unwrap();
        let csv_str = std::str::from_utf8(&csv_bytes).unwrap();
        assert!(csv_str.contains("Linear") && csv_str.contains("LinPass!3"));

        let key = [0x65u8; 32];
        let payload = VaultBackupPayload {
            exported_at: 1000,
            categories: vec![],
            entries: op.entries,
            attachments: vec![],
        };
        let enc_json = seal_encrypted_json_payload(&payload, &key, [0x11u8; 16], KdfParams::default()).unwrap();
        let env = parse_backup_envelope(&enc_json).unwrap();
        assert_eq!(env.format, "passvisor-encrypted-json");
        let reopened = open_backup_envelope(&env, None, &key).unwrap();
        assert_eq!(reopened.entries.len(), 1);
    }
}

