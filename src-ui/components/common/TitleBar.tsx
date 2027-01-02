// ============================================================================
// File: TitleBar.tsx
// Description: Custom frameless desktop window title bar with drag region,
//              double-click maximize, and native window control buttons.
// ============================================================================

import React, { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Minus, Square, Copy, X } from "lucide-react";
import { useI18n } from "../../i18n";
import { isTauri } from "../../services/tauriApi";
import { Tooltip } from "./Tooltip";
import logoBlack from "../../../assets/brand/PassVisor_Logo-Minimal-Black.svg";
import logoWhite from "../../../assets/brand/PassVisor_Logo-Minimal-White.svg";

export interface TitleBarProps {
  onOpenShortcuts?: () => void;
}

// ----------------------------------------------------------------------------
// 1. TitleBar
// - Desktop window frame providing window movement and minimize/maximize/close.
// ----------------------------------------------------------------------------
export const TitleBar: React.FC<TitleBarProps> = ({ onOpenShortcuts }) => {
  const { t } = useI18n();
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    const initWindow = async () => {
      try {
        const appWindow = getCurrentWindow();
        setIsMaximized(await appWindow.isMaximized());
        unlisten = await appWindow.onResized(async () => {
          setIsMaximized(await appWindow.isMaximized());
        });
      } catch (err) {
        // Fallback for non-tauri or test environments
        console.warn("TitleBar: Tauri window API unavailable", err);
      }
    };
    initWindow();
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleMinimize = async () => {
    try {
      await getCurrentWindow().minimize();
    } catch (err) {
      console.warn("Minimize error", err);
    }
  };

  const handleToggleMaximize = async () => {
    try {
      const appWindow = getCurrentWindow();
      const maximized = await appWindow.isMaximized();
      if (maximized) {
        await appWindow.unmaximize();
        setIsMaximized(false);
      } else {
        await appWindow.maximize();
        setIsMaximized(true);
      }
    } catch (err) {
      console.warn("Toggle maximize error", err);
    }
  };

  const handleClose = async () => {
    try {
      await getCurrentWindow().close();
    } catch (err) {
      console.warn("Close error", err);
    }
  };

  const handleMouseDown = async (e: React.MouseEvent) => {
    // Only respond to primary left click
    if (e.button !== 0) return;

    // Do nothing if clicked on a button or inside one
    if ((e.target as HTMLElement).closest("button")) return;

    try {
      const appWindow = getCurrentWindow();
      if (e.detail === 2) {
        await handleToggleMaximize();
      } else if (e.detail === 1) {
        // Single-click detected: start dragging window
        await appWindow.startDragging();
      }
    } catch (err) {
      console.warn("TitleBar mouse interaction error", err);
    }
  };

  return (
    <div
      data-titlebar="true"
      onMouseDown={handleMouseDown}
      className="h-8 w-full bg-zinc-100 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between select-none shrink-0 z-50 relative transition-colors duration-150 cursor-default"
    >
      {/* Left Branding / Title */}
      <div className="flex items-center gap-2 pl-3 pr-2 min-w-0 select-none pointer-events-none">
        <img
          src={logoBlack}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="w-4 h-4 block dark:hidden shrink-0 select-none pointer-events-none"
        />
        <img
          src={logoWhite}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="w-4 h-4 hidden dark:block shrink-0 select-none pointer-events-none"
        />
        <span className="text-xs tracking-wide truncate select-none pointer-events-none">
          <strong className="font-bold text-zinc-900 dark:text-white">
            PassVisor
          </strong>
          <span className="hidden sm:inline font-normal text-zinc-500 dark:text-zinc-400">
            {" "} - {t("app.tagline")}
          </span>
        </span>
      </div>

      {/* Center Drag Region */}
      <div className="flex-1 h-full pointer-events-none" />

      {/* Right Window Control Buttons */}
      <div className="flex items-center h-full shrink-0 pointer-events-auto">
        {onOpenShortcuts && (
          <>
            <Tooltip content={t("shortcuts.tooltip")} placement="bottom">
              <button
                type="button"
                onClick={onOpenShortcuts}
                aria-label={t("shortcuts.tooltip")}
                className="w-10 h-full flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <span
                  aria-hidden="true"
                  className="inline-block text-[15px] font-medium leading-none scale-x-110 select-none"
                >
                  ?
                </span>
              </button>
            </Tooltip>
            <span
              aria-hidden="true"
              className="w-px h-3.5 bg-zinc-300/80 dark:bg-zinc-800 mx-0.5 shrink-0"
            />
          </>
        )}

        {/* Minimize Button */}
        <Tooltip content={t("window.minimize")} placement="bottom">
          <button
            type="button"
            onClick={handleMinimize}
            aria-label={t("window.minimize")}
            className="w-11 h-full flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            <Minus size={13} />
          </button>
        </Tooltip>

        {/* Maximize / Restore Button */}
        <Tooltip content={isMaximized ? t("window.restore") : t("window.maximize")} placement="bottom">
          <button
            type="button"
            onClick={handleToggleMaximize}
            aria-label={isMaximized ? t("window.restore") : t("window.maximize")}
            className="w-11 h-full flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 text-zinc-500 hover:text-zinc-900 hover:bg-zinc-200 dark:text-zinc-400 dark:hover:text-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
          >
            {isMaximized ? <Copy size={11} className="rotate-180" /> : <Square size={11} />}
          </button>
        </Tooltip>

        {/* Close Button */}
        <Tooltip content={t("window.close")} placement="bottom">
          <button
            type="button"
            onClick={handleClose}
            aria-label={t("window.close")}
            className="w-11 h-full flex items-center justify-center bg-zinc-100 dark:bg-zinc-950 text-zinc-500 hover:text-white hover:bg-rose-600 dark:text-zinc-400 dark:hover:text-white dark:hover:bg-rose-600 transition-colors cursor-pointer"
          >
            <X size={13} />
          </button>
        </Tooltip>
      </div>
    </div>
  );
};
