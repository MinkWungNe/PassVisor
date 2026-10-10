import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { useSpotlight } from "./useSpotlight";

function SpotlightHarness() {
  useSpotlight();
  return (
    <div>
      <div data-testid="card" className="spotlight-card">
        <span>Card</span>
      </div>
      <div data-testid="outside">Outside</div>
    </div>
  );
}

describe("useSpotlight", () => {
  beforeEach(() => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0);
      return 1;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("sets --mouse-x/--mouse-y on hover and clears them when leaving", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({ matches: true })),
    });

    const { getByTestId } = render(<SpotlightHarness />);
    const card = getByTestId("card");
    const outside = getByTestId("outside");

    vi.spyOn(card, "getBoundingClientRect").mockReturnValue({
      left: 100,
      top: 50,
      width: 200,
      height: 80,
      right: 300,
      bottom: 130,
      x: 100,
      y: 50,
      toJSON: () => {},
    });

    fireEvent.mouseMove(card, { clientX: 145, clientY: 75 });
    expect(card.style.getPropertyValue("--mouse-x")).toBe("45px");
    expect(card.style.getPropertyValue("--mouse-y")).toBe("25px");

    fireEvent.mouseMove(outside, { clientX: 10, clientY: 10 });
    expect(card.style.getPropertyValue("--mouse-x")).toBe("");
    expect(card.style.getPropertyValue("--mouse-y")).toBe("");

    fireEvent.mouseMove(card, { clientX: 120, clientY: 60 });
    expect(card.style.getPropertyValue("--mouse-x")).toBe("20px");
    fireEvent.mouseLeave(document);
    expect(card.style.getPropertyValue("--mouse-x")).toBe("");
  });

  it("does nothing on touch-only viewports where (hover: hover) is false", () => {
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn(() => ({ matches: false })),
    });

    const { getByTestId } = render(<SpotlightHarness />);
    const card = getByTestId("card");

    fireEvent.mouseMove(card, { clientX: 50, clientY: 50 });
    expect(card.style.getPropertyValue("--mouse-x")).toBe("");
  });
});
