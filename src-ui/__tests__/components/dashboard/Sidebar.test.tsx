import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Sidebar } from "../../../components/dashboard/Sidebar";
import { I18nProvider } from "../../../i18n";

describe("Sidebar", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const makeProps = () => ({
    selectedCategory: "all",
    onSelectCategory: vi.fn(),
    customCategories: [{ id: "c1", name: "Work", created_at: 100 }],
    onOpenCreateCategory: vi.fn(),
    onRenameCategory: vi.fn(),
    onDeleteCategory: vi.fn(),
    onOpenGenerator: vi.fn(),
    onOpenAuthenticator: vi.fn(),
    onOpenSecurityAudit: vi.fn(),
    onOpenSettings: vi.fn(),
    onLock: vi.fn(),
    isAuthenticatorActive: false,
    isSecurityAuditActive: false,
    isGeneratorActive: false,
    isSettingsActive: false,
    counts: { all: 5, favorites: 2, login: 3, Work: 1 },
  });

  it("navigates categories, custom labels, tools, and vault lock", () => {
    const props = makeProps();
    render(
      <I18nProvider>
        <Sidebar {...props} />
      </I18nProvider>
    );

    fireEvent.click(screen.getByText("Favorites"));
    expect(props.onSelectCategory).toHaveBeenCalledWith("favorites");

    fireEvent.click(screen.getByText("Work"));
    expect(props.onSelectCategory).toHaveBeenCalledWith("Work");

    fireEvent.click(screen.getByText("Settings"));
    expect(props.onOpenSettings).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText("Lock Vault"));
    expect(props.onLock).toHaveBeenCalledTimes(1);
  });

  it("renders collapsed rail cleanly when width < 100", () => {
    const props = makeProps();
    const { container } = render(
      <I18nProvider>
        <Sidebar {...props} width={68} />
      </I18nProvider>
    );

    expect(container.querySelector("aside")).toBeTruthy();
  });
});
