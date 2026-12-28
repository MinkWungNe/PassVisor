import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EntryList } from "../../../components/dashboard/EntryList";
import type { VaultEntryHeader } from "../../../types";

function makeHeaders(count: number): VaultEntryHeader[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `entry-${i}`,
    title: `Account #${i}`,
    category: "login",
    is_favorite: i % 20 === 0,
    created_at: 1760000000 + i,
    updated_at: 1760000000 + i,
    deleted_at: null,
  }));
}

describe("EntryList virtualization (1,000+ entries)", () => {
  afterEach(() => {
    cleanup();
  });

  it("virtualizes 1,200 entries into a bounded DOM window and updates on scroll", () => {
    const headers = makeHeaders(1200);
    render(
      <EntryList
        headers={headers}
        selectedId={null}
        onSelectId={vi.fn()}
        searchQuery=""
        onSearchChange={vi.fn()}
        onAddNew={vi.fn()}
        isLoading={false}
      />
    );

    const renderedInitial = screen.getAllByRole("option");
    expect(renderedInitial.length).toBeGreaterThan(0);
    expect(renderedInitial.length).toBeLessThan(60);
    expect(screen.getByText("Account #0")).toBeTruthy();
    expect(screen.queryByText("Account #1199")).toBeNull();
    expect(screen.getByTestId("virtual-bottom-spacer")).toBeTruthy();

    // Scroll near the bottom to verify window shifts to render final cards
    const scrollEl = screen.getByTestId("entry-list-scroll");
    scrollEl.scrollTop = 1190 * 64;
    fireEvent.scroll(scrollEl);

    expect(screen.getByText("Account #1199")).toBeTruthy();
    expect(screen.getByTestId("virtual-top-spacer")).toBeTruthy();
  });
});
