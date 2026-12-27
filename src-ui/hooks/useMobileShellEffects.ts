// ============================================================================
// File: useMobileShellEffects.ts
// Description: Native mobile bridge effects for Android top status bar inset,
//              hardware back navigation interception, and soft keyboard reveal.
// ============================================================================

import { useEffect, useRef } from "react";

// ----------------------------------------------------------------------------
// 1. useMobileShellEffects
// - Wires Android status bar insets, hardware back bridge, and keyboard scroll.
//
// Args:
//   - isMobile: Whether the app is currently rendered in mobile layout.
//   - onHardwareBack: Callback invoked on Android back press; returns true if handled.
//
// Return:
//   - void
// ----------------------------------------------------------------------------
export function useMobileShellEffects(
  isMobile: boolean,
  onHardwareBack: () => boolean
) {
  const backHandlerRef = useRef(onHardwareBack);
  backHandlerRef.current = onHardwareBack;

  useEffect(() => {
    const topInset = window.AndroidInsets?.getTopInset?.();
    if (typeof topInset === "number" && topInset > 0) {
      document.documentElement.style.setProperty("--safe-top", `${topInset}px`);
    }
  }, []);

  useEffect(() => {
    window.__passvisorHandleBack = () => backHandlerRef.current();
    return () => {
      delete window.__passvisorHandleBack;
    };
  }, []);

  useEffect(() => {
    if (!isMobile) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    const scrollFocusedField = () => {
      const el = document.activeElement;
      if (
        el instanceof HTMLInputElement ||
        el instanceof HTMLTextAreaElement ||
        el instanceof HTMLSelectElement
      ) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    };
    const onFocusIn = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(scrollFocusedField, 320);
    };

    const vv = window.visualViewport;
    vv?.addEventListener("resize", scrollFocusedField);
    window.addEventListener("resize", scrollFocusedField);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      if (timer) clearTimeout(timer);
      vv?.removeEventListener("resize", scrollFocusedField);
      window.removeEventListener("resize", scrollFocusedField);
      document.removeEventListener("focusin", onFocusIn);
    };
  }, [isMobile]);
}
