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

  it("LabelBar renders up to 3 inline chips, shows +N overflow popover, and removes labels", () => {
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

    fireEvent.click(screen.getByText("+1"));
    expect(screen.getByText("Personal")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Remove Work" }));
    expect(onToggle).toHaveBeenCalledWith("Work");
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
});
