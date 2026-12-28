import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { CreateCategoryModal } from "../../../components/dashboard/CreateCategoryModal";

describe("CreateCategoryModal", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows validation error on invalid or reserved category name without submitting", () => {
    const onCreateCategory = vi.fn();
    render(
      <CreateCategoryModal
        isOpen={true}
        onClose={vi.fn()}
        existingNames={["Work"]}
        onCreateCategory={onCreateCategory}
        onCreated={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText("e.g. Banking, DevOps_Prod, Wi-Fi+Home");
    fireEvent.change(input, { target: { value: "Bad<Tag>" } });
    fireEvent.submit(input.closest("form")!);

    expect(screen.getByText(/Only letters, numbers, spaces/i)).toBeTruthy();
    expect(onCreateCategory).not.toHaveBeenCalled();
  });

  it("displays sanitized localized error on rejection without leaking raw backend message and resets on reopen", async () => {
    const onCreateCategory = vi.fn().mockRejectedValue({ code: "INVALID_INPUT", message: "Duplicate category on server" });
    const onClose = vi.fn();

    const { rerender } = render(
      <CreateCategoryModal
        isOpen={true}
        onClose={onClose}
        existingNames={[]}
        onCreateCategory={onCreateCategory}
        onCreated={vi.fn()}
      />
    );

    const input = screen.getByPlaceholderText("e.g. Banking, DevOps_Prod, Wi-Fi+Home") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "Finance" } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(screen.queryByText("Duplicate category on server")).toBeNull();
      expect(screen.getByRole("alert")).toBeTruthy();
    });
    expect(onClose).not.toHaveBeenCalled();

    rerender(
      <CreateCategoryModal
        isOpen={false}
        onClose={onClose}
        existingNames={[]}
        onCreateCategory={onCreateCategory}
        onCreated={vi.fn()}
      />
    );
    rerender(
      <CreateCategoryModal
        isOpen={true}
        onClose={onClose}
        existingNames={[]}
        onCreateCategory={onCreateCategory}
        onCreated={vi.fn()}
      />
    );

    expect((screen.getByPlaceholderText("e.g. Banking, DevOps_Prod, Wi-Fi+Home") as HTMLInputElement).value).toBe("");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("calls onCreateCategory with trimmed name, closes modal, and notifies onCreated", async () => {
    const createdCat = { id: "gaming", name: "Gaming", created_at: 1000 };
    const onCreateCategory = vi.fn().mockResolvedValue(createdCat);
    const onClose = vi.fn();
    const onCreated = vi.fn();

    render(
      <CreateCategoryModal
        isOpen={true}
        onClose={onClose}
        existingNames={[]}
        onCreateCategory={onCreateCategory}
        onCreated={onCreated}
      />
    );

    const input = screen.getByPlaceholderText("e.g. Banking, DevOps_Prod, Wi-Fi+Home");
    fireEvent.change(input, { target: { value: "  Gaming  " } });
    fireEvent.submit(input.closest("form")!);

    await waitFor(() => {
      expect(onCreateCategory).toHaveBeenCalledWith("Gaming");
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onCreated).toHaveBeenCalledWith(createdCat);
  });
});
