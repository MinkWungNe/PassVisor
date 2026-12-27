import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Tooltip } from "../../../components/common/Tooltip";

describe("Tooltip", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("renders portal tooltip with badge and shortcut after delay and preserves author aria-describedby", () => {
    vi.useFakeTimers();
    render(
      <>
        <Tooltip content="Logins" badge={12} shortcut="Ctrl+L" delay={120}>
          <button type="button">Open</button>
        </Tooltip>
        <Tooltip content="Settings" delay={120}>
          <button type="button" aria-describedby="custom-hint">
            Custom
          </button>
        </Tooltip>
      </>
    );

    const openBtn = screen.getByRole("button", { name: "Open" });
    fireEvent.mouseEnter(openBtn);
    expect(screen.queryByRole("tooltip")).toBeNull();

    act(() => {
      vi.advanceTimersByTime(120);
    });

    const tip = screen.getByRole("tooltip");
    expect(tip.textContent).toContain("Logins");
    expect(tip.textContent).toContain("12");
    expect(tip.textContent).toContain("Ctrl+L");
    expect(openBtn.getAttribute("aria-describedby")).toBe(tip.id);

    const customBtn = screen.getByRole("button", { name: "Custom" });
    fireEvent.mouseEnter(customBtn);
    act(() => {
      vi.advanceTimersByTime(120);
    });
    expect(customBtn.getAttribute("aria-describedby")).toBe("custom-hint");
  });

  it("closes immediately on leave by default (non-interactive) and never blocks pointer events", () => {
    vi.useFakeTimers();
    render(
      <Tooltip content="Rename" delay={50}>
        <button type="button">Edit</button>
      </Tooltip>
    );

    const editBtn = screen.getByRole("button", { name: "Edit" });
    fireEvent.mouseEnter(editBtn);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    const tip = screen.getByRole("tooltip");
    expect(tip.className).toContain("pointer-events-none");

    // Leaving trigger closes immediately even if pointer enters the bubble area
    fireEvent.mouseLeave(editBtn);
    fireEvent.mouseEnter(tip);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("dismisses on Escape without moving focus, stays hoverable when interactive, and respects disabled", () => {
    vi.useFakeTimers();
    render(
      <>
        <Tooltip content="Vault Lock" delay={50} interactive>
          <button type="button">Lock</button>
        </Tooltip>
        <Tooltip content="Hidden" disabled>
          <button type="button">Off</button>
        </Tooltip>
      </>
    );

    const lockBtn = screen.getByRole("button", { name: "Lock" });
    act(() => {
      lockBtn.focus();
      fireEvent.focus(lockBtn);
    });
    expect(document.activeElement).toBe(lockBtn);
    expect(screen.getByRole("tooltip").textContent).toBe("Vault Lock");

    // Pointer moving onto tooltip cancels close timer (WCAG 1.4.13 hoverable when interactive)
    fireEvent.mouseLeave(lockBtn);
    const lockTip = screen.getByRole("tooltip");
    expect(lockTip.className).toContain("pointer-events-auto");
    fireEvent.mouseEnter(lockTip);
    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(screen.getByRole("tooltip")).toBeTruthy();

    // Escape closes immediately without stealing focus
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();
    expect(document.activeElement).toBe(lockBtn);

    // Disabled tooltip never renders
    const offBtn = screen.getByRole("button", { name: "Off" });
    fireEvent.mouseEnter(offBtn);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("enforces a single active tooltip at a time when moving rapidly between triggers", () => {
    vi.useFakeTimers();
    render(
      <>
        <Tooltip content="First" delay={50}>
          <button type="button">One</button>
        </Tooltip>
        <Tooltip content="Second" delay={120}>
          <button type="button">Two</button>
        </Tooltip>
      </>
    );

    const oneBtn = screen.getByRole("button", { name: "One" });
    const twoBtn = screen.getByRole("button", { name: "Two" });

    fireEvent.mouseEnter(oneBtn);
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(screen.getAllByRole("tooltip")).toHaveLength(1);
    expect(screen.getByRole("tooltip").textContent).toBe("First");

    // Leave A (90ms grace timer pending) and immediately enter B (0ms warm-up)
    fireEvent.mouseLeave(oneBtn);
    fireEvent.mouseEnter(twoBtn);

    const active = screen.getAllByRole("tooltip");
    expect(active).toHaveLength(1);
    expect(active[0].textContent).toBe("Second");
  });

  it("suppresses tooltips on non-hover touch devices and after pointer click focus", () => {
    vi.useFakeTimers();

    // 1. Desktop pointerDown before focus should not reopen tooltip
    render(
      <Tooltip content="Sync Now" delay={50}>
        <button type="button">Sync</button>
      </Tooltip>
    );
    const syncBtn = screen.getByRole("button", { name: "Sync" });
    fireEvent.pointerDown(syncBtn);
    act(() => {
      syncBtn.focus();
      fireEvent.focus(syncBtn);
    });
    expect(screen.queryByRole("tooltip")).toBeNull();
    cleanup();

    // 2. Touch device (matchMedia("(hover: hover)").matches === false) disables Tooltip completely
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query === "(hover: hover)" ? false : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      render(
        <Tooltip content="Touch Tip" delay={0}>
          <button type="button">TouchBtn</button>
        </Tooltip>
      );
      const touchBtn = screen.getByRole("button", { name: "TouchBtn" });
      fireEvent.mouseEnter(touchBtn);
      fireEvent.focus(touchBtn);
      act(() => {
        vi.advanceTimersByTime(200);
      });
      expect(screen.queryByRole("tooltip")).toBeNull();
    } finally {
      Object.defineProperty(window, "matchMedia", {
        writable: true,
        configurable: true,
        value: origMatchMedia,
      });
    }
  });
});
