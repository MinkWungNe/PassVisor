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
[![Release](https://img.shields.io/badge/Release-v0.1.0-2ea44f)](https://github.com/MinkWungNe/PassVisor/releases/tag/v0.1.0)
[![License: GPL-3.0](https://img.shields.io/badge/License-GPL--3.0-blue.svg)](LICENSE)

[Overview](#overview--key-features) · [Architecture](#system-architecture) · [Security](#security-architecture) · [Tech Stack](#tech-stack) · [Structure](#project-structure) · [Getting Started](#getting-started) · [Testing & Builds](#testing--production-builds) · [Contributing](#contributing--community)

</div>

---

## Overview & Key Features

**PassVisor** is a lightweight, offline-first password manager for **Windows** and **Android 8.0+ (API 26+)**. Sensitive credential payloads never leave your device and are encrypted locally in Rust before hitting SQLite storage.

- **Zero-Knowledge Cryptography:** Derives a 256-bit master key via **Argon2id (RFC 9106)** (`64 MiB`, `3` iterations, `2` lanes) and encrypts each entry payload independently with **XChaCha20-Poly1305** (`0x01` versioned envelopes + random 192-bit CSPRNG nonces).
- **Strict Memory Hygiene:** Master keys and decrypted buffers are wrapped in `zeroize::Zeroizing` / `ZeroizeOnDrop`, backed by single-flight KDF locking (`KdfFlightGuard`), configurable auto-lock timeouts (`1 / 5 / 15 / 30 min`), a 15-second background RAM sweeper, and 30-second auto-clearing clipboard.
- **Streaming Deep Search Without Plaintext Dumps:** Filters by category and title before decrypting, streams candidate rows one by one inside `spawn_blocking`, immediately drops/zeroizes each payload per row, and excludes `concealed` password fields from search indexing.
- **Dynamic Cards & Custom Categories:** Built-in templates (`login`, `card`, `note`), custom user categories with character allowlist validation and atomic entry reassignment on deletion, 60fps pointer drag-and-drop field reordering, and an integrated CSPRNG password generator with entropy estimation.
- **Cross-Platform Adaptive UX:** Desktop 3-column layout (resizable spotlight splitters, cursor border glow, custom WCAG 1.4.13 singleton tooltips) paired with an Android mobile shell (edge-to-edge `--safe-top`, portrait lock, `adjustResize` keyboard reveal, hardware Back LIFO stack, EN/VI localization, Light/Dark/System themes).

---

## System Architecture

```mermaid
flowchart TB
    subgraph UI["Frontend Adaptive UI (React 19 + TypeScript + Tailwind CSS v4)"]
        direction LR
        SHELLS["DesktopShell / MobileShell (Setup, Lock, Vault, Generator, Settings)"]
        HOOKS["State & Interaction Hooks (useVault, useEntries, useSecureClipboard, useRubberBand, usePointerSortable)"]
        API["tauriApi.ts (Tauri IPC Bridge · Dev-Only mockApi Dynamic Import)"]
        SHELLS --> HOOKS --> API
    end

    subgraph IPC["Rust Tauri v2 IPC & Session Guard (src-tauri/src/commands/)"]
        direction LR
        CMD_VAULT["vault.rs (init, unlock, lock, auto-lock timeout)"]
        CMD_ENTRIES["entries.rs (CRUD, favorite, streaming spawn_blocking search)"]
        CMD_CATS["categories.rs (list, create, delete custom categories)"]
        STATE["AppState (Arc&lt;Mutex&lt;Connection&gt;&gt; · VaultSession · KdfFlightGuard)"]
        CMD_VAULT --> STATE
        CMD_ENTRIES --> STATE
        CMD_CATS --> STATE
    end

    subgraph CORE["Rust Security & Persistence Core (src-tauri/src/)"]
        direction LR
        CRYPTO["crypto/ (Argon2id KDF + XChaCha20-Poly1305 AEAD + Zeroizing)"]
        DB["db/ (vault, entries, categories, settings, WAL schema)"]
        SQLITE[("SQLite vault.db (Encrypted BLOB Payloads + WAL)")]
        CRYPTO --> DB --> SQLITE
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
| **Encryption** | XChaCha20-Poly1305 (`[0x01][24B Nonce][Ciphertext+Tag]`) | Authenticated encryption with tamper detection (`MIN_PAYLOAD_LENGTH = 41`) and versioned envelope |
| **Memory Lifecycle** | `Zeroizing<[u8; 32]>`, `ZeroizeOnDrop`, 15s reaper thread | Automatic zero-wipe on lock, idle timeout, and after each streamed search iteration |
| **WebView & Clipboard** | Strict CSP (`object-src 'none'`, `frame-ancestors 'none'`) | Safe `http`/`https` URL opening only; 30s sensitive clipboard wipe with focus-resume fallback |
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
| **Runtime & Shell** | Tauri v2, Native OS WebView (WebView2 / Android WebView) | Cross-platform desktop & mobile host, strict CSP, scoped capabilities |
| **Core Backend** | Rust (2021 Edition), Tokio/Tauri async runtime | Memory-safe IPC handlers, background auto-lock sweeper, `spawn_blocking` offload |
| **Cryptography** | `argon2` (RFC 9106), `chacha20poly1305`, `rand`, `zeroize` | Master key derivation, AEAD encryption, CSPRNG salts/nonces, RAM wiping |
| **Local Database** | SQLite (`rusqlite` bundled, WAL mode) | Encrypted entry BLOB storage, unencrypted sorted headers, settings, categories |
| **Frontend UI** | React 19, TypeScript 6, Tailwind CSS v4, Lucide Icons, Vite 8 | Desktop 3-pane workspace, Mobile adaptive shell, EN/VI i18n, custom tooltips & physics |
| **Testing** | Cargo Test (`42` unit tests), Vitest + Testing Library + Happy DOM (`41` tests) | Crypto roundtrip/tamper, streaming search, KDF guard, hooks & drag-drop verification |

---

## Project Structure

```text
PassVisor/
├── .github/                         # Issue YAML forms, PR template, security advisory redirect
├── assets/brand/                    # 6-variant PassVisor logos (Detail + Minimal SVG/PNG)
├── public/                          # Web favicon
├── SECURITY.md                      # Supported versions, private disclosure policy, APK verification
├── CONTRIBUTING.md                  # Dev setup, coding rules, Commit Message Convention
├── CODE_OF_CONDUCT.md               # Contributor Covenant v2.1
│
├── src/                             # React 19 + TypeScript Frontend
│   ├── App.tsx                      # Root lifecycle coordinator & modal state
│   ├── App.css                      # Theme tokens, spotlight CSS, custom scrollbars
│   ├── components/
│   │   ├── auth/                    # SetupScreen, LockScreen
│   │   ├── common/                  # Button, Input, Modal, Skeleton, TitleBar, Toast, Tooltip, RubberBandGlowBars
│   │   ├── dashboard/               # Sidebar, EntryList, EntryDetail, EntryForm, CreateCategoryModal, SettingsView
│   │   ├── generator/               # PasswordGeneratorContent & Modal
│   │   ├── layout/                  # DesktopShell, MobileShell
│   │   └── mobile/                  # MobileAppBar, BottomNav, CategoryFilterChips, FAB, MobileGeneratorView
│   ├── hooks/                       # useVault, useEntries, useSecureClipboard, usePointerSortable, useRubberBand, ...
│   ├── i18n/                        # English (en.ts) & Vietnamese (vi.ts) dictionaries
│   ├── services/                    # tauriApi.ts, mockApi.ts (dev-only), passwordGen.ts, categoryValidation.ts
│   └── utils/                       # error.ts
│
└── src-tauri/                       # Rust Core & Native Shells
    ├── capabilities/                # Tauri v2 window permissions
    ├── tauri.conf.json              # App metadata, window settings & strict CSP
    ├── gen/android/                 # Selectively tracked Android Gradle, Manifest, ProGuard & MainActivity.kt
    └── src/
        ├── lib.rs                   # App builder, WAL SQLite setup, 15s session reaper, IPC registration
        ├── crypto/                  # kdf.rs (Argon2id), cipher.rs (XChaCha20-Poly1305)
        ├── db/                      # vault.rs, entries.rs, categories.rs, settings.rs, schema.rs, mod.rs tests
        ├── commands/                # vault.rs, entries.rs, categories.rs, state.rs, error.rs, mod.rs tests
        └── models/                  # VaultEntry, VaultEntryHeader, CustomField (ZeroizeOnDrop)
```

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
git clone https://github.com/MinkWungNe/PassVisor.git
cd PassVisor

# Install frontend dependencies
npm install

# Option A: Fast browser UI preview (uses dev-only mock storage, no Rust required)
npm run dev

# Option B: Full desktop app in development mode (requires Rust toolchain)
npm run tauri dev
```

---

## Testing & Production Builds

Run the full verification suite before opening a PR or cutting a release:

```bash
# 1. Type-check frontend
npx tsc --noEmit

# 2. Run Vitest frontend test suite (41 tests)
npm test

# 3. Run Rust backend crypto, db & IPC command tests (42 tests)
cargo test --manifest-path src-tauri/Cargo.toml

# 4. Build frontend bundle and verify mockApi is excluded from dist/
npm run build
```

### Release Packaging

```bash
# Windows portable executable (src-tauri/target/release/passvisor.exe)
npm run build:portable

# Signed Android aarch64 APK (requires gitignored src-tauri/gen/android/keystore.properties)
npx tauri android build --apk --target aarch64 --ci
```

---

## Contributing & Community

Contributions, bug reports, and security reviews are welcome!

- **Contributing Guide:** Please read [CONTRIBUTING.md](CONTRIBUTING.md) for dev workflow, required checks, UI/security rules, and our Conventional Commits + bullet style.
- **Code of Conduct:** Participation is governed by [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).
- **Security Disclosures:** Report vulnerabilities privately following [SECURITY.md](SECURITY.md) — never via public GitHub issues.

---

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)**. See [LICENSE](LICENSE) for details.
