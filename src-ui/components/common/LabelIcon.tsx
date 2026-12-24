// ============================================================================
// File: LabelIcon.tsx
// Description: Renders a Label's Tag icon with its chosen color and outline or
//              filled style, reacting live to label style updates.
// ============================================================================

import React from "react";
import { Tag } from "lucide-react";
import {
  getLabelStyle,
  LABEL_COLOR_TOKENS,
  LabelStyle,
  useLabelStylesVersion,
} from "../../services/labelStyles";

export interface LabelIconProps {
  labelName?: string;
  styleOverride?: LabelStyle;
  size?: number;
  className?: string;
}

export const LabelIcon: React.FC<LabelIconProps> = ({
  labelName,
  styleOverride,
  size = 14,
  className = "",
}) => {
  useLabelStylesVersion();

  const resolved = styleOverride ?? (labelName ? getLabelStyle(labelName) : undefined);
  const colorClass = resolved ? LABEL_COLOR_TOKENS[resolved.color].icon : "text-zinc-500 dark:text-zinc-400";
  const isFilled = resolved?.iconStyle === "filled";

  return (
    <Tag
      size={size}
      fill={isFilled ? "currentColor" : "none"}
      className={`shrink-0 ${colorClass} ${className}`}
    />
  );
};
