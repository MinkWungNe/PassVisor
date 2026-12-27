import { describe, expect, it, vi, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MobileAppBar } from "../../../components/mobile/MobileAppBar";
import { SyncStatus } from "../../../types";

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

  it("renders quick Trash button with count badge on the left when not showing Back", () => {
    const onOpenTrash = vi.fn();
    const { rerender } = render(
      <MobileAppBar title="Vault" onOpenTrash={onOpenTrash} trashCount={3} />
    );

    const trashBtn = screen.getByRole("button", { name: "Trash" });
    expect(screen.getByTestId("mobile-trash-badge").textContent).toBe("3");
    trashBtn.click();
    expect(onOpenTrash).toHaveBeenCalledTimes(1);

    rerender(<MobileAppBar title="Trash" showBack={true} onBack={vi.fn()} onOpenTrash={onOpenTrash} trashCount={3} />);
    expect(screen.queryByRole("button", { name: "Trash" })).toBeNull();
    expect(screen.getByRole("button", { name: "Go back" })).toBeTruthy();
  });
});
