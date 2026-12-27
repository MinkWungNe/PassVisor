// ============================================================================
// File: FormErrorSlot.tsx
// Description: Standard fixed-height reserved form error slot preventing layout
//              shift on validation or submission failures.
// ============================================================================

import React from "react";

export interface FormErrorSlotProps {
  error: string | null;
  align?: "left" | "center";
  reserveSpace?: boolean;
  className?: string;
}

// ----------------------------------------------------------------------------
// 1. FormErrorSlot
// - Renders an accessible form error banner; collapses to null by default when
//   empty so modals with sticky footers have no dead vertical gap, while full-page
//   auth cards can opt into `reserveSpace` to prevent vertical shift.
// ----------------------------------------------------------------------------
export const FormErrorSlot: React.FC<FormErrorSlotProps> = ({
  error,
  align = "left",
  reserveSpace = false,
  className = "",
}) => {
  if (!error && !reserveSpace) {
    return null;
  }

  return (
    <div
      role={error ? "alert" : undefined}
      aria-live="polite"
      className={`${reserveSpace ? "min-h-4" : ""} flex items-center ${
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
