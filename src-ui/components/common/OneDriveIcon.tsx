// ============================================================================
// File: OneDriveIcon.tsx
// Description: Official multi-tone Microsoft OneDrive SVG emblem for sync UI.
// ============================================================================

import React from "react";

interface OneDriveIconProps {
  size?: number;
  className?: string;
}

// ----------------------------------------------------------------------------
// 1. OneDriveIcon
// - Renders the multi-tone Microsoft OneDrive SVG emblem scaled to width.
//
// Args:
//   - size: Target icon width in pixels (defaults to 18).
//   - className: Optional additional CSS classes.
//
// Return:
//   - JSX.Element: Rendered OneDrive SVG icon.
// ----------------------------------------------------------------------------
export const OneDriveIcon: React.FC<OneDriveIconProps> = ({
  size = 18,
  className = "",
}) => {
  const height = Math.round((size * 20) / 30);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 30 20"
      width={size}
      height={height}
      aria-hidden="true"
      data-icon="onedrive"
      className={className}
    >
      <path
        d="M11.6 3.2A7.4 7.4 0 0 0 4.8 8.3l6.4 3.8 5.2-3.1-4.8-5.8z"
        fill="#0364b8"
      />
      <path
        d="M11.6 3.2a7.4 7.4 0 0 1 11.7 3.6l-6.9 2.2-4.8-5.8z"
        fill="#0078d4"
      />
      <path
        d="M4.8 8.3A5.85 5.85 0 0 0 0 14.05C0 17.34 2.66 20 5.95 20h10.2l-4.95-7.9-6.4-3.8z"
        fill="#1490df"
      />
      <path
        d="M23.3 6.8h-.5l-6.4 2.2-5.2 3.1 4.95 7.9h8.2A5.65 5.65 0 0 0 30 14.35a5.65 5.65 0 0 0-6.7-7.55z"
        fill="#28a8ea"
      />
    </svg>
  );
};
