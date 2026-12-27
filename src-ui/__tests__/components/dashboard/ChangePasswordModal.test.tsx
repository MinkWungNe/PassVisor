import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { ChangePasswordModal } from "../../../components/dashboard/ChangePasswordModal";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  changeMasterPassword: vi.fn(),
}));

describe("ChangePasswordModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("validates min length, mismatch, and same-as-current without calling IPC", () => {
    render(
      <ChangePasswordModal isOpen={true} onClose={vi.fn()} onSuccess={vi.fn()} />
    );

    const curInput = screen.getByPlaceholderText("Enter current master password");
    const newInput = screen.getByPlaceholderText("At least 8 characters");
    const confirmInput = screen.getByPlaceholderText("Re-enter new password");
    const form = curInput.closest("form")!;

    fireEvent.change(curInput, { target: { value: "CurrentPass!1" } });
    fireEvent.change(newInput, { target: { value: "short" } });
    fireEvent.change(confirmInput, { target: { value: "short" } });
    fireEvent.submit(form);
    expect(screen.getByText(/at least 8 characters/i)).toBeTruthy();

    fireEvent.change(newInput, { target: { value: "CurrentPass!1" } });
    fireEvent.change(confirmInput, { target: { value: "CurrentPass!1" } });
    fireEvent.submit(form);
    expect(screen.getByText(/must be different from your current password/i)).toBeTruthy();

    fireEvent.change(newInput, { target: { value: "BrandNewPass!9" } });
    fireEvent.change(confirmInput, { target: { value: "DifferentPass!9" } });
    fireEvent.submit(form);
    expect(screen.getByText(/Passwords do not match/i)).toBeTruthy();

    expect(tauriApi.changeMasterPassword).not.toHaveBeenCalled();
  });

  it("maps INVALID_MASTER_PASSWORD error cleanly and clears current password", async () => {
    vi.mocked(tauriApi.changeMasterPassword).mockRejectedValueOnce({
      code: "INVALID_MASTER_PASSWORD",
      message: "Invalid master password",
    });

    const onClose = vi.fn();
    render(
      <ChangePasswordModal isOpen={true} onClose={onClose} onSuccess={vi.fn()} />
    );

    const curInput = screen.getByPlaceholderText("Enter current master password") as HTMLInputElement;
    const newInput = screen.getByPlaceholderText("At least 8 characters");
    const confirmInput = screen.getByPlaceholderText("Re-enter new password");

    fireEvent.change(curInput, { target: { value: "WrongOldPass!1" } });
    fireEvent.change(newInput, { target: { value: "BrandNewPass!9" } });
    fireEvent.change(confirmInput, { target: { value: "BrandNewPass!9" } });
    fireEvent.submit(curInput.closest("form")!);

    await waitFor(() => {
      expect(screen.getByText("Current Master Password is incorrect.")).toBeTruthy();
    });
    expect(curInput.value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls changeMasterPassword, clears secrets, notifies success, and closes on resolve", async () => {
    vi.mocked(tauriApi.changeMasterPassword).mockResolvedValueOnce(undefined);
    const onClose = vi.fn();
    const onSuccess = vi.fn();

    render(
      <ChangePasswordModal isOpen={true} onClose={onClose} onSuccess={onSuccess} />
    );

    const curInput = screen.getByPlaceholderText("Enter current master password") as HTMLInputElement;
    const newInput = screen.getByPlaceholderText("At least 8 characters") as HTMLInputElement;
    const confirmInput = screen.getByPlaceholderText("Re-enter new password") as HTMLInputElement;

    fireEvent.change(curInput, { target: { value: "CurrentPass!1" } });
    fireEvent.change(newInput, { target: { value: "UpdatedPass!2026" } });
    fireEvent.change(confirmInput, { target: { value: "UpdatedPass!2026" } });
    fireEvent.submit(curInput.closest("form")!);

    await waitFor(() => {
      expect(tauriApi.changeMasterPassword).toHaveBeenCalledWith(
        "CurrentPass!1",
        "UpdatedPass!2026"
      );
    });
    expect(curInput.value).toBe("");
    expect(newInput.value).toBe("");
    expect(confirmInput.value).toBe("");
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
