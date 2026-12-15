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
});
