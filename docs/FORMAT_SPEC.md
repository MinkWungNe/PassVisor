# PassVisor Storage, Backup & Sync Format Specification (v1.x Freeze)

> **Status:** Frozen for `v0.9.0-rc` and `v1.x` long-term backward compatibility.
> **Guarantee:** Every PassVisor `v1.x` release MUST remain able to read and decrypt any valid SQLite `Schema v2` database, `.pvbackup` file, and `.pvsync` / `.pvdelta` sync envelope produced by `v0.8.x`–`v1.x`.

---

## 1. Cryptographic Primitives & Ciphertext Envelope (`v1`)

| Primitive | Algorithm & Parameters |
| :--- | :--- |
| **KDF** | Argon2id (`v0x13`, RFC 9106): default `m = 65536 KiB` (`64 MiB`), `t = 3` iterations, `p = 2` lanes, `16`-byte CSPRNG (`OsRng`) salt, `32`-byte master key. Bounded on import/open to `1..=524288 KiB`, `1..=20` iterations, `1..=16` lanes. |
| **AEAD** | `XChaCha20-Poly1305` (`24`-byte CSPRNG nonce, `16`-byte Poly1305 tag). |
| **Envelope Wire Layout** | `[0x01 (1B version)][24B nonce][ciphertext || 16B Poly1305 tag]` — minimum valid length is `41` bytes (`MIN_PAYLOAD_LENGTH`). |
| **Verifier Token** | Constant ASCII byte string `PASSVISOR_VAULT_VERIFIER_TOKEN_V1` encrypted with the active 32-byte master key, verified using constant-time comparison (`subtle::ConstantTimeEq`). |

---

## 2. Local SQLite Database (`vault.db` — `SCHEMA_VERSION = 2`)

SQLite operates with `PRAGMA foreign_keys = ON`, `PRAGMA journal_mode = WAL`, and `PRAGMA synchronous = FULL`.

| Table | Purpose & Key Columns |
| :--- | :--- |
| `vault_meta` | Single-row (`id = 1`) vault header: `vault_id`, `salt` (16B), `verifier` (AEAD blob), `kdf_memory`, `kdf_iterations`, `kdf_parallelism`, `key_version` (monotonically incremented on Master Password rotation), `schema_version` (`2`), timestamps. |
| `entries` | Encrypted vault cards: `id`, `title`, `category`, `is_favorite`, `encrypted_data` (AEAD blob of JSON `VaultItemPayload`), `created_at`, `updated_at`, `deleted_at` (30-day Trash soft-delete), `purged_at` (sync tombstone), `revision`, `updated_by`, `sync_dirty`. |
| `categories` | User-defined labels: `id`, `name`, `created_at`, `updated_at`, `deleted_at`, `revision`, `updated_by`, `sync_dirty`. |
| `attachments` | Encrypted file attachments (`<= 5 MiB` plaintext): `id`, `entry_id`, `filename`, `mime_type`, `size_bytes`, `encrypted_blob` (AEAD with AAD `passvisor-att|v1|<id>|<entry_id>|<filename>`), timestamps, `deleted_at`, `revision`, `sync_dirty`. |
| `key_slots` | Wrapped 32-byte master key slots (`biometric`, `recovery`, `fido2_hmac_secret`): `id`, `slot_type`, `wrapped_key`, `metadata` (JSON), `key_version` (automatically invalidated when `vault_meta.key_version` advances). |
| `sync_state` | Single-row (`id = 1`) BYOS cloud sync configuration (`encrypted_config` AEAD blob) and replication cursors (`last_checkpoint_id`, `last_checkpoint_seq`, `applied_deltas_json`, `last_synced_at`, `last_error`). |
| `app_settings` | Non-secret local preferences (`auto_lock_timeout`, `device_id`, `minimize_to_tray`, etc.). |

### `VaultItemPayload` (Encrypted JSON inside `entries.encrypted_data`)
- Contains `fields: Vec<CustomField>` (`text`, `concealed`, `url`, `totp`, `date`), `notes`, `password_history` (max 10 items), `password_updated_at`, `android_packages`, `categories` (many-to-many label IDs), `template`, and `passkeys: Vec<PasskeyCredential>` (ES256 PKCS#8 private keys stored strictly inside the encrypted payload and never returned to the WebView).
- All fields added after `v0.1.0` carry `#[serde(default)]` to preserve strict forward/backward deserialization compatibility.

---

## 3. Encrypted Backup Format (`.pvbackup` & `passvisor-encrypted-json`)

Serialized as UTF-8 JSON (`BackupEnvelope`):
- `format`: `"passvisor-backup"` (or `"passvisor-encrypted-json"`)
- `version`: `1`
- `kdf_memory_kib`, `kdf_iterations`, `kdf_parallelism`, `salt` (`[u8; 16]`)
- `ciphertext`: Version `0x01` `XChaCha20-Poly1305` envelope encrypting JSON `BackupPayload` (`format`, `version`, `exported_at`, `categories`, `entries`, `#[serde(default)] attachments`).
- Bounded on read to `64 MiB` (`MAX_BACKUP_IMPORT_BYTES`), `50,000` entries, and `256` fields per entry.

---

## 4. BYOS Cloud Sync Wire Format (`manifest.json`, `.pvsync`, `.pvdelta`)

1. **`manifest.json` (`RemoteVaultManifest`):**
   - `format`: `"passvisor-sync"`, `version`: `1`
   - `vault_id` (strictly `[A-Za-z0-9_-]{1,64}`), `key_version`, `salt_b64`, `kdf_memory_kib`, `kdf_iterations`, `kdf_parallelism`, `verifier_b64`
   - `latest_checkpoint_id` (validated against path traversal), `latest_checkpoint_seq`, `updated_at`, `updated_by_device`
2. **Checkpoint (`.pvsync`) & Delta (`.pvdelta`) Blobs:**
   - Encrypted with `XChaCha20-Poly1305` using AAD binding:
     `passvisor-sync|v1|<blob_kind>|<vault_id>|<key_version>`
   - Conflict resolution (`sync/merge.rs`): deterministic LWW / CRDT merge with purge-tombstone dominance and automatic password-history preservation on concurrent edits.

---

## 5. Future Format Evolution Policy (`v1.x` → `v2.0`)
- Additive fields in JSON payloads MUST use `#[serde(default)]`.
- Any future AEAD AAD expansion for `entries.encrypted_data` or `BackupEnvelope` (tracked as `CRYPTO-06` in `AUDIT_LOG.md`) MUST bump the envelope byte to `0x02` while retaining full read support for `0x01`.
