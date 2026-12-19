// ============================================================================
// File: useAnimatedPresence.ts
// Description: Two-phase mount/unmount lifecycle hook pairing instant mount with
//              delayed unmount so pure CSS @keyframes exit animations complete.
// ============================================================================

import { useEffect, useState } from "react";

export interface AnimatedPresenceState {
  shouldRender: boolean;
}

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
    const timer = window.setTimeout(() => {
      setShouldRender(false);
    }, exitDurationMs);
    return () => window.clearTimeout(timer);
  }, [isOpen, exitDurationMs]);

  return { shouldRender: isOpen || shouldRender };
}

export const FAB_ENTER_STAGGER_MS = 45;
export const FAB_EXIT_STAGGER_MS = 60;
export const FAB_EXIT_ANIM_MS = 170;

export function getFabExitDurationMs(total: number): number {
  return FAB_EXIT_ANIM_MS + Math.max(0, total - 1) * FAB_EXIT_STAGGER_MS + 60;
}

/**
 * Returns right-anchored staggered zoom+slide CSS keyframe props for Speed-Dial pills.
 * Enter animates bottom-to-top from the FAB; exit collapses top-to-bottom back into it.
 */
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
