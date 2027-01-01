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

    // Bulk toolbar starts collapsed (hidden & inert) until Select Mode is enabled
    const toolbar = screen.getByTestId("bulk-select-toolbar");
    expect(toolbar.getAttribute("data-open")).toBe("false");
    expect(toolbar.getAttribute("aria-hidden")).toBe("true");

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
    expect(toolbar.getAttribute("data-open")).toBe("true");
    expect(toolbar.getAttribute("aria-hidden")).toBe("false");

    // Pressing Escape exits Select Mode
    fireEvent.keyDown(window, { key: "Escape" });
    expect(toolbar.getAttribute("data-open")).toBe("false");
    expect(toolbar.getAttribute("aria-hidden")).toBe("true");
  });

  it("applies tri-state bulk labels (add/remove/preserve mixed) without exposing template moves", async () => {
    const onBulkUpdateLabels = vi.fn(async () => ({ updated: 2, skipped_limit: 0 }));

    render(
      <I18nProvider>
        <EntryList
          headers={[
            {
              id: "e1",
              title: "GitHub",
              category: "login",
              template: "login",
              categories: ["login", "Work", "Personal"],
              is_favorite: false,
              updated_at: 1700000000,
            },
            {
              id: "e2",
              title: "Stripe",
              category: "login",
              template: "login",
              categories: ["login", "Personal"],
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
          customCategories={[
            { id: "c1", name: "Work", created_at: 1 },
            { id: "c2", name: "Personal", created_at: 1 },
            { id: "c3", name: "Finance", created_at: 1 },
          ]}
          onBulkUpdateLabels={onBulkUpdateLabels}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(screen.getByRole("button", { name: "All" }));

    // Open Labels tri-state picker
    fireEvent.click(screen.getByRole("button", { name: "Labels" }));

    const workCb = screen.getByRole("checkbox", { name: "Work" });
    const personalCb = screen.getByRole("checkbox", { name: "Personal" });
    const financeCb = screen.getByRole("checkbox", { name: "Finance" });

    // Work is mixed (1 of 2), Personal is checked (2 of 2), Finance is unchecked (0 of 2)
    expect(workCb.getAttribute("aria-checked")).toBe("mixed");
    expect(personalCb.getAttribute("aria-checked")).toBe("true");
    expect(financeCb.getAttribute("aria-checked")).toBe("false");

    // Uncheck Personal (remove from all), check Finance (add to all), leave Work untouched (mixed)
    fireEvent.click(personalCb);
    fireEvent.click(financeCb);
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(onBulkUpdateLabels).toHaveBeenCalledWith(["e1", "e2"], ["Finance"], ["Personal"]);
  });

  it("groups entries into Favorites + Vietnamese-normalized A-Z dictionary sections once threshold is met, and stays flat for small lists or search", () => {
    // Small mixed list (< 6 total, 1 fav + 2 normal): completely flat so normal cards never bleed under Favorites
    const { rerender } = render(
      <I18nProvider>
        <EntryList
          headers={[
            { id: "f1", title: "FavOne", category: "login", is_favorite: true, updated_at: 100 },
            { id: "s1", title: "Alpha", category: "login", is_favorite: false, updated_at: 100 },
            { id: "s2", title: "Beta", category: "login", is_favorite: false, updated_at: 100 },
          ]}
          selectedId={null}
          onSelectId={() => {}}
          searchQuery=""
          onSearchChange={() => {}}
          onAddNew={() => {}}
          isLoading={false}
          sortBy="favorites_first"
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId("section-header-favorites")).toBeNull();
    expect(screen.queryByTestId("section-header-letter-A")).toBeNull();

    // 6+ total with 4 favorites + 2 normal: separates Favorites from Other cleanly
    rerender(
      <I18nProvider>
        <EntryList
          headers={[
            { id: "f1", title: "Fav1", category: "login", is_favorite: true, updated_at: 100 },
            { id: "f2", title: "Fav2", category: "login", is_favorite: true, updated_at: 100 },
            { id: "f3", title: "Fav3", category: "login", is_favorite: true, updated_at: 100 },
            { id: "f4", title: "Fav4", category: "login", is_favorite: true, updated_at: 100 },
            { id: "s1", title: "Alpha", category: "login", is_favorite: false, updated_at: 100 },
            { id: "s2", title: "Beta", category: "login", is_favorite: false, updated_at: 100 },
          ]}
          selectedId={null}
          onSelectId={() => {}}
          searchQuery=""
          onSearchChange={() => {}}
          onAddNew={() => {}}
          isLoading={false}
          sortBy="favorites_first"
        />
      </I18nProvider>
    );
    expect(screen.getByTestId("section-header-favorites")).toBeTruthy();
    expect(screen.getByTestId("section-header-other")).toBeTruthy();

    // 6+ non-favorites + 1 favorite: shows Favorites + A-Z (Vietnamese folded)
    const richHeaders = [
      { id: "fav1", title: "Zalo", category: "login", is_favorite: true, updated_at: 100 },
      { id: "a1", title: "Áo dài Shop", category: "login", is_favorite: false, updated_at: 100 },
      { id: "b1", title: "Bitbucket", category: "login", is_favorite: false, updated_at: 100 },
      { id: "c1", title: "Cloudflare", category: "login", is_favorite: false, updated_at: 100 },
      { id: "d1", title: "Đặt vé máy bay", category: "login", is_favorite: false, updated_at: 100 },
      { id: "g1", title: "GitHub", category: "login", is_favorite: false, updated_at: 100 },
      { id: "n1", title: "1Password Import", category: "login", is_favorite: false, updated_at: 100 },
    ];
    rerender(
      <I18nProvider>
        <EntryList
          headers={richHeaders}
          selectedId={null}
          onSelectId={() => {}}
          searchQuery=""
          onSearchChange={() => {}}
          onAddNew={() => {}}
          isLoading={false}
          sortBy="favorites_first"
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("section-header-favorites")).toBeTruthy();
    expect(screen.getByTestId("section-header-letter-A")).toBeTruthy();
    expect(screen.getByTestId("section-header-letter-D")).toBeTruthy();
    expect(screen.getByTestId("section-header-letter-#")).toBeTruthy();

    // Active search disables dictionary headers for instant result scanning
    rerender(
      <I18nProvider>
        <EntryList
          headers={richHeaders}
          selectedId={null}
          onSelectId={() => {}}
          searchQuery="git"
          onSearchChange={() => {}}
          onAddNew={() => {}}
          isLoading={false}
          sortBy="favorites_first"
        />
      </I18nProvider>
    );
    expect(screen.queryByTestId("section-header-favorites")).toBeNull();
    expect(screen.queryByTestId("section-header-letter-A")).toBeNull();
  });
});
