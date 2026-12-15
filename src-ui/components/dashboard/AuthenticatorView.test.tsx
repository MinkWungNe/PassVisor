import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { AuthenticatorView } from "./AuthenticatorView";
import * as tauriApi from "../../services/tauriApi";

vi.mock("../../services/tauriApi", () => ({
  isTauri: vi.fn(() => true),
  listTotpCodes: vi.fn(),
  getEntry: vi.fn(),
  parseTotpUri: vi.fn(),
  linkTotpToEntry: vi.fn(),
}));

describe("AuthenticatorView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders standalone and linked 2FA items, copies on card click, opens linked card, and isolates invalid secrets", async () => {
    vi.mocked(tauriApi.listTotpCodes).mockResolvedValue([
      {
        entry_id: "card-gh",
        entry_title: "GitHub",
        entry_category: "login",
        is_standalone: false,
        is_favorite: true,
        field_id: "f-gh-totp",
        field_label: "2FA",
        account_hint: "octocat@github.com",
        issuer: "GitHub",
        code: "482915",
        digits: 6,
        period: 30,
        remaining_seconds: 22,
        is_invalid: false,
      },
      {
        entry_id: "solo-vpn",
        entry_title: "Company VPN",
        entry_category: "totp",
        is_standalone: true,
        is_favorite: false,
        field_id: "f-vpn-totp",
        field_label: "2FA Authenticator",
        account_hint: "alex@corp.io",
        issuer: "CorpVPN",
        code: "739204",
        digits: 6,
        period: 30,
        remaining_seconds: 15,
        is_invalid: false,
      },
      {
        entry_id: "bad-card",
        entry_title: "Broken Service",
        entry_category: "totp",
        is_standalone: true,
        is_favorite: false,
        field_id: "f-bad",
        field_label: "2FA",
        account_hint: null,
        issuer: null,
        code: null,
        digits: 6,
        period: 30,
        remaining_seconds: 0,
        is_invalid: true,
      },
    ]);

    const onCopy = vi.fn();
    const onOpenLinkedEntry = vi.fn();
    const onDeleteStandalone = vi.fn();

    render(
      <AuthenticatorView
        isUnlocked={true}
        vaultHeaders={[{ id: "card-gh", title: "GitHub", category: "login", is_favorite: true, updated_at: 1000 }]}
        copiedFieldId={null}
        onCopy={onCopy}
        onOpenLinkedEntry={onOpenLinkedEntry}
        onSaveEntry={vi.fn(async () => true)}
        onDeleteStandalone={onDeleteStandalone}
        onToggleFavoriteStandalone={vi.fn(async () => {})}
        onPromoteToCard={vi.fn()}
        onVaultChanged={vi.fn()}
        onNotify={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("482 915")).toBeTruthy();
      expect(screen.getByText("739 204")).toBeTruthy();
      expect(screen.getByText("Invalid secret")).toBeTruthy();
    });

    // Clicking anywhere on item card copies sensitive OTP
    fireEvent.click(screen.getByLabelText("Copy 2FA code for GitHub"));
    expect(onCopy).toHaveBeenCalledWith("482915", "totp_hub_card-gh_f-gh-totp", true);

    // Clicking open-card button navigates without triggering copy
    onCopy.mockClear();
    fireEvent.click(screen.getByLabelText("Open linked card"));
    expect(onOpenLinkedEntry).toHaveBeenCalledWith("card-gh");
    expect(onCopy).not.toHaveBeenCalled();

    // Search filters entries immediately
    const searchInput = screen.getByPlaceholderText("Search 2FA services or accounts...");
    fireEvent.change(searchInput, { target: { value: "alex@corp.io" } });
    expect(screen.queryByText("GitHub")).toBeNull();
    expect(screen.getByText("Company VPN")).toBeTruthy();
  });
});
