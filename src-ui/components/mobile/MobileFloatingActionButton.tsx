// ============================================================================
// File: MobileFloatingActionButton.tsx
// Description: Material Design inspired floating action button (+) for single-thumb
//              access to quick item creation on mobile viewports.
// ============================================================================

import React from "react";
import { Plus } from "lucide-react";
import { useI18n } from "../../i18n";
import { Tooltip } from "../common/Tooltip";

export interface MobileFloatingActionButtonProps {
  onClick: () => void;
  ariaLabel?: string;
}

// ----------------------------------------------------------------------------
// 1. MobileFloatingActionButton
// - Floating action button providing single-thumb access to item creation.
//
// Args:
//   - onClick: Callback invoked when the FAB is tapped.
//   - ariaLabel: Optional accessible label and tooltip text override.
//
// Return:
//   - JSX.Element: Fixed bottom-right circular floating action button.
// ----------------------------------------------------------------------------
export const MobileFloatingActionButton: React.FC<
  MobileFloatingActionButtonProps
> = ({ onClick, ariaLabel }) => {
  const { t } = useI18n();
  const label = ariaLabel ?? t("list.newItem");

  return (
    <Tooltip content={label} placement="left">
      <button
        type="button"
        onClick={onClick}
        aria-label={label}
        className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 w-14 h-14 rounded-full bg-zinc-950 dark:bg-white text-white dark:text-zinc-950 shadow-xl hover:shadow-2xl flex items-center justify-center z-30 transition-all duration-200 active:scale-90 hover:scale-105 cursor-pointer border border-zinc-800 dark:border-zinc-200/40"
      >
        <Plus size={26} strokeWidth={2.5} />
      </button>
    </Tooltip>
  );
};
