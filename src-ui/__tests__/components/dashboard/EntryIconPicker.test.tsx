import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { EntryIconPicker } from "../../../components/dashboard/EntryIconPicker";
import * as tauriApi from "../../../services/tauriApi";
import * as entryIconUtil from "../../../utils/entryIcon";

describe("EntryIconPicker", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("fetches website favicon directly and saves normalized icon", async () => {
    const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    vi.spyOn(tauriApi, "fetchWebsiteFavicon").mockResolvedValue(validPng);
    vi.spyOn(entryIconUtil, "normalizeIconFromDataUrl").mockResolvedValue(validPng);

    const onChange = vi.fn();
    render(
      <EntryIconPicker
        template="login"
        icon={null}
        suggestedUrl="https://github.com"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Change icon" }));
    const urlInput = screen.getByLabelText("Website URL") as HTMLInputElement;
    expect(urlInput.value).toBe("https://github.com");

    fireEvent.click(screen.getByRole("button", { name: "Fetch" }));

    await waitFor(() => {
      expect(tauriApi.fetchWebsiteFavicon).toHaveBeenCalledWith("https://github.com");
      expect(onChange).toHaveBeenCalledWith(validPng);
    });
  });

  it("shows inline error and switches smoothly to Upload tab when direct fetch fails", async () => {
    vi.spyOn(tauriApi, "fetchWebsiteFavicon").mockRejectedValue(new Error("unreachable"));

    const onChange = vi.fn();
    render(
      <EntryIconPicker
        template="login"
        icon={null}
        suggestedUrl="https://blocked.example"
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Change icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Fetch" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toBeTruthy();
      expect(screen.getByText(/Couldn't fetch from this site/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Upload an image/i }));
    expect(screen.getByText(/Choose or drop an image/i)).toBeTruthy();
    expect(screen.getByText(/PNG, JPG, WebP, ICO · Up to 2 MB/i)).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("allows removing an existing custom icon back to default", () => {
    const validPng = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    const onChange = vi.fn();

    render(
      <EntryIconPicker
        template="login"
        icon={validPng}
        onChange={onChange}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Change icon" }));
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));

    expect(onChange).toHaveBeenCalledWith(null);
  });
});
