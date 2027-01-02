import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { SettingsView } from "../../../components/dashboard/SettingsView";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  getAutoLockTimeout: vi.fn(async () => 300),
  setAutoLockTimeout: vi.fn(async () => undefined),
  getBiometricStatus: vi.fn(),
  enableBiometricUnlock: vi.fn(),
  disableBiometricUnlock: vi.fn(),
  getAndroidAutofillStatus: vi.fn(async () => ({ supported: false, enabled: false })),
  openAndroidAutofillSettings: vi.fn(async () => true),
  changeMasterPassword: vi.fn(),
  deleteLocalVault: vi.fn(async () => undefined),
  deleteRemoteSyncData: vi.fn(async () => ({
    configured: false,
    provider_type: "none",
    provider_label: null,
    last_synced_at: null,
    last_error: null,
    is_syncing: false,
    pending_changes: 0,
  })),
  exportVaultBackup: vi.fn(),
  previewVaultBackup: vi.fn(),
  importVaultBackup: vi.fn(),
  previewThirdPartyImport: vi.fn(),
  importThirdParty: vi.fn(),
  getSyncStatus: vi.fn(async () => ({
    configured: false,
    provider_type: "none",
    provider_label: null,
    last_synced_at: null,
    last_error: null,
    is_syncing: false,
    pending_changes: 0,
  })),
  configureSyncLocalFolder: vi.fn(),
  configureSyncWebDav: vi.fn(),
  configureSyncS3: vi.fn(),
  startGDriveOAuth: vi.fn(),
  startOneDriveOAuth: vi.fn(),
  confirmUseLocalVaultForPendingSync: vi.fn(),
  resetAndCreateVaultForPendingSync: vi.fn(),
  getHardwareKeyStatus: vi.fn(async () => ({
    available: true,
    enabled: false,
    count: 0,
    platform: "windows",
    reason: null,
  })),
  listHardwareKeys: vi.fn(async () => []),
  registerHardwareKey: vi.fn(),
  removeHardwareKey: vi.fn(async () => true),
  disconnectSync: vi.fn(async () => ({
    configured: false,
    provider_type: "none",
    provider_label: null,
    last_synced_at: null,
    last_error: null,
    is_syncing: false,
    pending_changes: 0,
  })),
  getRecoveryKeyStatus: vi.fn(async () => ({ enabled: false, hint: null, created_at: null })),
  generateRecoveryKey: vi.fn(async () => ({
    recovery_key: "PV-TEST-ABCD-EFGH-IJKL",
    hint: "IJKL",
    created_at: 1700000000,
  })),
  revokeRecoveryKey: vi.fn(async () => true),
  getMinimizeToTray: vi.fn(async () => false),
  setMinimizeToTray: vi.fn(async () => undefined),
  getAutoStartStatus: vi.fn(async () => ({
    supported: true,
    enabled: false,
    is_portable: false,
  })),
  setAutoStart: vi.fn(async (enabled: boolean) => ({
    supported: true,
    enabled,
    is_portable: false,
  })),
  getBrowserExtensionStatus: vi.fn(async () => ({
    supported: true,
    registered: false,
    extension_id: null,
    manifest_path: null,
    is_portable: false,
  })),
  registerBrowserHost: vi.fn(async (id: string) => ({
    supported: true,
    registered: true,
    extension_id: id,
    manifest_path: "C:\\manifest.json",
    is_portable: false,
  })),
  unregisterBrowserHost: vi.fn(async () => ({
    supported: true,
    registered: false,
    extension_id: null,
    manifest_path: null,
    is_portable: false,
  })),
}));

