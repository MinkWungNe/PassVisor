import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { LabelBar } from "../../../components/dashboard/LabelBar";
import { LabelPickerModal } from "../../../components/dashboard/LabelPickerModal";
import { LabelStyleControls } from "../../../components/dashboard/LabelStyleControls";
import { I18nProvider } from "../../../i18n";
import { CustomCategory } from "../../../types";

const sampleLabels: CustomCategory[] = [
  { id: "1", name: "Work", created_at: 100 },
  { id: "2", name: "Finance", created_at: 101 },
  { id: "3", name: "Travel", created_at: 102 },
  { id: "4", name: "Personal", created_at: 103 },
];

describe("Labels UI (LabelBar, LabelPickerModal, LabelStyleControls)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("LabelBar renders up to 3 inline chips, opens multi-select dropdown on desktop, and removes labels", () => {
    const onToggle = vi.fn();
    render(
      <I18nProvider>
        <LabelBar
          selectedLabels={["Work", "Finance", "Travel", "Personal"]}
          availableLabels={sampleLabels}
          onToggleLabel={onToggle}
        />
      </I18nProvider>
    );

    expect(screen.getByText("Work")).toBeTruthy();
    expect(screen.getByText("+1")).toBeTruthy();

    // Clicking the bar opens the desktop dropdown popover (no modal) showing all labels
    fireEvent.click(screen.getByText("+1"));
    expect(screen.getByRole("listbox", { name: "Select Labels" })).toBeTruthy();
    expect(screen.getByRole("option", { name: "Personal" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove Work" }));
    expect(onToggle).toHaveBeenCalledWith("Work");
  });

  it("LabelBar desktop dropdown opens CreateCategoryModal with live preview and auto-selects created label", async () => {
    const onToggle = vi.fn();
    const onParentSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onCreate = vi.fn(async (name: string) => ({
      id: "new-99",
      name,
      created_at: 300,
    }));

    render(
      <I18nProvider>
        <form onSubmit={onParentSubmit}>
          <LabelBar
            selectedLabels={[]}
            availableLabels={sampleLabels}
            onToggleLabel={onToggle}
            onCreateLabel={onCreate}
          />
        </form>
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: "Labels" }));
    fireEvent.click(screen.getByRole("button", { name: /New Label/i }));

    // Dropdown closes and CreateCategoryModal opens with live chip preview
    expect(screen.queryByRole("listbox", { name: "Select Labels" })).toBeNull();
    const nameInput = screen.getByPlaceholderText(/Banking, DevOps/i);
    fireEvent.change(nameInput, { target: { value: "Cloud" } });
    expect(screen.getByTestId("label-live-preview").textContent).toContain("Cloud");

    fireEvent.click(screen.getByRole("button", { name: /emerald/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Create Label$/i }));

    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledWith("Cloud"));
    expect(onToggle).toHaveBeenCalledWith("Cloud");
    expect(onParentSubmit).not.toHaveBeenCalled();
  });

  it("LabelPickerModal filters labels by search query and toggles selection", () => {
    const onToggle = vi.fn();
    const onClose = vi.fn();
    render(
      <I18nProvider>
        <LabelPickerModal
          isOpen={true}
          onClose={onClose}
          availableLabels={sampleLabels}
          selectedLabels={["Work"]}
          onToggleLabel={onToggle}
        />
      </I18nProvider>
    );

    const searchInput = screen.getByPlaceholderText(/Search labels/i);
    fireEvent.change(searchInput, { target: { value: "fin" } });

    expect(screen.getByRole("option", { name: "Finance" })).toBeTruthy();
    expect(screen.queryByRole("option", { name: "Work" })).toBeNull();

    fireEvent.click(screen.getByRole("option", { name: "Finance" }));
    expect(onToggle).toHaveBeenCalledWith("Finance");
  });

  it("LabelStyleControls updates color and outline/filled icon style", () => {
    const onChange = vi.fn();
    render(
      <I18nProvider>
        <LabelStyleControls style={{ color: "zinc", iconStyle: "outline" }} onChange={onChange} />
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /emerald/i }));
    expect(onChange).toHaveBeenCalledWith({ color: "emerald", iconStyle: "outline" });

    fireEvent.click(screen.getByRole("button", { name: /Filled/i }));
    expect(onChange).toHaveBeenCalledWith({ color: "zinc", iconStyle: "filled" });
  });

  it("LabelPickerModal opens CreateCategoryModal, prevents parent form submit bubbling, and auto-selects created label", async () => {
    const onToggle = vi.fn();
    const onParentSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const onCreate = vi.fn(async (name: string) => ({
      id: "new-1",
      name,
      created_at: 200,
    }));

    render(
      <I18nProvider>
        <form onSubmit={onParentSubmit}>
          <LabelPickerModal
            isOpen={true}
            onClose={vi.fn()}
            availableLabels={sampleLabels}
            selectedLabels={[]}
            onToggleLabel={onToggle}
            onCreateLabel={onCreate}
          />
        </form>
      </I18nProvider>
    );

    fireEvent.click(screen.getByRole("button", { name: /New Label/i }));

    const nameInput = screen.getByPlaceholderText(/Banking, DevOps/i);
    fireEvent.change(nameInput, { target: { value: "Crypto" } });
    fireEvent.click(screen.getByRole("button", { name: /emerald/i }));
    fireEvent.click(screen.getByRole("button", { name: /Filled/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Create Label$/i }));

    await vi.waitFor(() => expect(onCreate).toHaveBeenCalledWith("Crypto"));
    expect(onToggle).toHaveBeenCalledWith("Crypto");
    expect(onParentSubmit).not.toHaveBeenCalled();
  });
});
