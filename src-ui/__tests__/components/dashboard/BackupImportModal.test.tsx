import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { BackupImportModal } from "../../../components/dashboard/BackupImportModal";
import * as tauriApi from "../../../services/tauriApi";
import * as fileTransfer from "../../../services/fileTransfer";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => true),
  exportVaultWithReauth: vi.fn(),
  previewVaultBackup: vi.fn(),
  importVaultBackup: vi.fn(),
  previewThirdPartyImport: vi.fn(),
  importThirdParty: vi.fn(),
}));

vi.mock("../../../services/fileTransfer", () => ({
  pickSaveBackupPath: vi.fn(),
  pickOpenImportFile: vi.fn(),
}));

describe("BackupImportModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("exports .pvbackup in 2 steps requiring Master Password re-authentication (CRYPTO-03)", async () => {
    vi.mocked(fileTransfer.pickSaveBackupPath).mockResolvedValue("D:\\backups\\vault.pvbackup");
    vi.mocked(tauriApi.exportVaultWithReauth).mockResolvedValue(2048);

    const onNotify = vi.fn();
    const onClose = vi.fn();

    render(
      <BackupImportModal
        isOpen={true}
        onClose={onClose}
        onNotify={onNotify}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Step 2 requires Master Password re-auth + shows backup password reminder
    expect(screen.getByText(/Note:/i)).toBeTruthy();
    const masterInput = screen.getByPlaceholderText(/Enter your current Master Password/i);
    fireEvent.change(masterInput, { target: { value: "MasterSecret!42" } });

    fireEvent.click(screen.getByRole("button", { name: /Choose Location & Export/i }));

    await waitFor(() => {
      expect(tauriApi.exportVaultWithReauth).toHaveBeenCalledWith(
        "D:\\backups\\vault.pvbackup",
        "pv_backup",
        "MasterSecret!42",
        null
      );
      expect(onNotify).toHaveBeenCalledWith("Encrypted backup exported successfully", "info");
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("does not show encrypted-password reminder on Plaintext CSV Step 2", () => {
    render(
      <BackupImportModal
        isOpen={true}
        onClose={vi.fn()}
        onNotify={vi.fn()}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /CSV \(Plaintext\)/i }));
    expect(screen.getByText(/Plaintext CSV is NOT encrypted/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    expect(screen.queryByText(/Note:/i)).toBeNull();
  });

  it("validates custom export password mismatch on Step 2 without calling export IPC", () => {
    render(
      <BackupImportModal
        isOpen={true}
        onClose={vi.fn()}
        onNotify={vi.fn()}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Custom Password/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    const masterInput = screen.getByPlaceholderText(/Enter your current Master Password/i);
    const pwdInput = screen.getByPlaceholderText("At least 8 characters");
    const confirmInput = screen.getByPlaceholderText("Re-enter backup password");

    fireEvent.change(masterInput, { target: { value: "MasterSecret!42" } });
    fireEvent.change(pwdInput, { target: { value: "BackupSecret1!" } });
    fireEvent.change(confirmInput, { target: { value: "BackupSecret2!" } });
    fireEvent.submit(pwdInput.closest("form")!);

    expect(screen.getByRole("alert").textContent).toMatch(/do not match/i);
    expect(tauriApi.exportVaultWithReauth).not.toHaveBeenCalled();
  });

  it("runs 2-step import flow for Chrome CSV with green preview summary and conflict resolution", async () => {
    vi.mocked(fileTransfer.pickOpenImportFile).mockResolvedValue({
      path: "D:\\imports\\chrome.csv",
      displayName: "chrome.csv",
    });
    vi.mocked(tauriApi.previewThirdPartyImport).mockResolvedValue({
      format: "chrome_csv",
      total_entries: 5,
      new_entries: 3,
      conflicts: 2,
      skipped_rows: 1,
    });
    vi.mocked(tauriApi.importThirdParty).mockResolvedValue({
      imported: 3,
      overwritten: 2,
      skipped: 0,
      categories_added: 0,
    });

    const onImported = vi.fn();
    const onNotify = vi.fn();
    const onClose = vi.fn();

    render(
      <BackupImportModal
        isOpen={true}
        onClose={onClose}
        onNotify={onNotify}
        onImported={onImported}
      />
    );

    // Step 1: pick source + file, Continue -> Step 2 automatic inspect
    fireEvent.click(screen.getByRole("tab", { name: /Import Data/i }));
    fireEvent.click(screen.getByRole("button", { name: /Chrome \/ Edge \(CSV\)/i }));
    fireEvent.click(screen.getByRole("button", { name: /Choose File/i }));

    await waitFor(() => {
      expect(screen.getByText("chrome.csv")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));
    expect(screen.getByText(/Inspecting file/i)).toBeTruthy();

    await waitFor(() => {
      expect(screen.getByText(/Found 5 items \(3 new, 2 existing\)/i)).toBeTruthy();
      expect(screen.getByText(/How to handle 2 existing items/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Overwrite existing/i }));
    fireEvent.click(screen.getByRole("button", { name: /Import Now/i }));

    await waitFor(() => {
      expect(tauriApi.importThirdParty).toHaveBeenCalledWith(
        "D:\\imports\\chrome.csv",
        "chrome_csv",
        "overwrite",
        undefined
      );
      expect(onImported).toHaveBeenCalled();
      expect(onNotify).toHaveBeenCalledWith("Imported 3 new, updated 2, skipped 0", "info");
      expect(onClose).toHaveBeenCalled();
    });
  });

  it("reveals smart backup unlock input on Step 2 only when .pvbackup needs custom password", async () => {
    vi.mocked(fileTransfer.pickOpenImportFile).mockResolvedValue({
      path: "D:\\backups\\custom.pvbackup",
      displayName: "custom.pvbackup",
    });
    vi.mocked(tauriApi.previewVaultBackup)
      .mockRejectedValueOnce({ code: "INVALID_MASTER_PASSWORD", message: "Wrong key" })
      .mockRejectedValueOnce({ code: "INVALID_MASTER_PASSWORD", message: "Wrong key" })
      .mockResolvedValueOnce({
        format: "passvisor-backup",
        total_entries: 4,
        new_entries: 4,
        conflicts: 0,
        categories_count: 1,
        exported_at: 1718000000,
      });

    render(
      <BackupImportModal
        isOpen={true}
        onClose={vi.fn()}
        onNotify={vi.fn()}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("tab", { name: /Import Data/i }));
    fireEvent.click(screen.getByRole("button", { name: /Choose File/i }));
    await waitFor(() => expect(screen.getByText("custom.pvbackup")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Auto-try failed -> unlocks password form cleanly with NO premature error
    await waitFor(() => {
      expect(screen.getByPlaceholderText("Enter backup file password")).toBeTruthy();
    });
    expect(screen.queryByRole("alert")).toBeNull();

    // Wrong password attempt displays error alert
    const pwdInput = screen.getByPlaceholderText("Enter backup file password");
    fireEvent.change(pwdInput, { target: { value: "wrongpass" } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & Inspect/i }));

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Incorrect backup password/i);
    });

    // Correct password unlocks and hides conflict selector when conflicts === 0
    fireEvent.change(pwdInput, { target: { value: "rightpass" } });
    fireEvent.click(screen.getByRole("button", { name: /Unlock & Inspect/i }));

    await waitFor(() => {
      expect(screen.getByText(/Found 4 items \(4 new, 0 existing\)/i)).toBeTruthy();
    });
    expect(screen.queryByText(/How to handle/i)).toBeNull();
  });

  it("clears export Master Password when navigating back from Export Step 2 to Step 1", () => {
    render(
      <BackupImportModal
        isOpen={true}
        onClose={vi.fn()}
        onNotify={vi.fn()}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Encrypted JSON/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    const masterInput = screen.getByPlaceholderText(/Enter your current Master Password/i) as HTMLInputElement;
    fireEvent.change(masterInput, { target: { value: "MasterSecret!42" } });
    expect(masterInput.value).toBe("MasterSecret!42");

    fireEvent.click(screen.getByRole("button", { name: /Back/i }));
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    const reopenedMasterInput = screen.getByPlaceholderText(/Enter your current Master Password/i) as HTMLInputElement;
    expect(reopenedMasterInput.value).toBe("");
  });
});
