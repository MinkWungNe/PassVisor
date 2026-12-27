// ============================================================================
// File: useRubberBand.ts
// Description: Shared zero-re-render rubber-band overscroll and boundary glow
//              spring hook supporting both horizontal ("x") and vertical ("y")
//              scrollable containers on touch and wheel devices.
// ============================================================================

import React, { useEffect, useRef } from "react";

export interface UseRubberBandOptions {
  axis: "x" | "y";
  enableWheel?: boolean;
  enableTouch?: boolean;
  maxTouchPull?: number;
  maxWheelPull?: number;
}

export interface UseRubberBandResult {
  scrollRef: React.RefObject<HTMLDivElement | null>;
  innerRef: React.RefObject<HTMLDivElement | null>;
  startGlowRef: React.RefObject<HTMLDivElement | null>;
  endGlowRef: React.RefObject<HTMLDivElement | null>;
  handlers: {
    onWheel: (e: React.WheelEvent<HTMLDivElement>) => void;
    onTouchStart: (e: React.TouchEvent<HTMLDivElement>) => void;
    onTouchMove: (e: React.TouchEvent<HTMLDivElement>) => void;
    onTouchEnd: () => void;
    onTouchCancel: () => void;
  };
}

// ----------------------------------------------------------------------------
// 1. useRubberBand
// - Provides zero-re-render overscroll rubber-band bounce and edge glow bars.
//
// Args:
//   - options: Scroll axis, wheel/touch toggles, and maximum pull distances.
//
// Return:
//   - UseRubberBandResult: Container/glow refs and wheel/touch event handlers.
// ----------------------------------------------------------------------------
export function useRubberBand({
  axis,
  enableWheel = true,
  enableTouch = true,
  maxTouchPull = 44,
  maxWheelPull = 16,
}: UseRubberBandOptions): UseRubberBandResult {
  const scrollRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const startGlowRef = useRef<HTMLDivElement>(null);
  const endGlowRef = useRef<HTMLDivElement>(null);
  const bounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchAnchorRef = useRef<number | null>(null);
  const touchPullDirRef = useRef<"start" | "end" | null>(null);

  const isX = axis === "x";
  const translateProp = isX ? "translateX" : "translateY";
  // Scale along X for both axes: expands vertical bar symmetrically along edge, blooms horizontal wash inward.
  const glowScaleProp = "scaleX";

  const setGlowScale = (bar: HTMLDivElement, value: number) => {
    // On horizontal ("x") bars, scale only the ambient wash so the 2px edge beam keeps constant thickness.
    const target = isX ? bar.querySelector<HTMLElement>("[data-rb-ambient]") ?? bar : bar;
    target.style.transform = `${glowScaleProp}(${value})`;
  };

  const resetGlowBar = (bar: HTMLDivElement | null) => {
    if (!bar) return;
    bar.style.opacity = "0";
    setGlowScale(bar, 0.75);
  };

  // --------------------------------------------------------------------------
  // Handler: resetAllBounce
  // - Resets wheel overscroll transform, active timer, and boundary glow bars.
  // --------------------------------------------------------------------------
  const resetAllBounce = () => {
    if (bounceTimerRef.current) {
      clearTimeout(bounceTimerRef.current);
      bounceTimerRef.current = null;
    }
    if (innerRef.current) {
      innerRef.current.style.transition = "";
      innerRef.current.style.transform = `${translateProp}(0px)`;
    }
    resetGlowBar(startGlowRef.current);
    resetGlowBar(endGlowRef.current);
  };

  // --------------------------------------------------------------------------
  // Handler: resetTouchBounce
  // - Springs touch overscroll back to zero and fades boundary glow bars.
  // --------------------------------------------------------------------------
  const resetTouchBounce = () => {
    touchAnchorRef.current = null;
    touchPullDirRef.current = null;
    if (innerRef.current) {
      innerRef.current.style.transition = "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)";
      innerRef.current.style.transform = `${translateProp}(0px)`;
    }
    resetGlowBar(startGlowRef.current);
    resetGlowBar(endGlowRef.current);
  };

  useEffect(() => {
    return () => {
      if (bounceTimerRef.current) {
        clearTimeout(bounceTimerRef.current);
        bounceTimerRef.current = null;
      }
    };
  }, []);

  // --------------------------------------------------------------------------
  // Handler: onWheel
  // - Applies damped bounce and glow when wheel scrolling hits container edges.
  // --------------------------------------------------------------------------
  const onWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!enableWheel) return;
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;

    const delta = isX ? (e.deltaX !== 0 ? e.deltaX : e.shiftKey ? e.deltaY : 0) : e.deltaY;
    if (delta === 0) return;

    const scrollPos = isX ? el.scrollLeft : el.scrollTop;
    const clientSize = isX ? el.clientWidth : el.clientHeight;
    const scrollSize = isX ? el.scrollWidth : el.scrollHeight;

    // Support Windows DPI fractional pixels (use 4px tolerance)
    const isAtStart = scrollPos <= 2 && delta < 0;
    const isAtEnd = scrollPos + clientSize >= scrollSize - 4 && delta > 0;

    if (isAtStart || isAtEnd) {
      const pull = Math.min(maxWheelPull, Math.max(5, Math.abs(delta) * 0.15));
      resetGlowBar(isAtStart ? endGlowRef.current : startGlowRef.current);

      inner.style.transition = "";
      inner.style.transform = `${translateProp}(${isAtStart ? pull : -pull}px)`;
      const activeBar = isAtStart ? startGlowRef.current : endGlowRef.current;
      if (activeBar) {
        activeBar.style.opacity = "1";
        setGlowScale(activeBar, Math.min(0.95, 0.75 + (pull / maxWheelPull) * 0.2));
      }

      if (bounceTimerRef.current) clearTimeout(bounceTimerRef.current);
      bounceTimerRef.current = setTimeout(resetAllBounce, 300);
    } else if (bounceTimerRef.current) {
      resetAllBounce();
    }
  };

  // --------------------------------------------------------------------------
  // Handler: onTouchStart
  // - Records initial single-touch anchor and cancels any pending wheel bounce.
  // --------------------------------------------------------------------------
  const onTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!enableTouch || e.touches.length !== 1) return;
    if (bounceTimerRef.current) {
      clearTimeout(bounceTimerRef.current);
      bounceTimerRef.current = null;
    }
    touchAnchorRef.current = isX ? e.touches[0].clientX : e.touches[0].clientY;
    touchPullDirRef.current = null;
  };

  // --------------------------------------------------------------------------
  // Handler: onTouchMove
  // - Computes asymptotic touch overscroll pull and updates edge glow intensity.
  // --------------------------------------------------------------------------
  const onTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!enableTouch || e.touches.length !== 1) return;
    const el = scrollRef.current;
    const inner = innerRef.current;
    if (!el || !inner) return;

    const currentPos = isX ? e.touches[0].clientX : e.touches[0].clientY;
    const anchorPos = touchAnchorRef.current ?? currentPos;
    const delta = currentPos - anchorPos;

    const scrollPos = isX ? el.scrollLeft : el.scrollTop;
    const clientSize = isX ? el.clientWidth : el.clientHeight;
    const scrollSize = isX ? el.scrollWidth : el.scrollHeight;
    const atStart = scrollPos <= 2;
    const atEnd = scrollPos + clientSize >= scrollSize - 4;

    if (atStart && delta > 0) {
      if (touchPullDirRef.current !== "start") {
        // Re-anchor at boundary so mid-scroll pulls start smoothly from 0
        touchAnchorRef.current = currentPos;
        touchPullDirRef.current = "start";
        return;
      }
      const pull = maxTouchPull * (1 - Math.exp(-delta / 160));
      inner.style.transition = "none";
      inner.style.transform = `${translateProp}(${pull.toFixed(1)}px)`;
      resetGlowBar(endGlowRef.current);
      if (startGlowRef.current) {
        startGlowRef.current.style.opacity = String(Math.min(1, pull / 14));
        setGlowScale(startGlowRef.current, Math.min(1, 0.75 + (pull / maxTouchPull) * 0.25));
      }
    } else if (atEnd && delta < 0) {
      if (touchPullDirRef.current !== "end") {
        touchAnchorRef.current = currentPos;
        touchPullDirRef.current = "end";
        return;
      }
      const pull = maxTouchPull * (1 - Math.exp(-(-delta) / 160));
      inner.style.transition = "none";
      inner.style.transform = `${translateProp}(-${pull.toFixed(1)}px)`;
      resetGlowBar(startGlowRef.current);
      if (endGlowRef.current) {
        endGlowRef.current.style.opacity = String(Math.min(1, pull / 14));
        setGlowScale(endGlowRef.current, Math.min(1, 0.75 + (pull / maxTouchPull) * 0.25));
      }
    } else {
      if (touchPullDirRef.current !== null) {
        resetTouchBounce();
      }
      touchAnchorRef.current = currentPos;
    }
  };

  // --------------------------------------------------------------------------
  // Handler: onTouchEnd
  // - Releases active touch overscroll pull and clears the touch anchor.
  // --------------------------------------------------------------------------
  const onTouchEnd = () => {
    if (touchPullDirRef.current !== null) {
      resetTouchBounce();
    } else {
      touchAnchorRef.current = null;
    }
  };

  return {
    scrollRef,
    innerRef,
    startGlowRef,
    endGlowRef,
    handlers: {
      onWheel,
      onTouchStart,
      onTouchMove,
      onTouchEnd,
      onTouchCancel: onTouchEnd,
    },
  };
}
