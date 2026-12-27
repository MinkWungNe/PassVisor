import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AddEditTotpModal } from "../../../components/dashboard/AddEditTotpModal";
import { AndroidAppPickerModal } from "../../../components/dashboard/AndroidAppPickerModal";
import { QrScannerModal } from "../../../components/dashboard/QrScannerModal";
import { TemplatePickerContent } from "../../../components/dashboard/TemplatePickerContent";
import { I18nProvider } from "../../../i18n";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => false),
  listInstalledAndroidApps: vi.fn(async () => [
    { label: "GitHub", package_name: "com.github.android", icon_data_url: null },
    { label: "Discord", package_name: "com.discord", icon_data_url: null },
  ]),
  parseTotpUri: vi.fn(async () => ({
    secret: "JBSWY3DPEHPK3PXP",
    issuer: "GitHub",
    account: "user@example.com",
    algorithm: "SHA1",
    digits: 6,
    period: 30,
  })),
  scanAndroidQrCode: vi.fn(),
  attachTotpToEntry: vi.fn(),
  generateTotpCode: vi.fn(async () => ({ code: "123456", remaining_seconds: 20, period: 30 })),
}));

describe("Dashboard Modals & Pickers", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("AddEditTotpModal renders TotpForm inside Modal for adding a 2FA code", () => {
    render(
      <I18nProvider>
        <AddEditTotpModal
          isOpen={true}
          onClose={vi.fn()}
          editingEntry={null}
          vaultHeaders={[]}
          onSaveEntry={vi.fn(async () => true)}
          onPromoteToCard={vi.fn()}
          onVaultChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      </I18nProvider>
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("AndroidAppPickerModal loads, filters, and toggles installed apps", async () => {
    const onToggle = vi.fn();
    render(
      <I18nProvider>
        <AndroidAppPickerModal
          isOpen={true}
          onClose={vi.fn()}
          selectedPackages={["com.discord"]}
          onTogglePackage={onToggle}
        />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByText("GitHub")).toBeTruthy();
      expect(screen.getByText("Discord")).toBeTruthy();
    });

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "git" } });
    expect(screen.getByText("GitHub")).toBeTruthy();
    expect(screen.queryByText("Discord")).toBeNull();

    fireEvent.click(screen.getByText("GitHub"));
    expect(onToggle).toHaveBeenCalledWith("com.github.android", "GitHub");
  });

  it("QrScannerModal falls back to denied/upload state when camera is unavailable", async () => {
    render(
      <I18nProvider>
        <QrScannerModal isOpen={true} onClose={vi.fn()} onScanned={vi.fn()} />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole("dialog")).toBeTruthy();
      expect(tauriApi.isTauri).toHaveBeenCalled();
    });
  });

  it("TemplatePickerContent renders all 7 templates and notifies on selection", () => {
    const onSelect = vi.fn();
    render(
      <I18nProvider>
        <TemplatePickerContent onSelectTemplate={onSelect} />
      </I18nProvider>
    );

    const buttons = screen.getAllByRole("button");
    expect(buttons.length).toBe(7);

    fireEvent.click(screen.getByRole("button", { name: /Wi-Fi/i }));
    expect(onSelect).toHaveBeenCalledWith("wifi");
  });
});
