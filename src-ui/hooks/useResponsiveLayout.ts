// ============================================================================
// File: useResponsiveLayout.ts
// Description: Custom React hook detecting mobile/desktop viewports and platform
//              environment to enable seamless Adaptive Shell switching.
// ============================================================================

import { useEffect, useState } from "react";

const MOBILE_BREAKPOINT_PX = 768;

// ----------------------------------------------------------------------------
// 1. detectMobilePlatform
// - Checks Android WebView bridge and user agent to detect mobile platforms.
//
// Args:
//   - None.
//
// Return:
//   - boolean: True when running on a mobile OS or Android WebView host.
// ----------------------------------------------------------------------------
function detectMobilePlatform(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.AndroidInsets !== "undefined") return true;
  return /Android|iPhone|iPad|iPod/i.test(window.navigator.userAgent);
}

// ----------------------------------------------------------------------------
// 2. useResponsiveLayout
// - Tracks viewport width and platform type to drive adaptive shell layout.
//
// Args:
//   - None.
//
// Return:
//   - Object: `isMobile` flag and current `viewportWidth` in pixels.
// ----------------------------------------------------------------------------
export function useResponsiveLayout(): {
  isMobile: boolean;
  isMobilePlatform: boolean;
  viewportWidth: number;
} {
  const [viewportWidth, setViewportWidth] = useState<number>(() => {
    if (typeof window !== "undefined") {
      return window.innerWidth;
    }
    return 1024;
  });
  const [isMobilePlatform] = useState<boolean>(detectMobilePlatform);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  // Decouple compact viewport layout from mobile OS detection so Android tablets &
  // unfolded foldables (>= 768px) get the adaptive multi-column master-detail shell.
  const isMobile = viewportWidth < MOBILE_BREAKPOINT_PX;

  return { isMobile, isMobilePlatform, viewportWidth };
}
