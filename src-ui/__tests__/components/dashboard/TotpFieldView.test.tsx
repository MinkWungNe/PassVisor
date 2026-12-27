import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { TotpFieldView } from "../../../components/dashboard/TotpFieldView";
import * as tauriApi from "../../../services/tauriApi";

vi.mock("../../../services/tauriApi", () => ({
  generateTotpCode: vi.fn(),
}));

describe("TotpFieldView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders grouped 6-digit TOTP code and copies raw code as sensitive", async () => {
    vi.mocked(tauriApi.generateTotpCode).mockResolvedValue({
      code: "482915",
      digits: 6,
      period: 30,
      remaining_seconds: 18,
      algorithm: "SHA1",
      issuer: "GitHub",
      account: "alice",
    });

    const onCopy = vi.fn();
    render(
      <TotpFieldView
        field={{ id: "f-totp", label: "2FA Code", field_type: "totp", value: "JBSWY3DPEHPK3PXP" }}
        isCopied={false}
        onCopy={onCopy}
      />
    );

    await waitFor(() => {
      expect(screen.getByText("482 915")).toBeTruthy();
      expect(screen.getByText("18")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Copy 2FA Code/i }));
    expect(onCopy).toHaveBeenCalledWith("482915", "f-totp", true);
  });

  it("displays clean alert when TOTP seed or URI is invalid", async () => {
    vi.mocked(tauriApi.generateTotpCode).mockRejectedValue(new Error("Invalid Base32"));

    render(
      <TotpFieldView
        field={{ id: "f-bad", label: "2FA Code", field_type: "totp", value: "INVALID!1" }}
        isCopied={false}
        onCopy={vi.fn()}
      />
    );

    await waitFor(() => {
      expect(screen.getByRole("alert").textContent).toMatch(/Invalid TOTP/i);
    });
  });
});
