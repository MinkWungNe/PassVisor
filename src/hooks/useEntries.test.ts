import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useEntries } from "./useEntries";
import * as tauriApi from "../services/tauriApi";
import { VaultEntry, VaultEntryHeader } from "../types";

vi.mock("../services/tauriApi", () => ({
  listEntryHeaders: vi.fn(),
  listCategories: vi.fn(),
  searchEntryHeaders: vi.fn(),
  getEntry: vi.fn(),
  createEntry: vi.fn(),
  updateEntry: vi.fn(),
  deleteEntry: vi.fn(),
  toggleFavorite: vi.fn(),
  createCategory: vi.fn(),
  deleteCategory: vi.fn(),
}));

const sampleHeaders: VaultEntryHeader[] = [
  { id: "e1", title: "ProtonMail", category: "login", is_favorite: false, updated_at: 100 },
  { id: "e2", title: "Bank Card", category: "Bank", is_favorite: false, updated_at: 200 },
];

describe("useEntries", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(tauriApi.listEntryHeaders).mockResolvedValue(sampleHeaders);
    vi.mocked(tauriApi.listCategories).mockResolvedValue([
      { id: "bank", name: "Bank", created_at: 1000 },
    ]);
    vi.mocked(tauriApi.searchEntryHeaders).mockResolvedValue([sampleHeaders[0]]);
    vi.mocked(tauriApi.toggleFavorite).mockResolvedValue(true);
    vi.mocked(tauriApi.deleteCategory).mockResolvedValue(true);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it("does not re-trigger searchEntryHeaders when toggling favorite during active search", async () => {
    const { result } = renderHook(() => useEntries(true));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      result.current.setSearchQuery("proton");
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(tauriApi.searchEntryHeaders).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.toggleEntryFavorite("e1");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });

    expect(tauriApi.searchEntryHeaders).toHaveBeenCalledTimes(1);
    expect(result.current.headers[0].is_favorite).toBe(true);
  });

  it("discards stale out-of-order getEntry responses when switching selection rapidly", async () => {
    let resolveA!: (v: VaultEntry) => void;
    let resolveB!: (v: VaultEntry) => void;
    vi.mocked(tauriApi.getEntry)
      .mockImplementationOnce(() => new Promise((r) => { resolveA = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveB = r; }));

    const { result } = renderHook(() => useEntries(true));
    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      void result.current.selectEntryById("e1");
      void result.current.selectEntryById("e2");
    });

    const entryB: VaultEntry = {
      id: "e2",
      title: "Bank Card",
      category: "Bank",
      is_favorite: false,
      fields: [],
      created_at: 100,
      updated_at: 200,
    };
    const entryA: VaultEntry = {
      id: "e1",
      title: "ProtonMail",
      category: "login",
      is_favorite: false,
      fields: [],
      created_at: 100,
      updated_at: 100,
    };

    await act(async () => {
      resolveB(entryB);
      await Promise.resolve();
    });
    expect(result.current.selectedEntry?.id).toBe("e2");

    await act(async () => {
      resolveA(entryA);
      await Promise.resolve();
    });
    expect(result.current.selectedEntry?.id).toBe("e2");
  });

  it("clears cached entries, selection, categories, and search query when vault locks", async () => {
    const entryE2: VaultEntry = {
      id: "e2",
      title: "Bank Card",
      category: "Bank",
      is_favorite: false,
      fields: [],
      created_at: 100,
      updated_at: 200,
    };
    vi.mocked(tauriApi.getEntry).mockResolvedValue(entryE2);

    const { result, rerender } = renderHook(
      ({ unlocked }) => useEntries(unlocked),
      { initialProps: { unlocked: true } }
    );
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.selectEntryById("e2");
    });
    act(() => {
      result.current.setSearchQuery("bank");
    });
    expect(result.current.headers.length).toBeGreaterThan(0);
    expect(result.current.selectedEntry?.id).toBe("e2");

    rerender({ unlocked: false });
    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current.headers).toEqual([]);
    expect(result.current.customCategories).toEqual([]);
    expect(result.current.selectedEntry).toBeNull();
    expect(result.current.selectedId).toBeNull();
    expect(result.current.searchQuery).toBe("");
  });

  it("resets selectedCategory to 'all' and updates selectedEntry category on custom category deletion", async () => {
    const entryE2: VaultEntry = {
      id: "e2",
      title: "Bank Card",
      category: "Bank",
      is_favorite: false,
      fields: [],
      created_at: 100,
      updated_at: 200,
    };
    vi.mocked(tauriApi.getEntry).mockResolvedValue(entryE2);

    const { result } = renderHook(() => useEntries(true));
    await act(async () => {
      await Promise.resolve();
    });

    await act(async () => {
      await result.current.selectEntryById("e2");
    });
    act(() => {
      result.current.setSelectedCategory("Bank");
    });

    await act(async () => {
      await result.current.removeCategory("bank");
    });

    expect(result.current.selectedCategory).toBe("all");
    expect(result.current.selectedEntry?.category).toBe("note");
  });
});
