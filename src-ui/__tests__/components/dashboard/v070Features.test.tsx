import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within } from "@testing-library/react";
import { EntryFormModal } from "../../../components/dashboard/EntryFormModal";
import { CreateCategoryModal } from "../../../components/dashboard/CreateCategoryModal";
import { getLabelStyle } from "../../../services/labelStyles";
import type { VaultEntry } from "../../../types";
import { EntryList } from "../../../components/dashboard/EntryList";
import { BackupImportModal } from "../../../components/dashboard/BackupImportModal";
import { SecurityAuditView } from "../../../components/dashboard/SecurityAuditView";
import * as tauriApi from "../../../services/tauriApi";
import * as fileTransfer from "../../../services/fileTransfer";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => true),
  exportVaultBackup: vi.fn(),
  exportVaultWithReauth: vi.fn(),
  previewVaultBackup: vi.fn(),
  importVaultBackup: vi.fn(),
  previewThirdPartyImport: vi.fn(),
  importThirdParty: vi.fn(),
  analyzeVaultHealth: vi.fn(),
  checkVaultBreaches: vi.fn(),
  listEntryAttachments: vi.fn(async () => []),
}));

vi.mock("../../../services/fileTransfer", () => ({
  pickSaveBackupPath: vi.fn(),
  pickOpenImportFile: vi.fn(),
}));

