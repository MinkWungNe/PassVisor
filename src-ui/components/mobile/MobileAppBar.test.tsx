import { describe, expect, it, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MobileAppBar } from "./MobileAppBar";
import { SyncStatus } from "../../types";

const baseSync: SyncStatus = {
  configured: true,
  provider_type: "g_drive",
  provider_label: "user@example.com",
  last_synced_at: 1700000000,
  last_error: null,
  is_syncing: false,
  pending_changes: 0,
};

describe("MobileAppBar", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders amber pending dot when pending_changes > 0 and turns icon green briefly after sync finishes", () => {
    vi.useFakeTimers();

    const { rerender } = render(
      <MobileAppBar
        title="Vault"
        syncStatus={{ ...baseSync, pending_changes: 2 }}
        isSyncing={false}
        onSyncNow={vi.fn()}
      />
    );

    expect(screen.getByTestId("mobile-sync-pending-dot")).toBeTruthy();

    rerender(
      <MobileAppBar
        title="Vault"
        syncStatus={{ ...baseSync, pending_changes: 2 }}
        isSyncing={true}
        onSyncNow={vi.fn()}
      />
    );
    expect(screen.queryByTestId("mobile-sync-pending-dot")).toBeNull();

    rerender(
      <MobileAppBar
        title="Vault"
        syncStatus={{ ...baseSync, pending_changes: 0 }}
        isSyncing={false}
        onSyncNow={vi.fn()}
      />
    );

    const syncBtn = screen.getByRole("button", { name: "Sync Now" });
    const icon = syncBtn.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("text-emerald-600");

    act(() => {
      vi.advanceTimersByTime(2100);
    });
    expect(icon?.getAttribute("class")).not.toContain("text-emerald-600");
  });
});
