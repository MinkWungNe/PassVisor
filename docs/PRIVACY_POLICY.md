# Privacy Policy — PassVisor

**Effective Date:** December 25, 2026  
**Last Updated:** December 29, 2026  
**Developer:** MinkWungNe Studio  
**Applications Covered:** PassVisor Desktop (Windows / Linux / macOS), PassVisor for Android (`com.minkwungne.passvisor`), and the PassVisor Browser Extension (Chrome, Edge, Brave, Firefox MV3)

---

## 1. Summary & Core Principle (Zero-Knowledge, Local-First)

PassVisor is an open-source, zero-knowledge, offline-first password manager and 2FA authenticator.

- **We operate no backend servers.** MinkWungNe Studio does not host user accounts, does not store your vault, and cannot access, view, or recover your Master Password, passwords, Passkeys, 2FA secrets, notes, or file attachments.
- **We collect no personal data, analytics, telemetry, crash reports, or advertising identifiers.**
- **We do not display advertisements, do not track you, and do not sell, rent, or share any user data with third parties.**

All vault operations happen locally on your device. Outbound network connections occur **only** when you explicitly enable an optional feature listed in Section 4.

---

## 2. Local Data Storage, Encryption & Security

All vault content is stored locally on your device in an encrypted SQLite database (`vault.db`):

- **Cryptography:** Your Master Password is never stored. A 256-bit encryption key is derived locally using **Argon2id (RFC 9106)** and used to encrypt every vault entry, Passkey private key, TOTP secret, and file attachment with **XChaCha20-Poly1305** authenticated encryption.
- **Non-PII Sync Identifier:** PassVisor generates a random local UUID v4 (`local_device_id`) stored only inside your local database and encrypted sync deltas solely to resolve multi-device merge conflicts deterministically. It is never derived from hardware identifiers (such as IMEI, MAC address, Android ID, or Advertising ID) and is never sent to MinkWungNe Studio.
- **Memory & Clipboard Protection:** Decrypted keys and sensitive fields are zeroized in RAM upon lock or inactivity timeout. Copied passwords are marked sensitive on Android (`IS_SENSITIVE` / `EXTRA_IS_SENSITIVE`) and automatically cleared from the clipboard after 30 seconds.
- **Android Hardening:** PassVisor sets `android:allowBackup="false"`, `android:fullBackupContent`, and `android:dataExtractionRules` to block unencrypted cloud backups and Android 12+ device-to-device transfers of your local vault, and applies `FLAG_SECURE` across all Android activities to block screenshots and recents-screen thumbnails.

---

## 3. Device Permissions & System Integrations

PassVisor requests only the minimum OS and browser permissions required for its core password-manager functionality:

| Permission / Integration | Platform | Purpose & Data Handling |
| :--- | :--- | :--- |
| **Camera (`CAMERA`)** | Android *(optional)* | Used **solely** when you choose to scan a 2FA TOTP QR code. Camera frames are processed locally on-device in memory; no photos or videos are saved or transmitted. |
| **Installed Apps List (`<queries>` launcher intents)** | Android | Used **solely** when you choose to link a vault entry to an installed Android app for Autofill. The list is read locally on-device and never transmitted off your device. |
| **Android Autofill Service (`BIND_AUTOFILL_SERVICE`)** | Android | Reads the active app package name or browser domain only when triggered to match and fill/save credentials after you authenticate. Screen contents are never logged or sent off-device. |
| **Android Credential Manager (`BIND_CREDENTIAL_PROVIDER_SERVICE`)** | Android 14+ | Allows apps and browsers to create and sign in with your locally encrypted Passkeys after you authenticate. |
| **Hardware Biometrics (`USE_BIOMETRIC`, Windows Hello)** | Android, Windows | Unlocks your local vault using OS hardware-backed key wrapping (`AndroidKeyStore` / TPM CNG / DPAPI). Biometric templates are handled exclusively by the OS and never accessed by PassVisor. |
| **Physical Security Keys (Windows WebAuthn / FIDO2)** | Windows | Uses the OS `webauthn.dll` API (`hmac-secret`) to unwrap your local vault key using a physical USB/NFC key. No data leaves your computer. |
| **Browser Extension (`nativeMessaging`, `activeTab`, `scripting`, `storage`, `content_scripts`)** | Chrome, Edge, Brave, Firefox | Communicates strictly with PassVisor Desktop on the **same computer** via OS-local IPC (Named Pipe / Unix Domain Socket — no HTTP ports). Content scripts run locally solely to detect login form submissions (for opt-in save prompts) and bridge WebAuthn Passkey requests; browsing history and page content are never collected or transmitted. Temporary save prompts stay in ephemeral RAM (`storage.session`) with a 60-second TTL. |
| **Network (`INTERNET`)** | Android, Desktop | Used **exclusively** for the opt-in features documented in Section 4. The WebView UI enforces an offline Content Security Policy (`connect-src ipc:` only). |

---

## 4. Optional Network Features (Strictly Opt-In)

If you do not enable the features below, PassVisor makes **zero** outbound network requests.

