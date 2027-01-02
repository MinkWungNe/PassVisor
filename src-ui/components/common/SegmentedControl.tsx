// ============================================================================
// File: SegmentedControl.tsx
// Description: Reusable segmented pill control where the outer track has no
//              spotlight border and each inner option button carries its own
//              SpotlightBorder and compact touch hit area.
// ============================================================================

import React from "react";
import { SpotlightBorder } from "./SpotlightBorder";

export interface SegmentedOption<T extends string | number> {
  value: T;
  label: React.ReactNode;
  ariaLabel?: string;
}

export interface SegmentedControlProps<T extends string | number> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T, event: React.MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
  role?: "tablist" | "group";
  size?: "sm" | "md";
  mono?: boolean;
  fullWidth?: boolean;
  className?: string;
  optionClassName?: string;
  spotlightGlowSize?: number;
}

const GRID_COLS_CLASS: Record<number, string> = {
  2: "grid-cols-2",
  3: "grid-cols-3",
  4: "grid-cols-4",
  5: "grid-cols-5",
};

// ----------------------------------------------------------------------------
// 1. SegmentedControl
// - Renders a borderless-spotlight track with spotlight-bordered option pills.
//
// Args:
//   - options: List of selectable option entries.
//   - value: Currently selected option value.
//   - onChange: Callback invoked when an option is clicked.
//   - ariaLabel: Accessible label for the group/tablist container.
//   - role: "tablist" for view switchers (default "group" for presets).
//   - size: Visual height preset ("sm" = compact, "md" = standard).
//   - mono: Renders option labels in monospace tabular numerals.
//   - fullWidth: Stretches grid columns across the container width.
//   - className: Extra classes appended to the outer track container.
//   - optionClassName: Extra classes appended to each option button.
//   - spotlightGlowSize: Radial spotlight radius for inner option buttons.
//
// Return:
//   - React.ReactElement: Rendered segmented control.
// ----------------------------------------------------------------------------
export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "group",
  size = "sm",
  mono = false,
  fullWidth = true,
  className = "",
  optionClassName = "",
  spotlightGlowSize = 80,
}: SegmentedControlProps<T>): React.ReactElement {
  const isTablist = role === "tablist";
  const gridCols = GRID_COLS_CLASS[options.length] ?? "grid-flow-col auto-cols-fr";
  const heightClass = size === "sm" ? "h-8" : "h-9";

  return (
    <div
      role={role}
      aria-label={ariaLabel}
      className={`grid ${gridCols} gap-1 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 select-none ${
        fullWidth ? "w-full" : "w-fit"
      } ${className}`}
    >
      {options.map((opt) => {
        const isActive = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            role={isTablist ? "tab" : undefined}
            aria-label={opt.ariaLabel}
            aria-selected={isTablist ? isActive : undefined}
            aria-pressed={isTablist ? undefined : isActive}
            onClick={(e) => onChange(opt.value, e)}
            className={`spotlight-card relative touch-target-compact ${heightClass} px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors duration-150 cursor-pointer flex items-center justify-center ${
              mono ? "font-mono tabular-nums" : ""
            } ${
              isActive
                ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200 hover:bg-zinc-200/60 dark:hover:bg-zinc-900"
            } ${optionClassName}`}
          >
            <SpotlightBorder radius={8} glowSize={spotlightGlowSize} />
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
