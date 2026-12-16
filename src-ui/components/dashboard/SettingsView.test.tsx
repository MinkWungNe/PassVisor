import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { SettingsView } from "./SettingsView";
import * as tauriApi from "../../services/tauriApi";

vi.mock("../../services/tauriApi", () => ({
  getAutoLockTimeout: vi.fn(async () => 300),
  setAutoLockTimeout: vi.fn(async () => undefined),
  getBiometricStatus: vi.fn(),
  enableBiometricUnlock: vi.fn(),
  disableBiometricUnlock: vi.fn(),
  getAndroidAutofillStatus: vi.fn(async () => ({ supported: false, enabled: false })),
  openAndroidAutofillSettings: vi.fn(async () => true),
  changeMasterPassword: vi.fn(),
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
  startGDriveOAuth: vi.fn(),
  disconnectSync: vi.fn(async () => ({
    configured: false,
    provider_type: "none",
    provider_label: null,
    last_synced_at: null,
    last_error: null,
    is_syncing: false,
    pending_changes: 0,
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

    expect(screen.getByText("Multi-Device Sync")).toBeTruthy();
    expect(screen.getByText("D:\\Sync")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sync Now" }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    const dialog = await screen.findByRole("dialog", { name: "Disconnect Cloud Sync?" });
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
    expect(screen.getByText("Backup & Vault Health")).toBeTruthy();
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
    expect(screen.queryByText("Backup & Transfer")).toBeNull();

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
});
