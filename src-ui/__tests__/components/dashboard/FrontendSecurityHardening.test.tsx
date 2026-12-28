import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EntryForm } from "../../../components/dashboard/EntryForm";
import { EntryDetail } from "../../../components/dashboard/EntryDetail";
import { TotpForm } from "../../../components/dashboard/TotpForm";
import { DeleteLocalVaultModal } from "../../../components/dashboard/DeleteLocalVaultModal";
import { SyncProviderFields } from "../../../components/common/SyncProviderFields";
import { I18nProvider } from "../../../i18n";
import { saveLabelStyle } from "../../../services/labelStyles";
import * as tauriApi from "../../../services/tauriApi";
import { VaultEntry } from "../../../types";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => false),
  deleteLocalVault: vi.fn(),
  listEntryAttachments: vi.fn(async () => []),
  listEntryPasskeys: vi.fn(async () => []),
  addEntryAttachment: vi.fn(),
  deleteEntryAttachment: vi.fn(),
  exportEntryAttachment: vi.fn(),
  deleteEntryPasskey: vi.fn(),
  generateTotpCode: vi.fn(),
  parseTotpUri: vi.fn(),
  scanAndroidQrCode: vi.fn(),
  listInstalledAndroidApps: vi.fn(async () => []),
}));

describe("Frontend Security Hardening Regressions", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
    vi.clearAllMocks();
  });

  it("disables autocomplete, autocorrect, autocapitalize, and spellcheck on Secure Notes and S3 Access Key", () => {
    render(
      <I18nProvider>
        <EntryForm
          onSave={vi.fn(async () => true)}
          onCancel={vi.fn()}
          onOpenGeneratorForField={vi.fn()}
        />
      </I18nProvider>
    );

    const notesArea = document.querySelector("textarea") as HTMLTextAreaElement;
    expect(notesArea).toBeTruthy();
    expect(notesArea.getAttribute("autocomplete")).toBe("off");
    expect(notesArea.getAttribute("autocorrect")).toBe("off");
    expect(notesArea.getAttribute("autocapitalize")).toBe("none");
    expect(notesArea.getAttribute("spellcheck")).toBe("false");

    cleanup();

    render(
      <I18nProvider>
        <SyncProviderFields
          provider="s3_compatible"
          onProviderChange={vi.fn()}
          showAdvanced={true}
          onToggleAdvanced={vi.fn()}
          isBusy={false}
          onClearError={vi.fn()}
          folderPath=""
          onFolderPathChange={vi.fn()}
          onBrowseFolder={vi.fn()}
          webdavUrl=""
          onWebdavUrlChange={vi.fn()}
          webdavUser=""
          onWebdavUserChange={vi.fn()}
          webdavPass=""
          onWebdavPassChange={vi.fn()}
          s3Endpoint=""
          onS3EndpointChange={vi.fn()}
          s3Bucket=""
          onS3BucketChange={vi.fn()}
          s3Region="auto"
          onS3RegionChange={vi.fn()}
          s3Prefix=""
          onS3PrefixChange={vi.fn()}
          s3AccessKey=""
          onS3AccessKeyChange={vi.fn()}
          s3SecretKey=""
          onS3SecretKeyChange={vi.fn()}
          s3PathStyle={true}
          onS3PathStyleChange={vi.fn()}
        />
      </I18nProvider>
    );

    const accessKeyInput = screen.getByLabelText(/Access Key ID/i);
    expect(accessKeyInput.getAttribute("autocomplete")).toBe("off");
    expect(accessKeyInput.getAttribute("autocorrect")).toBe("off");
    expect(accessKeyInput.getAttribute("autocapitalize")).toBe("none");
    expect(accessKeyInput.getAttribute("spellcheck")).toBe("false");
  });

  it("clears persisted custom label styles from localStorage after DeleteLocalVaultModal succeeds", async () => {
    vi.mocked(tauriApi.deleteLocalVault).mockResolvedValueOnce(undefined);
    saveLabelStyle("Crypto Wallets", { color: "amber", iconStyle: "filled" });
    expect(window.localStorage.getItem("passvisor_label_styles_v1")).not.toBeNull();

    const onClose = vi.fn();
    const onDeleted = vi.fn();

    render(
      <I18nProvider>
        <DeleteLocalVaultModal isOpen={true} onClose={onClose} onDeleted={onDeleted} />
      </I18nProvider>
    );

    const pwdInput = document.querySelector("input[type='password']") as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: "MasterPassword123!" } });
    fireEvent.submit(pwdInput.closest("form")!);

    await waitFor(() => {
      expect(tauriApi.deleteLocalVault).toHaveBeenCalledWith("MasterPassword123!");
      expect(window.localStorage.getItem("passvisor_label_styles_v1")).toBeNull();
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
  });

  it("clears cached passkeys in EntryDetail when entry becomes trashed or null", async () => {
    vi.mocked(tauriApi.listEntryPasskeys).mockResolvedValueOnce([
      {
        credential_id: "cred-1",
        rp_id: "github.com",
        rp_name: "GitHub",
        user_name: "octocat",
        user_display_name: "Octocat",
        created_at: 1700000000,
        last_used_at: null,
      },
    ]);

    const entry: VaultEntry = {
      id: "pk-entry-1",
      title: "GitHub",
      category: "login",
      is_favorite: false,
      fields: [],
      created_at: 1000,
      updated_at: 1000,
    };

    const baseProps = {
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onToggleFavorite: vi.fn(),
      onCopy: vi.fn(),
      copiedFieldId: null,
    };

    const { rerender } = render(
      <I18nProvider>
        <EntryDetail entry={entry} {...baseProps} />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/github\.com/)).toBeTruthy();
    });

    // Move to trashed view and back to a new entry returning empty passkeys
    rerender(
      <I18nProvider>
        <EntryDetail entry={entry} isTrashed={true} {...baseProps} />
      </I18nProvider>
    );
    expect(screen.queryByText(/github\.com/)).toBeNull();

    // Ensure passkeys were reset even if an untrashed entry with no passkeys fails fetch
    vi.mocked(tauriApi.listEntryPasskeys).mockImplementationOnce(() => new Promise(() => {}));
    rerender(
      <I18nProvider>
        <EntryDetail entry={{ ...entry, id: "pk-entry-2" }} isTrashed={false} {...baseProps} />
      </I18nProvider>
    );
    expect(screen.queryByText(/github\.com/)).toBeNull();
  });

  it("prevents duplicate EntryForm saves on rapid double-submit and rejects null-byte inputs (FORM-01, FORM-02)", async () => {
    let resolveSave!: (ok: boolean) => void;
    const onSave = vi.fn(() => new Promise<boolean>((r) => { resolveSave = r; }));

    render(
      <I18nProvider>
        <EntryForm
          onSave={onSave}
          onCancel={vi.fn()}
          onOpenGeneratorForField={vi.fn()}
        />
      </I18nProvider>
    );

    const titleInput = screen.getByLabelText(/Item Title/i) as HTMLInputElement;
    const form = titleInput.closest("form")!;

    // Null byte in field value must be blocked client-side before calling onSave
    fireEvent.change(titleInput, { target: { value: "🔐 Emoji Vault Card" } });
    const pwdInput = screen.getByPlaceholderText(/Enter password/i) as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: "bad\0secret" } });
    fireEvent.submit(form);
    expect(onSave).not.toHaveBeenCalled();

    // Valid value + rapid double-submit must invoke onSave only once
    fireEvent.change(pwdInput, { target: { value: "ValidSecret!123" } });
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(onSave).toHaveBeenCalledTimes(1);

    resolveSave(true);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
  });

  it("preserves TotpForm inputs when vaultHeaders refreshes mid-edit and blocks double-submit (FORM-01, FORM-03)", async () => {
    let resolveParse!: (v: { secret: string; issuer: string | null; account: string | null; digits: number; period: number; algorithm: "SHA1" | "SHA256" | "SHA512" }) => void;
    vi.mocked(tauriApi.parseTotpUri).mockImplementation(
      () => new Promise((r) => { resolveParse = r; })
    );
    const onSaveEntry = vi.fn(async () => true);

    const headers1 = [{ id: "h1", title: "GitHub", category: "login", is_favorite: false, updated_at: 100 }];
    const headers2 = [
      ...headers1,
      { id: "h2", title: "Synced Card", category: "login", is_favorite: false, updated_at: 200 },
    ];

    const { rerender } = render(
      <I18nProvider>
        <TotpForm
          editingEntry={null}
          vaultHeaders={headers1}
          onSaveEntry={onSaveEntry}
          onPromoteToCard={vi.fn()}
          onVaultChanged={vi.fn()}
          onNotify={vi.fn()}
          onCancel={vi.fn()}
        />
      </I18nProvider>
    );

    const serviceInput = screen.getByLabelText(/Service Name/i) as HTMLInputElement;
    const secretInput = document.querySelector("input[type='password']") as HTMLInputElement;
    fireEvent.change(serviceInput, { target: { value: "Cloudflare" } });
    fireEvent.change(secretInput, { target: { value: "JBSWY3DPEHPK3PXP" } });

    // Simulate background sync updating vaultHeaders reference while user is typing
    rerender(
      <I18nProvider>
        <TotpForm
          editingEntry={null}
          vaultHeaders={headers2}
          onSaveEntry={onSaveEntry}
          onPromoteToCard={vi.fn()}
          onVaultChanged={vi.fn()}
          onNotify={vi.fn()}
          onCancel={vi.fn()}
        />
      </I18nProvider>
    );

    expect(serviceInput.value).toBe("Cloudflare");
    expect(secretInput.value).toBe("JBSWY3DPEHPK3PXP");

    // Rapid double-submit while parseTotpUri is pending must only invoke parseTotpUri once
    const form = serviceInput.closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);
    expect(tauriApi.parseTotpUri).toHaveBeenCalledTimes(1);

    resolveParse({
      secret: "JBSWY3DPEHPK3PXP",
      issuer: "Cloudflare",
      account: "admin@example.com",
      digits: 6,
      period: 30,
      algorithm: "SHA1",
    });

    await waitFor(() => {
      expect(onSaveEntry).toHaveBeenCalledTimes(1);
    });
  });

  it("disables keyboard caching on EntryForm field values and sanitizes DeleteLocalVaultModal raw errors (FORM-04, ERR-01)", async () => {
    render(
      <I18nProvider>
        <EntryForm
          onSave={vi.fn(async () => true)}
          onCancel={vi.fn()}
          onOpenGeneratorForField={vi.fn()}
        />
      </I18nProvider>
    );

    const usernameInput = screen.getByPlaceholderText(/Enter username/i);
    expect(usernameInput.getAttribute("autocomplete")).toBe("off");
    expect(usernameInput.getAttribute("autocorrect")).toBe("off");
    expect(usernameInput.getAttribute("autocapitalize")).toBe("none");
    expect(usernameInput.getAttribute("spellcheck")).toBe("false");

    cleanup();

    vi.mocked(tauriApi.deleteLocalVault).mockRejectedValueOnce({
      code: "DATABASE_ERROR",
      message: "SQLITE_CANTOPEN: C:\\Users\\secret\\vault.db",
    });

    render(
      <I18nProvider>
        <DeleteLocalVaultModal isOpen={true} onClose={vi.fn()} onDeleted={vi.fn()} />
      </I18nProvider>
    );

    const pwdInput = document.querySelector("input[type='password']") as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: "SomePass123!" } });
    fireEvent.submit(pwdInput.closest("form")!);

    await waitFor(() => {
      expect(screen.queryByText(/SQLITE_CANTOPEN/)).toBeNull();
      expect(screen.queryByText(/vault\.db/)).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    });
  });
});
