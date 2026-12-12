# Security Policy

## Supported Versions

PassVisor follows semantic versioning during active MVP and `0.x` development. Security patches are backported only to the latest supported minor branch.

| Version | Supported | Notes |
| :--- | :--- | :--- |
| `0.1.x` | :white_check_mark: Yes | Active `v0.1.0` release and `v0.1.1`–`v0.1.9` security/bugfix patches |
| `< 0.1.0` | :x: No | Pre-release / legacy development snapshots |

---

## Reporting a Vulnerability

**Please do not open a public GitHub Issue, Discussion, or Pull Request for security vulnerabilities.**

Because PassVisor handles sensitive user credentials, please report suspected vulnerabilities privately through **GitHub Private Security Advisories**:

- Submit a private report: <https://github.com/MinkWungNe/PassVisor/security/advisories/new>

### What to Include
- Clear description of the vulnerability and affected component (Rust crypto/db/commands, Tauri IPC/CSP, React frontend, or Android native shell).
- Exact PassVisor version (`v0.1.0`, etc.) and platform (Windows x64 / Android version & device).
- Step-by-step reproduction steps or a minimal proof-of-concept (**never attach real master passwords or personal `vault.db` files**).
- Potential security impact and any suggested remediation.

### Response Targets
- **Initial acknowledgment:** within **72 hours**.
- **Triage & fix plan:** shared in the private advisory thread once reproduced.
- **Coordinated disclosure:** we ask for reasonable time to ship a patched release (`v0.1.x`) before public details are published.

---

## Security Scope

### In Scope
- Cryptographic design and implementation (`Argon2id` KDF, `XChaCha20-Poly1305` AEAD envelopes, CSPRNG nonces/salts).
- Memory hygiene (`zeroize` / `Zeroizing`, RAM key lifetime, single-flight KDF locking, auto-lock timeout enforcement).
- Local persistence (`vault_meta`, `entries`, SQLite handling, absence of unintended plaintext leakage).
- WebView / IPC boundary (`tauri.conf.json` CSP, Tauri command authorization while locked, external URL opener validation, clipboard auto-clear).
- Android platform hardening (`FLAG_SECURE`, `android:allowBackup="false"`, keystore & release configuration).

### Out of Scope
- Compromised host OS, rooted Android devices, malicious accessibility services/keyloggers with root/OS privileges, or physical cold-boot attacks.
- Weak or reused user Master Passwords chosen despite entropy guidance.
- Social engineering or third-party WebView/OS bugs with no PassVisor-specific bypass.

---

## Verifying Official Releases

Always download binaries only from [GitHub Releases](https://github.com/MinkWungNe/PassVisor/releases) and verify checksums before running or installing:

```powershell
# Windows: compare SHA-256 against the release notes
Get-FileHash .\passvisor.exe -Algorithm SHA256
```

```bash
# Android: verify APK signing certificate fingerprint before installing
apksigner verify --print-certs PassVisor-release.apk
```

Official PassVisor Android signing certificate **SHA-256**:

```text
de44e7acef5d26048749e8c506ebc0a8b7efe63331444ccfb9cbced931a327d2
```