describe("v0.7.0 UI features", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("picks template first, assigns many-to-many Labels via checklist modal with +N overflow popover, and clears data on Change template", async () => {
    window.localStorage.clear();
    const onSave = vi.fn(async (_entry: VaultEntry, _isNew: boolean) => true);
    render(
      <EntryFormModal
        isOpen={true}
        onClose={vi.fn()}
        customCategories={[
          { id: "c1", name: "Work", created_at: 1000 },
          { id: "c2", name: "Finance", created_at: 1001 },
          { id: "c3", name: "Travel", created_at: 1002 },
          { id: "c4", name: "Family", created_at: 1003 },
        ]}
        onSave={onSave}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    // Step 1: Pure Template Picker (no category-link dropdowns)
    expect(screen.getByText("Choose a Card Template")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Identity/i }));

    // Step 2: EntryForm loaded with Identity fields; type stale title then Change template via dropdown
    expect(screen.getByDisplayValue("Expiration Date")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText(/e\.g\./i), { target: { value: "Stale Passport" } });
    fireEvent.click(screen.getByRole("button", { name: /Change template/i }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Wi-Fi/i }));

    // Form must be completely cleared
    expect((screen.getByPlaceholderText(/e\.g\./i) as HTMLInputElement).value).toBe("");
    expect(screen.getByDisplayValue("Network Name (SSID)")).toBeTruthy();

    // Open compact Label multi-select dropdown and select 4 labels -> shows 3 + "+1"
    fireEvent.click(screen.getByRole("button", { name: "Labels" }));
    fireEvent.click(screen.getByRole("option", { name: "Work" }));
    fireEvent.click(screen.getByRole("option", { name: "Finance" }));
    fireEvent.click(screen.getByRole("option", { name: "Travel" }));
    fireEvent.click(screen.getByRole("option", { name: "Family" }));
    fireEvent.keyDown(document, { key: "Escape" });

    // Overflow "+1" button opens the multi-select dropdown showing "Family"
    const overflowBtn = screen.getByRole("button", { name: "1 more labels" });
    expect(overflowBtn.textContent).toBe("+1");
    fireEvent.click(overflowBtn);
    expect(within(screen.getByRole("listbox", { name: "Select Labels" })).getByText("Family")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });

    const titleInput = screen.getByPlaceholderText(/e\.g\./i);
    fireEvent.change(titleInput, { target: { value: "Office WiFi" } });
    fireEvent.click(screen.getByRole("button", { name: /Create Item/i }));

    await waitFor(() => {
      expect(onSave).toHaveBeenCalledTimes(1);
      const saved = onSave.mock.calls[0][0];
      expect(saved.template).toBe("wifi");
      expect(saved.category).toBe("wifi");
      expect(saved.categories).toEqual(["wifi", "Work", "Finance", "Travel", "Family"]);
    });
  });

  it("supports sort dropdown and bulk selection actions in EntryList", async () => {
    const onSortChange = vi.fn();
    const onBulkSoftDelete = vi.fn(async () => 2);
    render(
      <EntryList
        headers={[
          { id: "e1", title: "Alpha", category: "login", categories: ["login", "Work"], is_favorite: false, updated_at: 100 },
          { id: "e2", title: "Beta", category: "note", template: "wifi", is_favorite: true, updated_at: 200 },
        ]}
        selectedId={null}
        onSelectId={vi.fn()}
        searchQuery=""
        onSearchChange={vi.fn()}
        onAddNew={vi.fn()}
        isLoading={false}
        sortBy="favorites_first"
        onSortChange={onSortChange}
        onBulkSoftDelete={onBulkSoftDelete}
      />
    );

    expect(screen.getByText("Work")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Sort" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: "Title A → Z" }));
    expect(onSortChange).toHaveBeenCalledWith("title_asc");

    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(onBulkSoftDelete).toHaveBeenCalledWith(["e1", "e2"]);
    });
  });

  it("requires Master Password re-auth and shows warning for Plaintext CSV export", async () => {
    vi.mocked(fileTransfer.pickSaveBackupPath).mockResolvedValue("D:\\vault.csv");
    vi.mocked(tauriApi.exportVaultWithReauth).mockResolvedValue(512);

    render(
      <BackupImportModal
        isOpen={true}
        onClose={vi.fn()}
        onNotify={vi.fn()}
        onImported={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "CSV (Plaintext)" }));
    expect(screen.getByText(/NOT encrypted/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Continue/i }));

    // Submitting without master password must show error and not call IPC
    const masterInput = screen.getByPlaceholderText(/Enter your current Master Password/i);
    fireEvent.submit(masterInput.closest("form")!);
    expect(screen.getByRole("alert").textContent).toMatch(/Master Password/i);
    expect(tauriApi.exportVaultWithReauth).not.toHaveBeenCalled();

    fireEvent.change(masterInput, { target: { value: "MyMaster!1" } });
    fireEvent.submit(masterInput.closest("form")!);

    await waitFor(() => {
      expect(tauriApi.exportVaultWithReauth).toHaveBeenCalledWith(
        "D:\\vault.csv",
        "plaintext_csv",
        "MyMaster!1",
        null
      );
    });
  });

  it("displays expired and expiring_soon alerts in SecurityAuditView", async () => {
    vi.mocked(tauriApi.analyzeVaultHealth).mockResolvedValue({
      score: 85,
      total_entries: 2,
      login_entries: 0,
      passwords_analyzed: 0,
      weak: [],
      reused: [],
      stale: [],
      missing_2fa: [],
      expired: [
        {
          entry_id: "id-1",
          entry_title: "Old Passport",
          entry_category: "identity",
          field_label: "Expiration Date",
          entropy: null,
          reuse_group_size: null,
          age_days: null,
          breach_count: null,
          days_until_expiry: -12,
          expiry_date: "2020-01-01",
        },
      ],
      expiring_soon: [
        {
          entry_id: "ssh-1",
          entry_title: "Prod API Token",
          entry_category: "ssh_key",
          field_label: "Expiration Date",
          entropy: null,
          reuse_group_size: null,
          age_days: null,
          breach_count: null,
          days_until_expiry: 7,
          expiry_date: "2026-12-31",
        },
      ],
      analyzed_at: 1700000000,
    });

    render(<SecurityAuditView isUnlocked={true} onOpenEntry={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText("Old Passport")).toBeTruthy();
      expect(screen.getByText("Prod API Token")).toBeTruthy();
      expect(screen.getByText("Expired 12d ago")).toBeTruthy();
      expect(screen.getByText("Expires in 7d")).toBeTruthy();
    });
  });

  it("persists chosen Label color and filled icon style when creating a Label", async () => {
    window.localStorage.clear();
    const onCreateCategory = vi.fn(async (name: string) => ({ id: "c-vip", name, created_at: 1000 }));
    const onCreated = vi.fn();
    render(
      <CreateCategoryModal
        isOpen={true}
        onClose={vi.fn()}
        existingNames={[]}
        onCreateCategory={onCreateCategory}
        onCreated={onCreated}
      />
    );

    const input = screen.getByPlaceholderText(/Banking/i);
    fireEvent.change(input, { target: { value: "VIP" } });
    fireEvent.click(screen.getByRole("button", { name: "Color emerald" }));
    fireEvent.click(screen.getByRole("button", { name: "Filled" }));
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(onCreateCategory).toHaveBeenCalledWith("VIP");
      expect(onCreated).toHaveBeenCalledTimes(1);
      expect(getLabelStyle("VIP")).toEqual({ color: "emerald", iconStyle: "filled" });
    });
  });
});
