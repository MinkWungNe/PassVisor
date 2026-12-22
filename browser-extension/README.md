# PassVisor Browser Extension

Fill, generate, and save passwords with PassVisor Desktop directly in **Chrome, Edge, Brave, or Firefox** — zero open HTTP ports, zero stored Master Password.

## Quick Setup (Chrome / Edge / Brave)

1. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions`.
2. Turn on **Developer mode**.
3. Click **Load unpacked** and select this `browser-extension/` folder.
4. Click **PassVisor** in your toolbar and copy the 32-character code shown in the popup.
5. Open **PassVisor** on your computer → **Settings** → **Browser Extension**, paste the code, and click **Connect**.
6. Go back to the popup and click **Check Again**.

## Quick Setup (Firefox MV3)

1. Copy `manifest.firefox.json` over `manifest.json` in a separate build copy of `browser-extension/`.
2. Open `about:debugging#/runtime/this-firefox` → **Load Temporary Add-on…** and select `manifest.json`.
3. In PassVisor Desktop → **Settings** → **Browser Extension**, click **Connect** (this automatically registers both Chromium and Firefox Native Messaging hosts on Windows).

## Keyboard Shortcut

- Press **`Ctrl+Shift+L`** (`Cmd+Shift+L` on macOS) on any login page to fill a single matching account immediately, or open the popup when multiple accounts match.
