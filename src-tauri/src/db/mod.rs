// ============================================================================
// File: mod.rs
// Description: Local SQLite encrypted storage module for PassVisor, providing
//              schema migration, dynamic card CRUD, verification, and tests.
// ============================================================================

pub mod categories;
pub mod entries;
pub mod error;
pub mod schema;
pub mod settings;
pub mod vault;

pub use categories::{
    create_category, delete_category, list_categories, validate_category_name,
    MAX_CATEGORY_NAME_LEN,
};
pub use entries::{
    create_entry, delete_entry, get_entry_by_id, list_entry_headers, search_entry_headers,
    search_entry_headers_deep, toggle_favorite, update_entry,
};
pub use error::DbError;
pub use schema::{init_schema, SCHEMA_VERSION, VERIFIER_TOKEN_V1};
pub use settings::{
    get_auto_lock_timeout_secs, set_auto_lock_timeout_secs, ALLOWED_AUTO_LOCK_TIMEOUTS_SECS,
};
pub use vault::{
    get_vault_kdf_params, get_vault_salt, initialize_vault, is_vault_initialized,
    verify_master_key,
};

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use crate::crypto::{kdf, KdfParams};
    use crate::models::{CustomField, FieldType, VaultEntry};

    // Helper: Creates an in-memory SQLite database initialized with schema.
    fn setup_test_db() -> Connection {
        let conn = Connection::open_in_memory().expect("Failed to create in-memory database");
        init_schema(&conn).expect("Failed to initialize database schema");
        conn
    }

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
        };

        create_entry(&conn, &master_key, &entry).unwrap();
        let deleted = delete_entry(&conn, "item-del-01").unwrap();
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
        };
        let newer_entry = VaultEntry {
            id: "fav-02".to_string(),
            title: "Newer Entry".to_string(),
            category: "login".to_string(),
            is_favorite: false,
            fields: vec![],
            notes: None,
            created_at: 1775700999,
            updated_at: 1775700999,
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

        // Unfavoriting older_entry restores its original position below newer_entry
        let is_fav2 = toggle_favorite(&conn, "fav-01").unwrap();
        assert!(!is_fav2);
        let headers = list_entry_headers(&conn).unwrap();
        assert_eq!(headers[0].id, "fav-02");
        assert_eq!(headers[1].id, "fav-01");
        assert_eq!(headers[1].updated_at, 1775700000);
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

    #[test]
    fn test_custom_category_validation_dedup_and_delete() {
        let conn = setup_test_db();
        let master_key = [0x66u8; 32];

        // Valid ASCII + Unicode Vietnamese + _, -, +
        let cat = create_category(&conn, "  Ngân   Hàng_24+7-VIP ").unwrap();
        assert_eq!(cat.name, "Ngân Hàng_24+7-VIP");
        assert_eq!(cat.id, "ngân hàng_24+7-vip");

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
        };
        create_entry(&conn, &master_key, &entry).unwrap();

        let deleted = delete_category(&conn, &cat.id).unwrap();
        assert!(deleted);
        assert!(list_categories(&conn).unwrap().is_empty());

        let updated = get_entry_by_id(&conn, &master_key, "cat-e1").unwrap().unwrap();
        assert_eq!(updated.category, "note");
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

        // Deleting skip-title proves entry_body_match matches under category="login" even with corrupt card blob present
        delete_entry(&conn, "skip-title").unwrap();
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
}

