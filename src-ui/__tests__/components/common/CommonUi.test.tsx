import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { Button } from "../../../components/common/Button";
import { FormErrorSlot } from "../../../components/common/FormErrorSlot";
import { Input } from "../../../components/common/Input";
import { SearchBar } from "../../../components/common/SearchBar";
import { LabelIcon } from "../../../components/common/LabelIcon";
import { getCategoryIcon } from "../../../components/common/categoryIcon";
import { GoogleDriveIcon } from "../../../components/common/GoogleDriveIcon";
import { OneDriveIcon } from "../../../components/common/OneDriveIcon";
import { RubberBandGlowBars } from "../../../components/common/RubberBandGlowBars";
import { SpotlightBorder } from "../../../components/common/SpotlightBorder";
import { I18nProvider } from "../../../i18n";

describe("Common UI primitives", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("Button handles variants, loading disabled state, and click", () => {
    const onClick = vi.fn();
    const { rerender } = render(
      <Button variant="primary" onClick={onClick}>
        Save
      </Button>
    );

    const btn = screen.getByRole("button", { name: "Save" });
    fireEvent.click(btn);
    expect(onClick).toHaveBeenCalledTimes(1);

    rerender(
      <Button variant="danger" isLoading shake onClick={onClick}>
        Save
      </Button>
    );
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("FormErrorSlot collapses by default when empty, reserves space with reserveSpace, and displays error when set", () => {
    const { rerender } = render(<FormErrorSlot error={null} align="center" />);
    expect(document.querySelector("[aria-live='polite']")).toBeNull();

    rerender(<FormErrorSlot error={null} align="center" reserveSpace />);
    expect(document.querySelector("[aria-live='polite']")).toBeTruthy();

    rerender(<FormErrorSlot error="Wrong password" />);
    expect(screen.getByRole("alert").textContent).toBe("Wrong password");
  });

  it("Input toggles password visibility and shows validation error", () => {
    render(
      <I18nProvider>
        <Input label="Secret" isPassword error="Required" value="abc" onChange={() => {}} />
      </I18nProvider>
    );

    const input = document.querySelector("input") as HTMLInputElement;
    expect(input.type).toBe("password");
    expect(screen.getByText("Required")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Show password/i }));
    expect(input.type).toBe("text");
  });

  it("SearchBar updates query, shows shortcut hint when empty, and clears on X click", () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <SearchBar
        value=""
        onChange={onChange}
        placeholder="Search vault"
        clearAriaLabel="Clear search"
        shortcutHint="Ctrl+/"
      />
    );

    expect(screen.getByText("Ctrl+/")).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Search vault"), { target: { value: "git" } });
    expect(onChange).toHaveBeenCalledWith("git");

    rerender(
      <SearchBar
        value="git"
        onChange={onChange}
        placeholder="Search vault"
        clearAriaLabel="Clear search"
        shortcutHint="Ctrl+/"
      />
    );
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(onChange).toHaveBeenCalledWith("");
  });

  it("renders icon and visual helper components cleanly", () => {
    const startRef = createRef<HTMLDivElement>();
    const endRef = createRef<HTMLDivElement>();
    const { container } = render(
      <div>
        <LabelIcon styleOverride={{ color: "emerald", iconStyle: "filled" }} />
        {getCategoryIcon("login")}
        {getCategoryIcon("card")}
        {getCategoryIcon("note")}
        {getCategoryIcon("identity")}
        {getCategoryIcon("wifi")}
        {getCategoryIcon("ssh_key")}
        {getCategoryIcon("bank")}
        {getCategoryIcon("unknown")}
        <GoogleDriveIcon size={16} />
        <OneDriveIcon size={16} />
        <RubberBandGlowBars axis="y" startRef={startRef} endRef={endRef} />
        <SpotlightBorder radius={12} glowSize={200} />
      </div>
    );

    expect(container.querySelectorAll("svg").length).toBeGreaterThanOrEqual(11);
  });
});
