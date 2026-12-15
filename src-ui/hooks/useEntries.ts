// ============================================================================
// File: useEntries.ts
// Description: Custom React hook managing vault entries, custom categories,
//              category filtering, instant search, and decrypted details.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createCategory,
  createEntry,
  deleteCategory,
  deleteEntry,
  getEntry,
  listCategories,
  listEntryHeaders,
  searchEntryHeaders,
  toggleFavorite,
  updateEntry,
} from "../services/tauriApi";
import { CustomCategory, VaultEntry, VaultEntryHeader } from "../types";
import { getErrorMessage } from "../utils/error";

export interface EntriesHookState {
  headers: VaultEntryHeader[];
  vaultHeaders: VaultEntryHeader[];
  customCategories: CustomCategory[];
  counts: Record<string, number>;
  selectedEntry: VaultEntry | null;
  selectedId: string | null;
  selectedCategory: string;
  searchQuery: string;
  isLoading: boolean;
  isDetailLoading: boolean;
  error: string | null;
  setSelectedCategory: (cat: string) => void;
  setSearchQuery: (query: string) => void;
  selectEntryById: (id: string | null) => Promise<void>;
  reloadHeaders: () => Promise<void>;
  saveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  removeEntry: (id: string) => Promise<boolean>;
  toggleEntryFavorite: (id: string) => Promise<void>;
  addCategory: (name: string) => Promise<CustomCategory>;
  removeCategory: (id: string) => Promise<boolean>;
  clearCache: () => void;
}

function sortHeaders(list: VaultEntryHeader[]): VaultEntryHeader[] {
  return [...list].sort((a, b) => {
    if (a.is_favorite !== b.is_favorite) {
      return a.is_favorite ? -1 : 1;
    }
    return b.updated_at - a.updated_at;
  });
}

