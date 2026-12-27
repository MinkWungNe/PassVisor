import { describe, it, expect, vi, afterEach } from "vitest";
import { render, fireEvent, cleanup, screen } from "@testing-library/react";
import { Modal } from "../../../components/common/Modal";

describe("Modal LIFO Escape stack", () => {
  afterEach(() => {
    cleanup();
  });

  it("closes only the topmost modal per Escape press in LIFO order", () => {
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

  it("closes when clicking backdrop but not when clicking inside dialog", () => {
    const onClose = vi.fn();
    render(
      <Modal isOpen={true} onClose={onClose} title="Confirm">
        <p>Body text</p>
      </Modal>
    );

    fireEvent.click(screen.getByText("Body text"));
    expect(onClose).not.toHaveBeenCalled();

    const dialog = screen.getByRole("dialog");
    expect(dialog.className).toContain("rounded-3xl");
    expect(dialog.className).not.toContain("rounded-t-3xl");
    fireEvent.click(dialog.parentElement!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
