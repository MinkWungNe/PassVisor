# Passkeys & Security Keys Guide — PassVisor

> **Overview:** PassVisor supports two distinct passwordless features: **Passkeys** (signing in to websites and apps without a password) and **Physical Security Keys** (tapping a USB key like a YubiKey to unlock your PassVisor vault).
>
> **Zero-Knowledge Guarantee:** Passkey private keys (`ES256` / P-256) are encrypted inside your vault payload with **XChaCha20-Poly1305**, automatically synced across your devices via BYOS Sync and `.pvbackup`, and never exposed to the UI or cloud providers.

---

## 1. Passkeys (Sign In to Websites & Apps Without a Password)

Passkeys replace traditional passwords with a unique cryptographic key pair per website. Because the private key never leaves your vault and is strictly bound to the website's domain (`RP ID`), Passkeys are inherently resistant to phishing and credential stuffing.

### How PassVisor Organizes Your Passkeys
- **Existing account in your vault:** When you add a Passkey to an existing account (e.g. GitHub, Google), PassVisor matches the domain and username and **attaches the Passkey directly to your existing Login card** — keeping your username, legacy password, 2FA/TOTP, and Passkey together in one place.
- **New passwordless account:** If no matching card exists yet, PassVisor automatically creates a new Login card with the website URL, username, and Passkey.
- **Safe editing:** Editing a card's title, password, labels, or notes never deletes its attached Passkeys. You can inspect or remove Passkeys anytime from the **Passkeys** section inside the entry detail view.

<details open>
<summary><strong>Using Passkeys on Desktop (Chrome, Edge, Brave, Firefox)</strong></summary>

1. Install and pair the **PassVisor Browser Extension** following [`browser-extension/README.md`](../browser-extension/README.md).
2. Keep **PassVisor Desktop unlocked**.
3. On any website that supports Passkeys (or test immediately on https://webauthn.io):
   - **Create:** Click *Add a passkey* / *Register* — PassVisor generates and saves the encrypted Passkey automatically.
   - **Sign in:** Click *Sign in with a passkey* — PassVisor signs the challenge and logs you in immediately.
4. **Automatic Fallback:** If PassVisor is locked, not running, or has no matching Passkey for that site, the browser extension automatically falls back to your browser/OS native prompt (e.g. Windows Hello or a plugged-in USB key).

</details>

<details>
<summary><strong>Using Passkeys on Android 14+ (API 34+)</strong></summary>

1. Open Android **Settings → Passwords, passkeys & accounts** (exact label may vary slightly by device manufacturer).
2. Under **Preferred service** (or **Additional providers**), enable **PassVisor**.
3. When an app or mobile browser requests a Passkey, choose **PassVisor** and confirm with your fingerprint, face, or Master Password.

</details>

---

## 2. Physical Security Keys (Unlock Your Vault with a USB Key)

Instead of typing your Master Password every time you unlock PassVisor on Desktop, you can tap a physical security key (such as a **YubiKey 5**, **SoloKey**, or **Nitrokey 3**).

### Requirements & Compatibility
- **Platform:** Windows 10 (1903+) or Windows 11 *(uses the built-in Windows WebAuthn API — no Administrator privileges required)*.
- **Hardware Key:** Any FIDO2 security key supporting the **`hmac-secret` / PRF** extension (most modern keys such as YubiKey 5 Series, SoloKey, Nitrokey 3). Older FIDO U2F-only keys without `hmac-secret` cannot unwrap encryption keys.
- **Limit:** Up to **5 security keys** per vault (recommended: register a primary key plus a backup key).
- **Mobile note:** Android currently uses native **Fingerprint / Face Biometrics** (`BiometricPrompt` + `AndroidKeyStore`) for fast hardware-backed vault unlock.

<details open>
<summary><strong>How to Register & Unlock with a Security Key</strong></summary>

1. Plug in your USB security key (or hold an NFC key near your reader).
2. Open **PassVisor → Settings → Security → Security Keys** and click **Register Security Key**.
3. Enter a recognizable name (e.g. `YubiKey 5C Primary`) and confirm your **Master Password**.
4. Click **Touch Key & Register**, then touch your key when the Windows Security prompt appears.
5. Next time your vault is locked, click **Unlock with Security Key** on the Lock Screen and tap your key.

</details>

> **Master Password Rotation:** For security, changing your Master Password automatically revokes all previously registered security key slots (`key_version` enforcement). Simply re-register your keys afterward.

---

## FAQ

<details>
<summary><strong>Does creating a Passkey also save a password?</strong></summary>

No. By design, the WebAuthn standard only shares the website domain and username when creating a Passkey — never a password. If you already had a Login card with a password saved in PassVisor for that site and username, PassVisor merges the Passkey into that card so both stay together.

</details>

<details>
<summary><strong>What if I lose my physical Security Key?</strong></summary>

You will **never** be locked out of your vault. Your **Master Password** (and your **Recovery Key**, if configured) always continues to work. Unlock with your Master Password, then go to **Settings → Security → Security Keys** and remove the lost key.

</details>

<details>
<summary><strong>Can a phishing website steal or misuse my Passkeys?</strong></summary>

No. PassVisor validates the requesting origin against the Passkey's `RP ID` on every create and sign-in request, rejecting unrelated domains and blocking insecure `http://` downgrade attempts (except `localhost` for local development).

</details>
