# OAuth Build Setup Guide (Self-Builders & Contributors)

> **Who needs this?** Only developers and contributors **building PassVisor from source** who want Google Drive or OneDrive sync enabled in their own custom build.
>
> **End users downloading official releases** do **not** need to follow this guide — just click *Sign in with Google Drive* or *Sign in with OneDrive* inside the app.

PassVisor reads optional compile-time OAuth 2.0 Client IDs from a gitignored `.env` file at the repository root via [`src-tauri/build.rs`](../src-tauri/build.rs). Copy [`.env.example`](../.env.example) to `.env` before running `npm run tauri dev` or `scripts/build.ps1`.

```env
# Copy from .env.example to .env (gitignored)
PASSVISOR_GDRIVE_CLIENT_ID=
PASSVISOR_GDRIVE_CLIENT_SECRET=
PASSVISOR_GDRIVE_ANDROID_CLIENT_ID=
PASSVISOR_GDRIVE_WEB_CLIENT_ID=
PASSVISOR_ONEDRIVE_CLIENT_ID=
```

---

## 1. Google Drive (`appDataFolder`)

PassVisor requests only the minimal **`https://www.googleapis.com/auth/drive.appdata`** scope, which restricts access exclusively to a hidden app-specific folder. It cannot see or read any other files in the user's Google Drive.

<details open>
<summary><strong>Step-by-step Google Cloud Console setup</strong></summary>

1. Open the [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Enable **Google Drive API** under *APIs & Services → Library*.
3. Configure **Google Auth Platform → Branding / Audience** (OAuth consent screen):
   - Add the `https://www.googleapis.com/auth/drive.appdata` scope.
   - While in `Testing` mode, add your own Google account under *Test users*.
4. Create OAuth 2.0 Client IDs under *Google Auth Platform → Clients*:
   - **Desktop app** (required for Windows / Linux / macOS PKCE loopback):
     - Copy **Client ID** → `PASSVISOR_GDRIVE_CLIENT_ID`
     - Copy **Client Secret** → `PASSVISOR_GDRIVE_CLIENT_SECRET`
     *(Note: Google's token endpoint requires the Desktop client secret alongside PKCE `code_verifier`; per RFC 8252 and Google's documentation, Desktop client secrets are non-confidential and never grant access to user vaults.)*
   - **Android** *(only needed for Android builds)*:
     - Package name: `com.minkwungne.passvisor` (or your fork's `applicationId`)
     - Add the **SHA-1** fingerprint of your debug/release signing keystore.
     - Copy **Client ID** → `PASSVISOR_GDRIVE_ANDROID_CLIENT_ID`
   - **Web application** *(only needed for Android Credential Manager `GoogleIdOption`)*:
     - Copy **Client ID** → `PASSVISOR_GDRIVE_WEB_CLIENT_ID`

</details>

---

## 2. OneDrive (`App Folder`)

PassVisor uses OAuth 2.0 **PKCE S256** (pure public client — **no client secret required**) with the minimal **`Files.ReadWrite.AppFolder`** scope, isolating encrypted sync blobs inside `OneDrive/Apps/PassVisor`.

<details>
<summary><strong>Step-by-step Microsoft Entra ID setup</strong></summary>

1. Open the [Microsoft Entra Admin Center](https://entra.microsoft.com/) → *Identity → Applications → App registrations* (or [Azure Portal App Registrations](https://portal.azure.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade)).
2. Click **New registration**:
   - **Name:** `PassVisor` (or your fork's name)
   - **Supported account types:** **Any Entra ID Tenant + Personal Microsoft accounts** *(supports both personal Microsoft accounts and work/school Microsoft 365 accounts)*
3. Under **Authentication → Add a platform → Mobile and desktop applications**:
   - Add Redirect URI: `http://localhost`
   - Under **Advanced settings**, set **Allow public client flows** to **Yes**.
4. Under **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, add:
   - `Files.ReadWrite.AppFolder`
   - `offline_access`
   - `User.Read`
5. From **Overview**, copy **Application (client) ID** → `PASSVISOR_ONEDRIVE_CLIENT_ID` in `.env`.

</details>

---

## 3. Building Without Any OAuth Keys

Leaving all variables in `.env` blank is fully supported. Your build will still have 100% working **S3-Compatible (Cloudflare R2 / MinIO / AWS S3 / Backblaze B2)**, **WebDAV**, and **Synced Folder** sync — see the [Advanced Sync Guide](ADVANCED_SYNC_GUIDE.md).
