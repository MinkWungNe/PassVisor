// ============================================================================
// File: mod.rs
// Description: Tauri IPC command module facade, exporting error types, state
//              management, lifecycle commands, and automated integration tests.
// ============================================================================

pub mod autofill;
pub mod backup;
pub mod biometric;
pub mod categories;
pub mod entries;
pub mod error;
pub mod health;
pub mod state;
pub mod totp;
pub mod vault;

pub use autofill::{
    exec_get_android_autofill_status, exec_open_android_autofill_settings,
    get_android_autofill_status, open_android_autofill_settings, AndroidAutofillStatus,
};
pub use backup::{
    exec_export_vault_backup_bytes, exec_import_third_party_bytes, exec_import_vault_backup_bytes,
    exec_preview_third_party_bytes, exec_preview_vault_backup_bytes, export_vault_backup,
    import_third_party, import_vault_backup, preview_third_party_import, preview_vault_backup,
};
pub use biometric::{
    disable_biometric_unlock, enable_biometric_unlock,
    exec_disable_biometric_unlock_with_backend, exec_enable_biometric_unlock_with_backend,
    exec_get_biometric_status_with_backend, exec_unlock_vault_with_biometric_with_backend,
    get_biometric_status, unlock_vault_with_biometric, BiometricStatus,
};
pub use categories::{
    create_category, delete_category, exec_create_category, exec_delete_category,
    exec_list_categories, list_categories,
};
pub use entries::{
    create_entry, delete_entry, empty_trash, exec_create_entry, exec_delete_entry,
    exec_empty_trash, exec_get_entry, exec_list_entry_headers, exec_list_trashed_entries,
    exec_purge_entry, exec_restore_entry, exec_search_entry_headers, exec_soft_delete_entry,
    exec_toggle_favorite, exec_update_entry, get_entry, list_entry_headers, list_trashed_entries,
    purge_entry, restore_entry, search_entry_headers, soft_delete_entry, toggle_favorite,
    update_entry,
};
pub use error::CommandError;
pub use health::{
    analyze_vault_health, check_vault_breaches, exec_analyze_vault_health,
    exec_check_vault_breaches,
};
pub use state::{AppState, KdfFlightGuard, VaultSession, DEFAULT_AUTO_LOCK_TIMEOUT_SECS};
pub use totp::{
    exec_generate_totp_code, exec_link_totp_to_entry, exec_list_totp_codes, exec_parse_totp_uri,
    generate_totp_code, link_totp_to_entry, list_totp_codes, parse_totp_uri,
};
pub use vault::{
    change_master_password, exec_change_master_password, exec_get_auto_lock_timeout,
    exec_get_vault_status, exec_init_vault, exec_lock_vault, exec_reset_activity,
    exec_set_auto_lock_timeout, exec_unlock_vault, get_auto_lock_timeout, get_vault_status,
    init_vault, lock_vault, reset_activity, set_auto_lock_timeout, unlock_vault,
};

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use zeroize::Zeroizing;
    use crate::db::init_schema;
    use crate::models::{CustomField, FieldType, VaultEntry};

    // Helper: Creates an in-memory database with schema initialized in AppState.
    fn setup_test_app_state(timeout_secs: u64) -> AppState {
        let conn = Connection::open_in_memory().expect("Failed to create in-memory db");
        init_schema(&conn).expect("Failed to initialize database schema");
        AppState::with_timeout(conn, timeout_secs)
    }

    #[test]
    fn test_vault_lifecycle_uninitialized_to_init_to_lock_to_unlock() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);

            // 1. Initial state must be uninitialized and locked
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(!status.is_initialized);
            assert!(!status.is_unlocked);

            // 2. Initialize vault with master password
            exec_init_vault(&state, Zeroizing::new("SuperSecret123!".to_string())).await.unwrap();

            // After initialization, vault should be initialized and unlocked
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(status.is_initialized);
            assert!(status.is_unlocked);

            // Duplicate initialization must be rejected
            let dup_err = exec_init_vault(&state, Zeroizing::new("OtherPassword".to_string())).await;
            assert!(matches!(dup_err, Err(CommandError::VaultAlreadyInitialized)));

            // 3. Lock vault
            exec_lock_vault(&state).await.unwrap();
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(status.is_initialized);
            assert!(!status.is_unlocked);

            // 4. Unlock with correct password
            exec_unlock_vault(&state, Zeroizing::new("SuperSecret123!".to_string())).await.unwrap();
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(status.is_unlocked);
        });
    }

    #[test]
    fn test_unlock_with_wrong_password_fails() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("CorrectPass999".to_string())).await.unwrap();
            exec_lock_vault(&state).await.unwrap();

            // Attempt unlocking with wrong password
            let res = exec_unlock_vault(&state, Zeroizing::new("WrongPass000".to_string())).await;
            assert!(matches!(res, Err(CommandError::InvalidMasterPassword)));

            // Status must remain locked
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(!status.is_unlocked);
        });
    }

    #[test]
    fn test_locked_vault_blocks_entries_access() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("Pass123!".to_string())).await.unwrap();
            exec_lock_vault(&state).await.unwrap();

            // Attempting to list headers or get entry must fail with VaultLocked
            let list_res = exec_list_entry_headers(&state).await;
            assert!(matches!(list_res, Err(CommandError::VaultLocked)));

            let get_res = exec_get_entry(&state, "any-id".to_string()).await;
            assert!(matches!(get_res, Err(CommandError::VaultLocked)));
        });
    }

    #[test]
    fn test_crud_flow_guarded_by_active_session() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("MasterPassKey".to_string())).await.unwrap();

            let entry = VaultEntry {
                id: "cmd-1".to_string(),
                title: "ProtonMail".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "f-1".to_string(),
                    label: "Username".to_string(),
                    field_type: FieldType::Text,
                    value: "user@proton.me".to_string(),
                }],
                notes: Some("Encrypted notes".to_string()),
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                created_at: 1000,
                updated_at: 1000,
            };

            // Create entry
            exec_create_entry(&state, entry.clone()).await.unwrap();

            // Read header without decryption
            let headers = exec_list_entry_headers(&state).await.unwrap();
            assert_eq!(headers.len(), 1);
            assert_eq!(headers[0].title, "ProtonMail");
            assert!(!headers[0].is_favorite);

            // Read full entry with decryption
            let read_entry = exec_get_entry(&state, "cmd-1".to_string()).await.unwrap().unwrap();
            assert_eq!(read_entry.fields.len(), 1);
            assert_eq!(read_entry.fields[0].value, "user@proton.me");

            // Toggle favorite
            let new_fav = exec_toggle_favorite(&state, "cmd-1".to_string()).await.unwrap();
            assert!(new_fav);

            // Search entry via streaming header search
            let search_res = exec_search_entry_headers(&state, "proton".to_string(), None).await.unwrap();
            assert_eq!(search_res.len(), 1);
            assert_eq!(search_res[0].id, "cmd-1");

            // Delete entry
            let deleted = exec_delete_entry(&state, "cmd-1".to_string()).await.unwrap();
            assert!(deleted);

            let headers_after = exec_list_entry_headers(&state).await.unwrap();
            assert_eq!(headers_after.len(), 0);
        });
    }

    #[test]
    fn test_auto_lock_timeout_expires_and_blocks_access() {
        tauri::async_runtime::block_on(async {
            // Set an ultra-short 1-second auto-lock timeout
            let state = setup_test_app_state(1);
            exec_init_vault(&state, Zeroizing::new("TimeoutPassword".to_string())).await.unwrap();

            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(status.is_unlocked);

            // Sleep 1.2 seconds to exceed inactivity timeout
            std::thread::sleep(std::time::Duration::from_millis(1200));

            // Calling get_vault_status should report locked
            let status_after = exec_get_vault_status(&state).await.unwrap();
            assert!(!status_after.is_unlocked);

            // Any attempt to list headers must return VaultLocked
            let res = exec_list_entry_headers(&state).await;
            assert!(matches!(res, Err(CommandError::VaultLocked)));
        });
    }

    #[test]
    fn test_touch_resets_auto_lock_timer() {
        tauri::async_runtime::block_on(async {
            // Set a 2-second timeout
            let state = setup_test_app_state(2);
            exec_init_vault(&state, Zeroizing::new("TouchPassword".to_string())).await.unwrap();

            // Sleep 1.2s then reset activity
            std::thread::sleep(std::time::Duration::from_millis(1200));
            exec_reset_activity(&state).await.unwrap();

            // Sleep another 1.2s (total 2.4s from start, but only 1.2s from touch)
            std::thread::sleep(std::time::Duration::from_millis(1200));

            // Should still be unlocked because timer was reset
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(status.is_unlocked);
        });
    }

    #[test]
    fn test_search_entry_headers_command() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("SearchPass".to_string())).await.unwrap();

            let entry1 = VaultEntry {
                id: "hdr-s1".to_string(),
                title: "GitHub Personal".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                created_at: 1000,
                updated_at: 1000,
            };
            exec_create_entry(&state, entry1).await.unwrap();

            // Fast search via command
            let results = exec_search_entry_headers(&state, "Git".to_string(), None).await.unwrap();
            assert_eq!(results.len(), 1);
            assert_eq!(results[0].title, "GitHub Personal");
        });
    }

    #[test]
    fn test_command_error_serialization() {
        let err = CommandError::VaultLocked;
        let json = serde_json::to_string(&err).unwrap();
        assert!(json.contains("\"code\":\"VAULT_LOCKED\""));
        assert!(json.contains("\"message\":\"Vault is currently locked\""));

        let in_prog = CommandError::OperationInProgress;
        let in_prog_json = serde_json::to_string(&in_prog).unwrap();
        assert!(in_prog_json.contains("\"code\":\"OPERATION_IN_PROGRESS\""));
    }

    #[test]
    fn test_concurrent_kdf_guard_blocks_parallel_ops_and_releases_on_drop() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("GuardPass123!".to_string()))
                .await
                .unwrap();
            exec_lock_vault(&state).await.unwrap();

            {
                let _held_guard = state.acquire_kdf_guard().unwrap();
                let unlock_err =
                    exec_unlock_vault(&state, Zeroizing::new("GuardPass123!".to_string())).await;
                assert!(matches!(unlock_err, Err(CommandError::OperationInProgress)));

                let init_err =
                    exec_init_vault(&state, Zeroizing::new("AnotherPass123!".to_string())).await;
                assert!(matches!(init_err, Err(CommandError::OperationInProgress)));
            }

            // Once the guard drops, unlocking succeeds again
            exec_unlock_vault(&state, Zeroizing::new("GuardPass123!".to_string()))
                .await
                .unwrap();
            assert!(exec_get_vault_status(&state).await.unwrap().is_unlocked);
        });
    }

    #[test]
    fn test_reset_activity_does_not_revive_expired_session() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(1);
            exec_init_vault(&state, Zeroizing::new("TimeoutPassword".to_string())).await.unwrap();

            std::thread::sleep(std::time::Duration::from_millis(1200));

            let res = exec_reset_activity(&state).await;
            assert!(matches!(res, Err(CommandError::VaultLocked)));

            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(!status.is_unlocked);
        });
    }

    #[test]
    fn test_init_vault_rejects_short_or_empty_password() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);

            let empty_err = exec_init_vault(&state, Zeroizing::new(String::new())).await;
            assert!(matches!(empty_err, Err(CommandError::InvalidInput(_))));

            let short_err = exec_init_vault(&state, Zeroizing::new("1234567".to_string())).await;
            assert!(matches!(short_err, Err(CommandError::InvalidInput(_))));
        });
    }

    #[test]
    fn test_custom_category_commands_session_and_crud() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("CatPass123!".to_string())).await.unwrap();

            let created = exec_create_category(&state, "Work+Dev-2026".to_string()).await.unwrap();
            assert_eq!(created.name, "Work+Dev-2026");

            let list = exec_list_categories(&state).await.unwrap();
            assert_eq!(list.len(), 1);

            let invalid = exec_create_category(&state, "Bad<Tag>".to_string()).await;
            assert!(matches!(invalid, Err(CommandError::InvalidInput(_))));

            // Locking blocks category access
            exec_lock_vault(&state).await.unwrap();
            assert!(matches!(exec_list_categories(&state).await, Err(CommandError::VaultLocked)));

            // Unlock and delete
            exec_unlock_vault(&state, Zeroizing::new("CatPass123!".to_string())).await.unwrap();
            assert!(exec_delete_category(&state, created.id).await.unwrap());
            assert!(exec_list_categories(&state).await.unwrap().is_empty());
        });
    }

    #[test]
    fn test_search_entry_headers_deep_search_excludes_passwords() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("SearchDeep123!".to_string())).await.unwrap();

            let entry = VaultEntry {
                id: "cmd-deep-1".to_string(),
                title: "Cloud Console".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![
                    CustomField {
                        id: "username".to_string(),
                        label: "Email".to_string(),
                        field_type: FieldType::Text,
                        value: "alice@example.org".to_string(),
                    },
                    CustomField {
                        id: "password".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "HiddenSecretPass#42".to_string(),
                    },
                    CustomField {
                        id: "url".to_string(),
                        label: "URL".to_string(),
                        field_type: FieldType::Url,
                        value: "https://console.cloud.test".to_string(),
                    },
                ],
                notes: Some("Staging cluster access".to_string()),
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                created_at: 1000,
                updated_at: 1000,
            };
            exec_create_entry(&state, entry).await.unwrap();

            assert_eq!(exec_search_entry_headers(&state, "alice@example".to_string(), None).await.unwrap().len(), 1);
            assert_eq!(exec_search_entry_headers(&state, "console.cloud.test".to_string(), None).await.unwrap().len(), 1);
            assert_eq!(exec_search_entry_headers(&state, "Staging cluster".to_string(), None).await.unwrap().len(), 1);
            assert_eq!(exec_search_entry_headers(&state, "HiddenSecretPass".to_string(), None).await.unwrap().len(), 0);
        });
    }

    #[test]
    fn test_set_and_get_auto_lock_timeout() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("TimeoutTest123!".to_string())).await.unwrap();

            assert_eq!(exec_get_auto_lock_timeout(&state).await.unwrap(), 300);

            for valid in [60u64, 900, 1800, 300] {
                exec_set_auto_lock_timeout(&state, valid).await.unwrap();
                assert_eq!(exec_get_auto_lock_timeout(&state).await.unwrap(), valid);
                let conn = state.db.lock().unwrap();
                assert_eq!(crate::db::get_auto_lock_timeout_secs(&conn, 300).unwrap(), valid);
            }

            for invalid in [0u64, 123, 9999] {
                let res = exec_set_auto_lock_timeout(&state, invalid).await;
                assert!(matches!(res, Err(CommandError::InvalidInput(_))));
            }
        });
    }

    #[test]
    fn test_change_master_password_keeps_session_unlocked_and_blocks_old_password() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("InitialPass!23".to_string()))
                .await
                .unwrap();

            let entry = VaultEntry {
                id: "pwd-rot-1".to_string(),
                title: "Cloud Vault".to_string(),
                category: "login".to_string(),
                is_favorite: false,
                fields: vec![CustomField {
                    id: "secret".to_string(),
                    label: "API Key".to_string(),
                    field_type: FieldType::Concealed,
                    value: "live_sk_rotate_me".to_string(),
                }],
                notes: None,
                password_history: Vec::new(),
                password_updated_at: None,
                android_packages: Vec::new(),
                created_at: 1000,
                updated_at: 1000,
            };
            exec_create_entry(&state, entry).await.unwrap();

            // Validation failures must not alter vault password
            assert!(matches!(
                exec_change_master_password(
                    &state,
                    Zeroizing::new("InitialPass!23".to_string()),
                    Zeroizing::new("short".to_string()),
                )
                .await,
                Err(CommandError::InvalidInput(_))
            ));
            assert!(matches!(
                exec_change_master_password(
                    &state,
                    Zeroizing::new("InitialPass!23".to_string()),
                    Zeroizing::new("InitialPass!23".to_string()),
                )
                .await,
                Err(CommandError::InvalidInput(_))
            ));
            assert!(matches!(
                exec_change_master_password(
                    &state,
                    Zeroizing::new("WrongCurrent!99".to_string()),
                    Zeroizing::new("UpdatedNewPass!99".to_string()),
                )
                .await,
                Err(CommandError::InvalidMasterPassword)
            ));

            // Concurrent KDF guard blocks parallel rotation
            {
                let _guard = state.acquire_kdf_guard().unwrap();
                let busy = exec_change_master_password(
                    &state,
                    Zeroizing::new("InitialPass!23".to_string()),
                    Zeroizing::new("UpdatedNewPass!99".to_string()),
                )
                .await;
                assert!(matches!(busy, Err(CommandError::OperationInProgress)));
            }

            // Valid rotation succeeds and keeps session unlocked with the new key
            exec_change_master_password(
                &state,
                Zeroizing::new("InitialPass!23".to_string()),
                Zeroizing::new("UpdatedNewPass!99".to_string()),
            )
            .await
            .unwrap();

            assert!(exec_get_vault_status(&state).await.unwrap().is_unlocked);
            let immediate = exec_get_entry(&state, "pwd-rot-1".to_string())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(immediate.fields[0].value, "live_sk_rotate_me");

            // Lock vault: old password rejected, new password unlocks cleanly
            exec_lock_vault(&state).await.unwrap();
            assert!(matches!(
                exec_unlock_vault(&state, Zeroizing::new("InitialPass!23".to_string())).await,
                Err(CommandError::InvalidMasterPassword)
            ));
            exec_unlock_vault(&state, Zeroizing::new("UpdatedNewPass!99".to_string()))
                .await
                .unwrap();
            let unlocked_entry = exec_get_entry(&state, "pwd-rot-1".to_string())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(unlocked_entry.fields[0].value, "live_sk_rotate_me");
        });
    }

    #[test]
    fn test_cross_vault_pvbackup_export_preview_and_import() {
        tauri::async_runtime::block_on(async {
            // Source vault with 1 custom category + 1 entry
            let src_state = setup_test_app_state(300);
            exec_init_vault(&src_state, Zeroizing::new("SourceMaster!1".to_string()))
                .await
                .unwrap();
            exec_create_category(&src_state, "Cloud Infra".to_string())
                .await
                .unwrap();
            exec_create_entry(
                &src_state,
                VaultEntry {
                    id: "export-item-1".to_string(),
                    title: "Production DB".to_string(),
                    category: "cloud infra".to_string(),
                    is_favorite: true,
                    fields: vec![CustomField {
                        id: "pw".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "CrossVaultSecret#9".to_string(),
                    }],
                    notes: Some("Primary cluster".to_string()),
                    password_history: Vec::new(),
                    password_updated_at: None,
                    android_packages: Vec::new(),
                    created_at: 1000,
                    updated_at: 1500,
                },
            )
            .await
            .unwrap();

            // Export using current Master Password (None)
            let backup_bytes = exec_export_vault_backup_bytes(&src_state, None).await.unwrap();

            // Destination fresh vault with a DIFFERENT Master Password
            let dst_state = setup_test_app_state(300);
            exec_init_vault(&dst_state, Zeroizing::new("BrandNewVault!2".to_string()))
                .await
                .unwrap();

            // Preview + Import into destination using SourceMaster!1
            let preview = exec_preview_vault_backup_bytes(
                &dst_state,
                backup_bytes.clone(),
                Some(Zeroizing::new("SourceMaster!1".to_string())),
            )
            .await
            .unwrap();
            assert_eq!(preview.total_entries, 1);
            assert_eq!(preview.new_entries, 1);
            assert_eq!(preview.conflicts, 0);
            assert_eq!(preview.categories_count, 1);

            let imported = exec_import_vault_backup_bytes(
                &dst_state,
                backup_bytes,
                Some(Zeroizing::new("SourceMaster!1".to_string())),
                crate::db::ConflictMode::Skip,
            )
            .await
            .unwrap();
            assert_eq!(imported.imported, 1);
            assert_eq!(imported.categories_added, 1);

            let restored = exec_get_entry(&dst_state, "export-item-1".to_string())
                .await
                .unwrap()
                .unwrap();
            assert_eq!(restored.fields[0].value, "CrossVaultSecret#9");
            assert_eq!(restored.category, "Cloud Infra");

            // Also test third-party Chrome CSV import command flow
            let csv_text = Zeroizing::new(
                "name,url,username,password,note\nGitLab,https://gitlab.com,dev,gl_pass_99,Dev repo\n"
                    .to_string(),
            );
            let csv_preview = exec_preview_third_party_bytes(
                &dst_state,
                csv_text.clone(),
                crate::db::ThirdPartyFormat::ChromeCsv,
            )
            .await
            .unwrap();
            assert_eq!(csv_preview.total_entries, 1);
            assert_eq!(csv_preview.new_entries, 1);

            let csv_res = exec_import_third_party_bytes(
                &dst_state,
                csv_text,
                crate::db::ThirdPartyFormat::ChromeCsv,
                crate::db::ConflictMode::Skip,
            )
            .await
            .unwrap();
            assert_eq!(csv_res.imported, 1);
            assert_eq!(exec_list_entry_headers(&dst_state).await.unwrap().len(), 2);
        });
    }

    #[test]
    fn test_totp_parse_and_generate_commands() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);

            // Locked vault blocks TOTP generation
            assert!(matches!(
                exec_generate_totp_code(&state, Zeroizing::new("JBSWY3DPEHPK3PXP".to_string())).await,
                Err(CommandError::VaultLocked)
            ));

            exec_init_vault(&state, Zeroizing::new("TotpMasterPass!1".to_string()))
                .await
                .unwrap();

            let uri = "otpauth://totp/PassVisor:dev@local?secret=JBSWY3DPEHPK3PXP&issuer=PassVisor&digits=6&period=30";
            let parsed = exec_parse_totp_uri(&state, Zeroizing::new(uri.to_string()))
                .await
                .unwrap();
            assert_eq!(parsed.secret, "JBSWY3DPEHPK3PXP");
            assert_eq!(parsed.issuer.as_deref(), Some("PassVisor"));
            assert_eq!(parsed.digits, 6);

            let live = exec_generate_totp_code(&state, Zeroizing::new(uri.to_string()))
                .await
                .unwrap();
            assert_eq!(live.code.len(), 6);
            assert!(live.remaining_seconds >= 1 && live.remaining_seconds <= 30);

            exec_lock_vault(&state).await.unwrap();
            assert!(matches!(
                exec_generate_totp_code(&state, Zeroizing::new(uri.to_string())).await,
                Err(CommandError::VaultLocked)
            ));
        });
    }

    #[test]
    fn test_list_and_link_totp_commands() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("HubMasterPass!1".to_string()))
                .await
                .unwrap();

            exec_create_entry(
                &state,
                VaultEntry {
                    id: "hub-solo".to_string(),
                    title: "Cloud Auth".to_string(),
                    category: "totp".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "f-totp".to_string(),
                        label: "2FA".to_string(),
                        field_type: FieldType::Totp,
                        value: "JBSWY3DPEHPK3PXP".to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: None,
                    android_packages: Vec::new(),
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();

            exec_create_entry(
                &state,
                VaultEntry {
                    id: "hub-card".to_string(),
                    title: "Cloud Console".to_string(),
                    category: "login".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "f-user".to_string(),
                        label: "Email".to_string(),
                        field_type: FieldType::Text,
                        value: "admin@cloud.io".to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: None,
                    android_packages: Vec::new(),
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();

            let before = exec_list_totp_codes(&state).await.unwrap();
            assert_eq!(before.len(), 1);
            assert!(before[0].is_standalone);

            exec_link_totp_to_entry(&state, "hub-solo".to_string(), "hub-card".to_string())
                .await
                .unwrap();

            let after = exec_list_totp_codes(&state).await.unwrap();
            assert_eq!(after.len(), 1);
            assert_eq!(after[0].entry_id, "hub-card");
            assert!(!after[0].is_standalone);
            assert_eq!(after[0].account_hint.as_deref(), Some("admin@cloud.io"));
        });
    }

    #[test]
    fn test_trash_commands_session_and_auto_purge_on_unlock() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("TrashMaster!1".to_string()))
                .await
                .unwrap();

            for (id, title) in [("tc-1", "Recent Item"), ("tc-2", "Expired Item")] {
                exec_create_entry(
                    &state,
                    VaultEntry {
                        id: id.to_string(),
                        title: title.to_string(),
                        category: "login".to_string(),
                        is_favorite: false,
                        fields: Vec::new(),
                        notes: None,
                        password_history: Vec::new(),
                        password_updated_at: None,
                        android_packages: Vec::new(),
                        created_at: 1000,
                        updated_at: 1000,
                    },
                )
                .await
                .unwrap();
            }

            assert!(exec_soft_delete_entry(&state, "tc-1".to_string()).await.unwrap());
            assert!(exec_soft_delete_entry(&state, "tc-2".to_string()).await.unwrap());
            assert_eq!(exec_list_entry_headers(&state).await.unwrap().len(), 0);
            assert_eq!(exec_list_trashed_entries(&state).await.unwrap().len(), 2);

            // Backdate tc-2 past 30-day retention while keeping tc-1 recent
            {
                let conn = state.db.lock().unwrap();
                conn.execute("UPDATE entries SET deleted_at = 1 WHERE id = 'tc-2'", [])
                    .unwrap();
            }

            // Locked vault blocks trash commands
            exec_lock_vault(&state).await.unwrap();
            assert!(matches!(
                exec_list_trashed_entries(&state).await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                exec_restore_entry(&state, "tc-1".to_string()).await,
                Err(CommandError::VaultLocked)
            ));

            // Unlock triggers automatic purge of expired trash (>30 days)
            exec_unlock_vault(&state, Zeroizing::new("TrashMaster!1".to_string()))
                .await
                .unwrap();

            let remaining_trash = exec_list_trashed_entries(&state).await.unwrap();
            assert_eq!(remaining_trash.len(), 1);
            assert_eq!(remaining_trash[0].id, "tc-1");

            // Restore tc-1 and purge another item cleanly
            assert!(exec_restore_entry(&state, "tc-1".to_string()).await.unwrap());
            assert_eq!(exec_list_entry_headers(&state).await.unwrap().len(), 1);
            assert!(exec_soft_delete_entry(&state, "tc-1".to_string()).await.unwrap());
            assert!(exec_purge_entry(&state, "tc-1".to_string()).await.unwrap());
            assert_eq!(exec_empty_trash(&state).await.unwrap(), 0);
        });
    }

    #[test]
    fn test_health_commands_require_unlocked_session_and_return_report() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("HealthMaster!1".to_string()))
                .await
                .unwrap();

            exec_create_entry(
                &state,
                VaultEntry {
                    id: "hc-1".to_string(),
                    title: "Weak Login".to_string(),
                    category: "login".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "pw".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "weak1".to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: None,
                    android_packages: Vec::new(),
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();

            let report = exec_analyze_vault_health(&state).await.unwrap();
            assert_eq!(report.weak.len(), 1);
            assert_eq!(report.missing_2fa.len(), 1);

            exec_lock_vault(&state).await.unwrap();
            assert!(matches!(
                exec_analyze_vault_health(&state).await,
                Err(CommandError::VaultLocked)
            ));
            assert!(matches!(
                exec_check_vault_breaches(&state).await,
                Err(CommandError::VaultLocked)
            ));
        });
    }

    struct MockBiometricBackend {
        available: bool,
        behavior: std::sync::Mutex<MockBioBehavior>,
    }

    #[derive(Clone, Copy)]
    enum MockBioBehavior {
        Success,
        Cancel,
        Invalidate,
    }

    impl MockBiometricBackend {
        fn new(available: bool) -> Self {
            Self {
                available,
                behavior: std::sync::Mutex::new(MockBioBehavior::Success),
            }
        }

        fn set_behavior(&self, behavior: MockBioBehavior) {
            *self.behavior.lock().unwrap() = behavior;
        }
    }

    impl crate::biometric::BiometricBackend for MockBiometricBackend {
        fn platform_id(&self) -> &'static str {
            "windows"
        }

        fn slot_type(&self) -> &'static str {
            "windows_hello"
        }

        fn check_availability(&self) -> crate::biometric::BiometricAvailability {
            crate::biometric::BiometricAvailability {
                available: self.available,
                reason: if self.available {
                    None
                } else {
                    Some("not_configured".to_string())
                },
            }
        }

        fn wrap_master_key(
            &self,
            _ctx: &crate::biometric::BiometricContext,
            master_key: &[u8; 32],
        ) -> Result<crate::biometric::WrappedKeyOutput, crate::biometric::BiometricError> {
            match *self.behavior.lock().unwrap() {
                MockBioBehavior::Success => Ok(crate::biometric::WrappedKeyOutput {
                    wrapped_key: master_key.iter().map(|b| b ^ 0xA5).collect(),
                    metadata: r#"{"provider":"mock"}"#.to_string(),
                }),
                MockBioBehavior::Cancel => Err(crate::biometric::BiometricError::Cancelled),
                MockBioBehavior::Invalidate => {
                    Err(crate::biometric::BiometricError::KeyInvalidated(
                        "mock invalidated".to_string(),
                    ))
                }
            }
        }

        fn unwrap_master_key(
            &self,
            _ctx: &crate::biometric::BiometricContext,
            wrapped_key: &[u8],
            _metadata: &str,
        ) -> Result<Zeroizing<[u8; 32]>, crate::biometric::BiometricError> {
            match *self.behavior.lock().unwrap() {
                MockBioBehavior::Success => {
                    let mut out = Zeroizing::new([0u8; 32]);
                    for (dst, src) in out.iter_mut().zip(wrapped_key.iter()) {
                        *dst = src ^ 0xA5;
                    }
                    Ok(out)
                }
                MockBioBehavior::Cancel => Err(crate::biometric::BiometricError::Cancelled),
                MockBioBehavior::Invalidate => {
                    Err(crate::biometric::BiometricError::KeyInvalidated(
                        "enrollment changed".to_string(),
                    ))
                }
            }
        }

        fn delete_os_key(
            &self,
            _ctx: &crate::biometric::BiometricContext,
            _metadata: &str,
        ) -> Result<(), crate::biometric::BiometricError> {
            Ok(())
        }
    }

    #[test]
    fn test_biometric_full_lifecycle_enable_lock_unlock_rotate_disable() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            let backend = std::sync::Arc::new(MockBiometricBackend::new(true));

            exec_init_vault(&state, Zeroizing::new("BioMaster!123".to_string()))
                .await
                .unwrap();

            // Initially available, not yet enabled
            let status = exec_get_biometric_status_with_backend(&state, backend.as_ref())
                .await
                .unwrap();
            assert!(status.available);
            assert!(!status.enabled);
            assert!(!status.blocked_by_portable);

            // Enable biometric unlock
            let enabled = exec_enable_biometric_unlock_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await
            .unwrap();
            assert!(enabled.enabled);

            // Lock vault -> biometric status remains queryable while locked
            exec_lock_vault(&state).await.unwrap();
            let locked_status = exec_get_biometric_status_with_backend(&state, backend.as_ref())
                .await
                .unwrap();
            assert!(locked_status.enabled);

            // Unlock using biometric backend
            exec_unlock_vault_with_biometric_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await
            .unwrap();
            assert!(exec_get_vault_status(&state).await.unwrap().is_unlocked);

            // Change master password automatically invalidates biometric key_slot
            exec_change_master_password(
                &state,
                Zeroizing::new("BioMaster!123".to_string()),
                Zeroizing::new("BioMaster!456".to_string()),
            )
            .await
            .unwrap();
            let after_rotate = exec_get_biometric_status_with_backend(&state, backend.as_ref())
                .await
                .unwrap();
            assert!(!after_rotate.enabled);

            // Re-enable then manually disable
            exec_enable_biometric_unlock_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await
            .unwrap();
            let disabled = exec_disable_biometric_unlock_with_backend(&state, backend.as_ref())
                .await
                .unwrap();
            assert!(!disabled.enabled);
        });
    }

    #[test]
    fn test_biometric_blocked_in_portable_mode() {
        tauri::async_runtime::block_on(async {
            let conn = Connection::open_in_memory().unwrap();
            init_schema(&conn).unwrap();
            let state = AppState::with_timeout_and_mode(
                conn,
                300,
                crate::storage::StorageMode::Portable,
            );
            let backend = std::sync::Arc::new(MockBiometricBackend::new(true));

            exec_init_vault(&state, Zeroizing::new("PortableMaster!1".to_string()))
                .await
                .unwrap();

            let status = exec_get_biometric_status_with_backend(&state, backend.as_ref())
                .await
                .unwrap();
            assert!(!status.available);
            assert!(!status.enabled);
            assert!(status.blocked_by_portable);
            assert_eq!(status.reason.as_deref(), Some("portable_mode"));

            let enable_err = exec_enable_biometric_unlock_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await;
            assert!(matches!(enable_err, Err(CommandError::BiometricUnavailable(_))));

            let unlock_err = exec_unlock_vault_with_biometric_with_backend(
                &state,
                backend,
                None,
                None,
                None,
                None,
            )
            .await;
            assert!(matches!(unlock_err, Err(CommandError::BiometricUnavailable(_))));
        });
    }

    #[test]
    fn test_biometric_cancel_preserves_slot_while_invalidation_clears_slot() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            let backend = std::sync::Arc::new(MockBiometricBackend::new(true));

            exec_init_vault(&state, Zeroizing::new("BioCancel!123".to_string()))
                .await
                .unwrap();
            exec_enable_biometric_unlock_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await
            .unwrap();
            exec_lock_vault(&state).await.unwrap();

            // User cancel does NOT delete key_slot
            backend.set_behavior(MockBioBehavior::Cancel);
            let cancel_err = exec_unlock_vault_with_biometric_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await;
            assert!(matches!(cancel_err, Err(CommandError::BiometricCancelled)));
            assert!(
                exec_get_biometric_status_with_backend(&state, backend.as_ref())
                    .await
                    .unwrap()
                    .enabled
            );

            // Key invalidation (e.g. enrollment changed) clears key_slot cleanly
            backend.set_behavior(MockBioBehavior::Invalidate);
            let inv_err = exec_unlock_vault_with_biometric_with_backend(
                &state,
                backend.clone(),
                None,
                None,
                None,
                None,
            )
            .await;
            assert!(matches!(inv_err, Err(CommandError::BiometricInvalidated(_))));
            assert!(
                !exec_get_biometric_status_with_backend(&state, backend.as_ref())
                    .await
                    .unwrap()
                    .enabled
            );
        });
    }
}

