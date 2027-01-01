import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import {
  DEV_SCREEN_IDS,
  DevScreenSwitcher,
} from "../../../components/dev/DevScreenSwitcher";

describe("DevScreenSwitcher", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("toggles panel, renders grouped screen targets including new views/modals, and switches back to Live", () => {
    const onSelect = vi.fn();
    render(<DevScreenSwitcher activeScreen={null} onSelect={onSelect} />);

    const toggle = screen.getByRole("button", { name: "Toggle Dev Screen Switcher" });
    fireEvent.click(toggle);

    expect(screen.getByRole("region", { name: "Dev Screen Switcher" })).toBeTruthy();
    expect(screen.getByText("Auth")).toBeTruthy();
    expect(screen.getByText("Views")).toBeTruthy();
    expect(screen.getByText("Modals")).toBeTruthy();
    expect(screen.getByText("Errors")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Join Sync" }));
    expect(onSelect).toHaveBeenCalledWith("join-sync");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Recovery" }));
    expect(onSelect).toHaveBeenCalledWith("recovery");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Audit" }));
    expect(onSelect).toHaveBeenCalledWith("audit");

    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Sync" }));
    expect(onSelect).toHaveBeenCalledWith("sync-settings");

    // Re-open and click Live
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole("button", { name: "Live" }));
    expect(onSelect).toHaveBeenCalledWith(null);

    expect(DEV_SCREEN_IDS).toContain("join-sync");
    expect(DEV_SCREEN_IDS).toContain("recovery");
    expect(DEV_SCREEN_IDS).toContain("authenticator");
    expect(DEV_SCREEN_IDS).toContain("audit");
    expect(DEV_SCREEN_IDS).toContain("sync-settings");
    expect(DEV_SCREEN_IDS).toContain("sync-empty");
    expect(DEV_SCREEN_IDS).toContain("sync-replace");
    expect(DEV_SCREEN_IDS).toContain("backup-import");
    expect(DEV_SCREEN_IDS).toContain("change-password");
    expect(DEV_SCREEN_IDS).toContain("delete-vault");
    expect(DEV_SCREEN_IDS).toContain("edit-item");
    expect(DEV_SCREEN_IDS).toContain("update-modal");
    expect(DEV_SCREEN_IDS).toContain("update-portable");
    expect(DEV_SCREEN_IDS).toContain("error-pane");
    expect(DEV_SCREEN_IDS).toContain("error-root");
  });
});
