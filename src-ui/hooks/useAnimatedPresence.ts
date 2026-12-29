// ============================================================================
// File: useAnimatedPresence.ts
// Description: Two-phase mount/unmount lifecycle hook pairing instant mount with
//              delayed unmount so pure CSS @keyframes exit animations complete.
// ============================================================================

import { useEffect, useState } from "react";

export interface AnimatedPresenceState {
  shouldRender: boolean;
}

// ----------------------------------------------------------------------------
// 1. useAnimatedPresence
// - Pairs instant mount with delayed unmount so CSS exit animations complete.
//
// Args:
//   - isOpen: Whether the target element should be visible.
//   - exitDurationMs: Delay in milliseconds before unmounting on close.
//
// Return:
//   - AnimatedPresenceState: Flag indicating whether the element should render.
// ----------------------------------------------------------------------------
export function useAnimatedPresence(
  isOpen: boolean,
  exitDurationMs = 240
): AnimatedPresenceState {
  const [shouldRender, setShouldRender] = useState(isOpen);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      return;
    }
    if (!shouldRender) {
      return;
    }
    const timer = window.setTimeout(() => {
      if (typeof window !== "undefined") {
        setShouldRender(false);
      }
    }, exitDurationMs);
    return () => {
      if (typeof window !== "undefined") {
        window.clearTimeout(timer);
      }
    };
  }, [isOpen, shouldRender, exitDurationMs]);

  return { shouldRender: isOpen || shouldRender };
}

export const FAB_ENTER_STAGGER_MS = 45;
export const FAB_EXIT_STAGGER_MS = 60;
export const FAB_EXIT_ANIM_MS = 170;

// ----------------------------------------------------------------------------
// 2. getFabExitDurationMs
// - Computes total exit duration needed for staggered Speed-Dial FAB pills.
//
// Args:
//   - total: Total number of Speed-Dial pill items.
//
// Return:
//   - number: Exit animation duration in milliseconds including buffer.
// ----------------------------------------------------------------------------
export function getFabExitDurationMs(total: number): number {
  return FAB_EXIT_ANIM_MS + Math.max(0, total - 1) * FAB_EXIT_STAGGER_MS + 60;
}

// ----------------------------------------------------------------------------
// 3. getStaggeredFabPillMotion
// - Builds staggered zoom and slide CSS motion props for Speed-Dial pills.
//
// Args:
//   - isOpen: Whether the Speed-Dial menu is opening or closing.
//   - index: Zero-based index of the pill in the menu list.
//   - total: Total number of pills in the menu list.
//
// Return:
//   - Object: Inline animationDelay style and Tailwind motion className.
// ----------------------------------------------------------------------------
export function getStaggeredFabPillMotion(
  isOpen: boolean,
  index: number,
  total: number
) {
  const delayMs = isOpen
    ? Math.max(0, total - 1 - index) * FAB_ENTER_STAGGER_MS
    : index * FAB_EXIT_STAGGER_MS;
  return {
    style: { animationDelay: `${delayMs}ms` },
    className: `origin-right will-change-[transform,opacity] flex items-center gap-2.5 pl-3.5 pr-2.5 py-2 rounded-full bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700 shadow-md text-xs font-semibold text-zinc-900 dark:text-zinc-100 active:scale-95 transition-transform duration-150 cursor-pointer ${
      isOpen ? "fab-pill-enter" : "fab-pill-exit"
    }`,
  };
}
