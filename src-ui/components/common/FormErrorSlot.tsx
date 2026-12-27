// ============================================================================
// File: FormErrorSlot.tsx
// Description: Standard fixed-height reserved form error slot preventing layout
//              shift on validation or submission failures.
// ============================================================================

import React from "react";

export interface FormErrorSlotProps {
  error: string | null;
  align?: "left" | "center";
  className?: string;
}

// ----------------------------------------------------------------------------
// 1. FormErrorSlot
// - Renders a fixed-height error container preventing layout shift on errors.
//
// Args:
//   - error: Current error message or null when hidden.
//   - align: Horizontal text alignment ("left" or "center").
//   - className: Optional additional Tailwind utility classes.
//
// Return:
//   - JSX.Element: Accessible aria-live error message slot.
// ----------------------------------------------------------------------------
export const FormErrorSlot: React.FC<FormErrorSlotProps> = ({
  error,
  align = "left",
  className = "",
}) => {
  return (
    <div
      aria-live="polite"
      className={`min-h-5 flex items-center ${
        align === "center" ? "justify-center text-center" : "justify-start text-left"
      } ${className}`}
    >
      <span
        className={`text-xs font-medium text-rose-600 dark:text-rose-400 leading-snug transition-opacity duration-150 ${
          error ? "opacity-100" : "opacity-0 select-none"
        }`}
      >
        {error ?? "\u00A0"}
      </span>
    </div>
  );
};
