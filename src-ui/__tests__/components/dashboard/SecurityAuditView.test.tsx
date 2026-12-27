import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { SecurityAuditView } from "../../../components/dashboard/SecurityAuditView";
import { I18nProvider } from "../../../i18n";
import * as tauriApi from "../../../services/tauriApi";
import { BreachCheckReport, VaultHealthReport } from "../../../types";

vi.mock("../../../services/tauriApi", async () => {
  const actual = await vi.importActual<typeof import("../../../services/tauriApi")>(
    "../../../services/tauriApi"
  );
  return {
    ...actual,
    analyzeVaultHealth: vi.fn(),
    checkVaultBreaches: vi.fn(),
  };
});

const sampleHealthReport: VaultHealthReport = {
  score: 64,
  total_entries: 3,
  login_entries: 2,
  passwords_analyzed: 2,
  weak: [
    {
      entry_id: "e-weak",
      entry_title: "Forum Account",
      entry_category: "login",
      field_label: "Password",
      entropy: 24,
      reuse_group_size: null,
      age_days: null,
      breach_count: null,
    },
  ],
  reused: [],
  stale: [],
  missing_2fa: [
    {
      entry_id: "e-weak",
      entry_title: "Forum Account",
      entry_category: "login",
      field_label: null,
      entropy: null,
      reuse_group_size: null,
      age_days: null,
      breach_count: null,
    },
  ],
  analyzed_at: 1775000000,
};

describe("SecurityAuditView", () => {
  beforeEach(() => {
    vi.mocked(tauriApi.analyzeVaultHealth).mockResolvedValue(sampleHealthReport);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("runs offline audit on mount without auto-calling HIBP, filters issues, and opens target card", async () => {
    const onOpenEntry = vi.fn();

    render(
      <I18nProvider>
        <SecurityAuditView isUnlocked={true} onOpenEntry={onOpenEntry} />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(tauriApi.analyzeVaultHealth).toHaveBeenCalledTimes(1);
    });
    expect(tauriApi.checkVaultBreaches).not.toHaveBeenCalled();

    expect(await screen.findByText("64")).toBeTruthy();
    expect(screen.getAllByText("Forum Account").length).toBeGreaterThan(0);

    // Filter down to Weak only and click Review Item
    fireEvent.click(screen.getByRole("button", { name: /Weak/i }));
    const fixBtns = screen.getAllByRole("button", { name: /Review Item/i });
    expect(fixBtns).toHaveLength(1);
    fireEvent.click(fixBtns[0]);
    expect(onOpenEntry).toHaveBeenCalledWith("e-weak");
  });

  it("runs HIBP check only on explicit click, displays breached items, and handles offline errors gracefully", async () => {
    const breachRes: BreachCheckReport = {
      checked_passwords: 2,
      unique_prefixes_queried: 2,
      breached: [
        {
          entry_id: "e-weak",
          entry_title: "Forum Account",
          entry_category: "login",
          field_label: "Password",
          entropy: null,
          reuse_group_size: null,
          age_days: null,
          breach_count: 5200,
        },
      ],
      checked_at: 1775000100,
    };
    vi.mocked(tauriApi.checkVaultBreaches).mockResolvedValueOnce(breachRes);

    render(
      <I18nProvider>
        <SecurityAuditView isUnlocked={true} onOpenEntry={vi.fn()} />
      </I18nProvider>
    );

    await waitFor(() => {
      expect(tauriApi.analyzeVaultHealth).toHaveBeenCalledTimes(1);
    });

    // Optional privacy explanation expands on click
    const privacyToggle = screen.getByRole("button", { name: /How your privacy is protected/i });
    expect(privacyToggle.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(privacyToggle);
    expect(privacyToggle.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByText(/never uploaded or seen by anyone/i)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Scan for Leaks/i }));

    expect(await screen.findByText(/Found 1 leaked password/i)).toBeTruthy();
    expect(tauriApi.checkVaultBreaches).toHaveBeenCalledTimes(1);

    // Next click simulates offline failure while keeping existing local audit visible
    vi.mocked(tauriApi.checkVaultBreaches).mockRejectedValueOnce(new Error("NETWORK_ERROR: offline"));
    fireEvent.click(screen.getByRole("button", { name: /Scan for Leaks/i }));

    expect(await screen.findByText(/No internet connection right now/i)).toBeTruthy();
    expect(screen.getByText("64")).toBeTruthy();
  });
});
