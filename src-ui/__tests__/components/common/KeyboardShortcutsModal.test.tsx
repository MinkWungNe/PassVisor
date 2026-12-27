import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { I18nProvider } from "../../../i18n";
import { TitleBar } from "../../../components/common/TitleBar";
import { KeyboardShortcutsModal } from "../../../components/common/KeyboardShortcutsModal";
import { Sidebar } from "../../../components/dashboard/Sidebar";

describe("v0.6.0 Track 1 UI", () => {
  it("renders TitleBar shortcuts help button only when onOpenShortcuts is passed", () => {
    const { rerender } = render(
      <I18nProvider>
        <TitleBar />
      </I18nProvider>
    );
    expect(screen.queryByRole("button", { name: /Keyboard Shortcuts/i })).toBeNull();

    const onOpen = vi.fn();
    rerender(
      <I18nProvider>
        <TitleBar onOpenShortcuts={onOpen} />
      </I18nProvider>
    );
    const btn = screen.getByRole("button", { name: /Keyboard Shortcuts/i });
    fireEvent.click(btn);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("renders categorized shortcuts inside KeyboardShortcutsModal", () => {
    render(
      <I18nProvider>
        <KeyboardShortcutsModal isOpen={true} onClose={vi.fn()} />
      </I18nProvider>
    );
    expect(screen.getByText("Keyboard Shortcuts")).toBeTruthy();
    expect(screen.getByText("Quick search vault")).toBeTruthy();
    expect(screen.getByText("Copy selected password")).toBeTruthy();
    expect(screen.getByText("Lock vault immediately")).toBeTruthy();
  });

  it("does not render custom category rubber-band scroll container when customCategories is empty", () => {
    const { container } = render(
      <I18nProvider>
        <Sidebar
          width={240}
          selectedCategory="all"
          onSelectCategory={vi.fn()}
          customCategories={[]}
          onOpenCreateCategory={vi.fn()}
          onDeleteCategory={vi.fn()}
          onOpenGenerator={vi.fn()}
          onOpenAuthenticator={vi.fn()}
          onOpenSecurityAudit={vi.fn()}
          onOpenSettings={vi.fn()}
          onLock={vi.fn()}
          isAuthenticatorActive={false}
          isSecurityAuditActive={false}
          isSettingsActive={false}
        />
      </I18nProvider>
    );
    expect(container.querySelector(".overscroll-y-contain")).toBeNull();
  });
});
