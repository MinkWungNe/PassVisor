// ============================================================================
// File: DevScreenSwitcher.tsx
// Description: Dev-only collapsible floating view switcher for previewing
//              any application screen (including Setup/Lock) in web preview.
// ============================================================================

import React, { useState } from "react";
import { createPortal } from "react-dom";

export type DevScreenTarget =
  | "setup"
  | "join-sync"
  | "lock"
  | "recovery"
  | "vault"
  | "trash"
  | "authenticator"
  | "audit"
  | "generator"
  | "settings"
  | "new-item"
  | "edit-item"
  | "new-totp"
  | "new-category"
  | "generator-modal"
  | "shortcuts"
  | "update-modal"
  | "update-portable"
  | "sync-settings"
  | "sync-empty"
  | "sync-replace"
  | "backup-import"
  | "change-password"
  | "delete-vault"
  | "error-pane"
  | "error-root";

export interface DevScreenSwitcherProps {
  activeScreen: DevScreenTarget | null;
  onSelect: (screen: DevScreenTarget | null) => void;
}

interface DevScreenGroup {
  title: string;
  options: { id: DevScreenTarget; label: string }[];
}

const SCREEN_GROUPS: DevScreenGroup[] = [
  {
    title: "Auth",
    options: [
      { id: "setup", label: "Setup" },
      { id: "join-sync", label: "Join Sync" },
      { id: "lock", label: "Lock" },
      { id: "recovery", label: "Recovery" },
    ],
  },
  {
    title: "Views",
    options: [
      { id: "vault", label: "Vault" },
      { id: "trash", label: "Trash" },
      { id: "authenticator", label: "2FA" },
      { id: "audit", label: "Audit" },
      { id: "generator", label: "Generator" },
      { id: "settings", label: "Settings" },
    ],
  },
  {
    title: "Modals",
    options: [
      { id: "new-item", label: "New Item" },
      { id: "edit-item", label: "Edit Item" },
      { id: "new-totp", label: "New 2FA" },
      { id: "new-category", label: "New Cat" },
      { id: "generator-modal", label: "Gen Modal" },
      { id: "shortcuts", label: "Shortcuts" },
      { id: "update-modal", label: "Update" },
      { id: "update-portable", label: "Update Port." },
      { id: "sync-settings", label: "Sync" },
      { id: "sync-empty", label: "Sync Empty" },
      { id: "sync-replace", label: "Sync Replace" },
      { id: "backup-import", label: "Backup" },
      { id: "change-password", label: "Change Pwd" },
      { id: "delete-vault", label: "Delete Vault" },
    ],
  },
  {
    title: "Errors",
    options: [
      { id: "error-pane", label: "Error Pane" },
      { id: "error-root", label: "Error Root" },
    ],
  },
];

export const DEV_SCREEN_IDS: readonly DevScreenTarget[] = SCREEN_GROUPS.flatMap(
  (group) => group.options.map((opt) => opt.id)
);

// ----------------------------------------------------------------------------
// 1. DevScreenSwitcher
// - Floating dev-only screen switcher for previewing views and modals in web mode.
//
// Args:
//   - activeScreen: Currently forced preview screen target, or null for live app.
//   - onSelect: Callback updating the active preview screen target.
//
// Return:
//   - JSX.Element: Collapsible floating developer screen switcher widget.
// ----------------------------------------------------------------------------
export const DevScreenSwitcher: React.FC<DevScreenSwitcherProps> = ({
  activeScreen,
  onSelect,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  const switcher = (
    <div className="fixed bottom-20 left-3 sm:bottom-3 sm:left-3 z-[9999] flex flex-col items-start gap-2 select-none">
      {isOpen && (
        <div
          role="region"
          aria-label="Dev Screen Switcher"
          className="p-2.5 rounded-2xl bg-zinc-900/95 dark:bg-zinc-900/95 text-zinc-100 border border-zinc-700/80 shadow-2xl backdrop-blur-md flex flex-col gap-2 w-[280px] max-w-[calc(100vw-24px)] max-h-[75vh] overflow-y-auto"
        >
          {SCREEN_GROUPS.map((group) => (
            <div key={group.title} className="flex flex-col gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 px-0.5">
                {group.title}
              </span>
              <div className="flex flex-wrap gap-1.5">
                {group.options.map((opt) => {
                  const isActive = activeScreen === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        onSelect(opt.id);
                        setIsOpen(false);
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                        isActive
                          ? "bg-sky-500 text-white"
                          : "bg-zinc-800 text-zinc-300 hover:bg-zinc-700 hover:text-white"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <div className="pt-1 border-t border-zinc-800 flex justify-end">
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setIsOpen(false);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                activeScreen === null
                  ? "bg-emerald-600 text-white"
                  : "bg-zinc-800 text-emerald-300 hover:bg-zinc-700"
              }`}
            >
              Live
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label="Toggle Dev Screen Switcher"
        aria-expanded={isOpen}
        className="px-2.5 py-1 rounded-full bg-zinc-900/90 text-zinc-100 border border-zinc-700/80 shadow-lg backdrop-blur-md text-[10px] font-mono font-semibold tracking-wider flex items-center gap-1.5 hover:bg-zinc-800 transition-colors cursor-pointer"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
        <span>DEV</span>
        {activeScreen && (
          <span className="px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-300 text-[9px]">
            {activeScreen}
          </span>
        )}
      </button>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(switcher, document.body) : switcher;
};
