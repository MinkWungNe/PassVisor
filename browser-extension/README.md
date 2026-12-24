# PassVisor Browser Extension

Fill, generate, and save passwords with PassVisor Desktop directly in **Chrome, Edge, Brave, or Firefox** — zero open HTTP ports, zero stored Master Password.

> **Requirement:** Keep **PassVisor Desktop** running and unlocked on the same Windows computer (enable **Settings → System Tray** if you want PassVisor to stay ready in the background when closed).

---

## 1. Install & Connect (Chrome / Edge / Brave)

1. Download or locate the `browser-extension/` folder from the PassVisor repository.
2. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
3. Turn on **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select the `browser-extension/` folder.
5. Pin **PassVisor** to your browser toolbar, click it, and copy the **32-character Extension ID** shown in the setup screen.
6. Open **PassVisor Desktop** → **Settings** → **Browser Extension**, paste the Extension ID, and click **Connect**.
7. Return to the browser popup and click **Check Again**.

---

## 2. Install & Connect (Firefox MV3)

1. Make a copy of the `browser-extension/` folder and replace its `manifest.json` with `manifest.firefox.json` (rename `manifest.firefox.json` → `manifest.json`).
2. Open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on…**, and pick the renamed `manifest.json`.
3. In **PassVisor Desktop** → **Settings** → **Browser Extension**, click **Connect** (PassVisor automatically writes both the Chromium and Firefox Native Messaging manifests and registers `HKCU\Software\Mozilla\NativeMessagingHosts\com.minkwungne.passvisor`).
4. Click **Check Again** in the PassVisor toolbar popup.

---

## 3. Connecting in True Portable Mode

PassVisor **True Portable** (`passvisor.exe` + `portable.flag` or `data/`) never modifies Windows Registry automatically on startup:

- **First-time setup on a computer:** Launch Portable PassVisor, go to **Settings → Browser Extension**, paste your Extension ID, and click **Connect**. PassVisor writes the Native Messaging manifest inside your Portable `<exe_dir>\data\` folder and registers `HKCU` on that computer pointing to the current `passvisor.exe` path.
- **If you move the Portable folder or switch computers:** Open Portable PassVisor from its new location and click **Connect** again so Windows updates the host path to the new folder.
- **Before removing a USB / leaving a shared PC:** Click **Disconnect** in **Settings → Browser Extension** to cleanly remove the `HKCU` Native Messaging entries and manifest files from that computer.

---

## Keyboard Shortcut

- Press **`Ctrl+Shift+L`** (`Cmd+Shift+L` on macOS) on any sign-in page to autofill a single matching login immediately, or open the popup when multiple logins match.
