import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EntryDetail, parseSafeHttpUrl } from "./EntryDetail";
import { VaultEntry } from "../../types";

describe("EntryDetail", () => {
  afterEach(() => {
    cleanup();
  });

  it("resets revealed password fields when switching to another entry", () => {
    const entryA: VaultEntry = {
      id: "entry-a",
      title: "Account A",
      category: "login",
      is_favorite: false,
      fields: [{ id: "password", label: "Password", field_type: "concealed", value: "SecretA" }],
      created_at: 1000,
      updated_at: 1000,
    };
    const entryB: VaultEntry = {
      id: "entry-b",
      title: "Account B",
      category: "login",
      is_favorite: false,
      fields: [{ id: "password", label: "Password", field_type: "concealed", value: "SecretB" }],
      created_at: 1000,
      updated_at: 1000,
    };

    const baseProps = {
      isLoading: false,
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onToggleFavorite: vi.fn(),
      onCopy: vi.fn(),
      copiedFieldId: null,
    };

    const { rerender } = render(<EntryDetail entry={entryA} {...baseProps} />);

    // Reveal password on Entry A
    fireEvent.click(screen.getByLabelText("Reveal value"));
    expect(screen.getByText("SecretA")).toBeTruthy();

    // Switch to Entry B: password must be concealed again
    rerender(<EntryDetail entry={entryB} {...baseProps} />);
    expect(screen.queryByText("SecretB")).toBeNull();
  });

  it("marks copied secure notes as sensitive so clipboard auto-clears", () => {
    const onCopy = vi.fn();
    const entry: VaultEntry = {
      id: "note-1",
      title: "Recovery Codes",
      category: "note",
      is_favorite: false,
      fields: [],
      notes: "2FA-BACKUP-1234",
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryDetail
        entry={entry}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={onCopy}
        copiedFieldId={null}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    expect(onCopy).toHaveBeenCalledWith("2FA-BACKUP-1234", "entry_notes", true);
  });

  it("derives notes copied feedback directly from copiedFieldId without local timers", () => {
    const entry: VaultEntry = {
      id: "note-2",
      title: "Recovery Codes",
      category: "note",
      is_favorite: false,
      fields: [],
      notes: "2FA-BACKUP-5678",
      created_at: 1000,
      updated_at: 1000,
    };

    const { rerender } = render(
      <EntryDetail
        entry={entry}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId="entry_notes"
      />
    );
    expect(screen.getByText("Copied")).toBeTruthy();

    rerender(
      <EntryDetail
        entry={entry}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId={null}
      />
    );
    expect(screen.queryByText("Copied")).toBeNull();
  });

  it("parseSafeHttpUrl allows http/https and rejects dangerous schemes", () => {
    expect(parseSafeHttpUrl("https://github.com")).toBe("https://github.com/");
    expect(parseSafeHttpUrl("example.com/login")).toBe("https://example.com/login");
    expect(parseSafeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(parseSafeHttpUrl("file:///C:/Windows/System32/cmd.exe")).toBeNull();
    expect(parseSafeHttpUrl("   ")).toBeNull();
  });
});
