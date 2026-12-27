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
});
