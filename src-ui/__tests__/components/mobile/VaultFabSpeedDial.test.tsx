import { describe, expect, it, vi, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { VaultFabSpeedDial } from "../../../components/mobile/VaultFabSpeedDial";
import { CustomCategory } from "../../../types";

function makeCategories(count: number): CustomCategory[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `cat-${idx + 1}`,
    name: `Custom ${idx + 1}`,
    created_at: 1000 + idx,
  }));
}

describe("VaultFabSpeedDial", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows 3 built-in pills when there are 0 custom categories, portals backdrop full-screen, and staggers close delays", () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <VaultFabSpeedDial
        customCategories={[]}
        isOpen={true}
        onOpenChange={vi.fn()}
        isSheetOpen={false}
        onSheetOpenChange={vi.fn()}
        onSelectCategory={onSelect}
      />
    );

    // Backdrop is portaled to document.body above AppBar & BottomNav (z-50)
    const backdrop = screen.getByTestId("vault-fab-backdrop");
    expect(backdrop.parentElement).toBe(document.body);
    expect(backdrop.className).toContain("fixed inset-0");
    expect(backdrop.className).toContain("z-[52]");

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(3);
    // Right-anchored GPU keyframe zoom + reverse bottom-to-top stagger delays (closest to FAB = 0ms)
    expect(items[0].className).toContain("origin-right");
    expect(items[0].className).toContain("fab-pill-enter");
    expect(items[2].style.animationDelay).toBe("0ms");
    expect(items[1].style.animationDelay).toBe("45ms");
    expect(items[0].style.animationDelay).toBe("90ms");
    fireEvent.click(screen.getByRole("menuitem", { name: "Credit Cards" }));
    expect(onSelect).toHaveBeenCalledWith("card");

    // On close, pills collapse top-to-bottom with wider 60ms stagger so each pill exits visibly one by one
    rerender(
      <VaultFabSpeedDial
        customCategories={[]}
        isOpen={false}
        onOpenChange={vi.fn()}
        isSheetOpen={false}
        onSheetOpenChange={vi.fn()}
        onSelectCategory={onSelect}
      />
    );
    const closingItems = screen.getAllByRole("menuitem");
    expect(closingItems[0].className).toContain("fab-pill-exit");
    expect(closingItems[0].style.animationDelay).toBe("0ms");
    expect(closingItems[1].style.animationDelay).toBe("60ms");
    expect(closingItems[2].style.animationDelay).toBe("120ms");
  });

  it("shows 5 pills directly when there are 2 custom categories", () => {
    render(
      <VaultFabSpeedDial
        customCategories={makeCategories(2)}
        isOpen={true}
        onOpenChange={vi.fn()}
        isSheetOpen={false}
        onSheetOpenChange={vi.fn()}
        onSelectCategory={vi.fn()}
      />
    );

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(5);
    expect(screen.getByRole("menuitem", { name: "Custom 1" })).toBeTruthy();
    expect(screen.getByRole("menuitem", { name: "Custom 2" })).toBeTruthy();
  });

  it("caps pills at 4 and opens the full custom category sheet when 10 custom categories exist", () => {
    const onOpenChange = vi.fn();
    const onSheetOpenChange = vi.fn();
    const onSelect = vi.fn();
    const tenCats = makeCategories(10);

    const { rerender } = render(
      <VaultFabSpeedDial
        customCategories={tenCats}
        isOpen={true}
        onOpenChange={onOpenChange}
        isSheetOpen={false}
        onSheetOpenChange={onSheetOpenChange}
        onSelectCategory={onSelect}
      />
    );

    const items = screen.getAllByRole("menuitem");
    expect(items).toHaveLength(4);
    const otherBtn = screen.getByRole("menuitem", { name: /Other categories/i });
    expect(otherBtn.textContent).toContain("10");

    fireEvent.click(otherBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onSheetOpenChange).toHaveBeenCalledWith(true);

    rerender(
      <VaultFabSpeedDial
        customCategories={tenCats}
        isOpen={false}
        onOpenChange={onOpenChange}
        isSheetOpen={true}
        onSheetOpenChange={onSheetOpenChange}
        onSelectCategory={onSelect}
      />
    );

    expect(screen.getByText("Choose Category")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Custom 10" }));
    expect(onSelect).toHaveBeenCalledWith("Custom 10");
  });
});
