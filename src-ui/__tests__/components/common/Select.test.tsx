import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Select } from "../../../components/common/Select";

describe("Select", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  const options = [
    { value: "a", label: "Alpha" },
    { value: "b", label: "Beta", disabled: true },
    { value: "c", label: "Gamma" },
  ];

  it("opens menu on click, selects option, and closes", () => {
    const onChange = vi.fn();
    render(<Select value="a" options={options} onChange={onChange} ariaLabel="Pick letter" />);

    const trigger = screen.getByRole("combobox", { name: "Pick letter" });
    fireEvent.click(trigger);

    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: "Gamma" }));
    expect(onChange).toHaveBeenCalledWith("c");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("supports keyboard navigation (ArrowDown skips disabled, Enter selects, Escape closes)", () => {
    const onChange = vi.fn();
    render(<Select value="a" options={options} onChange={onChange} ariaLabel="Pick letter" />);

    const trigger = screen.getByRole("combobox", { name: "Pick letter" });
    fireEvent.click(trigger);

    // Starting at index 0 ("a"), ArrowDown should skip disabled "b" and land on "c"
    fireEvent.keyDown(document, { key: "ArrowDown" });
    fireEvent.keyDown(document, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith("c");
    expect(screen.queryByRole("listbox")).toBeNull();

    // Open again and press Escape
    fireEvent.click(trigger);
    expect(screen.getByRole("listbox")).toBeTruthy();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});