describe("SettingsView biometric settings", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tauriApi.getAutoLockTimeout).mockResolvedValue(300);
    vi.mocked(tauriApi.getAndroidAutofillStatus).mockResolvedValue({
      supported: false,
      enabled: false,
    });
    vi.mocked(tauriApi.openAndroidAutofillSettings).mockResolvedValue(true);
  });

  afterEach(() => {
    cleanup();
  });

  it("enables and disables quick biometric unlock when available", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValueOnce({
      available: true,
      enabled: false,
      blocked_by_portable: false,
      platform: "windows",
      reason: null,
    });
    vi.mocked(tauriApi.enableBiometricUnlock).mockResolvedValueOnce({
      available: true,
      enabled: true,
      blocked_by_portable: false,
      platform: "windows",
      reason: null,
    });
    vi.mocked(tauriApi.disableBiometricUnlock).mockResolvedValueOnce({
      available: true,
      enabled: false,
      blocked_by_portable: false,
      platform: "windows",
      reason: null,
    });

    const onNotify = vi.fn();
    render(
      <SettingsView
        theme="system"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onNotify={onNotify}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    const turnOnBtn = await screen.findByRole("button", { name: "Turn On" });
    fireEvent.click(turnOnBtn);

    await waitFor(() => {
      expect(tauriApi.enableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Turn Off" })).toBeTruthy();
    });
    expect(onNotify).toHaveBeenCalledWith("Quick biometric unlock is now turned on", "info");

    fireEvent.click(screen.getByRole("button", { name: "Turn Off" }));

    await waitFor(() => {
      expect(tauriApi.disableBiometricUnlock).toHaveBeenCalledTimes(1);
      expect(screen.getByRole("button", { name: "Turn On" })).toBeTruthy();
    });
    expect(onNotify).toHaveBeenCalledWith("Quick biometric unlock has been turned off", "info");
  });

  it("shows Portable Mode explanation and hides toggle when blocked_by_portable is true", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValueOnce({
      available: false,
      enabled: false,
      blocked_by_portable: true,
      platform: "windows",
      reason: "portable_mode",
    });

    render(
      <SettingsView theme="system" onThemeChange={vi.fn()} onClose={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    await waitFor(() => {
      expect(screen.getByText(/Unavailable in Portable Mode/i)).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Turn On" })).toBeNull();
  });

  it("shows device setup hint when hardware biometrics are unavailable", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValueOnce({
      available: false,
      enabled: false,
      blocked_by_portable: false,
      platform: "windows",
      reason: "not_configured",
    });

    render(
      <SettingsView theme="system" onThemeChange={vi.fn()} onClose={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    await waitFor(() => {
      expect(screen.getByText(/Set up Windows Hello, a fingerprint, or face unlock/i)).toBeTruthy();
    });
    expect(screen.queryByRole("button", { name: "Turn On" })).toBeNull();
  });

  it("renders Android System Autofill card only when supported and opens system settings", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValue({
      available: false,
      enabled: false,
      blocked_by_portable: false,
      platform: "android",
      reason: "not_configured",
    });
    vi.mocked(tauriApi.getAndroidAutofillStatus).mockResolvedValue({
      supported: true,
      enabled: false,
    });

    render(
      <SettingsView theme="system" onThemeChange={vi.fn()} onClose={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    const openBtn = await screen.findByRole("button", { name: "System Autofill Settings" });
    expect(screen.getByText("Not Selected")).toBeTruthy();
    fireEvent.click(openBtn);
    await waitFor(() => {
      expect(tauriApi.openAndroidAutofillSettings).toHaveBeenCalledTimes(1);
    });
  });

  it("renders Cloud Sync card, triggers Sync Now, and disconnects sync with confirmation", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValue({
      available: false,
      enabled: false,
      blocked_by_portable: false,
      platform: "windows",
      reason: "unavailable",
    });

    const onSyncNow = vi.fn();
    const onNotify = vi.fn();
    const onRefreshSyncStatus = vi.fn();

    render(
      <SettingsView
        theme="system"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onNotify={onNotify}
        syncStatus={{
          configured: true,
          provider_type: "local_folder",
          provider_label: "D:\\Sync",
          last_synced_at: 1700000000,
          last_error: null,
          is_syncing: false,
          pending_changes: 2,
        }}
        onSyncNow={onSyncNow}
        onRefreshSyncStatus={onRefreshSyncStatus}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Cloud Sync/i }));
    expect(screen.getByText("Multi-Device Sync")).toBeTruthy();
    expect(screen.getByText("D:\\Sync")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Disconnect Cloud Sync?" });
    const confirmBtn = dialog.querySelector("button.bg-rose-600") ?? screen.getAllByRole("button", { name: "Disconnect" }).pop()!;
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(tauriApi.disconnectSync).toHaveBeenCalledTimes(1);
      expect(onRefreshSyncStatus).toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith("Cloud sync disconnected on this device", "info");
    });
  });

  it("renders a 2-level drill-down menu on mobile with full-width stacked actions in sub-pages", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValue({
      available: true,
      enabled: true,
      blocked_by_portable: false,
      platform: "android",
      reason: null,
    });
    vi.mocked(tauriApi.getAndroidAutofillStatus).mockResolvedValue({
      supported: true,
      enabled: false,
    });

    const onMobileSectionChange = vi.fn();
    const { rerender } = render(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection={null}
        onMobileSectionChange={onMobileSectionChange}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("Android Autofill")).toBeTruthy();
    });
    expect(screen.getByText("Appearance & Language")).toBeTruthy();
    expect(screen.getByText("Security & Unlock")).toBeTruthy();
    expect(screen.getByText("Cloud Sync")).toBeTruthy();
    expect(screen.getByText("Backup & Data")).toBeTruthy();
    expect(screen.getByText("About PassVisor")).toBeTruthy();

    // Long desktop buttons are NOT rendered in the mobile menu level 1
    expect(screen.queryByRole("button", { name: "System Autofill Settings" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /Android Autofill/i }));
    expect(onMobileSectionChange).toHaveBeenCalledWith("autofill");

    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="autofill"
        onMobileSectionChange={onMobileSectionChange}
      />
    );

    const openBtn = screen.getByRole("button", { name: "System Autofill Settings" });
    expect(openBtn.className).toContain("w-full");

    // Redundant Level 2 headings are omitted on mobile because MobileAppBar shows the title
    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="security"
        onMobileSectionChange={onMobileSectionChange}
      />
    );
    expect(screen.queryByText("Security")).toBeNull();

    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="sync"
        onMobileSectionChange={onMobileSectionChange}
      />
    );
    expect(screen.queryByText("Cloud Sync")).toBeNull();

    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="data"
        onMobileSectionChange={onMobileSectionChange}
      />
    );
    expect(screen.queryByText("Backup & Data")).toBeNull();

    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="about"
        onMobileSectionChange={onMobileSectionChange}
      />
    );
    expect(screen.queryByText("About")).toBeNull();

    // Appearance & Language combines two distinct groups, so both sub-labels remain visible
    rerender(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onOpenSecurityAudit={vi.fn()}
        isMobile={true}
        mobileSection="appearance"
        onMobileSectionChange={onMobileSectionChange}
      />
    );
    expect(screen.getByText("Appearance & Theme")).toBeTruthy();
    expect(screen.getByText("Display Language")).toBeTruthy();
  });

  it("manages Recovery Key generation/revocation, System Tray toggle, and Browser Extension host", async () => {
    vi.mocked(tauriApi.getBiometricStatus).mockResolvedValue({
      available: false,
      enabled: false,
      blocked_by_portable: false,
      platform: "windows",
      reason: null,
    });
    const onNotify = vi.fn();
    const onCopy = vi.fn(async () => true);
    render(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onCopy={onCopy}
        onNotify={onNotify}
      />
    );

    // Generate Recovery Key, copy via secure clipboard, and require ack before closing
    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    const genBtn = await screen.findByRole("button", { name: "Create Key" });
    fireEvent.click(genBtn);
    await screen.findByText("PV-TEST-ABCD-EFGH-IJKL");
    fireEvent.click(screen.getByRole("button", { name: "Copy Key" }));
    await waitFor(() =>
      expect(onCopy).toHaveBeenCalledWith("PV-TEST-ABCD-EFGH-IJKL", "recovery-key", true)
    );
    const doneBtn = screen.getByRole("button", { name: "Done" }) as HTMLButtonElement;
    expect(doneBtn.disabled).toBe(true);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(doneBtn.disabled).toBe(false);
    fireEvent.click(doneBtn);

    // Revoke active Recovery Key (now protected by confirmation modal)
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    await screen.findByRole("alertdialog", { name: "Remove Recovery Key?" });
    fireEvent.click(screen.getAllByRole("button", { name: "Remove" }).pop()!);
    await waitFor(() => expect(tauriApi.revokeRecoveryKey).toHaveBeenCalledTimes(1));

    // Toggle System Tray preference, Auto-Startup, & Browser Extension host (Desktop section)
    fireEvent.click(screen.getByRole("button", { name: /System & Browser/i }));
    fireEvent.click(screen.getByRole("switch", { name: "Keep running when closed" }));
    await waitFor(() => expect(tauriApi.setMinimizeToTray).toHaveBeenCalledWith(true));

    const autoStartSwitch = await screen.findByRole("switch", {
      name: "Start at login",
    });
    fireEvent.click(autoStartSwitch);
    await waitFor(() => expect(tauriApi.setAutoStart).toHaveBeenCalledWith(true));

    // Register Browser Extension ID -> hides Connect button and shows Disconnect only
    const extInput = screen.getByPlaceholderText("32-character Extension ID");
    fireEvent.change(extInput, { target: { value: "abcdefghijklmnopabcdefghijklmnop" } });
    fireEvent.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(tauriApi.registerBrowserHost).toHaveBeenCalledWith("abcdefghijklmnopabcdefghijklmnop")
    );
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeTruthy();
  });

  it("filters settings safely by keyword, jumps to the target section, and resists XSS/Escape side effects", async () => {
    const onClose = vi.fn();
    const { container } = render(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={onClose}
      />
    );

    const searchInput = screen.getByRole("combobox", { name: "Search settings" }) as HTMLInputElement;

    // Hostile XSS / Regex query renders safe empty state with zero injected script elements
    fireEvent.change(searchInput, { target: { value: "<script>alert(1)</script>.*[(" } });
    expect(screen.getByTestId("settings-search-empty")).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();

    // Pressing Escape clears search without closing Settings
    fireEvent.keyDown(searchInput, { key: "Escape" });
    expect(searchInput.value).toBe("");
    expect(onClose).not.toHaveBeenCalled();

    // Bilingual keyword search ("yubikey") finds Physical Security Keys and jumps directly to Security tab
    fireEvent.change(searchInput, { target: { value: "yubikey" } });
    const matchOption = screen.getByRole("option", { name: /Security Keys/i });
    fireEvent.click(matchOption);

    expect(searchInput.value).toBe("");
    expect(await screen.findByText(/Security Keys/i)).toBeTruthy();
  });

  it("displays sync provider icon badge and deletes remote cloud data after Master Password verification", async () => {
    const onNotify = vi.fn();
    const onRefreshSyncStatus = vi.fn();

    render(
      <SettingsView
        theme="dark"
        onThemeChange={vi.fn()}
        onClose={vi.fn()}
        onNotify={onNotify}
        syncStatus={{
          configured: true,
          provider_type: "g_drive",
          provider_label: "alice@gmail.com",
          last_synced_at: 1700000000,
          last_error: null,
          is_syncing: false,
          pending_changes: 0,
        }}
        onRefreshSyncStatus={onRefreshSyncStatus}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Cloud Sync/i }));
    expect(screen.getByTestId("sync-provider-icon-badge")).toBeTruthy();
    expect(screen.getByText("Google Drive")).toBeTruthy();
    expect(screen.getByText("alice@gmail.com")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Delete Sync Data" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Delete Sync Data?" });
    const pwdInput = dialog.querySelector('input[type="password"]') as HTMLInputElement;
    expect(pwdInput).toBeTruthy();
    fireEvent.change(pwdInput, { target: { value: "MyMaster#2026" } });
    fireEvent.click(screen.getAllByRole("button", { name: "Delete Sync Data" }).pop()!);

    await waitFor(() => {
      expect(tauriApi.deleteRemoteSyncData).toHaveBeenCalledWith("MyMaster#2026");
      expect(onRefreshSyncStatus).toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith(
        "Sync data deleted and disconnected",
        "info"
      );
    });
  });

  it("requires confirmation before regenerating or revoking an active Recovery Key", async () => {
    vi.mocked(tauriApi.getRecoveryKeyStatus).mockResolvedValueOnce({
      enabled: true,
      hint: "ABCD",
      created_at: 1700000000,
    });
    vi.mocked(tauriApi.revokeRecoveryKey).mockResolvedValueOnce(true);

    render(
      <SettingsView theme="dark" onThemeChange={vi.fn()} onClose={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: /Security & Unlock/i }));
    const revokeBtn = await screen.findByRole("button", { name: "Remove" });
    fireEvent.click(revokeBtn);

    // Must open confirmation modal instead of immediately calling revokeRecoveryKey
    expect(tauriApi.revokeRecoveryKey).not.toHaveBeenCalled();
    expect(await screen.findByRole("alertdialog", { name: "Remove Recovery Key?" })).toBeTruthy();

    fireEvent.click(screen.getAllByRole("button", { name: "Remove" }).pop()!);
    await waitFor(() => {
      expect(tauriApi.revokeRecoveryKey).toHaveBeenCalledTimes(1);
    });
  });
});
