import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SetupScreen } from "../../../components/auth/SetupScreen";

vi.mock("../../../services/tauriApi", () => ({
  inspectRemoteSyncVault: vi.fn(),
  joinRemoteSyncVault: vi.fn(),
  startGDriveOAuthForJoin: vi.fn(),
}));

describe("SetupScreen", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders Sync from Another Device prompt and opens JoinSyncModal", () => {
    render(
      <SetupScreen
        onInitialize={vi.fn(async () => true)}
        isLoading={false}
        onJoinSuccess={vi.fn()}
      />
    );

    expect(screen.getByText("Already using PassVisor on another device?")).toBeTruthy();
    const joinBtn = screen.getByRole("button", { name: /Sync from Another Device/i });
    expect(joinBtn).toBeTruthy();

    fireEvent.click(joinBtn);
    expect(screen.getByRole("dialog", { name: "Sync from Another Device" })).toBeTruthy();
  });
});
