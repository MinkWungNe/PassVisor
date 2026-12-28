// ============================================================================
// File: TrayMenuPopup.tsx
// Description: Compact custom frameless Desktop System Tray context popup
//              rendered in React + Tailwind with button-only SpotlightBorder,
//              single-row status header, EN/VI i18n, and Light/Dark sync.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Lock, Power, RefreshCw, Sparkles } from "lucide-react";
import { useTheme } from "../../hooks/useTheme";
import { useSpotlight } from "../../hooks/useSpotlight";
import { useI18n } from "../../i18n";
import {
  getSyncStatus,
  getVaultStatus,
  isTauri,
  syncNow,
  trayLockVault,
  trayOpenMainWindow,
  trayQuitApp,
} from "../../services/tauriApi";
import { SyncStatus, VaultStatus } from "../../types";
import { SpotlightBorder } from "../common/SpotlightBorder";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Detail-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Detail-White.svg";

const TRAY_WINDOW_WIDTH = 174;

// ----------------------------------------------------------------------------
// 1. TrayMenuPopup
// - Frameless desktop system tray popup with live vault/sync status and actions.
//
// Args:
//   - none
//
// Return:
//   - JSX.Element: Rendered compact tray menu popup.
// ----------------------------------------------------------------------------
export const TrayMenuPopup: React.FC = () => {
  useTheme();
  useSpotlight();
  const { t } = useI18n();

  const containerRef = useRef<HTMLDivElement>(null);
  const [vaultStatus, setVaultStatus] = useState<VaultStatus>({
    is_initialized: true,
    is_unlocked: false,
  });
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  // --------------------------------------------------------------------------
  // Handler: refreshState
  // - Fetches current vault unlock state and BYOS sync status from Tauri IPC.
  // --------------------------------------------------------------------------
  const refreshState = useCallback(async () => {
    try {
      const st = await getVaultStatus();
      setVaultStatus(st);
      if (st.is_unlocked) {
        try {
          const syncSt = await getSyncStatus();
          setSyncStatus(syncSt);
        } catch {
          setSyncStatus(null);
        }
      } else {
        setSyncStatus(null);
      }
    } catch {
      // Keep last known status
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.add("tray-menu-root");
    void refreshState();
  }, [refreshState]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isTauri()) {
        import("@tauri-apps/api/window")
          .then(({ getCurrentWindow }) => getCurrentWindow().hide())
          .catch(() => {});
      }
    };
    window.addEventListener("keydown", onKeyDown);

    let unlisten: (() => void) | null = null;
    let active = true;
    if (isTauri()) {
      import("@tauri-apps/api/event")
        .then(({ listen }) =>
          listen("tray-menu-opened", () => {
            void refreshState();
          })
        )
        .then((fn) => {
          if (active) {
            unlisten = fn;
          } else {
            fn();
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
      window.removeEventListener("keydown", onKeyDown);
      if (unlisten) unlisten();
    };
  }, [refreshState]);

  useEffect(() => {
    if (!isTauri() || !containerRef.current) return;
    const el = containerRef.current;

    const syncHeight = () => {
      const h = Math.ceil(el.getBoundingClientRect().height);
      if (h > 40) {
        import("@tauri-apps/api/window")
          .then(({ getCurrentWindow, LogicalSize }) =>
            getCurrentWindow().setSize(new LogicalSize(TRAY_WINDOW_WIDTH, h))
          )
          .catch(() => {});
      }
    };

    syncHeight();
    if (typeof ResizeObserver !== "undefined") {
      const observer = new ResizeObserver(syncHeight);
      observer.observe(el);
      return () => observer.disconnect();
    }
  }, [vaultStatus.is_unlocked, syncStatus?.configured]);

  // --------------------------------------------------------------------------
  // Handler: handleOpenMain
  // - Restores and focuses the main PassVisor window on an optional target view.
  // --------------------------------------------------------------------------
  const handleOpenMain = async (view?: string) => {
    try {
      await trayOpenMainWindow(view ?? null);
    } catch {
      // Ignore transient tray IPC errors
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleSyncNow
  // - Triggers an immediate manual cloud sync and refreshes tray status badges.
  // --------------------------------------------------------------------------
  const handleSyncNow = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      await syncNow();
      await refreshState();
    } catch {
      // Persisted in sync_state
    } finally {
      setIsSyncing(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleLock
  // - Locks the vault immediately from the tray and clears cached sync status.
  // --------------------------------------------------------------------------
  const handleLock = async () => {
    try {
      await trayLockVault();
    } catch {
      // Fall through to reflect locked UI state
    } finally {
      setVaultStatus((prev) => ({ ...prev, is_unlocked: false }));
      setSyncStatus(null);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleQuit
  // - Requests graceful application shutdown from the system tray menu.
  // --------------------------------------------------------------------------
  const handleQuit = async () => {
    try {
      await trayQuitApp();
    } catch {
      // Ignore transient tray IPC errors
    }
  };

  const isUnlocked = vaultStatus.is_unlocked;
  const canSync = Boolean(isUnlocked && syncStatus?.configured);

  return (
    <div ref={containerRef} className="w-[174px] p-0 select-none bg-transparent">
      <div className="rounded-xl bg-white dark:bg-zinc-900 border border-zinc-300/90 dark:border-zinc-700/90 p-1 flex flex-col gap-0.5">
        {/* Compact Single-Row Header: App Name (Left) + Status (Right) */}
        <div className="px-2 py-1.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <img
              src={logoBlack}
              alt="PassVisor"
              draggable={false}
              className="w-4 h-4 block dark:hidden object-contain shrink-0"
            />
            <img
              src={logoWhite}
              alt="PassVisor"
              draggable={false}
              className="w-4 h-4 hidden dark:block object-contain shrink-0"
            />
            <span className="text-[11px] font-semibold text-zinc-950 dark:text-white leading-none truncate">
              PassVisor
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isUnlocked ? "bg-emerald-500" : "bg-zinc-400 dark:bg-zinc-500"
              }`}
            />
            <span className="text-[10px] text-zinc-500 dark:text-zinc-400 leading-none">
              {isUnlocked ? t("trayMenu.statusUnlocked") : t("trayMenu.statusLocked")}
            </span>
          </div>
        </div>

        <div className="h-px mx-1 bg-zinc-200/80 dark:bg-zinc-800/80" />

        {/* Quick Actions (Spotlight on buttons only) */}
        <div
          role="menu"
          aria-label="PassVisor"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            const items = e.currentTarget.parentElement?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)');
            if (!items || items.length === 0) return;
            const currentIdx = Array.from(items).indexOf(document.activeElement as HTMLElement);
            e.preventDefault();
            const nextIdx =
              e.key === "ArrowDown"
                ? (currentIdx + 1 + items.length) % items.length
                : (currentIdx - 1 + items.length) % items.length;
            items[nextIdx]?.focus();
          }}
          className="flex flex-col gap-0.5 p-0.5"
        >
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleOpenMain()}
            className="spotlight-card relative w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-transparent text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer text-left"
          >
            <SpotlightBorder radius={8} glowSize={90} />
            <ExternalLink size={13} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
            <span className="truncate">{t("trayMenu.openApp")}</span>
          </button>

          {isUnlocked && (
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleOpenMain("generator")}
              className="spotlight-card relative w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-transparent text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer text-left"
            >
              <SpotlightBorder radius={8} glowSize={90} />
              <Sparkles size={13} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span className="truncate">{t("trayMenu.quickGenerator")}</span>
            </button>
          )}

          {canSync && (
            <button
              type="button"
              role="menuitem"
              disabled={isSyncing}
              onClick={() => void handleSyncNow()}
              className="spotlight-card relative w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-transparent text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer text-left disabled:opacity-60"
            >
              <SpotlightBorder radius={8} glowSize={90} />
              <span className="flex items-center gap-2 min-w-0">
                <RefreshCw
                  size={13}
                  className={`text-zinc-500 dark:text-zinc-400 shrink-0 ${
                    isSyncing ? "animate-spin" : ""
                  }`}
                />
                <span className="truncate">
                  {isSyncing ? t("sync.statusSyncing") : t("trayMenu.syncNow")}
                </span>
              </span>
              {(syncStatus?.pending_changes ?? 0) > 0 && !isSyncing && (
                <span className="px-1 py-0.5 rounded text-[9px] font-mono bg-zinc-200/80 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 shrink-0">
                  {syncStatus?.pending_changes}
                </span>
              )}
            </button>
          )}

          {isUnlocked && (
            <button
              type="button"
              role="menuitem"
              onClick={() => void handleLock()}
              className="spotlight-card relative w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-transparent text-[11px] font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer text-left"
            >
              <SpotlightBorder radius={8} glowSize={90} />
              <Lock size={13} className="text-zinc-500 dark:text-zinc-400 shrink-0" />
              <span className="truncate">{t("trayMenu.lockNow")}</span>
            </button>
          )}
        </div>

        <div className="h-px mx-1 bg-zinc-200/80 dark:bg-zinc-800/80" />

        {/* Footer Quit Action */}
        <div className="p-0.5">
          <button
            type="button"
            role="menuitem"
            onClick={() => void handleQuit()}
            style={{ "--glow-color": "rgba(244, 63, 94, 0.75)" } as React.CSSProperties}
            className="spotlight-card relative w-full flex items-center gap-2 px-2 py-1.5 rounded-lg border border-transparent hover:border-rose-400/30 dark:hover:border-rose-500/30 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 dark:hover:bg-rose-500/15 transition-colors cursor-pointer text-left"
          >
            <SpotlightBorder radius={8} glowSize={90} />
            <Power size={13} className="shrink-0" />
            <span className="truncate">{t("trayMenu.quitApp")}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
