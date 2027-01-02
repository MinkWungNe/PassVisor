// ============================================================================
// File: useTheme.ts
// Description: Custom React hook managing application visual theme (Dark / Light)
//              with local storage persistence and system preference detection.
// ============================================================================

import { useCallback, useEffect, useState } from "react";
import { flushSync } from "react-dom";

export type ThemeMode = "dark" | "light" | "system";
export interface ThemeTransitionOrigin {
  x: number;
  y: number;
}

const THEME_STORAGE_KEY = "passvisor_theme_preference";
const LIQUID_VERTICES = 48;
const LIQUID_STEPS = [0, 0.16, 0.34, 0.54, 0.74, 0.9, 1];

function resolveEffectiveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode === "system") {
    const isSystemLight =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-color-scheme: light)").matches;
    return isSystemLight ? "light" : "dark";
  }
  return mode;
}

function applyRootThemeClass(effectiveTheme: "dark" | "light") {
  const root = document.documentElement;
  if (effectiveTheme === "light") {
    root.classList.add("light");
    root.classList.remove("dark");
  } else {
    root.classList.add("dark");
    root.classList.remove("light");
  }
  window.AndroidInsets?.setLightSystemBars?.(effectiveTheme === "light");
}

function buildLiquidRevealKeyframes(x: number, y: number, endRadius: number): string[] {
  const maxR = endRadius * 1.16;
  return LIQUID_STEPS.map((t) => {
    const baseR = maxR * t;
    const amp = Math.sin(t * Math.PI) * 0.08;
    const phase = t * 1.8;
    const points: string[] = [];
    for (let i = 0; i < LIQUID_VERTICES; i++) {
      const theta = (i / LIQUID_VERTICES) * Math.PI * 2;
      const wobble =
        0.52 * Math.sin(3 * theta + phase) +
        0.3 * Math.sin(5 * theta - phase * 1.4) +
        0.18 * Math.cos(2 * theta + phase * 0.7);
      const r = Math.max(0, baseR * (1 + amp * wobble));
      const px = (x + Math.cos(theta) * r).toFixed(1);
      const py = (y + Math.sin(theta) * r).toFixed(1);
      points.push(`${px}px ${py}px`);
    }
    return `polygon(${points.join(", ")})`;
  });
}

// ----------------------------------------------------------------------------
// 1. useTheme
// - Coordinates dark, light, and system mode classes on document root and syncs state.
//
// Args:
//   - None.
//
// Return:
//   - { theme: ThemeMode; setTheme: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void }
// ----------------------------------------------------------------------------
export function useTheme() {
  const [theme, setThemeState] = useState<ThemeMode>(() => {
    // Step 1. Check local storage preference
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === "dark" || saved === "light" || saved === "system") {
        return saved as ThemeMode;
      }
    } catch {
      // Ignore storage errors in restricted WebView environments
    }
    return "system";
  });

  useEffect(() => {
    // Step 2. Resolve effective theme based on system preference
    const applyTheme = () => {
      applyRootThemeClass(resolveEffectiveTheme(theme));
    };

    applyTheme();
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage errors in restricted WebView environments
    }

    // Step 3. Listen to system preference changes when system mode is selected
    let mediaCleanup: (() => void) | undefined;
    if (theme === "system" && window.matchMedia) {
      const mediaQuery = window.matchMedia("(prefers-color-scheme: light)");
      const handler = () => applyTheme();
      mediaQuery.addEventListener("change", handler);
      mediaCleanup = () => mediaQuery.removeEventListener("change", handler);
    }

    // Step 4. Sync theme live across multi-window WebViews (e.g. main <-> tray-menu)
    const onStorage = (e: StorageEvent) => {
      if (
        e.key === THEME_STORAGE_KEY &&
        (e.newValue === "dark" || e.newValue === "light" || e.newValue === "system")
      ) {
        setThemeState(e.newValue);
      }
    };
    window.addEventListener("storage", onStorage);

    return () => {
      mediaCleanup?.();
      window.removeEventListener("storage", onStorage);
    };
  }, [theme]);

  const setTheme = useCallback((newTheme: ThemeMode, origin?: ThemeTransitionOrigin) => {
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { ready: Promise<void> };
    };
    const nextEffective = resolveEffectiveTheme(newTheme);
    const currentEffective: "dark" | "light" = document.documentElement.classList.contains("light")
      ? "light"
      : "dark";
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (
      !origin ||
      prefersReducedMotion ||
      nextEffective === currentEffective ||
      typeof doc.startViewTransition !== "function"
    ) {
      setThemeState(newTheme);
      return;
    }

    const x = Math.max(0, Math.min(origin.x, window.innerWidth));
    const y = Math.max(0, Math.min(origin.y, window.innerHeight));
    const endRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );
    const clipFrames = buildLiquidRevealKeyframes(x, y, endRadius);

    try {
      const transition = doc.startViewTransition(() => {
        flushSync(() => {
          setThemeState(newTheme);
        });
        applyRootThemeClass(nextEffective);
      });

      transition.ready
        .then(() => {
          document.documentElement.animate(
            { clipPath: clipFrames },
            {
              duration: 750,
              easing: "cubic-bezier(0.4, 0, 0.2, 1)",
              pseudoElement: "::view-transition-new(root)",
            }
          );
        })
        .catch(() => {
          // Ignore aborted transitions on rapid successive clicks
        });
    } catch {
      setThemeState(newTheme);
    }
  }, []);

  return {
    theme,
    setTheme,
  };
}
