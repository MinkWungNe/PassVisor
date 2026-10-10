// ============================================================================
// File: useResponsiveLayout.ts
// Description: Custom React hook detecting mobile/desktop viewports and platform
//              environment to enable seamless Adaptive Shell switching.
// ============================================================================

import { useEffect, useState } from "react";

const MOBILE_BREAKPOINT_PX = 768;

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

  useEffect(() => {
    if (typeof window === "undefined") return;

    const handleResize = () => {
      setViewportWidth(window.innerWidth);
    };

    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const isMobile = viewportWidth < MOBILE_BREAKPOINT_PX;

  return { isMobile, viewportWidth };
}
