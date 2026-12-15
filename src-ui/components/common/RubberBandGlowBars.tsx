// ============================================================================
// File: RubberBandGlowBars.tsx
// Description: Shared boundary tension glow bars rendered at scroll edges
//              when the user overscrolls horizontally ("x") or vertically ("y").
// ============================================================================

import React from "react";

export interface RubberBandGlowBarsProps {
  axis: "x" | "y";
  startRef: React.RefObject<HTMLDivElement | null>;
  endRef: React.RefObject<HTMLDivElement | null>;
  startTestId?: string;
  endTestId?: string;
  zIndexClass?: string;
}

export const RubberBandGlowBars: React.FC<RubberBandGlowBarsProps> = ({
  axis,
  startRef,
  endRef,
  startTestId,
  endTestId,
  zIndexClass = "z-30",
}) => {
  const isX = axis === "x";

  const startOuterClass = isX
    ? `absolute left-0 inset-y-0 w-2.5 pointer-events-none ${zIndexClass} opacity-0 scale-y-[0.7] transition-all duration-300 ease-out flex items-center justify-center`
    : `absolute top-0 inset-x-0 h-2.5 pointer-events-none ${zIndexClass} opacity-0 scale-x-[0.7] transition-all duration-300 ease-out flex items-center justify-center`;

  const endOuterClass = isX
    ? `absolute right-0 inset-y-0 w-2.5 pointer-events-none ${zIndexClass} opacity-0 scale-y-[0.7] transition-all duration-300 ease-out flex items-center justify-center`
    : `absolute bottom-0 inset-x-0 h-2.5 pointer-events-none ${zIndexClass} opacity-0 scale-x-[0.7] transition-all duration-300 ease-out flex items-center justify-center`;

  const ambientClass = isX
    ? "absolute inset-y-0 w-3 rounded-full bg-gradient-to-b from-zinc-800/0 via-zinc-500/25 to-zinc-800/0 dark:from-white/0 dark:via-white/35 dark:to-white/0 blur-[2px]"
    : "absolute inset-x-0 h-3 rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-500/25 to-zinc-800/0 dark:from-white/0 dark:via-white/35 dark:to-white/0 blur-[2px]";

  const beamClass = isX
    ? "relative h-full w-[2.5px] rounded-full bg-gradient-to-b from-zinc-800/0 via-zinc-700 to-zinc-800/0 dark:from-white/0 dark:via-white dark:to-white/0 shadow-[0_0_10px_rgba(0,0,0,0.2)] dark:shadow-[0_0_16px_rgba(255,255,255,0.95)]"
    : "relative w-full h-[2.5px] rounded-full bg-gradient-to-r from-zinc-800/0 via-zinc-700 to-zinc-800/0 dark:from-white/0 dark:via-white dark:to-white/0 shadow-[0_0_10px_rgba(0,0,0,0.2)] dark:shadow-[0_0_16px_rgba(255,255,255,0.95)]";

  return (
    <>
      <div ref={startRef} data-testid={startTestId} className={startOuterClass}>
        <div className={ambientClass} />
        <div className={beamClass} />
      </div>
      <div ref={endRef} data-testid={endTestId} className={endOuterClass}>
        <div className={ambientClass} />
        <div className={beamClass} />
      </div>
    </>
  );
};
