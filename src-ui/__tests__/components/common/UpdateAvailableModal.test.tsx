import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { UpdateAvailableModal } from "../../../components/common/UpdateAvailableModal";
import * as updater from "../../../services/updater";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => true),
}));

vi.mock("../../../services/updater", async (importOriginal) => {
  const actual = await importOriginal<typeof updater>();
  return {
    ...actual,
    installAppUpdate: vi.fn().mockResolvedValue(undefined),
    listenUpdateProgress: vi.fn().mockResolvedValue(() => {}),
  };
});

const SIGNED_UPDATE: updater.AppUpdateInfo = {
  available: true,
  current_version: "0.8.1",
  latest_version: "0.9.0",
  notes: "- Added automated CI/CD\n- Improved large vault performance",
  published_at: "2026-12-28T00:00:00Z",
  release_url: "https://github.com/PassVisor/PassVisor/releases/tag/v0.9.0",
  can_auto_install: true,
  is_portable: false,
};

describe("UpdateAvailableModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders version diff, release notes, and triggers signed auto-install on Update Now", async () => {
    const onSkip = vi.fn();
    const onClose = vi.fn();

    render(
      <UpdateAvailableModal
        isOpen={true}
        updateInfo={SIGNED_UPDATE}
        onClose={onClose}
        onSkipVersion={onSkip}
      />
    );

    expect(screen.getByText(/v0\.8\.1 → v0\.9\.0/)).toBeTruthy();
    expect(screen.getByText(/Added automated CI\/CD/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Update Now/i }));

    await waitFor(() => {
      expect(updater.installAppUpdate).toHaveBeenCalledTimes(1);
    });
  });

  it("records skipped version and closes when clicking Skip this version", () => {
    const onSkip = vi.fn();
    const onClose = vi.fn();

    render(
      <UpdateAvailableModal
        isOpen={true}
        updateInfo={SIGNED_UPDATE}
        onClose={onClose}
        onSkipVersion={onSkip}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: /Skip this version/i }));
    expect(onSkip).toHaveBeenCalledWith("0.9.0");
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows Portable note and Download Update action when running in True Portable Mode", () => {
    render(
      <UpdateAvailableModal
        isOpen={true}
        updateInfo={{
          ...SIGNED_UPDATE,
          can_auto_install: false,
          is_portable: true,
        }}
        onClose={vi.fn()}
        onSkipVersion={vi.fn()}
      />
    );

    expect(screen.getByText(/True Portable Mode cannot self-overwrite/i)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Download Update/i })).toBeTruthy();
  });

  it("renders Markdown headings, bold lead-ins, inline code, and escapes raw HTML safely", () => {
    const { container } = render(
      <UpdateAvailableModal
        isOpen={true}
        updateInfo={{
          ...SIGNED_UPDATE,
          notes:
            "### What's New\n- **Custom Icons:** Fetch favicons or upload `64x64` images.\n- Safe against <script>alert(1)</script> injection.",
        }}
        onClose={vi.fn()}
        onSkipVersion={vi.fn()}
      />
    );

    expect(screen.getByRole("heading", { level: 4, name: "What's New" })).toBeTruthy();
    const strongEl = screen.getByText("Custom Icons:");
    expect(strongEl.tagName).toBe("STRONG");
    const codeEl = screen.getByText("64x64");
    expect(codeEl.tagName).toBe("CODE");
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy();
    expect(container.querySelector("script")).toBeNull();
  });
});
