import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen } from "@testing-library/react";
import { Modal, hasOpenModal } from "../../../components/common/Modal";

describe("Modal LIFO Escape stack, focus trap, layering, and variants", () => {
  afterEach(() => {
    cleanup();
  });

  it("closes only the topmost modal per Escape press in LIFO order and assigns layered z-index", () => {
    const onCloseOuter = vi.fn();
    const onCloseInner = vi.fn();

    const { rerender } = render(
      <>
        <Modal isOpen={true} onClose={onCloseOuter} title="Outer Form">
          <span>Outer</span>
        </Modal>
        <Modal isOpen={true} onClose={onCloseInner} title="Inner Generator">
          <span>Inner</span>
        </Modal>
      </>
    );

    expect(hasOpenModal()).toBe(true);
    const dialogs = screen.getAllByRole("dialog");
    expect(dialogs).toHaveLength(2);
    const outerZ = Number(dialogs[0].parentElement?.style.zIndex);
    const innerZ = Number(dialogs[1].parentElement?.style.zIndex);
    expect(outerZ).toBeGreaterThanOrEqual(70);
    expect(innerZ).toBeGreaterThan(outerZ);

    // First Escape closes only the topmost (Inner) modal
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCloseInner).toHaveBeenCalledTimes(1);
    expect(onCloseOuter).not.toHaveBeenCalled();

    // After Inner closes, second Escape closes Outer modal
    rerender(
      <>
        <Modal isOpen={true} onClose={onCloseOuter} title="Outer Form">
          <span>Outer</span>
        </Modal>
        <Modal isOpen={false} onClose={onCloseInner} title="Inner Generator">
          <span>Inner</span>
        </Modal>
      </>
    );

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCloseOuter).toHaveBeenCalledTimes(1);
  });

  it("closes on backdrop click for default variant, uses mobile bottom-sheet classes, and binds aria-labelledby to h2", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={onClose} title="Confirm" footer={<button type="button">Save</button>}>
        <p>Body text</p>
      </Modal>
    );

    fireEvent.click(screen.getByText("Body text"));
    expect(onClose).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog");
    const heading = screen.getByRole("heading", { level: 2, name: "Confirm" });
    expect(dialog.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(dialog.className).toContain("rounded-t-3xl");
    expect(dialog.className).toContain("sm:rounded-3xl");

    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("uses alertdialog for danger/security variants, allows backdrop dismiss by default, and blocks dismiss when closeOnBackdrop=false or dismissible=false", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Modal isOpen={true} onClose={onClose} title="Delete Vault" variant="danger" closeOnBackdrop={false}>
        <p>Irreversible action</p>
      </Modal>
    );

    const alertDialog = screen.getByRole("alertdialog");
    fireEvent.click(alertDialog.parentElement!);
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <Modal isOpen={true} onClose={onClose} title="Delete Vault" variant="danger">
        <p>Irreversible action</p>
      </Modal>
    );
    fireEvent.click(screen.getByRole("alertdialog").parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);

    onClose.mockClear();
    rerender(
      <Modal isOpen={true} onClose={onClose} title="Recovery Key" variant="security" dismissible={false}>
        <p>Acknowledge first</p>
      </Modal>
    );

    expect(screen.queryByRole("button", { name: /Close dialog/i })).toBeNull();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("traps Tab focus inside the modal and restores focus to trigger on close", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <>
        <button type="button">Open</button>
        <Modal isOpen={false} onClose={onClose} title="Focus Test">
          <button type="button">First</button>
          <button type="button">Last</button>
        </Modal>
      </>
    );

    const trigger = screen.getByRole("button", { name: "Open" });
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    const focusSpy = vi.spyOn(trigger, "focus");

    rerender(
      <>
        <button type="button">Open</button>
        <Modal isOpen={true} onClose={onClose} title="Focus Test">
          <button type="button">First</button>
          <button type="button">Last</button>
        </Modal>
      </>
    );

    const lastBtn = screen.getByRole("button", { name: "Last" });
    const closeBtn = screen.getByRole("button", { name: /Close dialog/i });
    lastBtn.focus();
    fireEvent.keyDown(window, { key: "Tab" });
    expect(document.activeElement).toBe(closeBtn);

    fireEvent.keyDown(window, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(lastBtn);

    rerender(
      <>
        <button type="button">Open</button>
        <Modal isOpen={false} onClose={onClose} title="Focus Test">
          <button type="button">First</button>
          <button type="button">Last</button>
        </Modal>
      </>
    );

    expect(focusSpy).toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
    expect(hasOpenModal()).toBe(false);
  });

  it("offsets modal below desktop TitleBar and keeps TitleBar interactive (not inert)", () => {
    const { unmount } = render(
      <div>
        <div data-titlebar="true">TitleBar</div>
        <main data-testid="app-body">Vault</main>
        <Modal isOpen={true} onClose={vi.fn()} title="Desktop Dialog">
          <p>Content</p>
        </Modal>
      </div>
    );

    const dialog = screen.getByRole("dialog");
    expect(dialog.parentElement?.className).toContain("top-8");
    const titleBar = document.querySelector('[data-titlebar="true"]')!;
    const main = screen.getByTestId("app-body");
    expect(titleBar.hasAttribute("inert")).toBe(false);
    expect(main.hasAttribute("inert")).toBe(true);

    unmount();
    expect(main.hasAttribute("inert")).toBe(false);
  });
});
