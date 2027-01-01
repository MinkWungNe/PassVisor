// ============================================================================
// File: mod.rs
// Description: Tauri IPC command module facade, exporting error types, state
//              management, lifecycle commands, and automated integration tests.
// ============================================================================

// ----------------------------------------------------------------------------
// 1. Submodule Declarations
// ----------------------------------------------------------------------------
pub mod attachments;
pub mod autofill;
pub mod backup;
pub mod biometric;
pub mod categories;
pub mod desktop;
pub mod entries;
pub mod error;
pub mod hardware_key;
pub mod health;
pub mod passkey;
pub mod recovery;
pub mod state;
pub mod sync;
pub mod totp;
pub mod updater;
pub mod vault;

// ----------------------------------------------------------------------------
// 2. Public Command & Type Re-exports
// ----------------------------------------------------------------------------
pub use attachments::{
    add_entry_attachment, delete_entry_attachment, exec_delete_entry_attachment,
    exec_list_entry_attachments, export_entry_attachment, list_entry_attachments,
};
pub use autofill::{
    exec_get_android_autofill_status, exec_open_android_autofill_settings,
    get_android_autofill_status, open_android_autofill_settings, AndroidAutofillStatus,
};
#[cfg(test)]
pub use backup::exec_export_vault_backup_bytes;
pub use backup::{
    exec_export_vault_with_reauth_bytes, exec_import_third_party_bytes,
    exec_import_vault_backup_bytes, exec_preview_third_party_bytes,
    exec_preview_vault_backup_bytes, export_vault_with_reauth, import_third_party,
    import_vault_backup, preview_third_party_import, preview_vault_backup,
};
pub use biometric::{
    disable_biometric_unlock, enable_biometric_unlock,
    exec_disable_biometric_unlock_with_backend, exec_enable_biometric_unlock_with_backend,
    exec_get_biometric_status_with_backend, exec_unlock_vault_with_biometric_with_backend,
    get_biometric_status, unlock_vault_with_biometric, BiometricStatus,
};
pub use categories::{
    create_category, delete_category, exec_create_category, exec_delete_category,
    exec_list_categories, exec_rename_category, list_categories, rename_category,
};
pub use desktop::{
    get_browser_extension_status, get_minimize_to_tray, register_browser_host,
    set_minimize_to_tray, tray_lock_vault, tray_open_main_window, tray_quit_app,
    unregister_browser_host, BrowserExtensionStatus,
};
pub use entries::{
    bulk_move_category, bulk_restore_entries, bulk_soft_delete_entries, bulk_update_entry_labels,
    create_entry, duplicate_entry, empty_trash, exec_bulk_move_category, exec_bulk_restore_entries,
    exec_bulk_soft_delete_entries, exec_bulk_update_entry_labels, exec_create_entry,
    exec_duplicate_entry, exec_empty_trash, exec_fetch_website_favicon, exec_get_entry,
    exec_list_entry_headers, exec_list_trashed_entries, exec_purge_entry, exec_restore_entry,
    exec_search_entry_headers, exec_soft_delete_entry, exec_toggle_favorite, exec_update_entry,
    fetch_website_favicon, get_entry, list_entry_headers, list_trashed_entries, purge_entry, restore_entry, search_entry_headers, soft_delete_entry,
    toggle_favorite, update_entry,
};
pub use error::CommandError;
pub use hardware_key::{
    get_hardware_key_status, list_hardware_keys, register_hardware_key, remove_hardware_key,
    unlock_vault_with_hardware_key, HardwareKeyStatus,
};
pub use health::{
    analyze_vault_health, check_vault_breaches, exec_analyze_vault_health,
    exec_check_vault_breaches,
};
pub use passkey::{delete_entry_passkey, list_entry_passkeys};
pub use recovery::{
    exec_generate_recovery_key, exec_get_recovery_key_status, exec_recover_vault_with_key,
    exec_revoke_recovery_key, generate_recovery_key, get_recovery_key_status,
    recover_vault_with_key, revoke_recovery_key, GeneratedRecoveryKey, RecoveryKeyStatus,
};
pub use state::{
    AppState, KdfFlightGuard, SyncFlightGuard, VaultSession, DEFAULT_AUTO_LOCK_TIMEOUT_SECS,
};
pub use sync::{
    cancel_pending_join_oauth, cancel_pending_replace_sync, configure_sync_local_folder, configure_sync_webdav,
    confirm_use_local_vault_for_pending_sync, disconnect_sync, exec_cancel_pending_join_oauth, exec_cancel_pending_replace_sync,
    exec_configure_sync_local_folder, exec_configure_sync_webdav,
    exec_confirm_use_local_vault_for_pending_sync, exec_disconnect_sync, exec_get_sync_status,
    exec_inspect_remote_sync_vault, exec_join_remote_sync_vault,
    exec_reauth_sync_master_password, exec_replace_local_vault_with_pending_sync,
    exec_reset_and_create_vault_for_pending_sync, exec_sync_now, get_sync_status,
    inspect_remote_sync_vault, join_remote_sync_vault, reauth_sync_master_password,
    replace_local_vault_with_pending_sync, reset_and_create_vault_for_pending_sync,
    start_gdrive_oauth, start_gdrive_oauth_for_join, sync_now, RemoteProviderInput, SyncStatus,
};
pub use totp::{
    exec_generate_totp_code, exec_link_totp_to_entry, exec_list_totp_codes, exec_parse_totp_uri,
    generate_totp_code, link_totp_to_entry, list_totp_codes, parse_totp_uri,
};
pub use updater::{check_app_update, install_app_update, AppUpdateInfo};
pub use vault::{
    change_master_password, delete_local_vault, exec_change_master_password,
    exec_delete_local_vault, exec_get_auto_lock_timeout, exec_get_vault_status, exec_init_vault,
    exec_lock_vault, exec_reset_activity, exec_set_auto_lock_timeout, exec_unlock_vault,
    get_auto_lock_timeout, get_vault_status, init_vault, lock_vault, reset_activity,
    set_auto_lock_timeout, unlock_vault,
};

