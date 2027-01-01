import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { EntryList } from "../../../components/dashboard/EntryList";
import { I18nProvider } from "../../../i18n";

function renderEntryList(isMobile = false) {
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
        isMobile={isMobile}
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

  it("applies damped touch rubber-band and boundary glow on mobile and snaps back on release", () => {
    renderEntryList(true);

    const scroller = screen.getByTestId("entry-list-scroll");
    const inner = screen.getByTestId("entry-list-inner");
    Object.defineProperty(scroller, "scrollTop", { value: 0, configurable: true });
    Object.defineProperty(scroller, "clientHeight", { value: 200, configurable: true });
    Object.defineProperty(scroller, "scrollHeight", { value: 200, configurable: true });

    const topGlow = screen.getByTestId("top-tension-glow");

    fireEvent.touchStart(scroller, { touches: [{ clientY: 100 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientY: 120 }] });
    fireEvent.touchMove(scroller, { touches: [{ clientY: 200 }] });

    expect(Number(topGlow.style.opacity)).toBeGreaterThan(0);
    expect(inner.style.transform).not.toBe("");
    expect(inner.style.transform).not.toBe("translateY(0px)");

    fireEvent.touchEnd(scroller);
    expect(topGlow.style.opacity).toBe("0");
    expect(inner.style.transform).toBe("translateY(0px)");
  });
});

describe("EntryList compact desktop sort & select controls", () => {
  afterEach(() => {
    cleanup();
  });

  it("embeds sort menu and select mode toggle inside desktop search bar and reveals bulk toolbar on demand", () => {
    const onSortChange = vi.fn();
    const onBulkSoftDelete = vi.fn(async () => 1);

    render(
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
          isMobile={false}
          sortBy="favorites_first"
          onSortChange={onSortChange}
          onBulkSoftDelete={onBulkSoftDelete}
        />
      </I18nProvider>
    );

    // Bulk toolbar is hidden until Select Mode is enabled
    expect(screen.queryByText("All")).toBeNull();

    // Open embedded sort dropdown and choose Title A -> Z
    const sortBtn = screen.getByRole("button", { name: "Sort" });
    fireEvent.click(sortBtn);
    const titleAscOpt = screen.getByRole("menuitemradio", { name: /Title A/ });
    fireEvent.click(titleAscOpt);
    expect(onSortChange).toHaveBeenCalledWith("title_asc");
    expect(screen.queryByRole("menu", { name: "Sort" })).toBeNull();

    // Toggle Select Mode via embedded Select icon button
    const selectBtn = screen.getByRole("button", { name: "Select" });
    fireEvent.click(selectBtn);
    expect(screen.getByText("All")).toBeTruthy();

    // Pressing Escape exits Select Mode
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByText("All")).toBeNull();
  });
});
