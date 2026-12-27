import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { RecoveryUnlockModal } from "../../../components/auth/RecoveryUnlockModal";
import { I18nProvider } from "../../../i18n";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  recoverVaultWithKey: vi.fn(),
}));

describe("RecoveryUnlockModal", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("validates empty key, short password, and mismatch before calling IPC", async () => {
    const onClose = vi.fn();
    const onRecovered = vi.fn();

    render(
      <I18nProvider>
        <RecoveryUnlockModal isOpen={true} onClose={onClose} onRecovered={onRecovered} />
      </I18nProvider>
    );

    const submitBtn = screen.getByRole("button", { name: /Reset & Unlock/i });

    // Empty key
    fireEvent.click(submitBtn);
    expect(tauriApi.recoverVaultWithKey).not.toHaveBeenCalled();

    // Short password
    const inputs = document.querySelectorAll("input");
    fireEvent.change(inputs[0], { target: { value: "PV-KEY-1234" } });
    fireEvent.change(inputs[1], { target: { value: "short" } });
    fireEvent.change(inputs[2], { target: { value: "short" } });
    fireEvent.click(submitBtn);
    expect(tauriApi.recoverVaultWithKey).not.toHaveBeenCalled();

    // Mismatch password
    fireEvent.change(inputs[1], { target: { value: "NewStrongPass123!" } });
    fireEvent.change(inputs[2], { target: { value: "DifferentPass123!" } });
    fireEvent.click(submitBtn);
    expect(tauriApi.recoverVaultWithKey).not.toHaveBeenCalled();
  });

  it("calls recoverVaultWithKey, invokes onRecovered and closes on success", async () => {
    vi.mocked(tauriApi.recoverVaultWithKey).mockResolvedValueOnce(undefined);
    const onClose = vi.fn();
    const onRecovered = vi.fn();

    render(
      <I18nProvider>
        <RecoveryUnlockModal isOpen={true} onClose={onClose} onRecovered={onRecovered} />
      </I18nProvider>
    );

    const inputs = document.querySelectorAll("input");
    fireEvent.change(inputs[0], { target: { value: "  PV-KEY-VALID  " } });
    fireEvent.change(inputs[1], { target: { value: "NewStrongPass123!" } });
    fireEvent.change(inputs[2], { target: { value: "NewStrongPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: /Reset & Unlock/i }));

    await waitFor(() => {
      expect(tauriApi.recoverVaultWithKey).toHaveBeenCalledWith("PV-KEY-VALID", "NewStrongPass123!");
      expect(onRecovered).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });
});
