import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { EntryForm } from "./EntryForm";
import { VaultEntry } from "../../types";

describe("EntryForm", () => {
  afterEach(() => {
    cleanup();
  });

  it("consumes generatedPassword once and does not overwrite a subsequent entry", () => {
    const onSave = vi.fn(async () => true);
    const onCancel = vi.fn();
    const onOpenGeneratorForField = vi.fn();
    const onConsumeGeneratedPassword = vi.fn();

    const entryA: VaultEntry = {
      id: "entry-a",
      title: "Entry A",
      category: "login",
      is_favorite: false,
      fields: [{ id: "password", label: "Password", field_type: "concealed", value: "OldPassA" }],
      created_at: 1000,
      updated_at: 1000,
    };

    const entryB: VaultEntry = {
      id: "entry-b",
      title: "Bank B",
      category: "login",
      is_favorite: false,
      fields: [{ id: "password", label: "Password", field_type: "concealed", value: "RealBankPassword" }],
      created_at: 1000,
      updated_at: 1000,
    };

    const { unmount } = render(
      <EntryForm
        initialEntry={entryA}
        onSave={onSave}
        onCancel={onCancel}
        onOpenGeneratorForField={onOpenGeneratorForField}
        generatedPassword={{ fieldId: "password", value: "GeneratedForA!" }}
        onConsumeGeneratedPassword={onConsumeGeneratedPassword}
      />
    );

    expect(onConsumeGeneratedPassword).toHaveBeenCalledTimes(1);
    expect((screen.getByPlaceholderText("Enter password") as HTMLInputElement).value).toBe("GeneratedForA!");

    // Once consumed (generatedPassword becomes null), opening Entry B in a fresh mount must keep Entry B's real password
    unmount();
    render(
      <EntryForm
        initialEntry={entryB}
        onSave={onSave}
        onCancel={onCancel}
        onOpenGeneratorForField={onOpenGeneratorForField}
        generatedPassword={null}
        onConsumeGeneratedPassword={onConsumeGeneratedPassword}
      />
    );

    expect((screen.getByPlaceholderText("Enter password") as HTMLInputElement).value).toBe("RealBankPassword");
  });
});