export function useEntries(isUnlocked: boolean): EntriesHookState {
  const [allHeaders, setAllHeaders] = useState<VaultEntryHeader[]>([]);
  const [searchRevision, setSearchRevision] = useState<number>(0);
  const [searchMatches, setSearchMatches] = useState<VaultEntryHeader[] | null>(null);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<VaultEntry | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isDetailLoading, setIsDetailLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const headersRequestIdRef = useRef(0);
  const searchRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);

  const clearCache = useCallback(() => {
    headersRequestIdRef.current += 1;
    searchRequestIdRef.current += 1;
    detailRequestIdRef.current += 1;
    setAllHeaders([]);
    setSearchMatches(null);
    setCustomCategories([]);
    setSelectedEntry(null);
    setSelectedId(null);
    setSearchQuery("");
    setIsLoading(false);
    setIsDetailLoading(false);
    setError(null);
  }, []);

  const reloadHeaders = useCallback(async () => {
    if (!isUnlocked) {
      clearCache();
      return;
    }

    const requestId = ++headersRequestIdRef.current;
    setIsLoading(true);
    try {
      const [list, cats] = await Promise.all([listEntryHeaders(), listCategories()]);
      if (requestId !== headersRequestIdRef.current) return;
      setAllHeaders(list);
      setCustomCategories(cats);
      setSearchRevision((r) => r + 1);
      setError(null);
    } catch (err: unknown) {
      if (requestId !== headersRequestIdRef.current) return;
      console.error("Failed to load entry headers:", err);
      setError(getErrorMessage(err));
    } finally {
      if (requestId === headersRequestIdRef.current) {
        setIsLoading(false);
      }
    }
  }, [isUnlocked, clearCache]);

  useEffect(() => {
    void reloadHeaders();
  }, [reloadHeaders]);

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isUnlocked || !trimmed) {
      searchRequestIdRef.current += 1;
      setSearchMatches(null);
      return;
    }

    const reqId = ++searchRequestIdRef.current;
    const timer = window.setTimeout(() => {
      searchEntryHeaders(trimmed)
        .then((results) => {
          if (reqId === searchRequestIdRef.current) {
            setSearchMatches(results);
          }
        })
        .catch((err: unknown) => {
          if (reqId === searchRequestIdRef.current) {
            console.error("Failed to deep search entries:", err);
            setError(getErrorMessage(err));
          }
        });
    }, 150);

    return () => {
      window.clearTimeout(timer);
      searchRequestIdRef.current += 1;
    };
  }, [isUnlocked, searchQuery, searchRevision]);

  const vaultHeaders = useMemo<VaultEntryHeader[]>(
    () => allHeaders.filter((item) => item.category.toLowerCase() !== "totp"),
    [allHeaders]
  );

  const counts = useMemo<Record<string, number>>(() => {
    const next: Record<string, number> = {
      all: vaultHeaders.length,
      favorites: 0,
      login: 0,
      card: 0,
      note: 0,
    };
    for (const cat of customCategories) {
      next[cat.name] = 0;
    }
    for (const item of vaultHeaders) {
      if (item.is_favorite) next.favorites += 1;
      next[item.category] = (next[item.category] ?? 0) + 1;
    }
    return next;
  }, [vaultHeaders, customCategories]);

  const headers = useMemo<VaultEntryHeader[]>(() => {
    const queryLower = searchQuery.trim().toLowerCase();
    const source = queryLower
      ? (searchMatches ?? vaultHeaders.filter((item) => item.title.toLowerCase().includes(queryLower))).filter(
          (item) => item.category.toLowerCase() !== "totp"
        )
      : vaultHeaders;

    return source.filter((item) => {
      if (selectedCategory === "favorites" && !item.is_favorite) return false;
      if (
        selectedCategory !== "all" &&
        selectedCategory !== "favorites" &&
        item.category !== selectedCategory
      ) {
        return false;
      }
      return true;
    });
  }, [vaultHeaders, searchMatches, selectedCategory, searchQuery]);

  const selectEntryById = useCallback(async (id: string | null) => {
    const requestId = ++detailRequestIdRef.current;
    setSelectedId(id);

    if (!id) {
      setSelectedEntry(null);
      setIsDetailLoading(false);
      return;
    }

    setIsDetailLoading(true);
    try {
      const entry = await getEntry(id);
      if (requestId !== detailRequestIdRef.current) return;
      setSelectedEntry(entry);
    } catch (err: unknown) {
      if (requestId !== detailRequestIdRef.current) return;
      console.error("Failed to decrypt entry:", err);
      setSelectedEntry(null);
      setError(getErrorMessage(err));
    } finally {
      if (requestId === detailRequestIdRef.current) {
        setIsDetailLoading(false);
      }
    }
  }, []);

  const saveEntry = useCallback(
    async (entry: VaultEntry, isNew: boolean): Promise<boolean> => {
      try {
        if (isNew) {
          await createEntry(entry);
        } else {
          await updateEntry(entry);
        }
        await reloadHeaders();
        await selectEntryById(entry.id);
        return true;
      } catch (err: unknown) {
        console.error("Failed to save entry:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [reloadHeaders, selectEntryById]
  );

  const removeEntry = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const deleted = await deleteEntry(id);
        if (deleted) {
          if (selectedId === id) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
            setIsDetailLoading(false);
          }
          await reloadHeaders();
        }
        return deleted;
      } catch (err: unknown) {
        console.error("Failed to delete entry:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [selectedId, reloadHeaders]
  );

  const toggleEntryFavorite = useCallback(async (id: string) => {
    try {
      const newFav = await toggleFavorite(id);
      setAllHeaders((prev) =>
        sortHeaders(
          prev.map((item) =>
            item.id === id ? { ...item, is_favorite: newFav } : item
          )
        )
      );
      setSearchMatches((prev) =>
        prev
          ? sortHeaders(
              prev.map((item) =>
                item.id === id ? { ...item, is_favorite: newFav } : item
              )
            )
          : null
      );
      setSelectedEntry((prev) =>
        prev?.id === id ? { ...prev, is_favorite: newFav } : prev
      );
    } catch (err: unknown) {
      console.error("Failed to toggle favorite:", err);
      setError(getErrorMessage(err));
    }
  }, []);

  const addCategory = useCallback(
    async (name: string): Promise<CustomCategory> => {
      const created = await createCategory(name);
      await reloadHeaders();
      return created;
    },
    [reloadHeaders]
  );

  const removeCategory = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const target = customCategories.find((c) => c.id === id);
        const deleted = await deleteCategory(id);
        if (deleted) {
          if (target && selectedCategory === target.name) {
            setSelectedCategory("all");
          }
          if (target && selectedEntry?.category === target.name) {
            setSelectedEntry((prev) => (prev ? { ...prev, category: "note" } : prev));
          }
          await reloadHeaders();
        }
        return deleted;
      } catch (err: unknown) {
        console.error("Failed to delete category:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [customCategories, selectedCategory, selectedEntry?.category, reloadHeaders]
  );

  return {
    headers,
    vaultHeaders,
    customCategories,
    counts,
    selectedEntry,
    selectedId,
    selectedCategory,
    searchQuery,
    isLoading,
    isDetailLoading,
    error,
    setSelectedCategory,
    setSearchQuery,
    selectEntryById,
    reloadHeaders,
    saveEntry,
    removeEntry,
    toggleEntryFavorite,
    addCategory,
    removeCategory,
    clearCache,
  };
}
