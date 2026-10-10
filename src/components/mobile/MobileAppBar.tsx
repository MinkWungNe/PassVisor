// ============================================================================
// File: MobileAppBar.tsx
// Description: Balanced 3-slot touch-friendly mobile top app bar with centered
//              page title, contextual back button, and quick vault lock.
// ============================================================================

import React from "react";
import { ArrowLeft, Lock } from "lucide-react";
import { useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";

export interface MobileAppBarProps {
  title: string;
  showBack?: boolean;
  onBack?: () => void;
  onLock?: () => void;
}

export const MobileAppBar: React.FC<MobileAppBarProps> = ({
  title,
  showBack = false,
  onBack,
  onLock,
}) => {
  const { t } = useI18n();

  return (
    <header className="min-h-14 w-full pt-[var(--safe-top,env(safe-area-inset-top,0px))] bg-zinc-100 dark:bg-zinc-950 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between px-2 select-none shrink-0 z-50 relative transition-colors duration-200">
      {/* Left slot: Back button or spacer to keep title centered */}
      <div className="w-11 h-14 flex items-center justify-start shrink-0">
        {showBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t("common.back")}
            className="w-11 h-11 rounded-full flex items-center justify-center text-zinc-700 dark:text-zinc-300 active:scale-95 hover:bg-zinc-200 dark:hover:bg-zinc-800 transition-all cursor-pointer"
          >
            <ArrowLeft size={20} />
          </button>
        )}
      </div>

      {/* Center slot: Page title */}
      <h1 className="flex-1 text-center text-base font-semibold tracking-wide text-zinc-950 dark:text-white truncate px-2">
        {title}
      </h1>

      {/* Right slot: Quick lock action or spacer */}
      <div className="w-11 h-14 flex items-center justify-end shrink-0">
        {onLock && (
          <Tooltip content={t("nav.lockVault")} placement="bottom">
            <button
              type="button"
              onClick={onLock}
              aria-label={t("nav.lockVault")}
              className="w-11 h-11 rounded-full flex items-center justify-center text-zinc-600 dark:text-zinc-400 hover:text-rose-600 dark:hover:text-rose-400 active:bg-rose-500/10 transition-colors cursor-pointer"
            >
              <Lock size={18} />
            </button>
          </Tooltip>
        )}
      </div>
    </header>
  );
};
