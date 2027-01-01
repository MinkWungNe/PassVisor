// ============================================================================
// File: EntryIcon.tsx
// Description: Renders either a sanitized custom raster icon (with light/dark
//              neutral backing) or the entry's default category template icon.
// ============================================================================

import React from "react";
import { getCategoryIcon } from "./categoryIcon";
import { isSafeEntryIconDataUrl } from "../../utils/entryIcon";

export interface EntryIconProps {
  template: string;
  icon?: string | null;
  fallbackSize?: number;
  paddingClass?: string;
}

export const EntryIcon: React.FC<EntryIconProps> = ({
  template,
  icon,
  fallbackSize = 15,
  paddingClass = "p-1",
}) => {
  if (isSafeEntryIconDataUrl(icon)) {
    return (
      <span
        className={`w-full h-full flex items-center justify-center bg-white dark:bg-zinc-100/95 ${paddingClass}`}
      >
        <img
          src={icon}
          alt=""
          aria-hidden="true"
          draggable={false}
          className="w-full h-full object-contain select-none pointer-events-none"
        />
      </span>
    );
  }

  return getCategoryIcon(template, fallbackSize);
};
