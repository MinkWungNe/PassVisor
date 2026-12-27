// ============================================================================
// File: labelStyles.ts
// Description: Persists visual customization (color palette + outline/filled
//              icon style) for user-created Labels without altering SQLite schema.
// ============================================================================

import { useEffect, useState } from "react";

export const LABEL_COLORS = [
  "zinc",
  "rose",
  "orange",
  "amber",
  "emerald",
  "teal",
  "sky",
  "indigo",
  "violet",
  "pink",
] as const;

export type LabelColor = (typeof LABEL_COLORS)[number];
export type LabelIconStyle = "outline" | "filled";

export interface LabelStyle {
  color: LabelColor;
  iconStyle: LabelIconStyle;
}

export const DEFAULT_LABEL_STYLE: LabelStyle = {
  color: "zinc",
  iconStyle: "outline",
};

const LABEL_STYLES_KEY = "passvisor_label_styles_v1";

export const LABEL_COLOR_TOKENS: Record<
  LabelColor,
  {
    swatch: string;
    icon: string;
    chip: string;
  }
> = {
  zinc: {
    swatch: "bg-zinc-500",
    icon: "text-zinc-500 dark:text-zinc-400",
    chip: "bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-200 border-zinc-200 dark:border-zinc-700",
  },
  rose: {
    swatch: "bg-rose-500",
    icon: "text-rose-500 dark:text-rose-400",
    chip: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/25",
  },
  orange: {
    swatch: "bg-orange-500",
    icon: "text-orange-500 dark:text-orange-400",
    chip: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/25",
  },
  amber: {
    swatch: "bg-amber-500",
    icon: "text-amber-500 dark:text-amber-400",
    chip: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25",
  },
  emerald: {
    swatch: "bg-emerald-500",
    icon: "text-emerald-500 dark:text-emerald-400",
    chip: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  },
  teal: {
    swatch: "bg-teal-500",
    icon: "text-teal-500 dark:text-teal-400",
    chip: "bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25",
  },
  sky: {
    swatch: "bg-sky-500",
    icon: "text-sky-500 dark:text-sky-400",
    chip: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25",
  },
  indigo: {
    swatch: "bg-indigo-500",
    icon: "text-indigo-500 dark:text-indigo-400",
    chip: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/25",
  },
  violet: {
    swatch: "bg-violet-500",
    icon: "text-violet-500 dark:text-violet-400",
    chip: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/25",
  },
  pink: {
    swatch: "bg-pink-500",
    icon: "text-pink-500 dark:text-pink-400",
    chip: "bg-pink-500/10 text-pink-700 dark:text-pink-300 border-pink-500/25",
  },
};

type LabelStyleMap = Record<string, LabelStyle>;

// ----------------------------------------------------------------------------
// 1. loadLabelStyles
// - Loads the persisted map of normalized label names to visual styles.
//
// Return:
//   - LabelStyleMap: Parsed style map from localStorage, or empty object on error.
// ----------------------------------------------------------------------------
export function loadLabelStyles(): LabelStyleMap {
  try {
    const raw = window.localStorage.getItem(LABEL_STYLES_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? (parsed as LabelStyleMap) : {};
  } catch {
    return {};
  }
}

// ----------------------------------------------------------------------------
// 2. getLabelStyle
// - Looks up the saved color and icon style for a label, falling back to default.
//
// Args:
//   - labelName: Display name of the custom label.
//
// Return:
//   - LabelStyle: Stored style if valid, otherwise DEFAULT_LABEL_STYLE.
// ----------------------------------------------------------------------------
export function getLabelStyle(labelName: string): LabelStyle {
  const key = labelName.trim().toLowerCase();
  const map = loadLabelStyles();
  const found = map[key];
  if (found && LABEL_COLORS.includes(found.color)) {
    return found;
  }
  return DEFAULT_LABEL_STYLE;
}

// ----------------------------------------------------------------------------
// 3. saveLabelStyle
// - Persists a label's visual style and broadcasts a change event for subscribers.
//
// Args:
//   - labelName: Display name of the custom label.
//   - style: Color and icon style configuration to save.
// ----------------------------------------------------------------------------
export function saveLabelStyle(labelName: string, style: LabelStyle): void {
  const key = labelName.trim().toLowerCase();
  if (!key) return;
  const map = loadLabelStyles();
  map[key] = style;
  try {
    window.localStorage.setItem(LABEL_STYLES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event("passvisor-label-styles-changed"));
  } catch {
    // ignore storage quota errors
  }
}

// ----------------------------------------------------------------------------
// 4. renameLabelStyle
// - Migrates a stored label style entry when a custom label is renamed.
//
// Args:
//   - oldName: Previous label name.
//   - newName: New label name.
//   - style: Optional replacement style; preserves previous style if omitted.
// ----------------------------------------------------------------------------
export function renameLabelStyle(oldName: string, newName: string, style?: LabelStyle): void {
  const oldKey = oldName.trim().toLowerCase();
  const newKey = newName.trim().toLowerCase();
  if (!newKey) return;
  const map = loadLabelStyles();
  const preserved = style ?? map[oldKey] ?? DEFAULT_LABEL_STYLE;
  if (oldKey && oldKey !== newKey) {
    delete map[oldKey];
  }
  map[newKey] = preserved;
  try {
    window.localStorage.setItem(LABEL_STYLES_KEY, JSON.stringify(map));
    window.dispatchEvent(new Event("passvisor-label-styles-changed"));
  } catch {
    // ignore
  }
}

// ----------------------------------------------------------------------------
// 5. deleteLabelStyle
// - Removes a custom label's persisted visual style and notifies subscribers.
//
// Args:
//   - labelName: Display name of the deleted label.
// ----------------------------------------------------------------------------
export function deleteLabelStyle(labelName: string): void {
  const key = labelName.trim().toLowerCase();
  if (!key) return;
  const map = loadLabelStyles();
  if (key in map) {
    delete map[key];
    try {
      window.localStorage.setItem(LABEL_STYLES_KEY, JSON.stringify(map));
      window.dispatchEvent(new Event("passvisor-label-styles-changed"));
    } catch {
      // ignore
    }
  }
}

// ----------------------------------------------------------------------------
// 6. clearAllLabelStyles
// - Removes all persisted custom label styles from localStorage (e.g. on vault deletion).
// ----------------------------------------------------------------------------
export function clearAllLabelStyles(): void {
  try {
    window.localStorage.removeItem(LABEL_STYLES_KEY);
    window.dispatchEvent(new Event("passvisor-label-styles-changed"));
  } catch {
    // ignore
  }
}

// ----------------------------------------------------------------------------
// 7. useLabelStylesVersion
// - React hook that increments a counter whenever label styles change in storage.
//
// Return:
//   - number: Monotonically increasing version counter triggering re-renders.
// ----------------------------------------------------------------------------
export function useLabelStylesVersion(): number {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    const onChange = () => setVersion((v) => v + 1);
    window.addEventListener("passvisor-label-styles-changed", onChange);
    return () => window.removeEventListener("passvisor-label-styles-changed", onChange);
  }, []);
  return version;
}
