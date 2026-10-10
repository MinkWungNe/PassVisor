// ============================================================================
// File: useResponsiveLayout.ts
// Description: Custom React hook detecting mobile/desktop viewports and platform
//              environment to enable seamless Adaptive Shell switching.
// ============================================================================

import { useEffect, useState } from "react";

const MOBILE_BREAKPOINT_PX = 768;

function detectMobilePlatform(): boolean {
  if (typeof window === "undefined") return false;
  if (typeof window.AndroidInsets !== "undefined") return true;
  return /Android|iPhone|iPad|iPod/i.test(window.navigator.userAgent);
}

export function useResponsiveLayout(): {
  isMobile: boolean;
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

  const isMobile = isMobilePlatform || viewportWidth < MOBILE_BREAKPOINT_PX;

  return { isMobile, viewportWidth };
}
