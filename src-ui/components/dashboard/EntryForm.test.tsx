import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { EntryForm } from "./EntryForm";
import { VaultEntry } from "../../types";
import * as tauriApi from "../../services/tauriApi";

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

  it("reorders fields via pointer drag on the drag handle", () => {
    const entry: VaultEntry = {
      id: "entry-drag",
      title: "Drag Entry",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "f1", label: "First", field_type: "text", value: "1" },
        { id: "f2", label: "Second", field_type: "text", value: "2" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryForm
        initialEntry={entry}
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const handles = screen.getAllByRole("button", { name: "Drag to reorder" });
    const row0 = handles[0].closest("div.rounded-2xl") as HTMLElement;
    const row1 = handles[1].closest("div.rounded-2xl") as HTMLElement;
    row0.getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) });
    row1.getBoundingClientRect = () => ({ top: 110, height: 100, bottom: 210, left: 0, right: 300, width: 300, x: 0, y: 110, toJSON: () => ({}) });

    fireEvent.pointerDown(handles[0], { pointerId: 1, button: 0, clientY: 50, pointerType: "touch" });
    fireEvent.pointerMove(handles[0], { pointerId: 1, clientY: 180, pointerType: "touch" });
    fireEvent.pointerUp(handles[0], { pointerId: 1, pointerType: "touch" });

    const labelInputs = screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[];
    expect(labelInputs.map((i) => i.value)).toEqual(["Second", "First"]);
  });

  it("tracks pointer movement smoothly with placeholder slot and sibling slide before committing on drop", () => {
    const entry: VaultEntry = {
      id: "entry-drag-visual",
      title: "Drag Visual",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "f1", label: "First", field_type: "text", value: "1" },
        { id: "f2", label: "Second", field_type: "text", value: "2" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryForm
        initialEntry={entry}
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const handles = screen.getAllByRole("button", { name: "Drag to reorder" });
    const row0 = handles[0].closest("div.rounded-2xl") as HTMLElement;
    const row1 = handles[1].closest("div.rounded-2xl") as HTMLElement;
    row0.getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) });
    row1.getBoundingClientRect = () => ({ top: 110, height: 100, bottom: 210, left: 0, right: 300, width: 300, x: 0, y: 110, toJSON: () => ({}) });

    fireEvent.pointerDown(handles[0], { pointerId: 2, button: 0, clientY: 50, pointerType: "touch" });
    fireEvent.pointerMove(handles[0], { pointerId: 2, clientY: 175, pointerType: "touch" });

    expect(row0.style.transform).toContain("translate3d(0px, 125px, 0px)");
    expect(row1.style.transform).toBe("translate3d(0px, -110px, 0px)");
    const placeholder = screen.getByTestId("field-drop-placeholder");
    expect(placeholder.style.transform).toBe("translate3d(0px, 110px, 0px)");

    // Order stays deferred until pointerUp
    const midDragLabels = screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[];
    expect(midDragLabels.map((i) => i.value)).toEqual(["First", "Second"]);

    fireEvent.pointerUp(handles[0], { pointerId: 2, pointerType: "touch" });
    expect(row1.style.transform).toBe("");

    const afterDropLabels = screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[];
    expect(afterDropLabels.map((i) => i.value)).toEqual(["Second", "First"]);
  });

  it("aborts drag without reordering on pointerCancel", () => {
    const entry: VaultEntry = {
      id: "entry-drag-cancel",
      title: "Drag Cancel",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "f1", label: "First", field_type: "text", value: "1" },
        { id: "f2", label: "Second", field_type: "text", value: "2" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryForm
        initialEntry={entry}
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const handles = screen.getAllByRole("button", { name: "Drag to reorder" });
    const row0 = handles[0].closest("div.rounded-2xl") as HTMLElement;
    const row1 = handles[1].closest("div.rounded-2xl") as HTMLElement;
    row0.getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) });
    row1.getBoundingClientRect = () => ({ top: 110, height: 100, bottom: 210, left: 0, right: 300, width: 300, x: 0, y: 110, toJSON: () => ({}) });

    fireEvent.pointerDown(handles[0], { pointerId: 3, button: 0, clientY: 50, pointerType: "touch" });
    fireEvent.pointerMove(handles[0], { pointerId: 3, clientY: 175, pointerType: "touch" });
    fireEvent.pointerCancel(handles[0], { pointerId: 3, pointerType: "touch" });

    const labelInputs = screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[];
    expect(labelInputs.map((i) => i.value)).toEqual(["First", "Second"]);
  });

  it("drags upward across unequal-height cards using exact sibling height + gap offset", () => {
    const entry: VaultEntry = {
      id: "entry-drag-up",
      title: "Drag Up",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "f1", label: "ShortFirst", field_type: "text", value: "1" },
        { id: "f2", label: "TallSecond", field_type: "text", value: "2" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryForm
        initialEntry={entry}
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const handles = screen.getAllByRole("button", { name: "Drag to reorder" });
    const row0 = handles[0].closest("div.rounded-2xl") as HTMLElement;
    const row1 = handles[1].closest("div.rounded-2xl") as HTMLElement;
    row0.getBoundingClientRect = () => ({ top: 0, height: 100, bottom: 100, left: 0, right: 300, width: 300, x: 0, y: 0, toJSON: () => ({}) });
    row1.getBoundingClientRect = () => ({ top: 112, height: 140, bottom: 252, left: 0, right: 300, width: 300, x: 0, y: 112, toJSON: () => ({}) });

    // Start on row1 center (182) and drag upward past row0 midY (50)
    fireEvent.pointerDown(handles[1], { pointerId: 4, button: 0, clientY: 182, pointerType: "mouse" });
    fireEvent.pointerMove(handles[1], { pointerId: 4, clientY: 40, pointerType: "mouse" });

    // row0 shifts down by dragged height (140) + gap (12) = 152px
    expect(row0.style.transform).toBe("translate3d(0px, 152px, 0px)");
    // placeholder shifts upward by row0 height (100) + gap (12) = -112px
    expect(screen.getByTestId("field-drop-placeholder").style.transform).toBe("translate3d(0px, -112px, 0px)");

    fireEvent.pointerUp(handles[1], { pointerId: 4, pointerType: "mouse" });
    const labelInputs = screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[];
    expect(labelInputs.map((i) => i.value)).toEqual(["TallSecond", "ShortFirst"]);
  });

  it("switches category template fields dynamically when promoting standalone 2FA while preserving totp field", () => {
    const promotedEntry: VaultEntry = {
      id: "solo-vpn-promote",
      title: "Company VPN",
      category: "login",
      is_favorite: false,
      fields: [
        { id: "u-1", label: "Username / Email", field_type: "text", value: "alex@corp.io" },
        { id: "p-1", label: "Password", field_type: "concealed", value: "" },
        { id: "w-1", label: "Website URL", field_type: "url", value: "" },
        { id: "t-1", label: "2FA Authenticator", field_type: "totp", value: "JBSWY3DPEHPK3PXP" },
      ],
      created_at: 1000,
      updated_at: 1000,
    };

    const { container } = render(
      <EntryForm
        initialEntry={promotedEntry}
        isPromotingFromTotp={true}
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const categorySelect = container.querySelector("select") as HTMLSelectElement;
    expect(screen.getByRole("button", { name: "Create Item" })).toBeTruthy();

    // Switch to Card -> swaps login fields for Card template while keeping 2FA Authenticator
    fireEvent.change(categorySelect, { target: { value: "card" } });
    let labels = (screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[]).map((i) => i.value);
    expect(labels).toEqual([
      "Cardholder Name",
      "Card Number",
      "Expiry Date (MM/YY)",
      "Security Code (CVV)",
      "2FA Authenticator",
    ]);

    // Switch to Note -> keeps only 2FA Authenticator
    fireEvent.change(categorySelect, { target: { value: "note" } });
    labels = (screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[]).map((i) => i.value);
    expect(labels).toEqual(["2FA Authenticator"]);

    // Switch back to Login -> restores promoted account hint into Username
    fireEvent.change(categorySelect, { target: { value: "login" } });
    expect((screen.getByDisplayValue("alex@corp.io") as HTMLInputElement).value).toBe("alex@corp.io");
    expect((screen.getByDisplayValue("JBSWY3DPEHPK3PXP") as HTMLInputElement).value).toBe("JBSWY3DPEHPK3PXP");
  });

  it("hides Linked Android Apps UI on Desktop while preserving existing android_packages on save", async () => {
    const onSave = vi.fn(async () => true);
    const existingWithPkg: VaultEntry = {
      id: "entry-android-preserved",
      title: "Shopee",
      category: "login",
      is_favorite: false,
      fields: [{ id: "u", label: "Username", field_type: "text", value: "mink" }],
      android_packages: ["com.shopee.vn"],
      created_at: 1000,
      updated_at: 1000,
    };

    render(
      <EntryForm
        initialEntry={existingWithPkg}
        isAndroid={false}
        onSave={onSave}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    expect(screen.queryByText(/Linked Android Apps/i)).toBeNull();
    expect(screen.queryByRole("button", { name: "Choose Installed App" })).toBeNull();

    fireEvent.submit(screen.getByPlaceholderText(/Google Account/i).closest("form")!);
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = (onSave.mock.calls[0] as unknown[])[0] as VaultEntry;
    expect(saved.android_packages).toEqual(["com.shopee.vn"]);
  });

  it("lets Android users pick installed apps via picker and enter manual package IDs", async () => {
    vi.spyOn(tauriApi, "listInstalledAndroidApps").mockResolvedValue([
      { package_name: "com.github.android", label: "GitHub", icon_data_url: null },
      { package_name: "vn.com.techcombank.bb.app", label: "Techcombank", icon_data_url: null },
    ]);

    const onSave = vi.fn(async () => true);
    render(
      <EntryForm
        initialEntry={null}
        isAndroid={true}
        onSave={onSave}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const titleInput = screen.getByPlaceholderText(/Google Account/i);
    fireEvent.change(titleInput, { target: { value: "GitHub App" } });

    // Open Installed App Picker and select GitHub
    fireEvent.click(screen.getByRole("button", { name: "Choose Installed App" }));
    await waitFor(() => {
      expect(screen.getByText("Techcombank")).toBeTruthy();
    });
    fireEvent.click(screen.getByText("GitHub"));
    fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Open manual fallback, validate invalid, duplicate, and add second package
    fireEvent.click(screen.getByRole("button", { name: "Enter package ID manually" }));
    const pkgInput = screen.getByPlaceholderText("e.g. com.github.android") as HTMLInputElement;
    const addBtn = screen.getByRole("button", { name: "Add App" });

    fireEvent.change(pkgInput, { target: { value: "invalidpkg" } });
    fireEvent.click(addBtn);
    expect(screen.getByText(/Enter a valid Android package ID/i)).toBeTruthy();

    fireEvent.change(pkgInput, { target: { value: "com.github.android" } });
    fireEvent.click(addBtn);
    expect(screen.getByText(/already linked/i)).toBeTruthy();

    fireEvent.change(pkgInput, { target: { value: "com.github.enterprise" } });
    fireEvent.click(addBtn);
    fireEvent.click(screen.getByRole("button", { name: "Remove linked app com.github.android" }));

    fireEvent.submit(titleInput.closest("form")!);
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = (onSave.mock.calls[0] as unknown[])[0] as VaultEntry;
    expect(saved.android_packages).toEqual(["com.github.enterprise"]);
  });

  it("pre-selects template fields from initialCategory", () => {
    const { container } = render(
      <EntryForm
        initialEntry={null}
        initialCategory="card"
        onSave={vi.fn(async () => true)}
        onCancel={vi.fn()}
        onOpenGeneratorForField={vi.fn()}
      />
    );

    const categorySelect = container.querySelector("select") as HTMLSelectElement;
    expect(categorySelect.value).toBe("card");
    const labels = (screen.getAllByPlaceholderText("Field Label") as HTMLInputElement[]).map((i) => i.value);
    expect(labels).toEqual([
      "Cardholder Name",
      "Card Number",
      "Expiry Date (MM/YY)",
      "Security Code (CVV)",
    ]);
  });
});
