import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EntryForm } from "../../../components/dashboard/EntryForm";
import { EntryDetail } from "../../../components/dashboard/EntryDetail";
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
});