### 4.1 Bring-Your-Own-Storage (BYOS) Cloud Sync
When you choose to connect a sync provider, PassVisor encrypts all vault deltas, checkpoints, attachments, and Passkeys locally **before** uploading them directly from your device to your chosen storage provider:

- **Google Drive (`appDataFolder`):** Connects directly to Google APIs (`accounts.google.com`, `oauth2.googleapis.com`, `www.googleapis.com`) via OAuth 2.0 PKCE on Desktop and Google Play Services Authorization / Android Credential Manager on Android using the minimal scope `https://www.googleapis.com/auth/drive.appdata`. PassVisor can only read and write encrypted files inside its own hidden application folder and **cannot** access any other files on your Google Drive. Your Google account email is retrieved solely to display which account is connected and is stored encrypted locally in `sync_state`.
- **Microsoft OneDrive (`App Folder`):** Connects directly to Microsoft Identity Platform (`login.microsoftonline.com`) and Microsoft Graph (`graph.microsoft.com`) using the minimal scopes `Files.ReadWrite.AppFolder`, `offline_access`, and `User.Read`. PassVisor can only access encrypted files inside `OneDrive/Apps/PassVisor` and displays your connected Microsoft email locally.
- **S3-Compatible Storage (Cloudflare R2, MinIO, AWS S3, Backblaze B2) & WebDAV:** Connects directly to the server URL you configure using credentials stored encrypted inside your local vault database.

Your use of Google Drive, OneDrive, S3, or WebDAV is also governed by the privacy policy of the storage provider you select.

### 4.2 Opt-In Password Breach Check (Have I Been Pwned)
When you explicitly click **Check for Breaches** in the Security Audit view, PassVisor uses the **Have I Been Pwned (HIBP) Pwned Passwords Range API** (`api.pwnedpasswords.com`) with **k-Anonymity** and `Add-Padding: true`:

- Only the **first 5 hexadecimal characters** of each password's SHA-1 hash are transmitted over HTTPS TLS.
- Your plaintext passwords and full hashes **never** leave your device.
- This check never runs automatically in the background.

### 4.3 Application Update Checks
When enabled in **Settings → About**, PassVisor checks for newer official releases without transmitting any vault data or personal identifiers:

- **Windows Desktop:** Reads release metadata (`latest.json` or GitHub Releases API) exclusively from `https://github.com/PassVisor/PassVisor/releases` over Rust TLS, and verifies installer updates with an Ed25519 signature.
- **Android:** Uses the native **Google Play In-App Updates** API when installed from Google Play.

---

## 5. Google API Services User Data Policy (Limited Use Disclosure)

PassVisor's use and transfer to any other app of information received from Google APIs will adhere to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the **Limited Use** requirements.

Specifically:
- PassVisor requests only the `https://www.googleapis.com/auth/drive.appdata` scope to store and synchronize your end-to-end encrypted vault backups in your own Google Drive hidden app folder.
- PassVisor does **not** transfer Google user data to third parties, does **not** use Google user data for serving advertisements, does **not** use Google user data to develop, improve, or train generalized AI and/or machine learning models, and does **not** allow humans to read user data (all synced vault payloads are zero-knowledge encrypted on-device).

---

## 6. Data Retention, User Control & Deletion

Because MinkWungNe Studio does not operate servers or host user accounts, you have complete, immediate control over your data:

- **Delete Local Vault Data:** Clear app storage or uninstall PassVisor on Android, or delete your local `vault.db` file on Desktop.
- **Disconnect & Delete Cloud Sync Data:**
  - Disconnect any sync provider anytime under **Settings → Cloud Sync → Disconnect** (this removes stored OAuth tokens/credentials from your local database).
  - **Google Drive:** Revoke PassVisor's access at https://myaccount.google.com/permissions and delete hidden app data via Google Drive *Settings → Manage apps → PassVisor → Delete hidden app data*.
  - **OneDrive:** Revoke PassVisor's access at https://account.live.com/consent/Manage and delete the `OneDrive/Apps/PassVisor` folder.
  - **S3 / WebDAV / Synced Folder:** Delete the `PassVisorSync` directory directly in your bucket, server, or folder.

---

## 7. Children's Privacy

PassVisor is a general-audience utility and is not directed to children under the age of 13 (or the minimum age required by applicable local law). We do not knowingly collect personal information from children.

---

## 8. Changes to This Privacy Policy

We may update this Privacy Policy from time to time—for example, if new optional features (such as licensing or additional sync providers) are introduced in a future version. Any updates will be reflected by a revised **Last Updated** date at the top of this document, summarized in the release notes, and published before the corresponding app update takes effect.

---

## 9. Contact Us

If you have any questions, privacy requests, or security concerns regarding PassVisor, please contact us:

- **Developer:** MinkWungNe Studio
- **Support Email:** `minkwungne.support@gmail.com`
- **Source Code & Issue Tracker:** https://github.com/PassVisor/PassVisor
- **Security Vulnerability Reporting:** See [`SECURITY.md`](https://github.com/PassVisor/PassVisor/blob/main/SECURITY.md)
