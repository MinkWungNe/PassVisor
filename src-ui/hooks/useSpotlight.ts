// ============================================================================
// File: useSpotlight.ts
// Description: Centralized passive cursor-tracking coordinator for `.spotlight-card`
//              and `.spotlight-splitter` elements using requestAnimationFrame.
// ============================================================================

import { useEffect } from "react";

const SPOTLIGHT_SELECTOR = ".spotlight-card, .spotlight-splitter";

// ----------------------------------------------------------------------------
// 1. useSpotlight
// - Tracks pointer coordinates via rAF to drive CSS and SVG spotlight glows.
//
// Args:
//   - None.
//
// Return:
//   - void
// ----------------------------------------------------------------------------
export function useSpotlight(): void {
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (window.matchMedia && !window.matchMedia("(hover: hover)").matches) {
      return;
    }

    let currentTarget: HTMLElement | null = null;
    let currentGrad: Element | null = null;
    let rafId: number | null = null;
    let pendingEvent: MouseEvent | null = null;

    const clearTarget = (el: HTMLElement | null) => {
      if (!el) return;
      el.style.removeProperty("--mouse-x");
      el.style.removeProperty("--mouse-y");
      const grad = currentGrad ?? el.querySelector("[data-spotlight-grad]");
      if (grad) {
        grad.setAttribute("cx", "-9999");
        grad.setAttribute("cy", "-9999");
      }
      currentGrad = null;
    };

    const flush = () => {
      rafId = null;
      const e = pendingEvent;
      pendingEvent = null;
      if (!e) return;

      const nextTarget =
        ((e.target as HTMLElement | null)?.closest?.(SPOTLIGHT_SELECTOR) as HTMLElement | null) ??
        null;

      if (currentTarget && currentTarget !== nextTarget) {
        if (!currentTarget.classList.contains("splitter-active")) {
          clearTarget(currentTarget);
        }
        currentTarget = null;
        currentGrad = null;
      }

      if (nextTarget) {
        if (currentTarget !== nextTarget) {
          currentGrad = nextTarget.querySelector("[data-spotlight-grad]");
        }
        currentTarget = nextTarget;
        const rect = nextTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        nextTarget.style.setProperty("--mouse-x", `${x}px`);
        nextTarget.style.setProperty("--mouse-y", `${y}px`);
        if (currentGrad) {
          currentGrad.setAttribute("cx", String(x));
          currentGrad.setAttribute("cy", String(y));
        }
      }
    };

    const handleMouseMove = (e: MouseEvent) => {
      pendingEvent = e;
      if (rafId === null) {
        const id = window.requestAnimationFrame(flush);
        if (pendingEvent !== null) {
          rafId = id;
        }
      }
    };

    const handleMouseLeave = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      pendingEvent = null;
      if (currentTarget && !currentTarget.classList.contains("splitter-active")) {
        clearTarget(currentTarget);
      }
      currentTarget = null;
    };

    window.addEventListener("mousemove", handleMouseMove, { passive: true });
    document.addEventListener("mouseleave", handleMouseLeave, { passive: true });

    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseleave", handleMouseLeave);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      clearTarget(currentTarget);
      currentTarget = null;
    };
  }, []);
}
