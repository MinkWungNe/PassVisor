// ============================================================================
// File: useEntries.ts
// Description: Custom React hook managing vault entries, custom categories,
//              category filtering, instant search, and decrypted details.
// ============================================================================

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  bulkMoveCategory,
  bulkRestoreEntries,
  bulkSoftDeleteEntries,
  bulkUpdateEntryLabels,
  createCategory,
  createEntry,
  deleteCategory,
  duplicateEntry as apiDuplicateEntry,
  renameCategory as apiRenameCategory,
  emptyTrash,
  getEntry,
  isTauri,
  listCategories,
  listEntryHeaders,
  listTrashedEntries,
  purgeEntry,
  restoreEntry,
  searchEntryHeaders,
  softDeleteEntry,
  toggleFavorite,
  updateEntry,
} from "../services/tauriApi";
import {
  BulkLabelUpdateResult,
  CustomCategory,
  EntrySortBy,
  getEntryCategories,
  getEntryTemplate,
  isBuiltinTemplate,
  VaultEntry,
  VaultEntryHeader,
} from "../types";
import { deleteLabelStyle } from "../services/labelStyles";
import { getErrorMessage, logSafeError } from "../utils/error";

export interface EntriesHookState {
  headers: VaultEntryHeader[];
  vaultHeaders: VaultEntryHeader[];
  trashedHeaders: VaultEntryHeader[];
  customCategories: CustomCategory[];
  counts: Record<string, number>;
  selectedEntry: VaultEntry | null;
  selectedId: string | null;
  selectedCategory: string;
  sortBy: EntrySortBy;
  isTrashView: boolean;
  isSelectedEntryTrashed: boolean;
  selectedTrashedDeletedAt: number | null;
  searchQuery: string;
  isLoading: boolean;
  error: string | null;
  setSelectedCategory: (cat: string) => void;
  setSortBy: (sort: EntrySortBy) => void;
  setSearchQuery: (query: string) => void;
  selectEntryById: (id: string | null) => Promise<void>;
  reloadHeaders: () => Promise<void>;
  saveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  duplicateVaultEntry: (id: string) => Promise<VaultEntry | null>;
  bulkMoveEntriesCategory: (ids: string[], category: string) => Promise<number>;
  bulkUpdateEntriesLabels: (
    ids: string[],
    addLabels: string[],
    removeLabels: string[]
  ) => Promise<BulkLabelUpdateResult>;
  bulkRemoveEntries: (ids: string[]) => Promise<number>;
  bulkRestoreTrashedEntries: (ids: string[]) => Promise<number>;
  removeEntry: (id: string) => Promise<boolean>;
  restoreTrashedEntry: (id: string) => Promise<boolean>;
  purgeTrashedEntry: (id: string) => Promise<boolean>;
  emptyAllTrash: () => Promise<number>;
  toggleEntryFavorite: (id: string) => Promise<void>;
  addCategory: (name: string) => Promise<CustomCategory>;
  removeCategory: (id: string) => Promise<boolean>;
  renameCustomCategory: (id: string, name: string) => Promise<boolean>;
  clearCache: () => void;
}

// ----------------------------------------------------------------------------
// 1. sortHeaders
// - Returns a sorted copy of entry headers according to the selected sort mode.
//
// Args:
//   - list: Array of vault entry headers to sort.
//   - sortBy: Sort order mode (defaults to "favorites_first").
//
// Return:
//   - VaultEntryHeader[]: Newly sorted array of entry headers.
// ----------------------------------------------------------------------------
function sortHeaders(list: VaultEntryHeader[], sortBy: EntrySortBy = "favorites_first"): VaultEntryHeader[] {
  return [...list].sort((a, b) => {
    switch (sortBy) {
      case "title_asc":
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });

      case "title_desc":
        return b.title.localeCompare(a.title, undefined, { sensitivity: "base" });

      case "updated_desc":
        return b.updated_at - a.updated_at;

      case "favorites_first":
        if (a.is_favorite !== b.is_favorite) {
          return a.is_favorite ? -1 : 1;
        }
        return a.title.localeCompare(b.title, undefined, { sensitivity: "base" });
    }
  });
}

