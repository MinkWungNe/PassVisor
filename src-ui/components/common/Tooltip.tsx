// ============================================================================
// File: Tooltip.tsx
// Description: Zero-dependency, WCAG 1.4.13-compliant customizable portal tooltip
//              with viewport-aware auto-flip, warm-up delay, and theme tokens.
// ============================================================================

import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useAnimatedPresence } from "../../hooks/useAnimatedPresence";

export type TooltipPlacement = "top" | "bottom" | "left" | "right";

export interface TooltipProps {
  /** Primary tooltip text or lightweight inline node (non-interactive). */
  content: React.ReactNode;
  /** Optional inline count or status pill. */
  badge?: string | number;
  /** Optional keyboard shortcut badge (e.g. "Ctrl+L"). */
  shortcut?: string;
  /** Preferred side relative to trigger; flips automatically at viewport edge. */
  placement?: TooltipPlacement;
  /** Distance in px between trigger and tooltip bubble. */
  offset?: number;
  /** Open delay in ms for cold hover (consecutive triggers warm up to 0ms). */
  delay?: number;
  /** Disables tooltip rendering and returns children unmodified. */
  disabled?: boolean;
  /** Allows hovering the tooltip bubble itself to keep it open while reading (WCAG 1.4.13). Defaults to false. */
  interactive?: boolean;
  /** Extra Tailwind/CSS classes to customize bubble appearance. */
  className?: string;
  /** Single interactive or focusable trigger element. */
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
}

const VIEWPORT_PADDING = 8;
const CLOSE_GRACE_MS = 90;
const WARMUP_WINDOW_MS = 350;

let lastClosedAt = 0;
let activeDismiss: (() => void) | null = null;

// ----------------------------------------------------------------------------
// 1. supportsHover
// - Detects whether the current device supports pointer hover interactions.
//
// Args:
//   - none
//
// Return:
//   - boolean: True when hover is supported or in non-browser environments.
// ----------------------------------------------------------------------------
function supportsHover(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  return window.matchMedia("(hover: hover)").matches;
}

// ----------------------------------------------------------------------------
// 2. computePosition
// - Computes viewport-clamped tooltip coordinates with automatic edge flipping.
//
// Args:
//   - triggerRect: Bounding box of the trigger element.
//   - bubbleWidth: Measured tooltip bubble width in pixels.
//   - bubbleHeight: Measured tooltip bubble height in pixels.
//   - placement: Preferred side relative to the trigger.
//   - offset: Pixel gap between trigger and tooltip bubble.
//
// Return:
//   - { top: number; left: number }: Clamped fixed viewport coordinates.
// ----------------------------------------------------------------------------
function computePosition(
  triggerRect: DOMRect,
  bubbleWidth: number,
  bubbleHeight: number,
  placement: TooltipPlacement,
  offset: number
): { top: number; left: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;

  const fits = (side: TooltipPlacement): boolean => {
    switch (side) {
      case "top":
        return triggerRect.top - offset - bubbleHeight >= VIEWPORT_PADDING;
      case "bottom":
        return triggerRect.bottom + offset + bubbleHeight <= vh - VIEWPORT_PADDING;
      case "left":
        return triggerRect.left - offset - bubbleWidth >= VIEWPORT_PADDING;
      case "right":
        return triggerRect.right + offset + bubbleWidth <= vw - VIEWPORT_PADDING;
    }
  };

  const opposite: Record<TooltipPlacement, TooltipPlacement> = {
    top: "bottom",
    bottom: "top",
    left: "right",
    right: "left",
  };

  const resolved = fits(placement) || !fits(opposite[placement]) ? placement : opposite[placement];

  let top = 0;
  let left = 0;

  if (resolved === "top" || resolved === "bottom") {
    top =
      resolved === "top"
        ? triggerRect.top - offset - bubbleHeight
        : triggerRect.bottom + offset;
    left = triggerRect.left + (triggerRect.width - bubbleWidth) / 2;
  } else {
    left =
      resolved === "left"
        ? triggerRect.left - offset - bubbleWidth
        : triggerRect.right + offset;
    top = triggerRect.top + (triggerRect.height - bubbleHeight) / 2;
  }

  const maxLeft = Math.max(VIEWPORT_PADDING, vw - bubbleWidth - VIEWPORT_PADDING);
  const maxTop = Math.max(VIEWPORT_PADDING, vh - bubbleHeight - VIEWPORT_PADDING);

  return {
    left: Math.min(Math.max(left, VIEWPORT_PADDING), maxLeft),
    top: Math.min(Math.max(top, VIEWPORT_PADDING), maxTop),
  };
}

