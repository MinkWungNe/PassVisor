// ============================================================================
// File: DevScreenSwitcher.tsx
// Description: Dev-only collapsible floating view switcher for previewing
//              any application screen (including Setup/Lock) in web preview.
// ============================================================================

import React, { useState } from "react";

export type DevScreenTarget =
  | "setup"
  | "lock"
  | "vault"
  | "settings"
  | "generator"
  | "new-item"
  | "new-category";

export interface DevScreenSwitcherProps {
  activeScreen: DevScreenTarget | null;
  onSelect: (screen: DevScreenTarget | null) => void;
}

const SCREEN_OPTIONS: { id: DevScreenTarget; label: string }[] = [
  { id: "setup", label: "Setup" },
  { id: "lock", label: "Lock" },
  { id: "vault", label: "Vault" },
  { id: "settings", label: "Settings" },
  { id: "generator", label: "Generator" },
  { id: "new-item", label: "New Item" },
  { id: "new-category", label: "New Cat" },
];

/**
 * Floating dev-only screen switcher (tree-shaken in production builds).
 */
export const DevScreenSwitcher: React.FC<DevScreenSwitcherProps> = ({
  activeScreen,
  onSelect,
}) => {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <div className="fixed bottom-20 left-3 sm:bottom-3 sm:left-3 z-[9999] flex flex-col items-start gap-2 select-none">
      {isOpen && (
        <div
          role="region"
          aria-label="Dev Screen Switcher"
          className="p-2 rounded-2xl bg-zinc-900/95 dark:bg-zinc-900/95 text-zinc-100 border border-zinc-700/80 shadow-2xl backdrop-blur-md flex flex-wrap gap-1.5 max-w-[260px]"
        >
          {SCREEN_OPTIONS.map((opt) => {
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
};
