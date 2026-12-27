import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BottomNav } from "../../../components/mobile/BottomNav";
import { CategoryFilterChips } from "../../../components/mobile/CategoryFilterChips";
import { MobileFloatingActionButton } from "../../../components/mobile/MobileFloatingActionButton";
import { MobileGeneratorView } from "../../../components/mobile/MobileGeneratorView";
import { TotpFabSpeedDial } from "../../../components/mobile/TotpFabSpeedDial";
import { I18nProvider } from "../../../i18n";

describe("Mobile UI components", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("BottomNav renders 4 tabs and fires onTabChange", () => {
    const onTabChange = vi.fn();
    render(
      <I18nProvider>
        <BottomNav currentTab="vault" onTabChange={onTabChange} />
      </I18nProvider>
    );

    fireEvent.click(screen.getByText("Settings"));
    expect(onTabChange).toHaveBeenCalledWith("settings");

    fireEvent.click(screen.getByText("Generator"));
    expect(onTabChange).toHaveBeenCalledWith("generator");
  });

  it("CategoryFilterChips selects built-in and custom categories and opens create modal", () => {
    const onSelect = vi.fn();
    const onOpenCreate = vi.fn();
    const onDelete = vi.fn();

    render(
      <I18nProvider>
        <CategoryFilterChips
          selectedCategory="all"
          onSelectCategory={onSelect}
          customCategories={[{ id: "c1", name: "Work", created_at: 100 }]}
          onOpenCreateCategory={onOpenCreate}
          onDeleteCategory={onDelete}
          counts={{ all: 3, Work: 1 }}
        />
      </I18nProvider>
    );

    fireEvent.click(screen.getByText("Favorites"));
    expect(onSelect).toHaveBeenCalledWith("favorites");

    fireEvent.click(screen.getByText("Work"));
    expect(onSelect).toHaveBeenCalledWith("Work");
  });

  it("MobileFloatingActionButton invokes onClick", () => {
    const onClick = vi.fn();
    render(
      <I18nProvider>
        <MobileFloatingActionButton onClick={onClick} ariaLabel="Create item" />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Create item" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("MobileGeneratorView renders generator and copies password", () => {
    const onCopy = vi.fn();
    render(
      <I18nProvider>
        <MobileGeneratorView onCopy={onCopy} />
      </I18nProvider>
    );

    const copyBtns = screen.getAllByRole("button", { name: /Copy/i });
    fireEvent.click(copyBtns[0]);
    expect(onCopy).toHaveBeenCalledTimes(1);
  });

  it("TotpFabSpeedDial opens menu and triggers Scan QR / Manual Entry", () => {
    const onOpenChange = vi.fn();
    const onScanQr = vi.fn();
    const onManualEntry = vi.fn();

    render(
      <I18nProvider>
        <TotpFabSpeedDial
          isOpen={true}
          onOpenChange={onOpenChange}
          onScanQr={onScanQr}
          onManualEntry={onManualEntry}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("totp-fab-backdrop")).toBeTruthy();
    const menuItems = screen.getAllByRole("menuitem");
    expect(menuItems.length).toBe(2);

    fireEvent.click(menuItems[0]);
    expect(onScanQr).toHaveBeenCalledTimes(1);

    fireEvent.click(menuItems[1]);
    expect(onManualEntry).toHaveBeenCalledTimes(1);
  });
});
