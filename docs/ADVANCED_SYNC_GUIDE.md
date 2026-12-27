# Advanced Sync Configuration Guide — PassVisor

> **Audience:** Developers, system administrators, and self-hosters who prefer full control over their sync storage without relying on consumer cloud providers like Google Drive or OneDrive.
>
> **Zero-Knowledge Guarantee:** All vault entries, TOTP secrets, file attachments, and Passkeys are **encrypted locally on your device with XChaCha20-Poly1305** before upload. Your S3 bucket, WebDAV server, or synced folder only ever stores opaque encrypted blobs (`manifest.json`, `checkpoints/*.pvsync`, `deltas/*.pvdelta`).

---

## 1. S3-Compatible Storage (Cloudflare R2, MinIO, AWS S3, Backblaze B2)

PassVisor includes a built-in pure-Rust **AWS Signature Version 4** client. No OAuth app registration or third-party sync server is required. Choose your provider below:

<details open>
<summary><strong>Option A: Cloudflare R2 (Recommended — 10 GB/month Free Tier)</strong></summary>

1. Sign in to https://dash.cloudflare.com/ and open **R2 Object Storage** in the sidebar.
2. Click **Create bucket**, choose a name (e.g. `passvisor-vault`), and create the bucket.
3. Return to the R2 overview page and click **Manage R2 API Tokens → Create API token**:
   - **Token name:** `PassVisor Sync`
   - **Permissions:** **Object Read & Write**
   - **Specify bucket(s):** Restrict to `passvisor-vault` *(least-privilege)*
   - Click **Create API Token** and copy your **Access Key ID**, **Secret Access Key**, and **Jurisdiction-specific endpoint** (`https://<ACCOUNT_ID>.r2.cloudflarestorage.com`).
4. In PassVisor, go to **Settings → Cloud Sync → Set Up Sync → Advanced options → S3 / R2** and enter:
   - **S3 Endpoint URL:** `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`
   - **Bucket Name:** `passvisor-vault`
   - **Region:** `auto`
   - **Path Prefix:** *(optional, e.g. `passvisor`)*
   - **Access Key ID** & **Secret Access Key:** paste from Step 3
   - **Use path-style URLs:** **Enabled (checked)**
5. Click **Connect & Sync**.

</details>

<details>
<summary><strong>Option B: Self-Hosted MinIO (LAN / VPS / Docker)</strong></summary>

1. Start MinIO (for example: `minio server /data --console-address ":9001"`).
2. Open the MinIO Console, create a private bucket (e.g. `passvisor`), and generate a key pair under **Access Keys → Create access key**.
3. Configure in PassVisor:
   - **S3 Endpoint URL:** `https://minio.example.com` *(or `http://192.168.x.x:9000` on a trusted LAN)*
   - **Bucket Name:** `passvisor`
   - **Region:** `us-east-1`
   - **Use path-style URLs:** **Enabled (checked)** *(required for MinIO)*

</details>

<details>
<summary><strong>Option C: AWS S3</strong></summary>

1. Create a private bucket in https://s3.console.aws.amazon.com/ and an IAM User scoped strictly to `s3:ListBucket`, `s3:GetObject`, `s3:PutObject`, and `s3:DeleteObject` on that bucket.
2. Configure in PassVisor:
   - **S3 Endpoint URL:** `https://s3.<region>.amazonaws.com` (e.g. `https://s3.us-east-1.amazonaws.com`)
   - **Region:** matching bucket region (e.g. `us-east-1`)
   - **Use path-style URLs:** optional for standard AWS endpoints.

</details>

<details>
<summary><strong>Option D: Backblaze B2</strong></summary>

1. Create a private bucket at https://secure.backblaze.com/ and an **Application Key** restricted to that bucket.
2. Configure in PassVisor:
   - **S3 Endpoint URL:** `https://s3.<region>.backblazeb2.com` (shown in your bucket's *Endpoint* field)
   - **Region:** the `<region>` segment of the endpoint (e.g. `us-west-004`)
   - **Use path-style URLs:** **Enabled (checked)**.

</details>

<details>
<summary><strong>Joining from a Second Device (Device B)</strong></summary>

On a new device (before creating a local vault), open the **Setup Screen → Sync from Another Device → Advanced options → S3 / R2**, enter the same bucket & key credentials, and provide your vault's **Master Password** to verify and decrypt your vault locally.

</details>

---

## 2. WebDAV (Nextcloud, OwnCloud, Synology NAS, Koofr)

1. Create an empty directory on your WebDAV server (e.g. `PassVisor`).
2. **Use a dedicated App Password** instead of your main account password:
   - **Nextcloud:** *Settings → Security → Devices & sessions → Create new app password*.
   - **Example Nextcloud WebDAV URL:** `https://cloud.example.com/remote.php/dav/files/<username>/PassVisor`
3. In PassVisor, go to **Advanced options → WebDAV**, enter the URL, username, and App Password, then click **Connect & Sync**.

---

## 3. Synced Folder (Syncthing, Dropbox, iCloud Drive, NAS Mount)

Ideal if you already sync a local folder across devices using **Syncthing**, **Dropbox**, **iCloud Drive**, or an **SMB/NFS NAS share**:

1. Create an empty folder synced between your devices (e.g. `D:\Syncthing\PassVisorSync` or `~/Sync/PassVisorSync`).
2. In PassVisor, go to **Advanced options → Synced Folder** and pick that directory.
3. PassVisor writes immutable delta files (`*.pvdelta`) to avoid file-level sync conflicts when editing offline on multiple devices.

---

## Troubleshooting

<details>
<summary><strong>Common sync errors & conflict behavior</strong></summary>

- **`HTTP 403 / Authentication rejected` on S3:** Verify your system clock is accurate (AWS SigV4 rejects requests skewed by more than 15 minutes), confirm the `Region` (`auto` for Cloudflare R2), and check that your token has both `ListBucket` and `PutObject` permissions.
- **`HTTP 404` on MinIO / R2:** Make sure **Use path-style URLs** is checked and do **not** append the bucket name to the Endpoint URL.
- **Offline edits on two devices:** PassVisor resolves concurrent edits with deterministic **Last-Write-Wins (LWW)** and **automatically preserves any older conflicting password in Password History**, ensuring zero data loss.

</details>
