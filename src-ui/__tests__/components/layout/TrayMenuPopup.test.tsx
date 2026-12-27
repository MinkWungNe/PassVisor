import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { TrayMenuPopup } from "../../../components/layout/TrayMenuPopup";
import { I18nProvider } from "../../../i18n";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => false),
  getVaultStatus: vi.fn(async () => ({ is_initialized: true, is_unlocked: true })),
  getSyncStatus: vi.fn(async () => ({
    configured: true,
    provider_type: "g_drive",
    is_syncing: false,
    last_synced_at: null,
    last_error: null,
  })),
  syncNow: vi.fn(async () => ({})),
  trayLockVault: vi.fn(async () => undefined),
  trayOpenMainWindow: vi.fn(async () => undefined),
  trayQuitApp: vi.fn(async () => undefined),
}));

describe("TrayMenuPopup", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("loads vault & sync status and triggers tray actions (Open, Lock, Quit)", async () => {
    render(
      <I18nProvider>
        <TrayMenuPopup />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(tauriApi.getVaultStatus).toHaveBeenCalledTimes(1);
      expect(tauriApi.getSyncStatus).toHaveBeenCalledTimes(1);
    });

    const items = screen.getAllByRole("menuitem");
    expect(items.length).toBeGreaterThanOrEqual(3);

    fireEvent.click(screen.getByRole("menuitem", { name: /Open PassVisor/i }));
    expect(tauriApi.trayOpenMainWindow).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("menuitem", { name: /Lock Vault/i }));
    expect(tauriApi.trayLockVault).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("menuitem", { name: /Quit/i }));
    expect(tauriApi.trayQuitApp).toHaveBeenCalledTimes(1);
  });
});
