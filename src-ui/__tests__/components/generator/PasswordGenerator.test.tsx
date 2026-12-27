import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { PasswordGeneratorContent } from "../../../components/generator/PasswordGeneratorContent";
import { PasswordGeneratorModal } from "../../../components/generator/PasswordGeneratorModal";
import { DesktopGeneratorView } from "../../../components/generator/DesktopGeneratorView";
import { I18nProvider } from "../../../i18n";

describe("Password Generator UI", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("PasswordGeneratorContent switches between Password and Passphrase modes, copies, and applies", () => {
    const onCopy = vi.fn();
    const onApply = vi.fn();
    const onClose = vi.fn();

    render(
      <I18nProvider>
        <PasswordGeneratorContent
          active={true}
          variant="modal"
          onCopy={onCopy}
          onApply={onApply}
          onClose={onClose}
        />
      </I18nProvider>
    );

    // Switch to Passphrase mode
    fireEvent.click(screen.getByText("Passphrase"));
    // Click Copy button
    const copyBtns = screen.getAllByRole("button", { name: /Copy/i });
    fireEvent.click(copyBtns[0]);
    expect(onCopy).toHaveBeenCalledTimes(1);

    // Click Use This Password button
    fireEvent.click(screen.getByRole("button", { name: /Use This Password/i }));
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("PasswordGeneratorModal renders dialog when open", () => {
    render(
      <I18nProvider>
        <PasswordGeneratorModal isOpen={true} onClose={vi.fn()} onCopy={vi.fn()} />
      </I18nProvider>
    );

    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("DesktopGeneratorView renders presets, mode toggle, and triggers onCopy", () => {
    const onCopy = vi.fn();
    render(
      <I18nProvider>
        <DesktopGeneratorView onCopy={onCopy} />
      </I18nProvider>
    );

    // Click length preset 32
    fireEvent.click(screen.getByRole("button", { name: "32" }));
    // Click copy
    const copyBtns = screen.getAllByRole("button", { name: /Copy/i });
    fireEvent.click(copyBtns[0]);
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(onCopy.mock.calls[0][0].length).toBe(32);
  });
});
