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

  it("renders collapsible Password History collapsed by default, supports reveal/sensitive copy, and resets on entry switch", () => {
    const onCopy = vi.fn();
    const entryA: VaultEntry = {
      id: "hist-entry-a",
      title: "GitHub",
      category: "login",
      is_favorite: false,
      fields: [],
      password_history: [
        { field_label: "Password", value: "OldSecret#2024", changed_at: 1700000000 },
      ],
      created_at: 1000,
      updated_at: 1000,
    };
    const entryB: VaultEntry = {
      id: "hist-entry-b",
      title: "GitLab",
      category: "login",
      is_favorite: false,
      fields: [],
      password_history: [
        { field_label: "Password", value: "GitLabOld#2024", changed_at: 1700000000 },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    const baseProps = {
      isLoading: false,
      onEdit: vi.fn(),
      onDelete: vi.fn(),
      onToggleFavorite: vi.fn(),
      onCopy,
      copiedFieldId: null,
    };

    const { rerender } = render(<EntryDetail entry={entryA} {...baseProps} />);

    const toggleBtn = screen.getByRole("button", { name: /Password History \(1\)/i });
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("OldSecret#2024")).toBeNull();

    // Expand history, reveal old password, and copy sensitively
    fireEvent.click(toggleBtn);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(screen.getByLabelText("Reveal value Password #1"));
    expect(screen.getByText("OldSecret#2024")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Copy Password #1"));
    expect(onCopy).toHaveBeenCalledWith("OldSecret#2024", "history_0", true);

    // Switching entries collapses history and clears revealed values
    rerender(<EntryDetail entry={entryB} {...baseProps} />);
    const nextToggle = screen.getByRole("button", { name: /Password History \(1\)/i });
    expect(nextToggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText("GitLabOld#2024")).toBeNull();
  });

  it("renders Trash banner with Restore and Delete Permanently actions when trashed", () => {
    const onRestore = vi.fn();
    const onPurge = vi.fn();
    const trashedEntry: VaultEntry = {
      id: "trash-item-1",
      title: "Old Account",
      category: "login",
      is_favorite: false,
      fields: [],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryDetail
        entry={trashedEntry}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId={null}
        isTrashed={true}
        deletedAt={Math.floor(Date.now() / 1000)}
        onRestore={onRestore}
        onPurge={onPurge}
      />
    );

    expect(screen.getByText(/This item is in Trash/i)).toBeTruthy();
    expect(screen.queryByText("Edit")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Restore" }));
    expect(onRestore).toHaveBeenCalledWith("trash-item-1");

    fireEvent.click(screen.getByRole("button", { name: "Delete Permanently" }));
    expect(onPurge).toHaveBeenCalledWith("trash-item-1");
  });

  it("renders linked Android packages with copy action when present and hides section when empty", () => {
    const onCopy = vi.fn();
    const withApps: VaultEntry = {
      id: "apps-1",
      title: "Discord",
      category: "login",
      is_favorite: false,
      fields: [],
      android_packages: ["com.discord"],
      created_at: 1000,
      updated_at: 1000,
    };

    const { rerender } = render(
      <EntryDetail
        entry={withApps}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={onCopy}
        copiedFieldId={null}
      />
    );

    expect(screen.getByText("Linked Android Apps")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "com.discord" }));
    expect(onCopy).toHaveBeenCalledWith("com.discord", "android_pkg_com.discord", false);

    rerender(
      <EntryDetail
        entry={{ ...withApps, android_packages: [] }}
        isLoading={false}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={onCopy}
        copiedFieldId={null}
      />
    );
    expect(screen.queryByText("Linked Android Apps")).toBeNull();
  });
});
