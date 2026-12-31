import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react";
import { AuthenticatorView } from "../../../components/dashboard/AuthenticatorView";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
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
        onClose={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("482 915")).toBeTruthy();
      expect(screen.getByText("739 204")).toBeTruthy();
      expect(screen.getByText("Invalid secret")).toBeTruthy();
    });

    // Desktop header omits Back to items button and renders 1-line "<Service>: <Account>" on cards
    expect(screen.queryByRole("button", { name: "Back to items" })).toBeNull();
    expect(screen.getByText(": octocat@github.com")).toBeTruthy();
    expect(screen.getByText(": alex@corp.io")).toBeTruthy();

    // Clicking anywhere on item card copies sensitive OTP
    fireEvent.click(screen.getByLabelText("Copy 2FA code for GitHub"));
    expect(onCopy).toHaveBeenCalledWith("482915", "totp_hub_card-gh_f-gh-totp", true);

    // Clicking open-card button navigates without triggering copy
    onCopy.mockClear();
    fireEvent.click(screen.getByLabelText("Open linked card"));
    expect(onOpenLinkedEntry).toHaveBeenCalledWith("card-gh");
    expect(onCopy).not.toHaveBeenCalled();

    // Search filters entries immediately
    const searchInput = screen.getByPlaceholderText("Search...");
    fireEvent.change(searchInput, { target: { value: "alex@corp.io" } });
    expect(screen.queryByText("GitHub")).toBeNull();
    expect(screen.getByText("Company VPN")).toBeTruthy();

    // Standalone badge is removed; standalone cards expose a single More actions menu
    expect(screen.queryByText("2FA only")).toBeNull();
    onCopy.mockClear();
    fireEvent.click(screen.getByRole("button", { name: "More actions" }));
    expect(onCopy).not.toHaveBeenCalled();

    expect(screen.getByRole("menuitem", { name: "Add to Favorites" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Edit or link 2FA" })).toBeTruthy();
    fireEvent.click(screen.getByRole("menuitem", { name: "Delete 2FA" }));
    expect(onDeleteStandalone).toHaveBeenCalledWith("solo-vpn", "Company VPN");
  });

  it("renders a single FAB on mobile and removes the inline Add 2FA header button", async () => {
    vi.mocked(tauriApi.listTotpCodes).mockResolvedValue([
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
    ]);

    render(
      <AuthenticatorView
        isUnlocked={true}
        vaultHeaders={[]}
        copiedFieldId={null}
        onCopy={vi.fn()}
        onOpenLinkedEntry={vi.fn()}
        onSaveEntry={vi.fn(async () => true)}
        onDeleteStandalone={vi.fn()}
        onToggleFavoriteStandalone={vi.fn(async () => {})}
        onPromoteToCard={vi.fn()}
        onVaultChanged={vi.fn()}
        onNotify={vi.fn()}
        isMobile={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("739 204")).toBeTruthy();
    });

    const addFab = screen.getByRole("button", { name: "Add 2FA" });
    expect(addFab.className).toContain("rounded-full");
    expect(screen.getAllByRole("button", { name: "Add 2FA" })).toHaveLength(1);

    fireEvent.click(addFab);
    expect(screen.getByRole("menuitem", { name: "Scan QR code" })).toBeTruthy();
    const manualItem = screen.getByRole("menuitem", { name: "Enter setup key" });
    fireEvent.click(manualItem);
    await waitFor(() => {
      expect(screen.getByText("Service Name")).toBeTruthy();
    });
  });

  it("delegates FAB manual entry to external full-screen handler on mobile when provided", async () => {
    vi.mocked(tauriApi.listTotpCodes).mockResolvedValue([]);
    const onOpenAddTotp = vi.fn();

    render(
      <AuthenticatorView
        isUnlocked={true}
        vaultHeaders={[]}
        copiedFieldId={null}
        onCopy={vi.fn()}
        onOpenLinkedEntry={vi.fn()}
        onSaveEntry={vi.fn(async () => true)}
        onDeleteStandalone={vi.fn()}
        onToggleFavoriteStandalone={vi.fn(async () => {})}
        onPromoteToCard={vi.fn()}
        onVaultChanged={vi.fn()}
        onNotify={vi.fn()}
        onOpenAddTotp={onOpenAddTotp}
        isMobile={true}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("No 2FA Codes Yet")).toBeTruthy();
    });

    const addButtons = screen.getAllByRole("button", { name: "Add 2FA" });
    fireEvent.click(addButtons[addButtons.length - 1]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Enter setup key" }));
    expect(onOpenAddTotp).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("automatically refreshes TOTP codes when countdown reaches 0", async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(tauriApi.listTotpCodes)
        .mockResolvedValueOnce([
          {
            entry_id: "t-expiring",
            entry_title: "GitHub",
            entry_category: "totp",
            is_standalone: true,
            is_favorite: false,
            field_id: "f-1",
            field_label: "2FA Authenticator",
            issuer: "GitHub",
            account_hint: "dev@example.com",
            code: "111222",
            remaining_seconds: 1,
            period: 30,
            digits: 6,
            is_invalid: false,
          },
        ])
        .mockResolvedValueOnce([
          {
            entry_id: "t-expiring",
            entry_title: "GitHub",
            entry_category: "totp",
            is_standalone: true,
            is_favorite: false,
            field_id: "f-1",
            field_label: "2FA Authenticator",
            issuer: "GitHub",
            account_hint: "dev@example.com",
            code: "999888",
            remaining_seconds: 30,
            period: 30,
            digits: 6,
            is_invalid: false,
          },
        ]);

      render(
        <AuthenticatorView
          isUnlocked={true}
          vaultHeaders={[]}
          copiedFieldId={null}
          onCopy={vi.fn()}
          onOpenLinkedEntry={vi.fn()}
          onSaveEntry={vi.fn(async () => true)}
          onDeleteStandalone={vi.fn()}
          onToggleFavoriteStandalone={vi.fn(async () => {})}
          onPromoteToCard={vi.fn()}
          onVaultChanged={vi.fn()}
          onNotify={vi.fn()}
        />
      );

      await act(async () => {
        await Promise.resolve();
      });
      expect(screen.getByText("111 222")).toBeTruthy();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(1100);
        await Promise.resolve();
      });
      expect(tauriApi.listTotpCodes).toHaveBeenCalledTimes(2);
      expect(screen.getByText("999 888")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
