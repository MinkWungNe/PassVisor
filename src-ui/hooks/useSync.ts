// ============================================================================
// File: useSync.ts
// Description: Custom React hook managing unlocked-only BYOS cloud sync
//              triggers (on unlock, 4s post-edit debounce, 5-min poll, manual),
//              single-flight state, and remote key rotation re-auth handling.
// ============================================================================

import { useCallback, useEffect, useRef, useState } from "react";
import {
  getSyncStatus,
  reauthSyncMasterPassword,
  syncNow,
} from "../services/tauriApi";
import { SyncCycleReport, SyncStatus } from "../types";
import { getErrorCode, getErrorMessage } from "../utils/error";

export const SYNC_DEBOUNCE_MS = 4000;
export const SYNC_POLL_INTERVAL_MS = 5 * 60 * 1000;

export interface UseSyncOptions {
  isUnlocked: boolean;
  onRemoteChangesApplied?: () => Promise<void> | void;
  onNotify?: (message: string, type?: "info" | "error") => void;
  translate?: {
    syncedToast: string;
    conflictPreservedToast: (count: number) => string;
    errVaultMismatch: string;
    errAuthExpired: string;
    errGeneric: string;
  };
}

export interface SyncHookState {
  syncStatus: SyncStatus | null;
  isSyncing: boolean;
  needsRemoteReauth: boolean;
  lastReport: SyncCycleReport | null;
  refreshSyncStatus: () => Promise<SyncStatus | null>;
  triggerSyncNow: (isManual?: boolean) => Promise<SyncCycleReport | null>;
  scheduleSync: () => void;
  completeRemoteReauth: (newMasterPassword: string) => Promise<SyncCycleReport>;
  dismissRemoteReauth: () => void;
}

export function useSync({
  isUnlocked,
  onRemoteChangesApplied,
  onNotify,
  translate,
}: UseSyncOptions): SyncHookState {
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [needsRemoteReauth, setNeedsRemoteReauth] = useState(false);
  const [lastReport, setLastReport] = useState<SyncCycleReport | null>(null);

  const inFlightRef = useRef(false);
  const debounceTimerRef = useRef<number | null>(null);
  const unlockedRef = useRef(isUnlocked);
  unlockedRef.current = isUnlocked;

  const onRemoteChangesRef = useRef(onRemoteChangesApplied);
  onRemoteChangesRef.current = onRemoteChangesApplied;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;
  const translateRef = useRef(translate);
  translateRef.current = translate;

  const clearDebounce = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const refreshSyncStatus = useCallback(async (): Promise<SyncStatus | null> => {
    if (!unlockedRef.current) return null;
    try {
      const next = await getSyncStatus();
      if (unlockedRef.current) {
        setSyncStatus(next);
      }
      return next;
    } catch {
      return null;
    }
  }, []);

  const triggerSyncNow = useCallback(
    async (isManual = false): Promise<SyncCycleReport | null> => {
      if (!unlockedRef.current || inFlightRef.current) {
        return null;
      }
      clearDebounce();
      inFlightRef.current = true;
      setIsSyncing(true);

      try {
        const report = await syncNow();
        if (!unlockedRef.current) return null;
        setLastReport(report);
        setNeedsRemoteReauth(false);

        if (report.applied_deltas > 0 || report.compacted) {
          await onRemoteChangesRef.current?.();
        }
        await refreshSyncStatus();

        if (report.conflicts_preserved > 0 && translateRef.current) {
          onNotifyRef.current?.(
            translateRef.current.conflictPreservedToast(report.conflicts_preserved),
            "info"
          );
        } else if (isManual && translateRef.current) {
          onNotifyRef.current?.(translateRef.current.syncedToast, "info");
        }
        return report;
      } catch (err: unknown) {
        if (!unlockedRef.current) return null;
        const code = getErrorCode(err);
        await refreshSyncStatus();

        if (code === "KEY_VERSION_ROTATED_REMOTELY") {
          setNeedsRemoteReauth(true);
          return null;
        }
        if (code === "SYNC_NOT_CONFIGURED" || code === "SYNC_IN_PROGRESS" || code === "VAULT_LOCKED") {
          return null;
        }

        if (isManual) {
          const msg =
            code === "SYNC_VAULT_MISMATCH"
              ? translateRef.current?.errVaultMismatch ?? getErrorMessage(err)
              : code === "SYNC_AUTH_EXPIRED"
              ? translateRef.current?.errAuthExpired ?? getErrorMessage(err)
              : translateRef.current?.errGeneric ?? getErrorMessage(err);
          onNotifyRef.current?.(msg, "error");
        }
        return null;
      } finally {
        inFlightRef.current = false;
        if (unlockedRef.current) {
          setIsSyncing(false);
        } else {
          setIsSyncing(false);
        }
      }
    },
    [clearDebounce, refreshSyncStatus]
  );

  const scheduleSync = useCallback(() => {
    if (!unlockedRef.current || !syncStatus?.configured || needsRemoteReauth) {
      return;
    }
    clearDebounce();
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void triggerSyncNow(false);
    }, SYNC_DEBOUNCE_MS);
  }, [clearDebounce, needsRemoteReauth, syncStatus?.configured, triggerSyncNow]);

  const completeRemoteReauth = useCallback(
    async (newMasterPassword: string): Promise<SyncCycleReport> => {
      inFlightRef.current = true;
      setIsSyncing(true);
      try {
        const report = await reauthSyncMasterPassword(newMasterPassword);
        setLastReport(report);
        setNeedsRemoteReauth(false);
        await onRemoteChangesRef.current?.();
        await refreshSyncStatus();
        return report;
      } finally {
        inFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [refreshSyncStatus]
  );

  const dismissRemoteReauth = useCallback(() => {
    setNeedsRemoteReauth(false);
  }, []);

  // Trigger 1: Check status & sync immediately on unlock; clear everything on lock
  useEffect(() => {
    if (!isUnlocked) {
      clearDebounce();
      inFlightRef.current = false;
      setSyncStatus(null);
      setIsSyncing(false);
      setNeedsRemoteReauth(false);
      setLastReport(null);
      return;
    }

    let cancelled = false;
    getSyncStatus()
      .then((status) => {
        if (cancelled || !unlockedRef.current) return;
        setSyncStatus(status);
        if (status.configured) {
          void triggerSyncNow(false);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      clearDebounce();
    };
  }, [isUnlocked, clearDebounce, triggerSyncNow]);

  // Trigger 3: Periodic 5-minute background poll while unlocked and configured
  useEffect(() => {
    if (!isUnlocked || !syncStatus?.configured || needsRemoteReauth) {
      return;
    }
    const timer = window.setInterval(() => {
      void triggerSyncNow(false);
    }, SYNC_POLL_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, [isUnlocked, needsRemoteReauth, syncStatus?.configured, triggerSyncNow]);

  return {
    syncStatus,
    isSyncing,
    needsRemoteReauth,
    lastReport,
    refreshSyncStatus,
    triggerSyncNow,
    scheduleSync,
    completeRemoteReauth,
    dismissRemoteReauth,
  };
}
