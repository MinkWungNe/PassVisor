import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { SYNC_DEBOUNCE_MS, useSync } from "../../hooks/useSync";
import * as tauriApi from "../../services/tauriApi";

vi.mock("../../services/tauriApi", () => ({
  getSyncStatus: vi.fn(),
  syncNow: vi.fn(),
  reauthSyncMasterPassword: vi.fn(),
}));

const configuredStatus = {
  configured: true,
  provider_type: "local_folder" as const,
  provider_label: "D:\\Sync",
  last_synced_at: null,
  last_error: null,
  is_syncing: false,
  pending_changes: 0,
};

describe("useSync", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(tauriApi.getSyncStatus).mockResolvedValue(configuredStatus);
    vi.mocked(tauriApi.syncNow).mockResolvedValue({
      applied_deltas: 0,
      pushed_items: 0,
      conflicts_preserved: 0,
      compacted: false,
      synced_at: 1700000000,
    });
    vi.mocked(tauriApi.reauthSyncMasterPassword).mockResolvedValue({
      applied_deltas: 1,
      pushed_items: 0,
      conflicts_preserved: 0,
      compacted: false,
      synced_at: 1700000100,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("triggers immediate sync on unlock and reloads entries when remote deltas are applied", async () => {
    vi.mocked(tauriApi.syncNow).mockResolvedValueOnce({
      applied_deltas: 2,
      pushed_items: 0,
      conflicts_preserved: 0,
      compacted: false,
      synced_at: 1700000000,
    });
    const onRemoteChangesApplied = vi.fn();

    renderHook(() =>
      useSync({
        isUnlocked: true,
        onRemoteChangesApplied,
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(tauriApi.getSyncStatus).toHaveBeenCalled();
    expect(tauriApi.syncNow).toHaveBeenCalledTimes(1);
    expect(onRemoteChangesApplied).toHaveBeenCalledTimes(1);
  });

  it("debounces post-mutation sync by 4 seconds and suppresses all syncs when locked", async () => {
    const { result, rerender } = renderHook(
      ({ unlocked }) => useSync({ isUnlocked: unlocked }),
      { initialProps: { unlocked: false } }
    );

    await act(async () => {
      result.current.scheduleSync();
      await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS + 500);
    });
    expect(tauriApi.syncNow).not.toHaveBeenCalled();

    rerender({ unlocked: true });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(tauriApi.syncNow).toHaveBeenCalledTimes(1);

    act(() => {
      result.current.scheduleSync();
      result.current.scheduleSync();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS - 500);
    });
    expect(tauriApi.syncNow).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(tauriApi.syncNow).toHaveBeenCalledTimes(2);
  });

  it("flags needsRemoteReauth on KEY_VERSION_ROTATED_REMOTELY and clears it after reauth", async () => {
    vi.mocked(tauriApi.syncNow).mockRejectedValueOnce({
      code: "KEY_VERSION_ROTATED_REMOTELY",
      message: "Remote key version rotated",
    });
    const onRemoteChangesApplied = vi.fn();

    const { result } = renderHook(() =>
      useSync({
        isUnlocked: true,
        onRemoteChangesApplied,
      })
    );

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.needsRemoteReauth).toBe(true);

    await act(async () => {
      await result.current.completeRemoteReauth("UpdatedMaster!2");
    });

    expect(tauriApi.reauthSyncMasterPassword).toHaveBeenCalledWith("UpdatedMaster!2");
    expect(result.current.needsRemoteReauth).toBe(false);
    expect(onRemoteChangesApplied).toHaveBeenCalledTimes(1);
  });

  it("queues a follow-up debounced sync when edits occur while a sync cycle is in flight", async () => {
    let resolveFirstSync!: (value: unknown) => void;
    const firstSyncPromise = new Promise((resolve) => {
      resolveFirstSync = resolve;
    });
    vi.mocked(tauriApi.syncNow)
      .mockImplementationOnce(() => firstSyncPromise as Promise<never>)
      .mockResolvedValueOnce({
        applied_deltas: 0,
        pushed_items: 1,
        conflicts_preserved: 0,
        compacted: false,
        synced_at: 1700000100,
      });

    const { result } = renderHook(() => useSync({ isUnlocked: true }));

    // Trigger 1 on unlock starts first sync
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(tauriApi.syncNow).toHaveBeenCalledTimes(1);

    // Edit arrives while first sync is still in flight
    act(() => {
      result.current.scheduleSync();
    });

    // Finish first sync -> should automatically schedule a follow-up debounced sync
    await act(async () => {
      resolveFirstSync({
        applied_deltas: 0,
        pushed_items: 0,
        conflicts_preserved: 0,
        compacted: false,
        synced_at: 1700000000,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(SYNC_DEBOUNCE_MS);
    });

    expect(tauriApi.syncNow).toHaveBeenCalledTimes(2);
  });
});
