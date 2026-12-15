# Contributing to PassVisor

Thank you for helping improve **PassVisor**! All contributions are expected to adhere to our [Code of Conduct](CODE_OF_CONDUCT.md) and our **Local-First, Zero-Knowledge** architecture.

> **Security bugs:** Never disclose security vulnerabilities in public issues or pull requests. Follow [SECURITY.md](SECURITY.md) to report them privately.

---

## Release Tracks & Scope

- **`v0.1.1` – `v0.1.9`:** Stability fixes, UX refinements, dependency updates, and security patches for `v0.1.0`.
- **`v0.2.0`+:** Planned feature releases (e.g. Change Master Password, Encrypted Backup/Import, TOTP). Before starting large features, please open a Feature Request issue first to align on design and threat model.

---

## Development Setup

### Prerequisites
- **Node.js** 18+ and **npm**
- **Rust & Cargo** 1.75+
- **Platform Tooling:**
  - Windows: Visual Studio C++ Build Tools (WebView2)
  - Android *(optional)*: Android SDK & NDK (API 26+); copy `src-tauri/gen/android/keystore.properties.example` to `keystore.properties` for release signing (**never commit `keystore.properties`, `*.keystore`, `*.jks`, or `*.db` files**).

### Common Commands
```bash
# Install frontend dependencies
npm install

# Fast browser UI preview (uses dev-only mock storage, no Rust needed)
npm run dev

# Full desktop app in development mode
npm run tauri dev
```

---

## Required Checks Before Opening a Pull Request

Every pull request must pass all four checks with zero warnings/errors introduced:

```bash
npx tsc --noEmit
npm test
cargo test --manifest-path src-tauri/Cargo.toml
npm run build
```

When modifying UI or Rust modules:
- Confirm `mockApi` demo data is never statically bundled into `dist/`.
- Add unit/component tests covering bug fixes, cryptographic boundaries, or UI state transitions.

---

## Coding, UI & Security Standards

- **Comments & Docs:** Write all code comments and docstrings in **English** so the codebase stays consistent for open-source contributors.
- **Naming:**
  - Rust (`src-tauri/src/`): `snake_case.rs` files, `snake_case` functions/variables, `PascalCase` types, `SCREAMING_SNAKE_CASE` constants.
  - TypeScript/React (`src-ui/`): `PascalCase.tsx` components, `camelCase.ts` hooks/utilities, `PascalCase` interfaces/types.
- **UI Components:**
  - Never use native HTML `title=` attributes in `src-ui/` — use our custom singleton `<Tooltip>` component ([Tooltip.tsx](src-ui/components/common/Tooltip.tsx)).
  - Reuse shared hooks (`useSpotlight`, `useRubberBand`, `usePointerSortable`) and preserve Light/Dark theme + mobile safe-area parity.
- **Cryptography & RAM Hygiene:**
  - Never log master passwords, decrypted keys, or `concealed` field values.
  - Wrap sensitive Rust buffers in `zeroize::Zeroizing` / `ZeroizeOnDrop`.
  - Keep expensive KDF (`Argon2id`) and deep vault queries off async UI threads via `spawn_blocking`.

---

## Commit Message Convention

PassVisor combines **Conventional Commits** headers with compact bullet summaries for clear changelogs and readable `git log --oneline` output:

```text
<type>(<scope>): <short imperative summary (<= 72 chars)>
- <concrete change 1>
- <concrete change 2>
```

- **No blank lines anywhere** in the commit message (neither after the subject line nor between bullet items; use `--cleanup=verbatim` when scripting multi-line commits).
- `<scope>` is optional; when changes span multiple subsystems, separate scopes with commas and no spaces (e.g. `feat(crypto,db): ...`).
- Append `!` after `type(scope)` for breaking changes (e.g. SQLite schema bumps, `.pvbackup` format changes, or IPC contract changes).
- Never include keystore paths, private test data, or unpatched vulnerability exploit details in commit messages.

### Allowed Types

| Type | Purpose |
| :--- | :--- |
| `feat` | New user-facing feature (`v0.2.0`+) |
| `fix` | Bug fix (`v0.1.x`+) |
| `security` | Security hardening, crypto guard, or vulnerability fix |
| `refactor` | Code restructuring without behavior change |
| `perf` | Performance or RAM footprint improvement |
| `test` | Adding or strengthening Rust / Vitest tests |
| `docs` | Documentation (`README`, `SECURITY`, `CONTRIBUTING`, guides) |
| `build` | Build system, packaging, Tauri/Cargo/Gradle/Vite config |
| `chore` | Maintenance, cleanup, dependency updates |

### Recommended Scopes

- **Rust Backend:** `crypto`, `db`, `ipc`, `vault`, `models`
- **Frontend:** `ui`, `desktop`, `mobile`, `hooks`, `i18n`, `auth`, `search`, `clipboard`
- **Platform & Meta:** `android`, `windows`, `deps`, `docs`

### Examples

```text
security(vault,ipc): enforce single-flight Argon2id guard
- Added atomic KdfFlightGuard in AppState rejecting parallel init/unlock calls
- Mapped OPERATION_IN_PROGRESS error code and verified concurrent rejection in tests
```

```text
feat(db)!: bump SQLite schema to v2 for TOTP fields
- Added FieldType::Totp handling with deep-search exclusion
- Added automatic schema migration from v1 vaults inside a transaction
```

---

## License

By submitting a contribution to PassVisor, you agree that your contributions will be licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see [LICENSE](LICENSE).
