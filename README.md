<div align="center">

<img src="assets/brand/PassVisor_Logo-Detail-Default.svg" alt="PassVisor Logo" width="96" />

# PassVisor

**Keep Every Key Safe — Zero-Knowledge, Local-First Password Manager built with Tauri v2, Rust, and React 19**

[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?logo=tauri&logoColor=white)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021_Edition-000000?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=000)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Android](https://img.shields.io/badge/Android-API_26%2B-3DDC84?logo=android&logoColor=000)](https://developer.android.com/)
[![Release](https://img.shields.io/badge/Release-v0.9.3-2ea44f)](https://github.com/PassVisor/PassVisor/releases/tag/v0.9.3)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)

[Overview](#overview--key-features) · [Architecture](#system-architecture) · [Security](#security-architecture) · [Tech Stack](#tech-stack) · [Structure](#project-structure) · [Docs](#documentation) · [Getting Started](#getting-started) · [Testing & Builds](#testing--production-builds) · [Contributing](#contributing--community)

</div>

---

## Overview & Key Features

**PassVisor** is a lightweight, offline-first password manager for **Windows** and **Android 8.0+ (API 26+)**. Sensitive credential payloads never leave your device and are encrypted locally in Rust before hitting SQLite storage.

- **Zero-Knowledge Cryptography:** Derives a 256-bit master key via **Argon2id (RFC 9106)** (`64 MiB`, `3` iterations, `2` lanes) and encrypts each entry payload independently with **XChaCha20-Poly1305** (`0x01` versioned envelopes + random 192-bit CSPRNG nonces).
- **Strict Memory Hygiene & Atomic Key Rotation:** Master keys and decrypted buffers are wrapped in `zeroize::Zeroizing` / `ZeroizeOnDrop`, backed by single-flight KDF locking (`KdfFlightGuard`), configurable auto-lock timeouts (`1 / 5 / 15 / 30 min`), a 15-second background RAM sweeper, 30-second auto-clearing clipboard, and atomic master password rotation (`rotate_master_key`).
- **Multi-Device BYOS Cloud Sync:** Synchronize vaults across Windows and Android via **Google Drive (`appDataFolder`)**, **OneDrive (`App Folder`, OAuth 2.0 PKCE S256)**, **S3-Compatible** storage (Cloudflare R2, MinIO, AWS S3, Backblaze B2 with pure-Rust AWS SigV4), **Synced Folders** (Dropbox/iCloud/Syncthing/NAS), or self-hosted **WebDAV** using encrypted `XChaCha20-Poly1305` delta + checkpoint envelopes (`sync/wire.rs`), conflict-safe LWW/CRDT merges (`sync/merge.rs`), zero-knowledge setup joining (`JoinSyncModal`), explicit empty-remote/account-switch prompts (`SYNC_REMOTE_EMPTY` / `SYNC_VAULT_MISMATCH`), and password-verified **Delete Local Vault**.
- **Passkeys E2E & Physical Security Key Unlock (FIDO2):** Store and sign **WebAuthn Passkeys** (ES256 / ECDSA P-256 + RFC 8949 CBOR in Rust; private keys never touch WebView) via the **Chromium & Firefox MV3** browser extension (`passkey_bridge.js`) and **Android 14+ Credential Manager** (`PassVisorCredentialProviderService`), plus multi-slot **Physical Security Key** vault unlock on Windows (`webauthn.dll` `hmac-secret` KEK wrapping).
- **2FA Authenticator Hub & Native QR Scanner:** Built-in **RFC 6238** TOTP generator (`SHA-1`, `SHA-256`, `SHA-512`) and `otpauth://totp/` parser styled after Google Authenticator (`<Service>: <Account>` single-line cards, Desktop 3-column grid with `SpotlightBorder`, 2-option GPU-animated `TotpFabSpeedDial`, and native Android CameraX + MLKit `QrScannerActivity` alongside lazy-loaded `jsQR` webcam/image upload on desktop).
- **Hardware Biometric Unlock (`Windows Hello` & `Android BiometricPrompt`):** Unlocks your vault in native RAM via **Windows Hello** (TPM 2.0 CNG RSA-OAEP / DPAPI fallback) and **Android `BiometricPrompt` + `AndroidKeyStore`** (AES-256-GCM Class 3), storing only wrapped keys in SQLite `key_slots`, blocking activation in True Portable Mode, and auto-revoking slots on master password rotation or enrollment changes.
- **Android Native `AutofillService` (API 26+):** Auto-fills and saves credentials (`onSaveRequest`) in Chrome and Android apps (`android_packages`) with strict **eTLD+1** anti-phishing & HTTP anti-downgrade domain matching, **Inline Autofill Suggestions** (API 30+), hardware Biometric / Master Password verification (`AutofillAuthActivity` with `FLAG_SECURE`), manual fallback search, and sensitive TOTP clipboard copy.
- **Vault Security Health & Opt-In Leak Check:** Offline Rust streaming audit flagging weak passwords, reused passwords (via per-scan CSPRNG HMAC-SHA256), stale logins (`>= 180` days), missing 2FA, and **expired / expiring-soon dates (`<= 30` days)** across `FieldType::Date` and payment cards, paired with a strict user-triggered Rust `k-Anonymity` HaveIBeenPwned range check (`Add-Padding: true`) keeping the WebView CSP 100% offline.
- **Categories, Colored Labels, 7 Card Templates & Encrypted Attachments:** Clean 2-tier vault organization separating 1-to-1 system **Categories / Templates** (`Login`, `Card`, `Note`, `Identity`, `Wi-Fi`, `SSH / API`, `Bank Account`) from many-to-many user **Labels** (10-color palette + outline/filled icons, single-row `LabelBar` with `+<N>` popover & checklist modal), sorting, card duplication, bulk move/delete/restore, and **AAD-bound Encrypted Attachments** (`<= 5 MiB`/file, synced via `.pvbackup` & BYOS Sync).
- **30-Day Trash, Password History, Recovery Key & Full Migration:** Soft-delete Trash with automatic 30-day expiry purge (`auto_purge_expired_trash`), automatic 10-item password history per card, one-time 256-bit offline **Recovery Key** (`key_slots` + AAD-bound wrapping), re-authenticated exports (`.pvbackup`, Encrypted JSON, Plaintext CSV with red warning), and importers for Bitwarden, Chrome, Edge, Firefox, 1Password (CSV & `.1pux`), KeePass 2.x XML, Google Passwords CSV, and Apple Passwords CSV.
- **Custom Windows System Tray & Browser Extension (Chromium + Firefox MV3):** Optional minimize-to-tray background mode featuring a custom frameless React tray popup (live Light/Dark & EN/VI sync, `SpotlightBorder` actions for Open/Lock/Quit), plus a **PassVisor** MV3 extension (`browser-extension/`) connecting strictly over Native Messaging + Windows Named Pipe / Unix domain socket (`--native-host`, zero open HTTP ports) with `eTLD+1` matching, `Ctrl+Shift+L` quick fill, WebAuthn Passkey bridge, in-popup Generator & Vault Search, and RAM-only Save/Update prompts.
- **Streaming Deep Search & Adaptive UX:** Pre-filters by category/title before single-row decryption inside `spawn_blocking`, zeroizes each payload per iteration, excludes `concealed` and `totp` fields from deep search, and adapts across full-canvas Desktop views (`True Portable` / NSIS / MSI) and 2-tier Android mobile shells (`VaultFabSpeedDial`, `TotpFabSpeedDial`, `AndroidAppPickerModal`) with EN/VI localization and Light/Dark/System themes.

---

## System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend Adaptive UI (React 19 + TypeScript + Tailwind CSS v4)"]
        direction LR
        SHELLS["DesktopShell / MobileShell (Setup, Lock, Vault, Generator, Settings)"]
        HOOKS["State & Interaction Hooks (useVault, useEntries, useSync, useSecureClipboard, usePointerSortable, useFormError)"]
        API["tauriApi.ts (Tauri IPC Bridge · Dev-Only mockApi Dynamic Import)"]
        SHELLS --> HOOKS --> API
    end

    subgraph IPC["Rust Tauri v2 IPC & Session Guard (src-tauri/src/commands/)"]
        direction LR
        CMD_VAULT["vault.rs (init, unlock, lock, rotate key, auto-lock)"]
        CMD_ENTRIES["entries.rs (CRUD, trash, restore, purge, deep search)"]
        CMD_CATS["categories.rs (list, create, delete custom categories)"]
        CMD_BACKUP["backup.rs (.pvbackup & Bitwarden/Chrome/Edge import)"]
        CMD_TOTP["totp.rs (URI parse, RFC 6238 codes, link to entry)"]
        CMD_HEALTH["health.rs (offline health audit & opt-in k-Anonymity check)"]
        CMD_BIO["biometric.rs (Windows Hello & Android BiometricPrompt unlock)"]
        CMD_AF["autofill.rs (Android AutofillService system settings)"]
        CMD_SYNC["sync.rs (OAuth, BYOS config, push/pull & join)"]
        STATE["AppState (Arc&lt;Mutex&lt;Connection&gt;&gt; · VaultSession · StorageMode · KdfFlightGuard)"]
        CMD_VAULT --> STATE
        CMD_ENTRIES --> STATE
        CMD_CATS --> STATE
        CMD_BACKUP --> STATE
        CMD_TOTP --> STATE
        CMD_HEALTH --> STATE
        CMD_BIO --> STATE
        CMD_AF --> STATE
        CMD_SYNC --> STATE
    end

    subgraph CORE["Rust Security & Persistence Core (src-tauri/src/)"]
        direction LR
        CRYPTO["crypto/ (Argon2id, XChaCha20-Poly1305, totp.rs, health.rs, Zeroizing)"]
        BIO_AF["biometric/ & autofill/ (WinRT/TPM/DPAPI, JNI, eTLD+1 matching)"]
        SYNC_ENG["sync/ (wire AEAD, CRDT merge, Google Drive / Local / WebDAV, OAuth PKCE)"]
        DB["db/ (vault, entries, categories, settings, key_slots, health, backup, sync, schema v2)"]
        STORAGE["storage.rs (Portable vs Installed resolver)"]
        SQLITE[("SQLite vault.db (Encrypted BLOB Payloads + key_slots + sync_state + WAL)")]
        CRYPTO --> DB --> SQLITE
        BIO_AF --> DB
        SYNC_ENG --> DB
        STORAGE --> DB
    end

    API -->|"Tauri invoke()"| IPC
    STATE --> CRYPTO
    STATE --> DB
```

---

## Security Architecture

| Layer | Mechanism | Guarantee |
| :--- | :--- | :--- |
| **Key Derivation** | Argon2id (`64 MiB`, `t=3`, `p=2`) + 16B CSPRNG salt | GPU/ASIC brute-force resistance + single-flight `KdfFlightGuard` prevents concurrent OOM triggers |
| **Encryption & Backups** | XChaCha20-Poly1305 (`[0x01][24B Nonce][Ciphertext+Tag]`) | Authenticated encryption with tamper detection (`MIN_PAYLOAD_LENGTH = 41`), bounded-KDF `.pvbackup` envelopes, and atomic `rotate_master_key` re-encryption |
| **Memory Lifecycle** | `Zeroizing<[u8; 32]>`, `ZeroizeOnDrop`, 15s reaper thread | Automatic zero-wipe on lock, idle timeout, and after each streamed search, import, or TOTP evaluation |
| **2FA & Deep Search** | `FieldType::Totp` redacted in `Debug` & excluded from search | TOTP secrets and `concealed` fields never surface in debug logs or deep search results |
| **Hardware Biometrics** | Windows Hello + TPM/DPAPI; Android `BiometricPrompt` + `AndroidKeyStore` | Stores only wrapped 32B keys in `key_slots`; never stores Master Password; disabled in Portable Mode; auto-revoked on key rotation |
| **Health & Leak Audit** | Local entropy, per-scan HMAC-SHA256 reuse, Rust TLS `k-Anonymity` | Passwords never leave RAM during offline scans; optional HIBP check sends only 5 SHA-1 hex prefix chars with `Add-Padding: true` |
| **Android Autofill** | `PassVisorAutofillService` + JNI (`eTLD+1` + `android_packages`) | Enforces anti-phishing `eTLD+1` & HTTP anti-downgrade rules, `FLAG_SECURE` prompt, and sensitive TOTP clipboard copy |
| **Multi-Device BYOS Sync** | `XChaCha20-Poly1305` wire envelopes + OAuth 2.0 PKCE S256 / Play Services | Per-envelope AAD binding, Google Drive `appDataFolder` isolation (zero personal-file access), conflict-safe LWW/CRDT merge, and zero-retention Master Password remote join |
| **WebView & Clipboard** | Strict CSP (`object-src 'none'`, `frame-ancestors 'none'`) | Safe `http`/`https` URL opening only; 30s sensitive clipboard wipe with focus-resume fallback |
| **Storage Isolation** | `portable.flag` / `data/` desktop storage resolver | True Portable isolation (`<exe_dir>/data/vault.db` + `WEBVIEW2_USER_DATA_FOLDER`) with startup write probing |
| **Android Hardening** | `minSdk = 26`, `allowBackup="false"`, `FLAG_SECURE` | Blocks ADB cloud/device backup and prevents OS screenshots/recents thumbnail leaks |
| **Release Hygiene** | Dynamic dev-only `mockApi` + verified APK signing | Zero demo credentials in production `dist/` bundles (`mockApi_in_dist=0`) |

Official Android release APK signing certificate (**SHA-256**):

```text
de44e7acef5d26048749e8c506ebc0a8b7efe63331444ccfb9cbced931a327d2
```

For vulnerability reporting instructions and release verification steps, see [SECURITY.md](SECURITY.md).

---

## Tech Stack

| Layer | Technologies & Libraries | Responsibility |
| :--- | :--- | :--- |
| **Runtime & Shell** | Tauri v2 (`opener`, `dialog`, `fs`), Native OS WebView | Cross-platform desktop & mobile host, file transfer (`content://` + desktop), strict CSP |
| **Core Backend** | Rust (2021 Edition), Tokio/Tauri async runtime, `csv`, `ureq` (TLS), `windows` (`0.62`), `jni` | Memory-safe IPC, background auto-lock sweeper, `spawn_blocking` offload, BYOS cloud sync engine, Windows Hello/TPM/DPAPI, Android JNI bridge, HIBP TLS range client |
| **Cryptography** | `argon2` (RFC 9106), `chacha20poly1305`, `hmac`, `sha1`, `sha2`, `rand`, `zeroize` | Master key derivation, AEAD encryption & wire envelopes, RFC 6238 TOTP (`SHA-1/256/512`), ephemeral HMAC reuse hashing, CSPRNG salts/nonces, RAM wiping |
| **Local Database** | SQLite (`rusqlite` bundled, WAL mode, Schema `v2`) | Encrypted entry BLOB storage, `key_slots`, 30-day Trash tombstones, `sync_state`, categories, atomic backup & key rotation |
| **Android Native** | Kotlin, `androidx.biometric:biometric`, `AndroidKeyStore`, CameraX + MLKit, Google Play Services Auth, `AutofillService` (API 26+) | Class 3 BiometricPrompt key wrapping, native `QrScannerActivity`, `GoogleDriveAuthManager`, `PassVisorAutofillService`, `AutofillAuthActivity` (`FLAG_SECURE`), AssistStructure parser |
| **Frontend UI** | React 19, TypeScript 6, Tailwind CSS v4, Lucide Icons, `jsqr`, Vite 8 | Full-canvas Desktop workspace, 2-tier Mobile shell, Google Auth-style 2FA Hub, Security Audit, Cloud Sync modals, Biometric & Autofill settings, EN/VI i18n, SVG spotlight |
| **Testing** | Cargo Test (`171` unit tests), Vitest + Testing Library + Happy DOM (`159` tests across `48` files) | Crypto/TOTP/Recovery vectors, golden format compat & 1,000-entry benchmark, BYOS delta/checkpoint/merge sync, AAD attachments, `.pvbackup` & KeePass/1PUX/CSV importers, Trash/history/bulk/duplicate, health/date expiry/k-Anonymity, biometric slots, `eTLD+1`/autofill save & Native Messaging matching, virtualized list, updater, hooks & UI components |

---

## Project Structure

```text
PassVisor/
├── .github/                         # Issue YAML forms, PR template, security advisory redirect
├── .env.example                     # Optional compile-time OAuth Client ID template (Google Drive & OneDrive)
├── assets/brand/                    # 6-variant PassVisor logos (Detail + Minimal SVG/PNG)
├── browser-extension/               # Chromium & Firefox MV3 extension + Passkey bridge (see browser-extension/README.md)
├── docs/                            # Public user & self-builder guides (Advanced Sync, OAuth Build Setup)
├── public/                          # Web favicon
├── scripts/
│   ├── build.ps1                    # Automated interactive/CLI release builder (NSIS, MSI, Portable, APK)
│   └── package-portable.ps1         # Packages clean Windows True Portable folder & optional ZIP
├── SECURITY.md                      # Supported versions, private disclosure policy, APK verification
├── CONTRIBUTING.md                  # Dev setup, coding rules, Commit Message Convention
├── CODE_OF_CONDUCT.md               # Contributor Covenant v2.1
│
├── src-ui/                          # React 19 + TypeScript Frontend
│   ├── App.tsx                      # Root lifecycle coordinator & modal state
│   ├── App.css                      # Theme tokens, spotlight CSS, custom scrollbars
│   ├── components/
│   │   ├── auth/                    # SetupScreen, LockScreen (+ biometric quick unlock), JoinSyncModal
│   │   ├── common/                  # Button, FormErrorSlot, GoogleDriveIcon, Input, Modal, SearchBar, SpotlightBorder, TitleBar, Toast, Tooltip, RubberBandGlowBars
│   │   ├── dashboard/               # Sidebar, EntryList, EntryDetail, EntryForm, AuthenticatorView, TotpForm, SecurityAuditView, SyncSettingsModal, AndroidAppPickerModal, SettingsView
│   │   ├── generator/               # PasswordGeneratorContent & Modal
│   │   ├── layout/                  # DesktopShell, MobileShell
│   │   └── mobile/                  # MobileAppBar, BottomNav, CategoryFilterChips, VaultFabSpeedDial, TotpFabSpeedDial, MobileGeneratorView
│   ├── hooks/                       # useVault, useEntries, useSync, useFormError, useAnimatedPresence, useSecureClipboard, usePointerSortable, useSpotlight, ...
│   ├── i18n/                        # English (en.ts) & Vietnamese (vi.ts) dictionaries
│   ├── services/                    # tauriApi.ts, fileTransfer.ts, mockApi.ts (dev-only), passwordGen.ts, categoryValidation.ts
│   └── utils/                       # error.ts, platform.ts
│
└── src-tauri/                       # Rust Core & Native Shells
    ├── capabilities/                # Tauri v2 window & mobile-only permissions
    ├── build.rs                     # Loads optional compile-time .env Google Drive OAuth vars
    ├── tauri.conf.json              # App metadata (reads ../package.json version), window settings & strict CSP
    ├── gen/android/                 # Selectively tracked Android Gradle, Manifest, ProGuard, Biometric, AutofillService, Play Services Auth & CameraX QR Kotlin/XML sources
    └── src/
        ├── lib.rs                   # App builder, storage init, WAL SQLite setup, 15s session reaper, IPC registration
        ├── storage.rs               # Deterministic Desktop Portable vs Installed path & WebView2 resolver
        ├── biometric/               # mod.rs, windows.rs (Hello/TPM/DPAPI), android.rs (JNI bridge)
        ├── autofill/                # mod.rs (eTLD+1 & android_packages matcher), jni_bridge.rs
        ├── sync/                    # engine, wire, encoding, merge, oauth, providers (gdrive, local_folder, webdav)
        ├── crypto/                  # kdf.rs, cipher.rs, totp.rs, health.rs (entropy, ephemeral HMAC, SHA-1 range)
        ├── db/                      # vault, entries, categories, settings, key_slots, health, backup, sync, schema (v2), mod.rs tests
        ├── commands/                # vault, entries, categories, biometric, autofill, health, backup, totp, sync, state, error, mod.rs tests
        └── models/                  # VaultEntry, VaultEntryHeader, CustomField, PasswordHistoryItem (ZeroizeOnDrop)
```

---

## Documentation

| Document | Audience | What it covers |
| :--- | :--- | :--- |
| [docs/FORMAT_SPEC.md](docs/FORMAT_SPEC.md) | Developers & security reviewers | Frozen `v1.x` binary & JSON format specification for SQLite `Schema v2`, `XChaCha20-Poly1305` envelopes, `.pvbackup`, `.pvsync`/`.pvdelta`, `key_slots`, and Passkeys E2E |
| [docs/PASSKEYS_AND_SECURITY_KEYS.md](docs/PASSKEYS_AND_SECURITY_KEYS.md) | All users | Using E2E encrypted **Passkeys** (Browser Extension & Android 14+) and unlocking your vault with **Physical Security Keys** (YubiKey / FIDO2) |
| [docs/ADVANCED_SYNC_GUIDE.md](docs/ADVANCED_SYNC_GUIDE.md) | Self-hosters & power users | Step-by-step setup and troubleshooting for **S3-Compatible** (Cloudflare R2, MinIO, AWS S3, Backblaze B2), **WebDAV** (Nextcloud, Synology NAS), and **Synced Folder** (Syncthing, Dropbox, NAS) |
| [docs/OAUTH_BUILD_SETUP.md](docs/OAUTH_BUILD_SETUP.md) | Developers & self-builders | How to create **Google Drive** and **OneDrive** OAuth 2.0 Client IDs and populate `.env` when compiling PassVisor from source |
| [docs/PRIVACY_POLICY.md](docs/PRIVACY_POLICY.md) | All users & store reviewers | Zero-Knowledge privacy guarantees, device permission disclosures, opt-in network endpoints, Google API Limited Use statement, and data deletion instructions |
| [browser-extension/README.md](browser-extension/README.md) | Desktop users | Installing and pairing the **Chromium & Firefox MV3** browser extension (autofill, password generator, and WebAuthn Passkey bridge) |
| [SECURITY.md](SECURITY.md) | Security researchers & users | Supported versions, cryptographic guarantees, official APK SHA-256 verification, and private vulnerability disclosure |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Contributors | Local dev setup, coding standards, required test checks, and commit message conventions |

---

## Getting Started

### Prerequisites

1. **Node.js** (v18 or newer) & **npm**
2. **Rust & Cargo** (v1.75 or newer)
3. **C++ Build Tools** (Visual Studio C++ Build Tools & WebView2 on Windows)
4. *(Optional for Android)* **Android SDK & NDK** (API 26+)

### Installation & Development

```bash
# Clone the repository
git clone https://github.com/PassVisor/PassVisor.git
cd PassVisor

# Install frontend dependencies
npm install

# (Optional) Copy .env.example to .env and fill Google Drive OAuth credentials if building Google Drive sync from source

# Option A: Fast browser UI preview (uses dev-only mock storage, no Rust required)
npm run dev

# Option B: Full desktop app in development mode (requires Rust toolchain)
npm run tauri dev
```

### Browser Extension Setup (Desktop & Portable)

PassVisor includes a Manifest V3 browser extension in [`browser-extension/`](browser-extension/README.md) for **Chrome, Edge, Brave, and Firefox** communicating strictly over Native Messaging + Windows Named Pipe (zero open HTTP ports).

- **Quick Setup:** Load [`browser-extension/`](browser-extension/README.md) into your browser, copy the 32-character Extension ID from the popup, then open **PassVisor Desktop → Settings → Browser Extension** and click **Connect**.
- **True Portable Mode:** Portable builds never touch Windows Registry automatically — click **Connect** when using it on a machine (and re-click **Connect** if the Portable folder path changes, or **Disconnect** before leaving a shared PC). See the full step-by-step guide in [browser-extension/README.md](browser-extension/README.md).

---

## Testing & Production Builds

Run the full verification suite before opening a PR or cutting a release:

```bash
# 1. Type-check frontend
npx tsc --noEmit

# 2. Run Vitest frontend test suite (159 tests across 48 files)
npm test

# 3. Run Rust backend crypto, db, sync, health, biometric, hardware_key, autofill, native_host, updater & format compat tests (171 tests)
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Build frontend bundle and verify mockApi is excluded from dist/
npm run build
```

### Release Packaging

```powershell
# Interactive CLI release menu (choose any combination of NSIS, MSI, Portable, APK)
npm run build:release

# Automated full 5-artifact build into .builds/ (NSIS .exe + MSI + Portable folder & .zip + Android APK)
powershell -ExecutionPolicy Bypass -File scripts/build.ps1 -Targets all

# Build specific targets only (e.g. Windows Setup + Portable, or Android APK / Play Store AAB)
powershell -ExecutionPolicy Bypass -File scripts/build.ps1 -Targets nsis,portable
powershell -ExecutionPolicy Bypass -File scripts/build.ps1 -Targets apk,aab
```

> **Optional Ed25519 Auto-Updater Signing:** Self-builders do not need signing keys to build PassVisor. To emit signed NSIS updater artifacts (`.sig` + `latest.json`), generate a keypair via `npx tauri signer generate`, set `PASSVISOR_UPDATER_PUBKEY` in `.env` (and `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`), and export `TAURI_SIGNING_PRIVATE_KEY` + `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` in your build shell before running `scripts/build.ps1`.

---

## Contributing & Community

Contributions, bug reports, and security reviews are welcome!

- **Contributing Guide:** Please read [CONTRIBUTING.md](CONTRIBUTING.md) for dev workflow, required checks, UI/security rules, and our Conventional Commits + bullet style.
- **Code of Conduct:** Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Security Disclosures:** Report vulnerabilities privately following [SECURITY.md](SECURITY.md) — never via public GitHub issues.

---

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for details.
