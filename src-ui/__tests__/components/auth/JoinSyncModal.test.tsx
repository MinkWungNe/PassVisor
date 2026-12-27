import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { JoinSyncModal } from "../../../components/auth/JoinSyncModal";
import * as tauriApi from "../../../services/tauriApi";
import * as fileTransfer from "../../../services/fileTransfer";

vi.mock("../../../services/tauriApi", () => ({
  cancelPendingJoinOAuth: vi.fn(),
  inspectRemoteSyncVault: vi.fn(),
  joinRemoteSyncVault: vi.fn(),
  startGDriveOAuthForJoin: vi.fn(),
  startOneDriveOAuthForJoin: vi.fn(),
}));

vi.mock("../../../services/fileTransfer", () => ({
  pickSyncFolder: vi.fn(),
}));

describe("JoinSyncModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tauriApi.cancelPendingJoinOAuth).mockResolvedValue(undefined);
    vi.mocked(tauriApi.startOneDriveOAuthForJoin).mockResolvedValue({
      vault_id: "vault-od-1",
      key_version: 1,
      updated_at: 1700000000,
      has_checkpoint: true,
      delta_count: 1,
    });
    vi.mocked(fileTransfer.pickSyncFolder).mockResolvedValue("D:\\CloudSync");
    vi.mocked(tauriApi.inspectRemoteSyncVault).mockResolvedValue({
      vault_id: "vault-remote-1",
      key_version: 1,
      updated_at: 1700000000,
      has_checkpoint: true,
      delta_count: 3,
    });
    vi.mocked(tauriApi.joinRemoteSyncVault).mockResolvedValue({
      vault_id: "vault-remote-1",
      imported_entries: 5,
      imported_categories: 1,
      synced_at: 1700000010,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("defaults to Google Drive, expands Advanced options for Local Folder, and joins with zero-retention Master Password on Step 2", async () => {
    const onJoinSuccess = vi.fn();
    const onClose = vi.fn();

    render(
      <JoinSyncModal isOpen={true} onClose={onClose} onJoinSuccess={onJoinSuccess} />
    );

    expect(screen.getByRole("button", { name: "Sign in with Google Drive" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Choose Folder" })).toBeNull();
    expect(screen.queryByText(/App Data/i)).toBeNull();
    expect(document.querySelector('svg[data-icon="google-drive"]')).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    expect(screen.queryByText(/OAuth Client ID/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Synced Folder" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose Folder" }));
    await waitFor(() => {
      expect((screen.getByPlaceholderText(/OneDrive\/PassVisorSync/i) as HTMLInputElement).value).toBe(
        "D:\\CloudSync"
      );
    });

    fireEvent.click(screen.getByRole("button", { name: "Find My Vault" }));

    await waitFor(() => {
      const bannerText = screen.getByText("Vault found and ready to sync");
      expect(bannerText).toBeTruthy();
      expect(bannerText.closest("div")?.parentElement?.className).toContain("border-y");
      expect(bannerText.closest("div")?.parentElement?.className).not.toContain("bg-emerald-500/10");
    });
    expect(screen.queryByText(/never read your passwords/i)).toBeNull();

    const pwdInput = screen.getByPlaceholderText(
      "Enter your existing Master Password"
    ) as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: "VaultMaster!2026" } });
    fireEvent.click(screen.getByRole("button", { name: /Download & Unlock/i }));

    await waitFor(() => {
      expect(tauriApi.joinRemoteSyncVault).toHaveBeenCalledWith(
        { type: "local_folder", folder_path: "D:\\CloudSync" },
        "VaultMaster!2026"
      );
      expect(onJoinSuccess).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("displays friendly error message in FormErrorSlot and shakes button when Master Password is wrong", async () => {
    vi.mocked(tauriApi.joinRemoteSyncVault).mockRejectedValueOnce({
      code: "INVALID_MASTER_PASSWORD",
      message: "Wrong password",
    });

    render(
      <JoinSyncModal isOpen={true} onClose={vi.fn()} onJoinSuccess={vi.fn()} />
    );

    fireEvent.click(screen.getByRole("button", { name: "Advanced options" }));
    expect(screen.queryByText(/OAuth Client ID/i)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Synced Folder" }));
    fireEvent.change(screen.getByPlaceholderText(/OneDrive\/PassVisorSync/i), {
      target: { value: "D:\\CloudSync" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find My Vault" }));

    await waitFor(() => {
      const bannerText = screen.getByText("Vault found and ready to sync");
      expect(bannerText).toBeTruthy();
      expect(bannerText.closest("div")?.parentElement?.className).toContain("border-y");
      expect(bannerText.closest("div")?.parentElement?.className).not.toContain("bg-emerald-500/10");
    });
    expect(screen.queryByText(/never read your passwords/i)).toBeNull();

    fireEvent.change(
      screen.getByPlaceholderText("Enter your existing Master Password"),
      { target: { value: "WrongPassword" } }
    );
    fireEvent.click(screen.getByRole("button", { name: /Download & Unlock/i }));

    await waitFor(() => {
      expect(
        screen.getByText("Incorrect Master Password for this synced vault.")
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: /Download & Unlock/i }).className
      ).toContain("animate-shake");
    });
  });
});
