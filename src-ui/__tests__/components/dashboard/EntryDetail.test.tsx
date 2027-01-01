import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EntryDetail, parseSafeHttpUrl } from "../../../components/dashboard/EntryDetail";
import { VaultEntry } from "../../../types";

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
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId="entry_notes"
      />
    );
    expect(screen.getByRole("button", { name: "Copied" })).toBeTruthy();

    rerender(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId={null}
      />
    );
    expect(screen.queryByRole("button", { name: "Copied" })).toBeNull();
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
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={onCopy}
        copiedFieldId={null}
      />
    );
    expect(screen.queryByText("Linked Android Apps")).toBeNull();
  });

  it("hides password strength meter on CVV and ATM PIN concealed fields while showing it for passwords", () => {
    const bankCard: VaultEntry = {
      id: "card-1",
      title: "Visa",
      category: "card",
      is_favorite: false,
      fields: [
        { id: "cvv", label: "CVV", field_type: "concealed", value: "482" },
        { id: "atm_pin", label: "ATM PIN", field_type: "concealed", value: "1234" },
        { id: "custom_vn", label: "Mã PIN thẻ", field_type: "concealed", value: "567890" },
        { id: "pw", label: "Banking Password", field_type: "concealed", value: "Correct#Horse99!" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryDetail
        entry={bankCard}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId={null}
      />
    );

    expect(screen.queryByTestId("strength-meter-cvv")).toBeNull();
    expect(screen.queryByTestId("strength-meter-atm_pin")).toBeNull();
    expect(screen.queryByTestId("strength-meter-custom_vn")).toBeNull();
    expect(screen.getByTestId("strength-meter-pw")).toBeTruthy();
  });

  it("masks pin field type, supports reveal and sensitive copy, and never evaluates strength", () => {
    const onCopy = vi.fn();
    const entry: VaultEntry = {
      id: "pin-entry",
      title: "ATM Card",
      category: "bank",
      is_favorite: false,
      fields: [{ id: "f1", label: "Code", field_type: "pin", value: "2468" }],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={onCopy}
        copiedFieldId={null}
      />
    );

    expect(screen.queryByText("2468")).toBeNull();
    expect(screen.queryByTestId("strength-meter-f1")).toBeNull();

    fireEvent.click(screen.getByLabelText("Reveal value"));
    expect(screen.getByText("2468")).toBeTruthy();

    fireEvent.click(screen.getByLabelText("Copy Code"));
    expect(onCopy).toHaveBeenCalledWith("2468", "f1", true);
  });

  it("renders divider fields as an 80% horizontal separator and excludes them from field count", () => {
    const entry: VaultEntry = {
      id: "div-detail",
      title: "Grouped Card",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "f1", label: "Username", field_type: "text", value: "alice" },
        { id: "d1", label: "", field_type: "divider", value: "" },
        { id: "f2", label: "Email", field_type: "text", value: "alice@example.com" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryDetail
        entry={entry}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onToggleFavorite={vi.fn()}
        onCopy={vi.fn()}
        copiedFieldId={null}
      />
    );

    const sep = screen.getByTestId("field-divider-d1");
    expect(sep.getAttribute("role")).toBe("separator");
    expect(sep.className).toContain("w-4/5");
    expect(sep.className).toContain("spotlight-card");
    // Only 2 real data fields counted (divider excluded)
    expect(screen.getByText(/\(2\)/)).toBeTruthy();
  });
});