// ----------------------------------------------------------------------------
// 3. Tooltip
// - WCAG 1.4.13-compliant portal tooltip with warm-up delay and auto-flip.
//
// Args:
//   - content: Primary tooltip text or inline node.
//   - badge: Optional inline count or status pill.
//   - shortcut: Optional keyboard shortcut badge.
//   - placement: Preferred placement side ("top" | "bottom" | "left" | "right").
//   - offset: Distance in pixels between trigger and tooltip.
//   - delay: Cold-hover open delay in milliseconds.
//   - disabled: Disables tooltip and returns children unmodified.
//   - interactive: Keeps tooltip open while pointer hovers the bubble.
//   - className: Optional extra classes for the tooltip bubble.
//   - children: Single trigger element cloned with tooltip event handlers.
//
// Return:
//   - JSX.Element: Trigger element and portaled tooltip bubble.
// ----------------------------------------------------------------------------
export const Tooltip: React.FC<TooltipProps> = ({
  content,
  badge,
  shortcut,
  placement = "top",
  offset = 8,
  delay = 120,
  disabled = false,
  interactive = false,
  className = "",
  children,
}) => {
  const hoverSupported = supportsHover();
  const hasContent = content !== null && content !== undefined && content !== false && content !== "";
  const isDisabled = disabled || !hasContent || !hoverSupported;

  const tooltipId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const { shouldRender } = useAnimatedPresence(isOpen, 110);
  const [coords, setCoords] = useState<{ top: number; left: number }>({ top: -9999, left: -9999 });

  const triggerElRef = useRef<HTMLElement | null>(null);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerDownAtRef = useRef<number>(-Infinity);

  // --------------------------------------------------------------------------
  // Handler: clearTimers
  // - Cancels any pending open or close delay timers.
  // --------------------------------------------------------------------------
  const clearTimers = useCallback(() => {
    if (openTimerRef.current) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  // --------------------------------------------------------------------------
  // Handler: hideNow
  // - Immediately dismisses the tooltip and records close timestamp for warmup.
  // --------------------------------------------------------------------------
  const hideNow = useCallback(() => {
    clearTimers();
    if (activeDismiss === dismissSelfRef.current) {
      activeDismiss = null;
    }
    setIsOpen((prev) => {
      if (prev) lastClosedAt = Date.now();
      return false;
    });
  }, [clearTimers]);

  const dismissSelfRef = useRef<() => void>(() => {});
  dismissSelfRef.current = hideNow;

  const dismissSelf = useCallback(() => {
    dismissSelfRef.current();
  }, []);

  // --------------------------------------------------------------------------
  // Handler: openNow
  // - Dismisses any other active tooltip and opens this tooltip immediately.
  // --------------------------------------------------------------------------
  const openNow = useCallback(() => {
    if (activeDismiss && activeDismiss !== dismissSelf) {
      activeDismiss();
    }
    activeDismiss = dismissSelf;
    setIsOpen(true);
  }, [dismissSelf]);

  // --------------------------------------------------------------------------
  // Handler: scheduleOpen
  // - Opens immediately during warm-up window or after the configured delay.
  // --------------------------------------------------------------------------
  const scheduleOpen = useCallback(
    (immediate = false) => {
      clearTimers();
      if (isDisabled) return;

      const warm = immediate || Date.now() - lastClosedAt < WARMUP_WINDOW_MS;
      const waitMs = warm ? 0 : Math.max(0, delay);

      if (waitMs === 0) {
        openNow();
      } else {
        openTimerRef.current = setTimeout(() => {
          openTimerRef.current = null;
          openNow();
        }, waitMs);
      }
    },
    [clearTimers, delay, isDisabled, openNow]
  );

  // --------------------------------------------------------------------------
  // Handler: scheduleClose
  // - Schedules tooltip dismissal after a short grace period for hover transfer.
  // --------------------------------------------------------------------------
  const scheduleClose = useCallback(() => {
    clearTimers();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      if (activeDismiss === dismissSelf) {
        activeDismiss = null;
      }
      lastClosedAt = Date.now();
      setIsOpen(false);
    }, CLOSE_GRACE_MS);
  }, [clearTimers, dismissSelf]);

  // --------------------------------------------------------------------------
  // Handler: cancelClose
  // - Aborts a pending close timer when pointer enters an interactive bubble.
  // --------------------------------------------------------------------------
  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (isDisabled) {
      hideNow();
    }
  }, [hideNow, isDisabled]);

  useEffect(() => {
    return () => {
      clearTimers();
      if (activeDismiss === dismissSelf) {
        activeDismiss = null;
      }
    };
  }, [clearTimers, dismissSelf]);

  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        hideNow();
      }
    };
    const handleScrollOrResize = () => {
      hideNow();
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [hideNow, isOpen]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    const triggerEl = triggerElRef.current;
    const bubbleEl = bubbleRef.current;
    if (!triggerEl || !bubbleEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const bubbleRect = bubbleEl.getBoundingClientRect();
    setCoords(
      computePosition(triggerRect, bubbleRect.width, bubbleRect.height, placement, offset)
    );
  }, [isOpen, placement, offset, content, badge, shortcut]);

  if (isDisabled) {
    return children;
  }

  const childProps = children.props;
  const trigger = React.cloneElement(children, {
    "aria-describedby": childProps["aria-describedby"] ?? (isOpen ? tooltipId : undefined),
    onMouseEnter: (e) => {
      childProps.onMouseEnter?.(e);
      if (!supportsHover()) return;
      triggerElRef.current = e.currentTarget;
      scheduleOpen(false);
    },
    onMouseLeave: (e) => {
      childProps.onMouseLeave?.(e);
      if (!supportsHover()) return;
      if (interactive) {
        scheduleClose();
      } else {
        hideNow();
      }
    },
    onPointerDown: (e) => {
      childProps.onPointerDown?.(e);
      pointerDownAtRef.current = Date.now();
      hideNow();
    },
    onFocus: (e) => {
      childProps.onFocus?.(e);
      if (!supportsHover()) return;
      if (Date.now() - pointerDownAtRef.current < 500) return;
      triggerElRef.current = e.currentTarget;
      scheduleOpen(true);
    },
    onBlur: (e) => {
      childProps.onBlur?.(e);
      hideNow();
    },
    onMouseDown: (e) => {
      childProps.onMouseDown?.(e);
      pointerDownAtRef.current = Date.now();
      hideNow();
    },
    onClick: (e) => {
      childProps.onClick?.(e);
      hideNow();
    },
  });

  return (
    <>
      {trigger}
      {shouldRender &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={bubbleRef}
            id={tooltipId}
            role={isOpen ? "tooltip" : undefined}
            aria-hidden={!isOpen || undefined}
            onMouseEnter={interactive && isOpen ? cancelClose : undefined}
            onMouseLeave={interactive && isOpen ? scheduleClose : undefined}
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              backgroundColor: "var(--tooltip-bg)",
              color: "var(--tooltip-fg)",
              borderColor: "var(--tooltip-border)",
            }}
            className={`${
              isOpen
                ? interactive
                  ? "animate-tooltip-in pointer-events-auto"
                  : "animate-tooltip-in pointer-events-none"
                : "animate-tooltip-out pointer-events-none"
            } fixed z-[100] flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-[11px] font-medium leading-none shadow-lg select-none whitespace-nowrap ${className}`}
          >
            <span>{content}</span>
            {badge !== undefined && badge !== null && (
              <span className="px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold tabular-nums bg-current/12 opacity-80">
                {badge}
              </span>
            )}
            {shortcut && (
              <kbd className="px-1.5 py-0.5 rounded text-[10px] font-mono border border-current/20 opacity-80">
                {shortcut}
              </kbd>
            )}
          </div>,
          document.body
        )}
    </>
  );
};
