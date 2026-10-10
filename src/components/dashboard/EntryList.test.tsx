import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EntryList } from "./EntryList";
import { I18nProvider } from "../../i18n";

function renderEntryList() {
  return render(
    <I18nProvider>
      <EntryList
        headers={[
          {
            id: "e1",
            title: "GitHub",
            category: "login",
            is_favorite: false,
            updated_at: 1700000000,
          },
        ]}
        selectedId={null}
        onSelectId={() => {}}
        searchQuery=""
        onSearchChange={() => {}}
        onAddNew={() => {}}
        isLoading={false}
      />
    </I18nProvider>
  );
}

describe("EntryList boundary tension glow", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("clears top tension glow immediately on rapid wheel down and clears both after timeout", () => {
    vi.useFakeTimers();
    renderEntryList();

    const scroller = screen.getByTestId("entry-list-scroll");
    Object.defineProperty(scroller, "scrollTop", { value: 0, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: 200, configurable: true });

    const topGlow = screen.getByTestId("top-tension-glow");
    const bottomGlow = screen.getByTestId("bottom-tension-glow");

    fireEvent.wheel(scroller, { deltaY: -100 });
    expect(topGlow.style.opacity).toBe("1");

    fireEvent.wheel(scroller, { deltaY: 100 });
    expect(topGlow.style.opacity).toBe("0");
    expect(bottomGlow.style.opacity).toBe("1");

    vi.advanceTimersByTime(300);
    expect(topGlow.style.opacity).toBe("0");
    expect(bottomGlow.style.opacity).toBe("0");
  });

  it("clears bottom tension glow immediately on rapid wheel up and clears both after timeout", () => {
    vi.useFakeTimers();
    renderEntryList();

    const scroller = screen.getByTestId("entry-list-scroll");
    Object.defineProperty(scroller, "scrollTop", { value: 0, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: 200, configurable: true });

    const topGlow = screen.getByTestId("top-tension-glow");
    const bottomGlow = screen.getByTestId("bottom-tension-glow");

    fireEvent.wheel(scroller, { deltaY: 100 });
    expect(bottomGlow.style.opacity).toBe("1");

    fireEvent.wheel(scroller, { deltaY: -100 });
    expect(bottomGlow.style.opacity).toBe("0");
    expect(topGlow.style.opacity).toBe("1");

    vi.advanceTimersByTime(300);
    expect(topGlow.style.opacity).toBe("0");
    expect(bottomGlow.style.opacity).toBe("0");
  });
});
