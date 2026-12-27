import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { TotpForm } from "../../../components/dashboard/TotpForm";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => false),
  getEntry: vi.fn(),
  linkTotpToEntry: vi.fn(),
  parseTotpUri: vi.fn(),
  scanAndroidQrCode: vi.fn(),
}));

describe("TotpForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(tauriApi.parseTotpUri).mockResolvedValue({
      secret: "JBSWY3DPEHPK3PXP",
      issuer: "GitHub",
      account: "octocat",
      algorithm: "SHA1",
      digits: 6,
      period: 30,
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("validates manual creation with FormErrorSlot + shake and keeps compact QR scanner action", async () => {
    const onSaveEntry = vi.fn(async () => true);
    const onCancel = vi.fn();

    render(
      <TotpForm
        editingEntry={null}
        vaultHeaders={[]}
        onSaveEntry={onSaveEntry}
        onPromoteToCard={vi.fn()}
        onVaultChanged={vi.fn()}
        onNotify={vi.fn()}
        onCancel={onCancel}
        isMobilePage={true}
      />
    );

    expect(screen.getByRole("button", { name: "Scan QR Code" })).toBeTruthy();

    // Submitting empty secret triggers FormErrorSlot + button shake
    fireEvent.click(screen.getByRole("button", { name: "Save 2FA" }));
    await waitFor(() => {
      expect(screen.getByText(/Please enter a valid Base32 secret/i)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Save 2FA" }).className).toContain(
        "animate-shake"
      );
    });

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Discord/i), {
      target: { value: "GitHub" },
    });
    fireEvent.change(screen.getByPlaceholderText(/Scan QR or paste Base32 secret/i), {
      target: { value: "JBSWY3DPEHPK3PXP" },
    });

    fireEvent.click(screen.getByRole("button", { name: "Save 2FA" }));
    await waitFor(() => {
      expect(onSaveEntry).toHaveBeenCalledTimes(1);
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });

  it("hides Service Name and Secret inputs, shows Code name label, and saves changes in edit mode", async () => {
    const onSaveEntry = vi.fn(async () => true);
    const onCancel = vi.fn();

    render(
      <TotpForm
        editingEntry={{
          id: "solo-edit-1",
          title: "GitHub",
          category: "totp",
          is_favorite: true,
          fields: [
            {
              id: "f-acc",
              label: "Account",
              field_type: "text",
              value: "old@github.com",
            },
            {
              id: "f-totp",
              label: "2FA Authenticator",
              field_type: "totp",
              value: "otpauth://totp/GitHub:old@github.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub",
            },
          ],
          created_at: 1000,
          updated_at: 1000,
        }}
        vaultHeaders={[]}
        onSaveEntry={onSaveEntry}
        onPromoteToCard={vi.fn()}
        onVaultChanged={vi.fn()}
        onNotify={vi.fn()}
        onCancel={onCancel}
      />
    );

    // Service Name display, Service input, and Secret input are not shown in edit mode
    expect(screen.queryByText("GitHub")).toBeNull();
    expect(screen.queryByPlaceholderText(/e\.g\. Discord/i)).toBeNull();
    expect(screen.queryByPlaceholderText(/Scan QR or paste Base32 secret/i)).toBeNull();
    expect(screen.getByText("Code name")).toBeTruthy();

    const accountInput = screen.getByPlaceholderText(/e\.g\. alex@company\.com/i) as HTMLInputElement;
    expect(accountInput.value).toBe("old@github.com");

    fireEvent.change(accountInput, { target: { value: "work@corp.io" } });
    fireEvent.click(screen.getByRole("button", { name: "Save 2FA" }));

    await waitFor(() => {
      expect(onSaveEntry).toHaveBeenCalledTimes(1);
      const savedEntry = (onSaveEntry.mock.calls[0] as unknown as [any, boolean])[0];
      expect(savedEntry.title).toBe("GitHub");
      expect(savedEntry.fields.find((f: any) => f.field_type === "text")?.value).toBe("work@corp.io");
      expect(savedEntry.fields.find((f: any) => f.field_type === "totp")?.value).toBe(
        "otpauth://totp/GitHub:old@github.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub"
      );
      expect(onCancel).toHaveBeenCalledTimes(1);
    });
  });
});
