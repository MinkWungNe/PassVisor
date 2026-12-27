// ============================================================================
// File: RubberBandGlowBars.tsx
// Description: Shared edge-aligned boundary tension glow bars rendered when
//              overscrolling horizontally ("x") or vertically ("y"). Uses pure
//              rgba gradients (no box-shadow or blur filter) for clean alpha
//              falloff on desktop WebView2 and Android 8.0+ WebView.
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

// ----------------------------------------------------------------------------
// 1. RubberBandGlowBars
// - Renders start/end edge tension glow bars for overscroll boundary feedback.
//
// Args:
//   - axis: Scroll axis orientation ("x" for horizontal, "y" for vertical).
//   - startRef: Ref attached to the leading-edge glow element.
//   - endRef: Ref attached to the trailing-edge glow element.
//   - startTestId: Optional data-testid for the start glow bar.
//   - endTestId: Optional data-testid for the end glow bar.
//   - zIndexClass: Optional Tailwind z-index utility (defaults to "z-30").
//
// Return:
//   - JSX.Element: Fragment containing start and end edge glow bar overlays.
// ----------------------------------------------------------------------------
export const RubberBandGlowBars: React.FC<RubberBandGlowBarsProps> = ({
  axis,
  startRef,
  endRef,
  startTestId,
  endTestId,
  zIndexClass = "z-30",
}) => {
  const isX = axis === "x";

  // Horizontal ("x"): outer fades opacity only; inner ambient scalesX so the 2px beam never thins.
  // Vertical ("y"): inset by 2px symmetrically so border-b and fractional DPR scaling never shave the beam.
  // will-change-[opacity,transform] keeps compositor layer promoted to avoid subpixel snap after animation.
  const startOuterClass = isX
    ? `absolute left-0 inset-y-0 w-9 pointer-events-none ${zIndexClass} opacity-0 will-change-[opacity] transition-opacity duration-300 ease-out`
    : `absolute top-0.5 inset-x-0 h-5 pointer-events-none ${zIndexClass} opacity-0 scale-x-[0.75] origin-top will-change-[opacity,transform] transition-[opacity,transform] duration-300 ease-out`;

  const endOuterClass = isX
    ? `absolute right-0 inset-y-0 w-9 pointer-events-none ${zIndexClass} opacity-0 will-change-[opacity] transition-opacity duration-300 ease-out`
    : `absolute bottom-0.5 inset-x-0 h-5 pointer-events-none ${zIndexClass} opacity-0 scale-x-[0.75] origin-bottom will-change-[opacity,transform] transition-[opacity,transform] duration-300 ease-out`;

  const startAmbientClass = isX
    ? "absolute inset-0 rb-ambient-left origin-left scale-x-[0.75] will-change-transform transition-transform duration-300 ease-out"
    : "absolute inset-0 rb-ambient-top";
  const endAmbientClass = isX
    ? "absolute inset-0 rb-ambient-right origin-right scale-x-[0.75] will-change-transform transition-transform duration-300 ease-out"
    : "absolute inset-0 rb-ambient-bottom";

  // Horizontal ("x") uses a thinner 2px edge beam; vertical ("y") keeps 3px for symmetrical top/bottom rendering.
  const startBeamClass = isX
    ? "absolute left-0 inset-y-0 w-[2px] rb-beam-y"
    : "absolute top-0 inset-x-0 h-[3px] rb-beam-x";
  const endBeamClass = isX
    ? "absolute right-0 inset-y-0 w-[2px] rb-beam-y"
    : "absolute bottom-0 inset-x-0 h-[3px] rb-beam-x";

  return (
    <>
      <div ref={startRef} data-testid={startTestId} className={startOuterClass}>
        <div data-rb-ambient="" className={startAmbientClass} />
        <div className={startBeamClass} />
      </div>
      <div ref={endRef} data-testid={endTestId} className={endOuterClass}>
        <div data-rb-ambient="" className={endAmbientClass} />
        <div className={endBeamClass} />
      </div>
    </>
  );
};