// ----------------------------------------------------------------------------
// 3. Automated Integration Tests
// ----------------------------------------------------------------------------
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

    // ------------------------------------------------------------------------
    // Vault Lifecycle, Auto-Lock & KDF Guard Tests
    // ------------------------------------------------------------------------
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
                categories: Vec::new(),
                template: None,
                icon: None,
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

            // Purge entry
            let deleted = exec_purge_entry(&state, "cmd-1".to_string()).await.unwrap();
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
                categories: Vec::new(),
                template: None,
                icon: None,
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

    // ------------------------------------------------------------------------
    // Custom Categories, Deep Search, Timeout & Password Rotation Tests
    // ------------------------------------------------------------------------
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
                categories: Vec::new(),
                template: None,
                icon: None,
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
                categories: Vec::new(),
                template: None,
                icon: None,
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

    // ------------------------------------------------------------------------
    // Backup Export/Import, TOTP, Trash & Vault Health Tests
    // ------------------------------------------------------------------------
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
                categories: Vec::new(),
                template: None,
                icon: None,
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
                categories: Vec::new(),
                template: None,
                icon: None,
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
                categories: Vec::new(),
                template: None,
                icon: None,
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
                categories: Vec::new(),
                template: None,
                icon: None,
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
                categories: Vec::new(),
                template: None,
                icon: None,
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

    // ------------------------------------------------------------------------
    // Biometric Unlock Lifecycle & Portable Mode Tests
    // ------------------------------------------------------------------------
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

    // ------------------------------------------------------------------------
    // Cloud Sync & Remote Vault Replacement Tests
    // ------------------------------------------------------------------------
    #[test]
    fn test_sync_commands_guard_status_redaction_and_disconnect() {
        tauri::async_runtime::block_on(async {
            let sync_dir = std::env::temp_dir().join(format!(
                "passvisor_cmd_sync_{:016x}",
                rand::random::<u64>()
            ));
            std::fs::create_dir_all(&sync_dir).unwrap();
            let folder_str = sync_dir.to_string_lossy().to_string();

            let state = setup_test_app_state(300);

            // Locked / uninitialized blocks sync status and sync_now
            assert!(matches!(
                exec_get_sync_status(&state).await,
                Err(CommandError::VaultLocked)
            ));

            exec_init_vault(&state, Zeroizing::new("SyncCmdPass!1".to_string()))
                .await
                .unwrap();

            let initial = exec_get_sync_status(&state).await.unwrap();
            assert!(!initial.configured);
            assert_eq!(initial.provider_type, crate::db::SyncProviderType::None);
            assert!(matches!(
                exec_sync_now(&state).await,
                Err(CommandError::SyncNotConfigured)
            ));

            // Configure LocalFolder against an empty destination -> returns SyncRemoteEmpty and stages config
            let empty_err = exec_configure_sync_local_folder(&state, folder_str.clone())
                .await
                .unwrap_err();
            assert!(matches!(empty_err, CommandError::SyncRemoteEmpty(_)));
            let configured = exec_confirm_use_local_vault_for_pending_sync(&state)
                .await
                .unwrap();
            assert!(configured.configured);
            assert_eq!(configured.provider_type, crate::db::SyncProviderType::LocalFolder);
            assert_eq!(configured.provider_label.as_deref(), Some(folder_str.as_str()));

            // Concurrent sync_in_flight guard blocks parallel sync_now
            {
                let _sync_guard = state.acquire_sync_guard().unwrap();
                let busy = exec_sync_now(&state).await;
                assert!(matches!(busy, Err(CommandError::SyncInProgress)));
            }

            let report = exec_sync_now(&state).await.unwrap();
            assert!(report.compacted);

            let after = exec_get_sync_status(&state).await.unwrap();
            assert!(after.last_synced_at.is_some());
            assert_eq!(after.pending_changes, 0);

            // Disconnect sync clears local sync_state
            let disconnected = exec_disconnect_sync(&state).await.unwrap();
            assert!(!disconnected.configured);
            assert_eq!(disconnected.provider_type, crate::db::SyncProviderType::None);

            let _ = std::fs::remove_dir_all(&sync_dir);
        });
    }

    #[test]
    fn test_sync_replace_local_vault_with_remote_vault_atomically() {
        tauri::async_runtime::block_on(async {
            let dir_b = std::env::temp_dir().join(format!(
                "passvisor_cmd_replace_b_{:016x}",
                rand::random::<u64>()
            ));
            std::fs::create_dir_all(&dir_b).unwrap();
            let dir_b_str = dir_b.to_string_lossy().to_string();

            // Device B creates Vault B with an entry & category and syncs to dir_b
            let state_b = setup_test_app_state(300);
            exec_init_vault(&state_b, Zeroizing::new("VaultBPass!99".to_string()))
                .await
                .unwrap();
            exec_create_category(&state_b, "Banking".to_string())
                .await
                .unwrap();
            exec_create_entry(
                &state_b,
                VaultEntry {
                    id: "entry-b1".to_string(),
                    title: "Bank Account".to_string(),
                    category: "Banking".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "fb-1".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "B-Secret-123".to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: Some(1000),
                    android_packages: Vec::new(),
                categories: Vec::new(),
                template: None,
                icon: None,
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();
            let empty_err_b = exec_configure_sync_local_folder(&state_b, dir_b_str.clone())
                .await
                .unwrap_err();
            assert!(matches!(empty_err_b, CommandError::SyncRemoteEmpty(_)));
            exec_confirm_use_local_vault_for_pending_sync(&state_b)
                .await
                .unwrap();
            exec_sync_now(&state_b).await.unwrap();

            // Device A has independent Vault A with its own entry
            let state_a = setup_test_app_state(300);
            exec_init_vault(&state_a, Zeroizing::new("VaultAPass!11".to_string()))
                .await
                .unwrap();
            exec_create_entry(
                &state_a,
                VaultEntry {
                    id: "entry-a1".to_string(),
                    title: "Local Entry A".to_string(),
                    category: "login".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "fa-1".to_string(),
                        label: "Password".to_string(),
                        field_type: FieldType::Concealed,
                        value: "A-Secret-999".to_string(),
                    }],
                    notes: None,
                    password_history: Vec::new(),
                    password_updated_at: Some(1000),
                    android_packages: Vec::new(),
                categories: Vec::new(),
                template: None,
                icon: None,
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();

            // Connecting Device A to dir_b detects VaultMismatch & stages pending_replace_sync
            let err = exec_configure_sync_local_folder(&state_a, dir_b_str.clone())
                .await
                .unwrap_err();
            assert!(matches!(err, CommandError::SyncVaultMismatch(_)));
            assert!(state_a.pending_replace_sync.lock().unwrap().is_some());

            // Wrong Master Password rejects replacement while keeping Vault A & pending config intact
            let wrong = exec_replace_local_vault_with_pending_sync(
                &state_a,
                Zeroizing::new("WrongPassword!".to_string()),
            )
            .await;
            assert!(matches!(wrong, Err(CommandError::InvalidMasterPassword)));
            assert!(state_a.pending_replace_sync.lock().unwrap().is_some());
            let headers_still_a = exec_list_entry_headers(&state_a).await.unwrap();
            assert_eq!(headers_still_a.len(), 1);
            assert_eq!(headers_still_a[0].title, "Local Entry A");

            // Correct Vault B Master Password atomically replaces Vault A with Vault B
            let join_res = exec_replace_local_vault_with_pending_sync(
                &state_a,
                Zeroizing::new("VaultBPass!99".to_string()),
            )
            .await
            .unwrap();
            assert_eq!(join_res.imported_entries, 1);
            assert_eq!(join_res.imported_categories, 1);
            assert!(state_a.pending_replace_sync.lock().unwrap().is_none());

            let headers_now_b = exec_list_entry_headers(&state_a).await.unwrap();
            assert_eq!(headers_now_b.len(), 1);
            assert_eq!(headers_now_b[0].title, "Bank Account");

            let status_a = exec_get_sync_status(&state_a).await.unwrap();
            assert!(status_a.configured);
            assert_eq!(status_a.pending_changes, 0);

            let _ = std::fs::remove_dir_all(&dir_b);
        });
    }

    // ------------------------------------------------------------------------
    // Recovery Key Lifecycle Tests
    // ------------------------------------------------------------------------
    #[test]
    fn test_recovery_key_lifecycle_and_one_time_revocation() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("OldMaster!123".to_string()))
                .await
                .unwrap();

            // Initially no recovery key configured
            let st0 = exec_get_recovery_key_status(&state).await.unwrap();
            assert!(!st0.enabled);

            // Create entry and generate recovery key
            exec_create_entry(
                &state,
                VaultEntry {
                    id: "rec-1".to_string(),
                    title: "Secret Note".to_string(),
                    category: "note".to_string(),
                    is_favorite: false,
                    fields: vec![CustomField {
                        id: "f1".to_string(),
                        label: "Code".to_string(),
                        field_type: FieldType::Concealed,
                        value: "424242".to_string(),
                    }],
                    notes: None,
                    password_history: vec![],
                    password_updated_at: None,
                    android_packages: vec![],
                    categories: vec![],
                    template: None,
                    icon: None,
                    created_at: 1000,
                    updated_at: 1000,
                },
            )
            .await
            .unwrap();
            let generated = exec_generate_recovery_key(&state).await.unwrap();
            assert!(generated.recovery_key.starts_with("PV-"));

            // Lock vault; status remains readable while locked
            exec_lock_vault(&state).await.unwrap();
            let st1 = exec_get_recovery_key_status(&state).await.unwrap();
            assert!(st1.enabled);
            assert_eq!(st1.hint.as_deref(), Some(generated.hint.as_str()));

            // Wrong recovery key must fail
            assert!(exec_recover_vault_with_key(
                &state,
                Zeroizing::new("PV-AAAA-BBBB".to_string()),
                Zeroizing::new("NewMaster!456".to_string()),
            )
            .await
            .is_err());

            // Valid recovery key resets password, unlocks vault, keeps entry readable, revokes used key
            exec_recover_vault_with_key(
                &state,
                Zeroizing::new(generated.recovery_key.clone()),
                Zeroizing::new("NewMaster!456".to_string()),
            )
            .await
            .unwrap();

            let loaded = exec_get_entry(&state, "rec-1".to_string()).await.unwrap().unwrap();
            assert_eq!(loaded.fields[0].value, "424242");

            let st2 = exec_get_recovery_key_status(&state).await.unwrap();
            assert!(!st2.enabled);

            // Old password fails, new password succeeds
            exec_lock_vault(&state).await.unwrap();
            assert!(exec_unlock_vault(&state, Zeroizing::new("OldMaster!123".to_string()))
                .await
                .is_err());
            exec_unlock_vault(&state, Zeroizing::new("NewMaster!456".to_string()))
                .await
                .unwrap();
        });
    }

    // ------------------------------------------------------------------------
    // Delete Local Vault & Empty-Remote Fresh Vault Isolation Tests
    // ------------------------------------------------------------------------
    #[test]
    fn test_delete_local_vault_verifies_password_wipes_vault_and_preserves_settings() {
        tauri::async_runtime::block_on(async {
            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("DeleteMePass!1".to_string()))
                .await
                .unwrap();
            exec_set_auto_lock_timeout(&state, 900).await.unwrap();
            exec_create_entry(
                &state,
                VaultEntry {
                    id: "del-1".to_string(),
                    title: "Private Secret".to_string(),
                    category: "login".to_string(),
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
                },
            )
            .await
            .unwrap();

            // Wrong password must fail and leave vault intact
            let wrong = exec_delete_local_vault(&state, Zeroizing::new("WrongPass!9".to_string())).await;
            assert!(matches!(wrong, Err(CommandError::InvalidMasterPassword)));
            assert!(exec_get_vault_status(&state).await.unwrap().is_initialized);

            // Correct password wipes vault, locks session, preserves app_settings
            exec_delete_local_vault(&state, Zeroizing::new("DeleteMePass!1".to_string()))
                .await
                .unwrap();
            let status = exec_get_vault_status(&state).await.unwrap();
            assert!(!status.is_initialized);
            assert!(!status.is_unlocked);
            let saved_timeout = {
                let conn = state.db.lock().unwrap();
                crate::db::get_auto_lock_timeout_secs(&conn, 300).unwrap()
            };
            assert_eq!(saved_timeout, 900);
        });
    }

    #[test]
    fn test_sync_remote_empty_reset_and_create_fresh_vault_isolates_old_data() {
        tauri::async_runtime::block_on(async {
            let dir_b = std::env::temp_dir().join(format!(
                "passvisor_cmd_fresh_b_{:016x}",
                rand::random::<u64>()
            ));
            std::fs::create_dir_all(&dir_b).unwrap();
            let dir_b_str = dir_b.to_string_lossy().to_string();

            let state = setup_test_app_state(300);
            exec_init_vault(&state, Zeroizing::new("VaultAPass!11".to_string()))
                .await
                .unwrap();
            let old_vault_id = {
                let conn = state.db.lock().unwrap();
                crate::db::get_vault_id(&conn).unwrap()
            };
            exec_create_entry(
                &state,
                VaultEntry {
                    id: "old-a-1".to_string(),
                    title: "Account A Secret".to_string(),
                    category: "login".to_string(),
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
                },
            )
            .await
            .unwrap();

            // Connecting to empty Account B returns SyncRemoteEmpty without attaching sync
            let err = exec_configure_sync_local_folder(&state, dir_b_str.clone())
                .await
                .unwrap_err();
            assert!(matches!(err, CommandError::SyncRemoteEmpty(_)));
            assert!(!exec_get_sync_status(&state).await.unwrap().configured);

            // Choosing "Erase local & create fresh vault" creates a new vault_id with 0 old entries
            let synced_status = exec_reset_and_create_vault_for_pending_sync(
                &state,
                Zeroizing::new("VaultBFresh!22".to_string()),
            )
            .await
            .unwrap();
            assert!(synced_status.configured);

            let new_vault_id = {
                let conn = state.db.lock().unwrap();
                crate::db::get_vault_id(&conn).unwrap()
            };
            assert_ne!(old_vault_id, new_vault_id);
            assert!(exec_list_entry_headers(&state).await.unwrap().is_empty());

            // Syncing to Account B writes only the fresh vault (old password no longer unlocks)
            exec_sync_now(&state).await.unwrap();
            exec_lock_vault(&state).await.unwrap();
            assert!(exec_unlock_vault(&state, Zeroizing::new("VaultAPass!11".to_string()))
                .await
                .is_err());
            exec_unlock_vault(&state, Zeroizing::new("VaultBFresh!22".to_string()))
                .await
                .unwrap();

            let _ = std::fs::remove_dir_all(&dir_b);
        });
    }
}