// ----------------------------------------------------------------------------
// 2. useEntries
// - Manages vault entries, categories, trash, deep search, and CRUD operations.
//
// Args:
//   - isUnlocked: Whether the vault is currently unlocked and readable.
//
// Return:
//   - EntriesHookState: Filtered headers, counts, selection state, and actions.
// ----------------------------------------------------------------------------
export function useEntries(isUnlocked: boolean): EntriesHookState {
  const [allHeaders, setAllHeaders] = useState<VaultEntryHeader[]>([]);
  const [trashedHeaders, setTrashedHeaders] = useState<VaultEntryHeader[]>([]);
  const [searchRevision, setSearchRevision] = useState<number>(0);
  const [searchMatches, setSearchMatches] = useState<VaultEntryHeader[] | null>(null);
  const [customCategories, setCustomCategories] = useState<CustomCategory[]>([]);
  const [selectedEntry, setSelectedEntry] = useState<VaultEntry | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategoryState] = useState<string>("all");
  const [sortBy, setSortBy] = useState<EntrySortBy>("favorites_first");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const headersRequestIdRef = useRef(0);
  const searchRequestIdRef = useRef(0);
  const detailRequestIdRef = useRef(0);

  // --------------------------------------------------------------------------
  // Handler: clearCache
  // - Resets all in-memory entry state and invalidates in-flight requests.
  // --------------------------------------------------------------------------
  const clearCache = useCallback(() => {
    headersRequestIdRef.current += 1;
    searchRequestIdRef.current += 1;
    detailRequestIdRef.current += 1;
    setAllHeaders([]);
    setTrashedHeaders([]);
    setSearchMatches(null);
    setCustomCategories([]);
    setSelectedEntry(null);
    setSelectedId(null);
    setSearchQuery("");
    setIsLoading(false);
    setError(null);
  }, []);

  // --------------------------------------------------------------------------
  // Handler: reloadHeaders
  // - Fetches entry headers, custom categories, and trash list from backend.
  // --------------------------------------------------------------------------
  const reloadHeaders = useCallback(async () => {
    if (!isUnlocked) {
      clearCache();
      return;
    }

    const requestId = ++headersRequestIdRef.current;
    setIsLoading(true);
    try {
      const [list, cats, trashed] = await Promise.all([
        listEntryHeaders(),
        listCategories(),
        listTrashedEntries(),
      ]);
      if (requestId !== headersRequestIdRef.current) return;
      setAllHeaders(list);
      setCustomCategories(cats);
      setTrashedHeaders(trashed);
      setSearchRevision((r) => r + 1);
      setError(null);
    } catch (err: unknown) {
      if (requestId !== headersRequestIdRef.current) return;
      logSafeError("Failed to load entry headers:", err);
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

  // --------------------------------------------------------------------------
  // Handler: setSelectedCategory
  // - Switches active category filter and clears mismatched trash selection.
  // --------------------------------------------------------------------------
  const setSelectedCategory = useCallback(
    (nextCategory: string) => {
      const wasTrash = selectedCategory === "trash";
      const willBeTrash = nextCategory === "trash";
      if (wasTrash !== willBeTrash && selectedId) {
        const belongsToTarget = willBeTrash
          ? trashedHeaders.some((item) => item.id === selectedId)
          : allHeaders.some((item) => item.id === selectedId);
        if (!belongsToTarget) {
          detailRequestIdRef.current += 1;
          setSelectedId(null);
          setSelectedEntry(null);
        }
      }
      setSelectedCategoryState(nextCategory);
    },
    [selectedCategory, selectedId, trashedHeaders, allHeaders]
  );

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (!isUnlocked || !trimmed || selectedCategory === "trash") {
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
            logSafeError("Failed to deep search entries:", err);
            setError(getErrorMessage(err));
          }
        });
    }, 150);

    return () => {
      window.clearTimeout(timer);
      searchRequestIdRef.current += 1;
    };
  }, [isUnlocked, searchQuery, searchRevision, selectedCategory]);

  // Reload vault immediately when external sources (e.g. Browser Extension) create an entry
  useEffect(() => {
    if (!isUnlocked || !isTauri()) return;
    let active = true;
    let unlisten: (() => void) | undefined;
    import("@tauri-apps/api/event")
      .then(({ listen }) => listen("vault-changed", () => void reloadHeaders()))
      .then((fn) => {
        if (active) {
          unlisten = fn;
        } else {
          fn();
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      unlisten?.();
    };
  }, [isUnlocked, reloadHeaders]);

  const isTrashView = selectedCategory === "trash";

  const selectedTrashedHeader = useMemo(
    () => (selectedId ? trashedHeaders.find((item) => item.id === selectedId) ?? null : null),
    [selectedId, trashedHeaders]
  );
  const isSelectedEntryTrashed = Boolean(selectedTrashedHeader);
  const selectedTrashedDeletedAt = selectedTrashedHeader?.deleted_at ?? null;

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
      identity: 0,
      wifi: 0,
      ssh_key: 0,
      bank: 0,
      trash: trashedHeaders.length,
    };
    const canonicalLabelByLower = new Map<string, string>();
    for (const cat of customCategories) {
      next[cat.name] = 0;
      canonicalLabelByLower.set(cat.name.toLowerCase(), cat.name);
    }
    for (const item of vaultHeaders) {
      if (item.is_favorite) next.favorites += 1;
      const tpl = getEntryTemplate(item);
      if (tpl in next) {
        next[tpl] = (next[tpl] ?? 0) + 1;
      }
      for (const lbl of getEntryCategories(item)) {
        if (!isBuiltinTemplate(lbl)) {
          const canonical = canonicalLabelByLower.get(lbl.toLowerCase()) ?? lbl;
          next[canonical] = (next[canonical] ?? 0) + 1;
        }
      }
    }
    return next;
  }, [vaultHeaders, trashedHeaders.length, customCategories]);

  const headers = useMemo<VaultEntryHeader[]>(() => {
    const queryLower = searchQuery.trim().toLowerCase();
    if (selectedCategory === "trash") {
      if (!queryLower) return trashedHeaders;
      return trashedHeaders.filter((item) => item.title.toLowerCase().includes(queryLower));
    }

    const metaById = new Map<
      string,
      { categories: string[]; template: string | null | undefined; icon: string | null | undefined }
    >();
    for (const h of vaultHeaders) {
      metaById.set(h.id, { categories: getEntryCategories(h), template: h.template, icon: h.icon });
    }

    const source = queryLower
      ? (searchMatches ?? vaultHeaders.filter((item) => item.title.toLowerCase().includes(queryLower)))
          .filter((item) => item.category.toLowerCase() !== "totp")
          .map((item) => {
            const cached = metaById.get(item.id);
            return {
              ...item,
              categories:
                item.categories && item.categories.length > 0
                  ? item.categories
                  : cached?.categories ?? getEntryCategories(item),
              template: item.template ?? cached?.template ?? null,
              icon: item.icon ?? cached?.icon ?? null,
            };
          })
      : vaultHeaders;

    const isSystemCat = isBuiltinTemplate(selectedCategory);
    const selectedLower = selectedCategory.toLowerCase();
    const filtered = source.filter((item) => {
      if (selectedCategory === "favorites" && !item.is_favorite) return false;
      if (selectedCategory !== "all" && selectedCategory !== "favorites") {
        if (isSystemCat) {
          if (getEntryTemplate(item) !== selectedLower) return false;
        } else if (!getEntryCategories(item).some((c) => c.toLowerCase() === selectedLower)) {
          return false;
        }
      }
      return true;
    });

    return sortHeaders(filtered, sortBy);
  }, [vaultHeaders, trashedHeaders, searchMatches, selectedCategory, sortBy, searchQuery]);

  // --------------------------------------------------------------------------
  // Handler: selectEntryById
  // - Selects an entry and decrypts its full payload from the backend.
  // --------------------------------------------------------------------------
  const selectEntryById = useCallback(async (id: string | null) => {
    const requestId = ++detailRequestIdRef.current;
    setSelectedId(id);

    if (!id) {
      setSelectedEntry(null);
      return;
    }

    try {
      const entry = await getEntry(id);
      if (requestId !== detailRequestIdRef.current) return;
      setSelectedEntry(entry);
    } catch (err: unknown) {
      if (requestId !== detailRequestIdRef.current) return;
      logSafeError("Failed to decrypt entry:", err);
      setSelectedEntry(null);
      setError(getErrorMessage(err));
    }
  }, []);

  // --------------------------------------------------------------------------
  // Handler: saveEntry
  // - Creates or updates an entry, then reloads headers and reselects it.
  // --------------------------------------------------------------------------
  const saveEntry = useCallback(
    async (entry: VaultEntry, isNew: boolean): Promise<boolean> => {
      try {
        if (isNew) {
          await createEntry(entry);
        } else {
          await updateEntry(entry);
        }
        await reloadHeaders();
        if (entry.category !== "totp") {
          await selectEntryById(entry.id);
        }
        return true;
      } catch (err: unknown) {
        logSafeError("Failed to save entry:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [reloadHeaders, selectEntryById]
  );

  // --------------------------------------------------------------------------
  // Handler: duplicateVaultEntry
  // - Duplicates an existing entry on the backend and selects the copy.
  // --------------------------------------------------------------------------
  const duplicateVaultEntry = useCallback(
    async (id: string): Promise<VaultEntry | null> => {
      try {
        const created = await apiDuplicateEntry(id);
        await reloadHeaders();
        await selectEntryById(created.id);
        return created;
      } catch (err: unknown) {
        logSafeError("Failed to duplicate entry:", err);
        setError(getErrorMessage(err));
        return null;
      }
    },
    [reloadHeaders, selectEntryById]
  );

  // --------------------------------------------------------------------------
  // Handler: bulkMoveEntriesCategory
  // - Moves multiple entries into a target category and refreshes state.
  // --------------------------------------------------------------------------
  const bulkMoveEntriesCategory = useCallback(
    async (ids: string[], category: string): Promise<number> => {
      try {
        const moved = await bulkMoveCategory(ids, category);
        if (moved > 0) {
          if (selectedId && ids.includes(selectedId)) {
            await selectEntryById(selectedId);
          }
          await reloadHeaders();
        }
        return moved;
      } catch (err: unknown) {
        logSafeError("Failed to bulk move entries:", err);
        setError(getErrorMessage(err));
        return 0;
      }
    },
    [selectedId, selectEntryById, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: bulkUpdateEntriesLabels
  // - Adds and/or removes custom labels on multiple entries atomically.
  // --------------------------------------------------------------------------
  const bulkUpdateEntriesLabels = useCallback(
    async (
      ids: string[],
      addLabels: string[],
      removeLabels: string[]
    ): Promise<BulkLabelUpdateResult> => {
      try {
        const result = await bulkUpdateEntryLabels(ids, addLabels, removeLabels);
        if (result.updated > 0) {
          if (selectedId && ids.includes(selectedId)) {
            await selectEntryById(selectedId);
          }
          await reloadHeaders();
        }
        return result;
      } catch (err: unknown) {
        logSafeError("Failed to bulk update entry labels:", err);
        setError(getErrorMessage(err));
        return { updated: 0, skipped_limit: 0 };
      }
    },
    [selectedId, selectEntryById, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: bulkRemoveEntries
  // - Soft-deletes multiple entries into trash and clears affected selection.
  // --------------------------------------------------------------------------
  const bulkRemoveEntries = useCallback(
    async (ids: string[]): Promise<number> => {
      try {
        const deleted = await bulkSoftDeleteEntries(ids);
        if (deleted > 0) {
          if (selectedId && ids.includes(selectedId)) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
          }
          await reloadHeaders();
        }
        return deleted;
      } catch (err: unknown) {
        logSafeError("Failed to bulk delete entries:", err);
        setError(getErrorMessage(err));
        return 0;
      }
    },
    [selectedId, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: bulkRestoreTrashedEntries
  // - Restores multiple trashed entries back to the active vault.
  // --------------------------------------------------------------------------
  const bulkRestoreTrashedEntries = useCallback(
    async (ids: string[]): Promise<number> => {
      try {
        const restored = await bulkRestoreEntries(ids);
        if (restored > 0) {
          if (selectedId && ids.includes(selectedId)) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
          }
          await reloadHeaders();
        }
        return restored;
      } catch (err: unknown) {
        logSafeError("Failed to bulk restore entries:", err);
        setError(getErrorMessage(err));
        return 0;
      }
    },
    [selectedId, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: removeEntry
  // - Soft-deletes a single entry into trash and reloads vault headers.
  // --------------------------------------------------------------------------
  const removeEntry = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const deleted = await softDeleteEntry(id);
        if (deleted) {
          if (selectedId === id) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
          }
          await reloadHeaders();
        }
        return deleted;
      } catch (err: unknown) {
        logSafeError("Failed to move entry to trash:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [selectedId, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: restoreTrashedEntry
  // - Restores a single trashed entry back to the active vault.
  // --------------------------------------------------------------------------
  const restoreTrashedEntry = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const restored = await restoreEntry(id);
        if (restored) {
          if (selectedId === id) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
          }
          await reloadHeaders();
        }
        return restored;
      } catch (err: unknown) {
        logSafeError("Failed to restore entry:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [selectedId, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: purgeTrashedEntry
  // - Permanently deletes a single trashed entry from the database.
  // --------------------------------------------------------------------------
  const purgeTrashedEntry = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const purged = await purgeEntry(id);
        if (purged) {
          if (selectedId === id) {
            detailRequestIdRef.current += 1;
            setSelectedId(null);
            setSelectedEntry(null);
          }
          await reloadHeaders();
        }
        return purged;
      } catch (err: unknown) {
        logSafeError("Failed to permanently delete entry:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [selectedId, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: emptyAllTrash
  // - Permanently purges all trashed entries and clears trash selection.
  // --------------------------------------------------------------------------
  const emptyAllTrash = useCallback(async (): Promise<number> => {
    try {
      const count = await emptyTrash();
      if (isSelectedEntryTrashed) {
        detailRequestIdRef.current += 1;
        setSelectedId(null);
        setSelectedEntry(null);
      }
      await reloadHeaders();
      return count;
    } catch (err: unknown) {
      logSafeError("Failed to empty trash:", err);
      setError(getErrorMessage(err));
      return 0;
    }
  }, [isSelectedEntryTrashed, reloadHeaders]);

  // --------------------------------------------------------------------------
  // Handler: toggleEntryFavorite
  // - Toggles an entry's favorite flag and updates local header caches.
  // --------------------------------------------------------------------------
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
      logSafeError("Failed to toggle favorite:", err);
      setError(getErrorMessage(err));
    }
  }, []);

  // --------------------------------------------------------------------------
  // Handler: addCategory
  // - Creates a new custom category and reloads vault metadata.
  // --------------------------------------------------------------------------
  const addCategory = useCallback(
    async (name: string): Promise<CustomCategory> => {
      const created = await createCategory(name);
      await reloadHeaders();
      return created;
    },
    [reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: removeCategory
  // - Deletes a custom category, cleans up its label style, and reloads state.
  // --------------------------------------------------------------------------
  const removeCategory = useCallback(
    async (id: string): Promise<boolean> => {
      try {
        const target = customCategories.find((c) => c.id === id);
        const deleted = await deleteCategory(id);
        if (deleted) {
          if (target) deleteLabelStyle(target.name);
          if (target && selectedCategory === target.name) {
            setSelectedCategory("all");
          }
          if (target) {
            const targetLower = target.name.toLowerCase();
            setSelectedEntry((prev) => {
              if (!prev) return prev;
              const nextCat = prev.category.toLowerCase() === targetLower ? "note" : prev.category;
              const nextCats = (prev.categories ?? []).filter(
                (c) => c.toLowerCase() !== targetLower
              );
              return {
                ...prev,
                category: nextCat,
                categories: nextCats.length > 0 ? nextCats : [nextCat],
              };
            });
          }
          await reloadHeaders();
        }
        return deleted;
      } catch (err: unknown) {
        logSafeError("Failed to delete category:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [customCategories, selectedCategory, selectedEntry?.category, reloadHeaders]
  );

  // --------------------------------------------------------------------------
  // Handler: renameCustomCategory
  // - Renames a custom category and updates active filter and selected entry.
  // --------------------------------------------------------------------------
  const renameCustomCategory = useCallback(
    async (id: string, name: string): Promise<boolean> => {
      try {
        const target = customCategories.find((c) => c.id === id);
        const updated = await apiRenameCategory(id, name);
        if (target && selectedCategory === target.name) {
          setSelectedCategory(updated.name);
        }
        if (target) {
          const targetLower = target.name.toLowerCase();
          setSelectedEntry((prev) => {
            if (!prev) return prev;
            const nextCat =
              prev.category.toLowerCase() === targetLower ? updated.name : prev.category;
            const nextCats = prev.categories
              ? prev.categories.map((c) => (c.toLowerCase() === targetLower ? updated.name : c))
              : prev.categories;
            return { ...prev, category: nextCat, categories: nextCats };
          });
        }
        await reloadHeaders();
        return true;
      } catch (err: unknown) {
        logSafeError("Failed to rename category:", err);
        setError(getErrorMessage(err));
        return false;
      }
    },
    [customCategories, selectedCategory, selectedEntry?.category, reloadHeaders]
  );

  return {
    headers,
    vaultHeaders,
    trashedHeaders,
    customCategories,
    counts,
    selectedEntry,
    selectedId,
    selectedCategory,
    sortBy,
    isTrashView,
    isSelectedEntryTrashed,
    selectedTrashedDeletedAt,
    searchQuery,
    isLoading,
    error,
    setSelectedCategory,
    setSortBy,
    setSearchQuery,
    selectEntryById,
    reloadHeaders,
    saveEntry,
    duplicateVaultEntry,
    bulkMoveEntriesCategory,
    bulkUpdateEntriesLabels,
    bulkRemoveEntries,
    bulkRestoreTrashedEntries,
    removeEntry,
    restoreTrashedEntry,
    purgeTrashedEntry,
    emptyAllTrash,
    toggleEntryFavorite,
    addCategory,
    removeCategory,
    renameCustomCategory,
    clearCache,
  };
}
