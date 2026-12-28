import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSecureClipboard } from "../../hooks/useSecureClipboard";

describe("useSecureClipboard", () => {
  let clipboardContent = "";
  let readTextMock: ReturnType<typeof vi.fn>;
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    clipboardContent = "";
    writeTextMock = vi.fn(async (text: string) => {
      clipboardContent = text;
    });
    readTextMock = vi.fn(async () => clipboardContent);

    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: writeTextMock,
        readText: readTextMock,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("auto-clears matching sensitive clipboard content after 30s", async () => {
    const { result } = renderHook(() => useSecureClipboard());

    await act(async () => {
      await result.current.copyToClipboard("SecretPass!23", "password", true);
    });
    expect(clipboardContent).toBe("SecretPass!23");

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });

    expect(clipboardContent).toBe("");
  });

  it("preserves clipboard if user copied something else before 30s", async () => {
    const { result } = renderHook(() => useSecureClipboard());

    await act(async () => {
      await result.current.copyToClipboard("SecretPass!23", "password", true);
    });
    clipboardContent = "SomethingElseFromBrowser";

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });

    expect(clipboardContent).toBe("SomethingElseFromBrowser");
  });

  it("retains pending target when readText fails while unfocused and clears on window focus", async () => {
    const { result } = renderHook(() => useSecureClipboard());

    await act(async () => {
      await result.current.copyToClipboard("SecretPass!23", "password", true);
    });

    // Simulate unfocused window rejecting clipboard read at 30s
    readTextMock.mockRejectedValueOnce(new Error("Document is not focused"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(clipboardContent).toBe("SecretPass!23");

    // Simulate user returning focus to the app after 30s elapsed
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(clipboardContent).toBe("");
  });

  it("uses AndroidClipboard bridge with sensitive flag when available", async () => {
    const androidWrite = vi.fn(() => true);
    const androidClear = vi.fn(() => true);
    window.AndroidClipboard = {
      writeText: androidWrite,
      clearIfMatches: androidClear,
    };

    try {
      const { result } = renderHook(() => useSecureClipboard());

      await act(async () => {
        await result.current.copyToClipboard("SecretPass!23", "password", true);
      });
      expect(androidWrite).toHaveBeenCalledWith("SecretPass!23", true);
      expect(writeTextMock).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(30000);
      });
      expect(androidClear).toHaveBeenCalledWith("SecretPass!23");
    } finally {
      delete window.AndroidClipboard;
    }
  });

  it("purges in-memory sensitive target on forced lock cleanup even when unfocused", async () => {
    const { result } = renderHook(() => useSecureClipboard());

    await act(async () => {
      await result.current.copyToClipboard("VaultSecret!99", "password", true);
    });

    // Simulate unfocused WebView rejecting clipboard read during auto-lock / tray-lock
    readTextMock.mockRejectedValueOnce(new Error("Document is not focused"));
    await act(async () => {
      await result.current.clearSensitiveClipboard(true);
    });

    readTextMock.mockClear();
    writeTextMock.mockClear();

    // Advancing timer and focusing window must not retain or replay the locked secret
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
      window.dispatchEvent(new Event("focus"));
      await Promise.resolve();
    });

    expect(readTextMock).not.toHaveBeenCalled();
    expect(writeTextMock).not.toHaveBeenCalled();
  });

  it("does not cancel newer secret auto-clear when an older readText resolves late", async () => {
    let resolveFirstRead!: (v: string) => void;
    readTextMock.mockImplementationOnce(
      () => new Promise<string>((resolve) => { resolveFirstRead = resolve; })
    );

    const { result } = renderHook(() => useSecureClipboard());

    await act(async () => {
      await result.current.copyToClipboard("OldSecret!1", "password", true);
    });

    // Trigger 30s auto-clear for OldSecret!1; readText hangs in-flight
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });

    // User copies a newer secret while the old readText is still pending
    await act(async () => {
      await result.current.copyToClipboard("NewSecret!2", "password", true);
    });
    expect(clipboardContent).toBe("NewSecret!2");

    // Old readText resolves late — must NOT wipe NewSecret!2 or cancel its 30s timer
    await act(async () => {
      resolveFirstRead("OldSecret!1");
      await Promise.resolve();
    });
    expect(clipboardContent).toBe("NewSecret!2");

    // NewSecret!2 must still auto-clear after its own 30s timeout
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(clipboardContent).toBe("");
  });
});
