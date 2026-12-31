import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { SyncSettingsModal } from "../../../components/dashboard/SyncSettingsModal";
import * as tauriApi from "../../../services/tauriApi";
import * as fileTransfer from "../../../services/fileTransfer";

vi.mock("../../../services/tauriApi", () => ({
  configureSyncLocalFolder: vi.fn(),
  configureSyncWebDav: vi.fn(),
  configureSyncS3: vi.fn(),
  startGDriveOAuth: vi.fn(),
  startOneDriveOAuth: vi.fn(),
  replaceLocalVaultWithPendingSync: vi.fn(),
  overwriteRemoteVaultWithPendingSync: vi.fn(),
  cancelPendingReplaceSync: vi.fn(),
  confirmUseLocalVaultForPendingSync: vi.fn(),
  resetAndCreateVaultForPendingSync: vi.fn(),
}));

vi.mock("../../../services/fileTransfer", () => ({
  pickSyncFolder: vi.fn(),
}));

describe("SyncSettingsModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fileTransfer.pickSyncFolder).mockResolvedValue("D:\\OneDrive\\PassVisorSync");
    vi.mocked(tauriApi.configureSyncLocalFolder).mockResolvedValue({
      configured: true,
      provider_type: "local_folder",
      provider_label: "D:\\OneDrive\\PassVisorSync",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 1,
    });
    vi.mocked(tauriApi.configureSyncWebDav).mockResolvedValue({
      configured: true,
      provider_type: "web_dav",
      provider_label: "https://cloud.example.com/dav",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 1,
    });
    vi.mocked(tauriApi.startGDriveOAuth).mockResolvedValue({
      configured: true,
      provider_type: "g_drive",
      provider_label: "user@example.com",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 1,
    });
    vi.mocked(tauriApi.replaceLocalVaultWithPendingSync).mockResolvedValue({
      vault_id: "remote-vault-b",
      imported_entries: 3,
      imported_categories: 1,
      synced_at: 1700000000,
    });
    vi.mocked(tauriApi.overwriteRemoteVaultWithPendingSync).mockResolvedValue({
      configured: true,
      provider_type: "g_drive",
      provider_label: "user@example.com",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 1,
    });
    vi.mocked(tauriApi.cancelPendingReplaceSync).mockResolvedValue(undefined);
    vi.mocked(tauriApi.confirmUseLocalVaultForPendingSync).mockResolvedValue({
      configured: true,
      provider_type: "g_drive",
      provider_label: "user@example.com",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 1,
    });
    vi.mocked(tauriApi.resetAndCreateVaultForPendingSync).mockResolvedValue({
      configured: true,
      provider_type: "g_drive",
      provider_label: "user@example.com",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    cleanup();
  });

  it("shows Google Drive by default with Advanced options collapsed, and connects Google Drive", async () => {
    const onConfigured = vi.fn();
    const onClose = vi.fn();

    render(
      <SyncSettingsModal isOpen={true} onClose={onClose} onConfigured={onConfigured} />
    );

    // Google Drive is primary & visible; Local Folder / WebDAV are collapsed inside Advanced options
    expect(screen.getByRole("button", { name: "Connect Google Drive" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Choose Folder" })).toBeNull();
    expect(screen.queryByRole("button", { name: "WebDAV" })).toBeNull();
    expect(screen.queryByText(/never read your passwords/i)).toBeNull();
    expect(screen.queryByText(/App Data/i)).toBeNull();
    expect(document.querySelector('svg[data-icon="google-drive"]')).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));
    await waitFor(() => {
      expect(tauriApi.startGDriveOAuth).toHaveBeenCalledWith(null, null);
      expect(onConfigured).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("expands Advanced options for Local Folder and WebDAV without any OAuth Client ID UI", async () => {
    const onConfigured = vi.fn();
    render(
      <SyncSettingsModal isOpen={true} onClose={vi.fn()} onConfigured={onConfigured} />
    );

    const advToggle = screen.getByRole("button", { name: "Advanced options" });
    fireEvent.click(advToggle);

    // Custom Google OAuth Client ID UI must never be rendered on Desktop or Mobile
    expect(screen.queryByText(/OAuth Client ID/i)).toBeNull();

    // Configure Local Folder
    fireEvent.click(screen.getByRole("button", { name: "Synced Folder" }));
    fireEvent.click(screen.getByRole("button", { name: "Choose Folder" }));
    await waitFor(() => {
      expect((screen.getByPlaceholderText(/OneDrive\/PassVisorSync/i) as HTMLInputElement).value).toBe(
        "D:\\OneDrive\\PassVisorSync"
      );
    });
    fireEvent.click(screen.getByRole("button", { name: /Connect & Sync/i }));
    await waitFor(() => {
      expect(tauriApi.configureSyncLocalFolder).toHaveBeenCalledWith(
        "D:\\OneDrive\\PassVisorSync"
      );
    });

    // Switch to WebDAV inside Advanced options
    fireEvent.click(screen.getByRole("button", { name: "WebDAV" }));
    fireEvent.change(screen.getByPlaceholderText(/cloud\.example\.com/i), {
      target: { value: "https://nas.local/dav" },
    });
    fireEvent.change(screen.getByPlaceholderText("your-username"), {
      target: { value: "alice" },
    });
    fireEvent.change(screen.getByPlaceholderText("Enter WebDAV password"), {
      target: { value: "app-pass-1" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Connect & Sync/i }));

    await waitFor(() => {
      expect(tauriApi.configureSyncWebDav).toHaveBeenCalledWith(
        "https://nas.local/dav",
        "alice",
        "app-pass-1"
      );
    });
  });

  it("prompts warning + Master Password confirmation on vault mismatch, and shows regular errors in FormErrorSlot", async () => {
    vi.mocked(tauriApi.startGDriveOAuth).mockRejectedValueOnce({
      code: "SYNC_AUTH_EXPIRED",
      message: "Auth expired",
    });

    const onVaultReplaced = vi.fn();
    const onClose = vi.fn();

    render(
      <SyncSettingsModal
        isOpen={true}
        onClose={onClose}
        onConfigured={vi.fn()}
        onVaultReplaced={onVaultReplaced}
      />
    );

    // Regular auth error renders in FormErrorSlot and shakes the submit button
    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));
    await waitFor(() => {
      expect(
        screen.getByText(/Storage authorization expired or was rejected/i)
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Connect Google Drive" }).className
      ).toContain("animate-shake");
    });

    // Vault mismatch shows 2 choices: use remote vault or keep local & overwrite remote
    vi.mocked(tauriApi.startGDriveOAuth).mockRejectedValueOnce({
      code: "SYNC_VAULT_MISMATCH",
      message: "Vault mismatch",
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));

    await waitFor(() => {
      expect(screen.getByText("Existing Vault Found on Account")).toBeTruthy();
      expect(screen.getByText("Keep This Device's Vault")).toBeTruthy();
    });

    // Choose "Use Account's Vault" -> enters Master Password confirmation step
    fireEvent.click(screen.getByRole("button", { name: /Use Account's Vault/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/replace the passwords currently on this device/i)
      ).toBeTruthy();
    });

    // Wrong password shows error in FormErrorSlot & shakes danger submit
    vi.mocked(tauriApi.replaceLocalVaultWithPendingSync).mockRejectedValueOnce({
      code: "INVALID_MASTER_PASSWORD",
      message: "Wrong password",
    });
    const pwdInput = screen.getByPlaceholderText("Enter Master Password to verify & download");
    fireEvent.change(pwdInput, { target: { value: "wrong-pass" } });
    fireEvent.click(screen.getByRole("button", { name: "Use Account's Vault" }));

    await waitFor(() => {
      expect(
        screen.getByText("Incorrect Master Password for this synced vault.")
      ).toBeTruthy();
      expect(
        screen.getByRole("button", { name: "Use Account's Vault" }).className
      ).toContain("animate-shake");
    });

    // Correct password completes atomic replacement
    fireEvent.change(
      screen.getByPlaceholderText("Enter Master Password to verify & download"),
      { target: { value: "VaultBPass!99" } }
    );
    fireEvent.click(screen.getByRole("button", { name: "Use Account's Vault" }));

    await waitFor(() => {
      expect(tauriApi.replaceLocalVaultWithPendingSync).toHaveBeenLastCalledWith(
        "VaultBPass!99"
      );
      expect(onVaultReplaced).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("allows keeping local vault and overwriting remote vault on SYNC_VAULT_MISMATCH", async () => {
    vi.mocked(tauriApi.startGDriveOAuth).mockRejectedValueOnce({
      code: "SYNC_VAULT_MISMATCH",
      message: "Vault mismatch",
    });

    const onConfigured = vi.fn();
    const onClose = vi.fn();

    render(
      <SyncSettingsModal
        isOpen={true}
        onClose={onClose}
        onConfigured={onConfigured}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));

    await waitFor(() => {
      expect(screen.getByText("Keep This Device's Vault")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Keep This Device's Vault/i }));

    await waitFor(() => {
      expect(screen.getByText("Overwrite Account's Vault?")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: "Keep Local & Overwrite Account" }));

    await waitFor(() => {
      expect(tauriApi.overwriteRemoteVaultWithPendingSync).toHaveBeenCalledTimes(1);
      expect(onConfigured).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it("shows 2 explicit choices on SYNC_REMOTE_EMPTY: use current vault or erase & create fresh vault", async () => {
    vi.mocked(tauriApi.startGDriveOAuth).mockRejectedValueOnce({
      code: "SYNC_REMOTE_EMPTY",
      message: "Remote empty",
    });

    const onConfigured = vi.fn();
    const onVaultResetForSync = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <SyncSettingsModal
        isOpen={true}
        onClose={onClose}
        onConfigured={onConfigured}
        onVaultResetForSync={onVaultResetForSync}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));

    await waitFor(() => {
      expect(screen.getByText("No Vault Found on This Account")).toBeTruthy();
    });

    // Branch 1: Use Current Vault
    fireEvent.click(screen.getByText("Use Current Vault"));
    await waitFor(() => {
      expect(tauriApi.confirmUseLocalVaultForPendingSync).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onConfigured).toHaveBeenCalledTimes(1);
    });

    // Branch 2: Re-open and choose Start Fresh for This Account
    rerender(
      <SyncSettingsModal
        isOpen={false}
        onClose={onClose}
        onConfigured={onConfigured}
        onVaultResetForSync={onVaultResetForSync}
      />
    );
    rerender(
      <SyncSettingsModal
        isOpen={true}
        onClose={onClose}
        onConfigured={onConfigured}
        onVaultResetForSync={onVaultResetForSync}
      />
    );

    vi.mocked(tauriApi.startGDriveOAuth).mockRejectedValueOnce({
      code: "SYNC_REMOTE_EMPTY",
      message: "Remote empty",
    });
    fireEvent.click(screen.getByRole("button", { name: "Connect Google Drive" }));
    await waitFor(() => {
      expect(screen.getByText("Start Fresh for This Account")).toBeTruthy();
    });

    fireEvent.click(screen.getByText("Start Fresh for This Account"));
    fireEvent.change(screen.getByPlaceholderText("At least 8 characters"), {
      target: { value: "NewFreshPass!2026" },
    });
    fireEvent.change(screen.getByPlaceholderText("Re-enter new Master Password"), {
      target: { value: "NewFreshPass!2026" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Erase Local & Create New Vault" }));

    await waitFor(() => {
      expect(tauriApi.resetAndCreateVaultForPendingSync).toHaveBeenCalledWith("NewFreshPass!2026");
      expect(onVaultResetForSync).toHaveBeenCalledTimes(1);
    });
  });

  it("prevents duplicate OAuth calls when submitting OneDrive form twice concurrently (SYNC-09)", async () => {
    let resolveOAuth: ((v: any) => void) | undefined;
    vi.mocked(tauriApi.startOneDriveOAuth).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveOAuth = resolve;
        })
    );

    render(
      <SyncSettingsModal
        isOpen={true}
        onClose={vi.fn()}
        onConfigured={vi.fn()}
        currentStatus={{
          configured: true,
          provider_type: "one_drive",
          provider_label: "alice@example.test",
          last_synced_at: null,
          last_error: null,
          is_syncing: false,
          pending_changes: 0,
        }}
      />
    );

    const form = document.querySelector("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(tauriApi.startOneDriveOAuth).toHaveBeenCalledTimes(1);

    resolveOAuth?.({
      configured: true,
      provider_type: "one_drive",
      provider_label: "alice@example.test",
      last_synced_at: null,
      last_error: null,
      is_syncing: false,
      pending_changes: 0,
    });
    await waitFor(() => {
      expect(tauriApi.startOneDriveOAuth).toHaveBeenCalledTimes(1);
    });
  });
});
