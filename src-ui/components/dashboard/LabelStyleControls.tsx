// ============================================================================
// File: LabelStyleControls.tsx
// Description: Shared color palette + outline/filled icon selector for Labels.
// ============================================================================

import React from "react";
import { Check } from "lucide-react";
import {
  LABEL_COLOR_TOKENS,
  LABEL_COLORS,
  LabelColor,
  LabelIconStyle,
  LabelStyle,
} from "../../services/labelStyles";
import { LabelIcon } from "../common/LabelIcon";
import { useI18n } from "../../i18n";

export interface LabelStyleControlsProps {
  style: LabelStyle;
  onChange: (next: LabelStyle) => void;
  disabled?: boolean;
}

// ----------------------------------------------------------------------------
// 1. LabelStyleControls
// - Renders color swatch and outline/filled icon style controls for custom labels.
//
// Args:
//   - style: Current label color and icon style configuration.
//   - onChange: Callback invoked with the updated LabelStyle.
//   - disabled: Disables all style buttons while saving.
//
// Return:
//   - React.ReactElement: Rendered label color and icon style picker controls.
// ----------------------------------------------------------------------------
export const LabelStyleControls: React.FC<LabelStyleControlsProps> = ({
  style,
  onChange,
  disabled = false,
}) => {
  const { t } = useI18n();

  const handleColor = (color: LabelColor) => {
    onChange({ ...style, color });
  };

  const handleIconStyle = (iconStyle: LabelIconStyle) => {
    onChange({ ...style, iconStyle });
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Color Swatch Picker */}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
          {t("labels.colorLabel")}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {LABEL_COLORS.map((color) => {
            const active = style.color === color;
            return (
              <button
                key={color}
                type="button"
                disabled={disabled}
                aria-label={`${t("labels.colorLabel")} ${color}`}
                aria-pressed={active}
                onClick={() => handleColor(color)}
                className={`touch-target-compact w-8 h-8 sm:w-6 sm:h-6 rounded-full flex items-center justify-center transition-transform cursor-pointer ${
                  LABEL_COLOR_TOKENS[color].swatch
                } ${active ? "ring-2 ring-offset-2 ring-zinc-900 dark:ring-zinc-100 dark:ring-offset-zinc-900 scale-105" : "hover:scale-105"}`}
              >
                {active && <Check size={12} className="text-white" />}
              </button>
            );
          })}
        </div>
      </div>

      {/* Icon Style Toggle: Outline vs Filled */}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
          {t("labels.iconStyleLabel")}
        </span>
        <div className="grid grid-cols-2 gap-2">
          {(["outline", "filled"] as LabelIconStyle[]).map((mode) => {
            const active = style.iconStyle === mode;
            return (
              <button
                key={mode}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => handleIconStyle(mode)}
                className={`flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                  active
                    ? "bg-zinc-100 dark:bg-zinc-800 border-zinc-400 dark:border-zinc-500 text-zinc-950 dark:text-white"
                    : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                }`}
              >
                <LabelIcon styleOverride={{ color: style.color, iconStyle: mode }} size={14} />
                <span>{mode === "outline" ? t("labels.iconOutline") : t("labels.iconFilled")}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
};
