// ============================================================================
// File: BottomNav.tsx
// Description: Fixed bottom navigation bar for mobile devices featuring 3 primary
//              tabs (Vault, Generator, Settings) with thumb-zone ergonomics.
// ============================================================================

import React from "react";
import { KeyRound, ShieldCheck, Sparkles, Settings } from "lucide-react";
import { useI18n } from "../../i18n";

export type MobileTab = "vault" | "authenticator" | "generator" | "settings";

export interface BottomNavProps {
  currentTab: MobileTab;
  onTabChange: (tab: MobileTab) => void;
}

// ----------------------------------------------------------------------------
// 1. BottomNav
// - Fixed mobile bottom navigation bar switching between primary app tabs.
//
// Args:
//   - currentTab: Active mobile tab identifier.
//   - onTabChange: Callback invoked when the user taps a navigation tab.
//
// Return:
//   - JSX.Element: Safe-area-aware bottom navigation bar.
// ----------------------------------------------------------------------------
export const BottomNav: React.FC<BottomNavProps> = ({
  currentTab,
  onTabChange,
}) => {
  const { t } = useI18n();
  const tabs = [
    { id: "vault" as MobileTab, label: t("nav.vault"), icon: KeyRound },
    { id: "authenticator" as MobileTab, label: t("nav.authenticatorShort"), icon: ShieldCheck },
    { id: "generator" as MobileTab, label: t("nav.generator"), icon: Sparkles },
    { id: "settings" as MobileTab, label: t("nav.settings"), icon: Settings },
  ];

  return (
    <nav
      aria-label="Bottom Navigation"
      className="min-h-16 w-full shrink-0 z-50 relative bg-zinc-100 dark:bg-zinc-950 border-t border-zinc-200 dark:border-zinc-800 pb-[env(safe-area-inset-bottom)] select-none transition-colors duration-200"
    >
      <div className="h-16 w-full flex items-center justify-around px-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = currentTab === tab.id;

          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onTabChange(tab.id)}
              aria-current={isActive ? "page" : undefined}
              className={`flex-1 flex flex-col items-center justify-center h-full min-h-[44px] gap-1 transition-all duration-150 cursor-pointer active:scale-95 ${
                isActive
                  ? "text-zinc-950 dark:text-white font-semibold"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-200"
              }`}
            >
              <div
                className={`p-1 rounded-xl transition-all duration-150 ${
                  isActive
                    ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-950 dark:text-white"
                    : "bg-transparent"
                }`}
              >
                <Icon size={20} />
              </div>
              <span className="text-[11px] tracking-tight truncate max-w-full px-1">{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
