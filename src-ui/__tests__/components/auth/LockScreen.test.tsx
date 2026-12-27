import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { LockScreen } from "../../../components/auth/LockScreen";

describe("LockScreen", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("hides biometric button when biometric unlock is unavailable", () => {
    render(
      <LockScreen
        onUnlock={vi.fn(async () => true)}
        isLoading={false}
        biometricAvailable={false}
        biometricPlatform="windows"
      />
    );

    expect(screen.queryByRole("button", { name: /Windows Hello/i })).toBeNull();
  });

  it("renders platform biometric button and handles cancel without error", async () => {
    const onBiometricUnlock = vi.fn(async () => ({
      ok: false,
      code: "BIOMETRIC_CANCELLED",
      message: "Cancelled",
    }));

    render(
      <LockScreen
        onUnlock={vi.fn(async () => true)}
        isLoading={false}
        onBiometricUnlock={onBiometricUnlock}
        biometricAvailable={true}
        biometricPlatform="windows"
      />
    );

    const bioBtn = screen.getByRole("button", { name: /Unlock with Windows Hello/i });
    fireEvent.click(bioBtn);

    await waitFor(() => {
      expect(onBiometricUnlock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText(/Quick unlock was reset/i)).toBeNull();
    expect(screen.queryByText(/Could not verify/i)).toBeNull();
  });

  it("shows fallback message when biometric credentials were invalidated and still allows password unlock", async () => {
    const onBiometricUnlock = vi.fn(async () => ({
      ok: false,
      code: "BIOMETRIC_INVALIDATED",
      message: "Enrollment changed",
    }));
    const onUnlock = vi.fn(async () => true);

    render(
      <LockScreen
        onUnlock={onUnlock}
        isLoading={false}
        onBiometricUnlock={onBiometricUnlock}
        biometricAvailable={true}
        biometricPlatform="android"
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Fingerprint \/ Face/i }));

    await waitFor(() => {
      expect(screen.getByText(/Quick unlock was reset/i)).toBeTruthy();
    });

    const pwdInput = screen.getByPlaceholderText("••••••••••••") as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: "MyMasterPass!1" } });
    fireEvent.submit(pwdInput.closest("form")!);

    await waitFor(() => {
      expect(onUnlock).toHaveBeenCalledWith("MyMasterPass!1");
    });
    expect(pwdInput.value).toBe("");
  });
});
