// ============================================================================
// File: SpotlightBorder.tsx
// Description: Single-pass vector SVG border stroke whose radial gradient is
//              driven at 60fps by `useSpotlight` for uniform rounded corners.
// ============================================================================

import React, { useId } from "react";

export interface SpotlightBorderProps {
  /** Outer container border-radius in CSS pixels (`rounded-xl` = 12, `rounded-2xl` = 16). */
  radius?: number;
  /** Radial spotlight radius in SVG user units (px). */
  glowSize?: number;
  /** Vector stroke thickness in CSS pixels (fractional values stay crisp). */
  strokeWidth?: number;
  /** Renders a dashed perimeter stroke (default "6 4"). */
  dashed?: boolean;
  /** Custom SVG `stroke-dasharray` pattern (e.g. "6 4", "5 4", "8 5"). Overrides `dashed` default. */
  dashArray?: string;
  /** Optional SVG class for a permanently visible base border sharing the exact same dash geometry (prevents CSS/SVG dash phase drift). */
  baseStrokeClassName?: string;
}

const STOP_COLOR_STYLE: React.CSSProperties = {
  stopColor: "var(--glow-color, var(--spotlight-default-color))",
};

// ----------------------------------------------------------------------------
// 1. supportsHover
// - Detects whether the primary pointer supports hover interactions.
//
// Args:
//   - none
//
// Return:
//   - boolean: True when hover media query matches or window is unavailable.
// ----------------------------------------------------------------------------
function supportsHover(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(hover: hover)").matches;
}

// ----------------------------------------------------------------------------
// 2. SpotlightBorder
// - Renders a single-pass SVG perimeter stroke driven by useSpotlight gradients.
//
// Args:
//   - radius: Outer container border-radius in CSS pixels (defaults to 12).
//   - glowSize: Radial spotlight gradient radius in pixels (defaults to 130).
//   - strokeWidth: Vector stroke width in CSS pixels (defaults to 1.25).
//
// Return:
//   - JSX.Element | null: Overlay SVG border or null on non-hover devices.
// ----------------------------------------------------------------------------
export const SpotlightBorder: React.FC<SpotlightBorderProps> = React.memo(
  ({
    radius = 12,
    glowSize = 130,
    strokeWidth = 1.25,
    dashed = false,
    dashArray,
    baseStrokeClassName,
  }) => {
    const rawId = useId();
    const canHover = supportsHover();
    if (!canHover && !baseStrokeClassName) return null;

    const gradId = `sb-${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`;
    const inset = strokeWidth / 2;
    const innerRadius = Math.max(0, radius - inset);
    const resolvedDashArray = dashArray ?? (dashed ? "6 4" : undefined);

    return (
      <>
        {baseStrokeClassName && (
          <svg
            aria-hidden="true"
            focusable="false"
            className={`pointer-events-none absolute -inset-px w-[calc(100%+2px)] h-[calc(100%+2px)] z-[1] overflow-visible transition-colors duration-150 ${baseStrokeClassName}`}
          >
            <rect
              x={inset}
              y={inset}
              rx={innerRadius}
              ry={innerRadius}
              fill="none"
              stroke="currentColor"
              strokeWidth={1}
              strokeDasharray={resolvedDashArray}
              style={{
                width: `calc(100% - ${strokeWidth}px)`,
                height: `calc(100% - ${strokeWidth}px)`,
              }}
            />
          </svg>
        )}
        {canHover && (
          <svg
            aria-hidden="true"
            focusable="false"
            className="spotlight-svg pointer-events-none absolute -inset-px w-[calc(100%+2px)] h-[calc(100%+2px)] z-[2] overflow-visible"
          >
            <defs>
              <radialGradient
                id={gradId}
                data-spotlight-grad=""
                gradientUnits="userSpaceOnUse"
                cx="-9999"
                cy="-9999"
                r={glowSize}
              >
                <stop offset="0%" style={STOP_COLOR_STYLE} stopOpacity={1} />
                <stop offset="42%" style={STOP_COLOR_STYLE} stopOpacity={0.45} />
                <stop offset="80%" style={STOP_COLOR_STYLE} stopOpacity={0} />
              </radialGradient>
            </defs>
            <rect
              x={inset}
              y={inset}
              rx={innerRadius}
              ry={innerRadius}
              fill="none"
              stroke={`url(#${gradId})`}
              strokeWidth={strokeWidth}
              strokeDasharray={resolvedDashArray}
              style={{
                width: `calc(100% - ${strokeWidth}px)`,
                height: `calc(100% - ${strokeWidth}px)`,
              }}
            />
          </svg>
        )}
      </>
    );
  }
);
SpotlightBorder.displayName = "SpotlightBorder";
