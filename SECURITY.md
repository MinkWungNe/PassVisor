# Security Policy

## Supported Versions

PassVisor follows semantic versioning during active MVP and `0.x` development. Security patches are backported only to the latest supported minor branch.

| Version | Supported | Notes |
| :--- | :--- | :--- |
| `0.9.x` | :white_check_mark: Yes | Active `v0.9.0` Release Candidate and `v0.9.1`–`v0.9.9` security/bugfix patches |
| `0.8.x` | :x: No | Superseded by `v0.9.0` |
| `0.7.x` | :x: No | Superseded by `v0.8.0` |
| `0.6.x` | :x: No | Superseded by `v0.7.0` |
| `0.5.x` | :x: No | Superseded by `v0.6.0` |
| `0.4.x` | :x: No | Superseded by `v0.5.0` |
| `0.3.x` | :x: No | Superseded by `v0.4.0` |
| `0.2.x` | :x: No | Superseded by `v0.3.0` |
| `0.1.x` | :x: No | Superseded by `v0.2.0` / `v0.3.0` |
| `< 0.1.0` | :x: No | Pre-release / legacy development snapshots |

---

## Reporting a Vulnerability

**Please do not open a public GitHub Issue, Discussion, or Pull Request for security vulnerabilities.**

Because PassVisor handles sensitive user credentials, please report suspected vulnerabilities privately through **GitHub Private Security Advisories**:

- Submit a private report: <https://github.com/PassVisor/PassVisor/security/advisories/new>

### What to Include
- Clear description of the vulnerability and affected component (Rust crypto/db/commands, Tauri IPC/CSP, React frontend, or Android native shell).
- Exact PassVisor version (`v0.9.0`, etc.) and platform (Windows x64 / Android version & device).
- Step-by-step reproduction steps or a minimal proof-of-concept (**never attach real master passwords or personal `vault.db` files**).
- Potential security impact and any suggested remediation.

### Response Targets
- **Initial acknowledgment:** within **72 hours**.
- **Triage & fix plan:** shared in the private advisory thread once reproduced.
- **Coordinated disclosure:** we ask for reasonable time to ship a patched release (`v0.9.x`) before public details are published.

---

## Security Scope

### In Scope
- Cryptographic design and implementation (`Argon2id` KDF, `XChaCha20-Poly1305` AEAD envelopes, ECDSA P-256 / RFC 8949 CBOR Passkey engine, AAD-bound encrypted attachments, CSPRNG nonces/salts, atomic `rotate_master_key` re-encryption, re-authenticated exports, and `.pvbackup` bounded-KDF validation).
- Hardware biometric, security key & recovery key wrapping (`key_slots`, Windows Hello + TPM CNG / DPAPI, Windows FIDO2 `webauthn.dll` `hmac-secret`, Android `BiometricPrompt` + `AndroidKeyStore`, one-time 256-bit Recovery Key with AAD binding, Portable Mode disablement, and automatic key-slot revocation on rotation/enrollment change).
- Vault health & opt-in leak checks (per-scan ephemeral HMAC reuse detection, Rust-only `k-Anonymity` SHA-1 prefix queries with `Add-Padding: true`, and zero WebView network relaxation).
- 2FA / TOTP handling (`RFC 6238` generation, `otpauth://` URI parsing, `FieldType::Totp` secret redaction in `Debug`, and exclusion from deep search).
- Memory hygiene (`zeroize` / `Zeroizing`, RAM key lifetime, single-flight KDF locking, auto-lock timeout enforcement, and `Zeroizing` import/backup buffers).
- Local persistence & storage isolation (`vault_meta`, `entries`, `key_slots`, `sync_state`, Trash purge scrubbing, SQLite handling, absence of unintended plaintext leakage, and True Portable storage resolution).
- Multi-device BYOS cloud sync (`sync/wire.rs` `XChaCha20-Poly1305` envelope AAD binding, OAuth 2.0 PKCE S256 desktop flow for Google Drive `appDataFolder` & OneDrive `App Folder`, pure-Rust AWS SigV4 S3-Compatible provider, WebDAV/Synced Folder providers, explicit `SYNC_REMOTE_EMPTY` / `SYNC_VAULT_MISMATCH` account-switch guards, and `JoinSyncModal` zero-retention Master Password verification).
- WebView / IPC boundary (`tauri.conf.json` CSP, Tauri command authorization while locked, external URL opener validation, file transfer permissions, and clipboard auto-clear).
- Desktop Browser Extension & Native Messaging (`--native-host` 4-byte LE framing, Windows Named Pipe transport, explicit HKCU host registration respecting Portable Mode, `eTLD+1` anti-phishing & HTTP anti-downgrade reuse for auto-matches, and manual search separation).
- Android platform hardening (`FLAG_SECURE`, `android:allowBackup="false"`, CameraX/MLKit `QrScannerActivity`, `AutofillService` `eTLD+1` anti-phishing & HTTP anti-downgrade matching, `AutofillAuthActivity` zeroization, keystore & release configuration).

### Out of Scope
- Compromised host OS, rooted Android devices, malicious accessibility services/keyloggers with root/OS privileges, or physical cold-boot attacks.
- Weak or reused user Master Passwords chosen despite entropy guidance.
- Social engineering or third-party WebView/OS bugs with no PassVisor-specific bypass.

---

## Verifying Official Releases

Always download binaries only from [GitHub Releases](https://github.com/PassVisor/PassVisor/releases) and verify checksums before running or installing:

```powershell
# Windows: compare SHA-256 of installer/portable artifacts against release notes
Get-FileHash .\passvisor.exe -Algorithm SHA256
Get-FileHash .\PassVisor-v0.9.4-x64-portable.zip -Algorithm SHA256
```

```bash
# Android: verify APK signing certificate fingerprint before installing
apksigner verify --print-certs PassVisor-v0.9.4-android-release.apk
```

Official PassVisor Android signing certificate **SHA-256**:

```text
de44e7acef5d26048749e8c506ebc0a8b7efe63331444ccfb9cbced931a327d2
```
