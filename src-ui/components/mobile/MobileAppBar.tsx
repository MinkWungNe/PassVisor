// ============================================================================
// File: MobileAppBar.tsx
// Description: Balanced 3-slot touch-friendly mobile top app bar with centered
//              page title, contextual back button, and quick vault lock.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { ArrowLeft, Lock, RefreshCw, Trash2 } from "lucide-react";
import { SyncStatus } from "../../types";
import { useI18n } from "../../i18n";

export interface MobileAppBarProps {
  title: string;
  showBack?: boolean;
  onBack?: () => void;
  onOpenTrash?: () => void;
  trashCount?: number;
  onLock?: () => void;
  syncStatus?: SyncStatus | null;
  isSyncing?: boolean;
  onSyncNow?: () => void;
}

// ----------------------------------------------------------------------------
// 1. MobileAppBar
// - 3-slot mobile top app bar with centered title, back/trash, sync, and lock.
//
// Args:
//   - title: Centered header title text.
//   - showBack: Displays contextual back navigation button when true.
//   - onBack: Callback invoked when tapping the back button.
//   - onOpenTrash: Optional callback opening Trash from the left slot.
//   - trashCount: Number of trashed items shown on the trash badge.
//   - onLock: Optional callback locking the vault immediately.
//   - syncStatus: Current BYOS cloud sync state for status dot indicators.
//   - isSyncing: Indicates an active cloud sync operation.
//   - onSyncNow: Optional callback triggering a manual cloud sync.
//
// Return:
//   - JSX.Element: Safe-area-aware mobile top header bar.
// ----------------------------------------------------------------------------
export const MobileAppBar: React.FC<MobileAppBarProps> = ({
  title,
  showBack = false,
  onBack,
  onOpenTrash,
  trashCount = 0,
  onLock,
  syncStatus,
  isSyncing = false,
  onSyncNow,
}) => {
  const { t } = useI18n();
  const [justSynced, setJustSynced] = useState(false);
  const prevSyncingRef = useRef(isSyncing);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (isSyncing) {
      setJustSynced(false);
    } else if (prevSyncingRef.current && !isSyncing) {
      if (syncStatus?.configured && !syncStatus.last_error) {
        setJustSynced(true);
        timer = setTimeout(() => setJustSynced(false), 2000);
      } else {
        setJustSynced(false);
      }
    }
    prevSyncingRef.current = isSyncing;
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isSyncing, syncStatus?.configured, syncStatus?.last_error]);

  const hasError = Boolean(syncStatus?.last_error);
  const hasPending = Boolean(syncStatus && syncStatus.pending_changes > 0);

  return (
    <header className="min-h-14 w-full pt-[var(--safe-top,env(safe-area-inset-top,0px))] bg-zinc-100 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 grid grid-cols-[minmax(44px,1fr)_auto_minmax(44px,1fr)] items-center px-2 select-none shrink-0 z-50 relative transition-colors duration-200">
      {/* Left slot: Back button or quick Trash access (symmetric grid column keeps title truly centered) */}
      <div className="h-14 flex items-center justify-start">
        {showBack ? (
          <button
            type="button"
            onClick={onBack}
            aria-label={t("common.back")}
            className="w-11 h-11 rounded-full flex items-center justify-center text-zinc-700 dark:text-zinc-300 active:scale-95 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-all cursor-pointer"
          >
            <ArrowLeft size={20} />
          </button>
        ) : onOpenTrash ? (
          <button
            type="button"
            onClick={onOpenTrash}
            aria-label={t("cat.trash")}
            className="relative w-11 h-11 rounded-full flex items-center justify-center text-zinc-600 dark:text-zinc-400 active:scale-95 hover:bg-zinc-200 dark:hover:bg-zinc-800 hover:text-zinc-900 dark:hover:text-zinc-100 transition-all cursor-pointer"
          >
            <Trash2 size={18} />
            {trashCount > 0 && (
              <span
                data-testid="mobile-trash-badge"
                className="absolute top-2 right-1.5 min-w-4 h-4 px-1 rounded-full bg-amber-500 text-white text-[9px] font-mono font-bold leading-none flex items-center justify-center ring-2 ring-zinc-100 dark:ring-zinc-950"
              >
                {trashCount > 99 ? "99+" : trashCount}
              </span>
            )}
          </button>
        ) : null}
      </div>

      {/* Center slot: Page title */}
      <h1 className="text-center text-base font-semibold tracking-wide text-zinc-950 dark:text-white truncate px-2 max-w-[60vw]">
        {title}
      </h1>

      {/* Right slot: Sync indicator + Quick lock action */}
      <div className="h-14 flex items-center justify-end">
        {syncStatus?.configured && onSyncNow && (
          <button
            type="button"
            onClick={onSyncNow}
            disabled={isSyncing}
            aria-label={
              isSyncing
                ? t("sync.statusSyncing")
                : hasError
                ? t("sync.statusError")
                : hasPending
                ? t("sync.pendingCount", { count: syncStatus.pending_changes })
                : t("sync.syncNowBtn")
            }
            className="relative w-11 h-11 rounded-full flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors cursor-pointer disabled:opacity-60"
          >
            <RefreshCw
              size={16}
              className={`transition-colors duration-200 ${
                isSyncing
                  ? "animate-spin text-sky-600 dark:text-sky-400"
                  : hasError
                  ? "text-rose-500"
                  : justSynced
                  ? "text-emerald-600 dark:text-emerald-400"
                  : ""
              }`}
            />
            {!isSyncing && (hasError || hasPending) && (
              <span
                aria-hidden="true"
                data-testid={hasError ? "mobile-sync-error-dot" : "mobile-sync-pending-dot"}
                className={`absolute top-2.5 right-2 w-2 h-2 rounded-full ring-2 ring-zinc-100 dark:ring-zinc-950 ${
                  hasError ? "bg-rose-500" : "bg-amber-500 animate-pulse"
                }`}
              />
            )}
          </button>
        )}
        {onLock && (
          <button
            type="button"
            onClick={onLock}
            aria-label={t("nav.lockVault")}
            className="w-11 h-11 rounded-full flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 active:bg-rose-500/10 transition-colors cursor-pointer"
          >
            <Lock size={18} />
          </button>
        )}
      </div>
    </header>
  );
};
