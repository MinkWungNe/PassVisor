import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRubberBand } from "../../hooks/useRubberBand";
import { RubberBandGlowBars } from "../../components/common/RubberBandGlowBars";

function HorizontalStrip() {
  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "x",
    maxTouchPull: 36,
  });

  return (
    <div>
      <RubberBandGlowBars
        axis="x"
        startRef={startGlowRef}
        endRef={endGlowRef}
        startTestId="left-glow"
        endTestId="right-glow"
      />
      <div ref={scrollRef} data-testid="h-scroll" {...handlers}>
        <div ref={innerRef} data-testid="h-inner">
          Chips
        </div>
      </div>
    </div>
  );
}

function VerticalPane({ enableWheel = true, enableTouch = true }: { enableWheel?: boolean; enableTouch?: boolean }) {
  const { scrollRef, innerRef, startGlowRef, endGlowRef, handlers } = useRubberBand({
    axis: "y",
    enableWheel,
    enableTouch,
  });

  return (
    <div>
      <RubberBandGlowBars
        axis="y"
        startRef={startGlowRef}
        endRef={endGlowRef}
        startTestId="top-glow"
        endTestId="bottom-glow"
      />
      <div ref={scrollRef} data-testid="v-scroll" {...handlers}>
        <div ref={innerRef} data-testid="v-inner">
          Body
        </div>
      </div>
    </div>
  );
}

describe("useRubberBand", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("pulls horizontally and lights left/right glow bars at boundaries, snapping back on release", () => {
    render(<HorizontalStrip />);

    const scroller = screen.getByTestId("h-scroll");
    const inner = screen.getByTestId("h-inner");
    const leftGlow = screen.getByTestId("left-glow");
    const rightGlow = screen.getByTestId("right-glow");

    Object.defineProperty(scroller, "scrollLeft", { value: 0, configurable: true });
    Object.defineProperty(scroller, "clientWidth", { value: 200, configurable: true });
    Object.defineProperty(scroller, "scrollWidth", { value: 200, configurable: true });

    // Pull right at left boundary
    fireEvent.touchStart(scroller, { touches: [{ clientX: 50 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientX: 60 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientX: 140 }] });

    expect(Number(leftGlow.style.opacity)).toBeGreaterThan(0);
    expect(rightGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toContain("translateX(");
    expect(inner.style.transform).not.toBe("translateX(0px)");

    fireEvent.touchEnd(scroller);
    expect(leftGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toBe("translateX(0px)");

    // Pull left at right boundary
    fireEvent.touchStart(scroller, { touches: [{ clientX: 150 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientX: 140 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientX: 60 }] });

    expect(Number(rightGlow.style.opacity)).toBeGreaterThan(0);
    expect(leftGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toContain("translateX(-");

    fireEvent.touchEnd(scroller);
    expect(rightGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toBe("translateX(0px)");
  });

  it("handles vertical wheel bounce, flips edge glow immediately, and respects disable flags", () => {
    vi.useFakeTimers();
    const { rerender } = render(<VerticalPane enableWheel={true} enableTouch={false} />);

    const scroller = screen.getByTestId("v-scroll");
    const inner = screen.getByTestId("v-inner");
    const topGlow = screen.getByTestId("top-glow");
    const bottomGlow = screen.getByTestId("bottom-glow");

    Object.defineProperty(scroller, "scrollTop", { value: 0, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: 200, configurable: true });

    // enableTouch=false ignores touch drag
    fireEvent.touchStart(scroller, { touches: [{ clientY: 50 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientY: 140 }] });
    expect(inner.style.transform).toBe("");

    // Wheel up at top edge -> top glow + positive translateY
    fireEvent.wheel(scroller, { deltaY: -80 });
    expect(topGlow.style.opacity).toBe("1");
    expect(bottomGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toContain("translateY(");

    // Rapid reverse wheel -> flips immediately to bottom glow
    fireEvent.wheel(scroller, { deltaY: 80 });
    expect(topGlow.style.opacity).toBe("0");
    expect(bottomGlow.style.opacity).toBe("1");

    vi.advanceTimersByTime(300);
    expect(topGlow.style.opacity).toBe("0");
    expect(bottomGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toBe("translateY(0px)");

    // enableWheel=false ignores wheel
    rerender(<VerticalPane enableWheel={false} enableTouch={true} />);
    fireEvent.wheel(scroller, { deltaY: -80 });
    expect(topGlow.style.opacity).toBe("0");
  });
});
