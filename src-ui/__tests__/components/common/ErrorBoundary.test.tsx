import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "../../../components/common/ErrorBoundary";
import { EntryDetail } from "../../../components/dashboard/EntryDetail";
import { VaultEntry } from "../../../types";

describe("ErrorBoundary", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("isolates malformed entry render crash and recovers when resetKey changes to a valid entry", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onLock = vi.fn();

    const malformedEntry = {
      id: "corrupt-1",
      title: "Corrupted Card",
      category: "login",
      is_favorite: false,
      fields: null,
      created_at: 1000,
      updated_at: 1000,
    } as unknown as VaultEntry;

    const validEntry: VaultEntry = {
      id: "valid-1",
      title: "Healthy Card",
      category: "login",
      is_favorite: false,
      fields: [{ id: "u1", label: "Username", field_type: "text", value: "alice" }],
      created_at: 1000,
      updated_at: 1000,
    };

    const baseProps = {
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onToggleFavorite: vi.fn(),
      onCopy: vi.fn(),
      copiedFieldId: null,
    };

    const { rerender } = render(
      <div>
        <div data-testid="outer-shell">Shell Alive</div>
        <ErrorBoundary resetKey={malformedEntry.id} onLock={onLock}>
          <EntryDetail entry={malformedEntry} {...baseProps} />
        </ErrorBoundary>
      </div>
    );

    // Outer shell remains mounted and fallback alert is shown instead of white screen
    expect(screen.getByTestId("outer-shell")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
    expect(screen.getByText("ERR_ITEM_RENDER (TypeError)")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Lock Vault/i }));
    expect(onLock).toHaveBeenCalledTimes(1);

    // Switching to a valid entry resets the boundary automatically
    rerender(
      <div>
        <div data-testid="outer-shell">Shell Alive</div>
        <ErrorBoundary resetKey={validEntry.id} onLock={onLock}>
          <EntryDetail entry={validEntry} {...baseProps} />
        </ErrorBoundary>
      </div>
    );

    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText("Healthy Card")).toBeTruthy();
  });
});
