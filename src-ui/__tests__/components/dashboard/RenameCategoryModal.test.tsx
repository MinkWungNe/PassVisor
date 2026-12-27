import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RenameCategoryModal } from "../../../components/dashboard/RenameCategoryModal";
import { I18nProvider } from "../../../i18n";
import { CustomCategory } from "../../../types";

const existing: CustomCategory[] = [
  { id: "c1", name: "Work", created_at: 100 },
  { id: "c2", name: "Finance", created_at: 101 },
];

describe("RenameCategoryModal", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("rejects duplicate category names without calling onRename", () => {
    const onRename = vi.fn(async () => true);
    const onClose = vi.fn();

    render(
      <I18nProvider>
        <RenameCategoryModal
          category={existing[0]}
          existingCategories={existing}
          onClose={onClose}
          onRename={onRename}
        />
      </I18nProvider>
    );

    const input = screen.getByDisplayValue("Work");
    fireEvent.change(input, { target: { value: "Finance" } });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));

    expect(onRename).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("renames category and closes modal on valid input", async () => {
    const onRename = vi.fn(async () => true);
    const onClose = vi.fn();

    render(
      <I18nProvider>
        <RenameCategoryModal
          category={existing[0]}
          existingCategories={existing}
          onClose={onClose}
          onRename={onRename}
        />
      </I18nProvider>
    );

    const input = screen.getByDisplayValue("Work");
    fireEvent.change(input, { target: { value: "  Office  " } });
    fireEvent.click(screen.getByRole("button", { name: /Save/i }));

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith("c1", "Office");
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
