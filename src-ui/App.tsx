// ============================================================================
// File: App.tsx
// Description: Central application coordinator orchestrating lifecycle views
//              (Setup, Lock, DesktopShell, MobileShell), shortcuts, and modals.
// ============================================================================

import { lazy, Suspense, useState, useRef, useEffect, useCallback } from "react";
import { listen } from "@tauri-apps/api/event";
import { CustomCategory, VaultEntry } from "./types";
import { useVault } from "./hooks/useVault";
import { useEntries } from "./hooks/useEntries";
import { useSync } from "./hooks/useSync";
import { useSecureClipboard } from "./hooks/useSecureClipboard";
import { useActivityTracker } from "./hooks/useActivityTracker";
import { useTheme } from "./hooks/useTheme";
import { useResponsiveLayout } from "./hooks/useResponsiveLayout";
import { useSpotlight } from "./hooks/useSpotlight";
import { useMobileShellEffects } from "./hooks/useMobileShellEffects";
import { useFormError } from "./hooks/useFormError";
import { useI18n } from "./i18n";

import { SetupScreen } from "./components/auth/SetupScreen";
import { LockScreen } from "./components/auth/LockScreen";
import { JoinSyncModal } from "./components/auth/JoinSyncModal";
import { RecoveryUnlockModal } from "./components/auth/RecoveryUnlockModal";
import { CreateCategoryModal } from "./components/dashboard/CreateCategoryModal";
import { RenameCategoryModal } from "./components/dashboard/RenameCategoryModal";
import { AddEditTotpModal } from "./components/dashboard/AddEditTotpModal";
const SyncSettingsModal = lazy(() =>
  import("./components/dashboard/SyncSettingsModal").then((m) => ({ default: m.SyncSettingsModal }))
);
const BackupImportModal = lazy(() =>
  import("./components/dashboard/BackupImportModal").then((m) => ({ default: m.BackupImportModal }))
);
const ChangePasswordModal = lazy(() =>
  import("./components/dashboard/ChangePasswordModal").then((m) => ({ default: m.ChangePasswordModal }))
);
const DeleteLocalVaultModal = lazy(() =>
  import("./components/dashboard/DeleteVaultModals").then((m) => ({ default: m.DeleteLocalVaultModal }))
);
const PasswordGeneratorModal = lazy(() =>
  import("./components/generator/PasswordGeneratorModal").then((m) => ({
    default: m.PasswordGeneratorModal,
  }))
);
import { TitleBar } from "./components/common/TitleBar";
import { KeyboardShortcutsModal } from "./components/common/KeyboardShortcutsModal";
import { Toast } from "./components/common/Toast";
import { Modal, hasOpenModal } from "./components/common/Modal";
import { Button } from "./components/common/Button";
import { FormErrorSlot } from "./components/common/FormErrorSlot";
import { Input } from "./components/common/Input";
import { ErrorBoundary } from "./components/common/ErrorBoundary";
import { UpdateAvailableModal } from "./components/common/UpdateAvailableModal";
import {
  type AndroidUpdateStatus,
  type AppUpdateInfo,
  checkAppUpdate,
  completeAndroidPlayUpdate,
  getAutoCheckUpdates,
  getIgnoredUpdateVersion,
  hasAndroidPlayUpdater,
  setIgnoredUpdateVersion,
  triggerAndroidPlayUpdateCheck,
} from "./services/updater";
import { generateUuid } from "./utils/uuid";
import { getErrorCode } from "./utils/error";
import {
  getHardwareKeyStatus,
  getRecoveryKeyStatus,
  isTauri,
  unlockVaultWithHardwareKey,
} from "./services/tauriApi";
import { DesktopShell } from "./components/layout/DesktopShell";
import { MobileShell } from "./components/layout/MobileShell";
import { MobileTab } from "./components/mobile/BottomNav";
import type { MobileSettingsSection } from "./components/dashboard/SettingsView";
import {
  DEV_SCREEN_IDS,
  DevScreenSwitcher,
  DevScreenTarget,
} from "./components/dev/DevScreenSwitcher";

const DEV_SAMPLE_EDIT_ENTRY: VaultEntry = {
  id: "dev-edit-sample",
  title: "GitHub Enterprise",
  category: "login",
  categories: ["login", "Work"],
  template: "login",
  icon: null,
  is_favorite: true,
  fields: [
    { id: "u1", label: "Username / Email", field_type: "text", value: "dev@passvisor.app" },
    { id: "p1", label: "Password", field_type: "concealed", value: "S3cur3-P@ss-2027!" },
    { id: "w1", label: "Website URL", field_type: "url", value: "https://github.com" },
    { id: "d1", label: "", field_type: "divider", value: "" },
    { id: "k1", label: "SSH Recovery Hint", field_type: "text", value: "ed25519-workstation" },
  ],
  notes: "Preview card for testing Icon Picker, Sticky Footer +Add, and bottom quick-add controls.",
  created_at: 1760000000,
  updated_at: 1760000000,
};

const DEV_SAMPLE_UPDATE_NOTES = [
  "### New Features",
  "- **Dictionary Entry List:** Entries now group by `Favorites` and `A–Z` (or recent time buckets) for instant scanning.",
  "- **Custom Card Icons:** Fetch a favicon directly from the website or drop a `64x64` image stored encrypted offline.",
  "- **Tri-State Bulk Labels:** Add or remove custom labels across multiple cards without losing existing tags.",
  "",
  "### Improvements & Fixes",
  "- **EntryForm Quick-Add:** Access `+ Add` from the sticky footer or right below the last field.",
  "- **Zero-Shift Multi-Select:** Smooth slide-under bulk bar and icon-to-checkbox morph with zero layout jump.",
].join("\n");

const DEV_SAMPLE_UPDATE_INFO: AppUpdateInfo = {
  available: true,
  current_version: "0.9.2",
  latest_version: "0.9.3",
  notes: DEV_SAMPLE_UPDATE_NOTES,
  published_at: "2027-01-01T12:00:00Z",
  release_url: "https://github.com/PassVisor/PassVisor/releases/tag/v0.9.3",
  can_auto_install: true,
  is_portable: false,
};

function getInitialDevScreen(): DevScreenTarget | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const param = new URLSearchParams(window.location.search).get("screen");
  return param && (DEV_SCREEN_IDS as readonly string[]).includes(param)
    ? (param as DevScreenTarget)
    : null;
}

const DEV_MALFORMED_ENTRY: VaultEntry = {
  id: "__dev_error_pane__",
  title: "Malformed Card",
  category: "login",
  is_favorite: false,
  fields: null as unknown as VaultEntry["fields"],
  created_at: 0,
  updated_at: 0,
};

function DevCrashPreview(): never {
  throw new Error("Dev preview simulated render crash");
}

// ----------------------------------------------------------------------------
// 1. App
// - Root application component coordinating vault lifecycle screens (Setup,
//   Lock, DesktopShell, MobileShell), sync state, shortcuts, and shared modals.
//
// Return:
//   - JSX.Element: Rendered PassVisor application shell or auth screen.
// ----------------------------------------------------------------------------
export function App() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const { isMobile, isMobilePlatform } = useResponsiveLayout();
  const isMobileChrome = isMobile || isMobilePlatform;
  useSpotlight();
  const [mobileTab, setMobileTab] = useState<MobileTab>("vault");
  const [devScreen, setDevScreen] = useState<DevScreenTarget | null>(
    getInitialDevScreen
  );

  const {
    status,
    biometricStatus,
    isLoading: isVaultLoading,
    error: vaultError,
    initialize,
    unlock,
    unlockWithBiometric,
    lock,
    refreshStatus,
  } = useVault();
  const effectiveStatus =
    import.meta.env.DEV && devScreen !== null
      ? devScreen === "setup" || devScreen === "join-sync"
        ? { is_initialized: false, is_unlocked: false }
        : devScreen === "lock" || devScreen === "recovery"
        ? { is_initialized: true, is_unlocked: false }
        : { is_initialized: true, is_unlocked: true }
      : status;
  const isUnlocked = Boolean(
    effectiveStatus?.is_initialized && effectiveStatus?.is_unlocked
  );

  useActivityTracker(isUnlocked, () => {
    void refreshStatus();
  });
  const { copiedFieldId, copiedMessage, copyToClipboard, clearSensitiveClipboard } =
    useSecureClipboard();
  const searchInputRef = useRef<HTMLInputElement>(null);
  const deleteCancelRef = useRef<HTMLButtonElement>(null);
  const purgeCancelRef = useRef<HTMLButtonElement>(null);
  const emptyTrashCancelRef = useRef<HTMLButtonElement>(null);
  const deleteCategoryCancelRef = useRef<HTMLButtonElement>(null);

  const {
    headers,
    vaultHeaders,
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
    isLoading: isListLoading,
    setSelectedCategory,
    setSortBy,
    setSearchQuery,
    selectEntryById,
    reloadHeaders,
    saveEntry,
    duplicateVaultEntry,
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
  } = useEntries(isUnlocked);

  // --------------------------------------------------------------------------
  // Section: View & Modal Dialog State
  // - Tracks active sub-views, entry/TOTP forms, confirmations, and toasts.
  // --------------------------------------------------------------------------
  const [isAuthenticatorOpen, setIsAuthenticatorOpen] = useState(false);
  const [isSecurityAuditOpen, setIsSecurityAuditOpen] = useState(false);
  const [isGeneratorViewOpen, setIsGeneratorViewOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VaultEntry | null>(null);
  const [newEntryCategory, setNewEntryCategory] = useState<string>("login");
  const [isTotpFormOpen, setIsTotpFormOpen] = useState(false);
  const [editingTotpEntry, setEditingTotpEntry] = useState<VaultEntry | null>(null);
  const [initialTotpSecret, setInitialTotpSecret] = useState<string | undefined>(undefined);
  const [mobileSettingsSection, setMobileSettingsSection] =
    useState<MobileSettingsSection | null>(null);
  const [isFabOpen, setIsFabOpen] = useState(false);
  const [isFabSheetOpen, setIsFabSheetOpen] = useState(false);
  const [isPromotingTotp, setIsPromotingTotp] = useState(false);

  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [targetFieldForGen, setTargetFieldForGen] = useState<string | null>(null);
  const [generatedPasswordPayload, setGeneratedPasswordPayload] = useState<{
    fieldId: string;
    value: string;
  } | null>(null);

  const [deleteCandidate, setDeleteCandidate] = useState<{
    id: string;
    hasTotp: boolean;
    standaloneTitle?: string;
  } | null>(null);
  const [purgeCandidateId, setPurgeCandidateId] = useState<string | null>(null);
  const [isEmptyTrashConfirmOpen, setIsEmptyTrashConfirmOpen] = useState(false);
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [isShortcutsOpen, setIsShortcutsOpen] = useState(false);
  const [availableUpdate, setAvailableUpdate] = useState<AppUpdateInfo | null>(null);
  const [androidUpdateDownloaded, setAndroidUpdateDownloaded] = useState(false);
  const [renameCategoryCandidate, setRenameCategoryCandidate] =
    useState<CustomCategory | null>(null);
  const [deleteCategoryCandidate, setDeleteCategoryCandidate] =
    useState<CustomCategory | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const deletingRef = useRef(false);
  const [recoveryKeyAvailable, setRecoveryKeyAvailable] = useState(false);
  const [hardwareKeyAvailable, setHardwareKeyAvailable] = useState(false);
  const [reauthPassword, setReauthPassword] = useState("");
  const {
    error: reauthError,
    isShaking: isReauthShaking,
    triggerError: triggerReauthError,
    clearError: clearReauthError,
  } = useFormError();
  const [isReauthBusy, setIsReauthBusy] = useState(false);
  const reauthBusyRef = useRef(false);
  const [appNotice, setAppNotice] = useState<{
    message: string;
    type: "info" | "error";
  } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const notify = useCallback((message: string, type: "info" | "error" = "info") => {
    setAppNotice({ message, type });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setAppNotice(null);
      noticeTimerRef.current = null;
    }, 3500);
  }, []);

  // --------------------------------------------------------------------------
  // Section: Lock-Screen Auth Checks & Tray IPC Listeners
  // - Queries recovery/hardware key availability while locked and subscribes
  //   to system tray lock/navigation events on desktop.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!effectiveStatus?.is_initialized || effectiveStatus?.is_unlocked) {
      return;
    }
    let active = true;
    getRecoveryKeyStatus()
      .then((st) => {
        if (active) setRecoveryKeyAvailable(Boolean(st.enabled));
      })
      .catch(() => {
        if (active) setRecoveryKeyAvailable(false);
      });
    getHardwareKeyStatus()
      .then((st) => {
        if (active) setHardwareKeyAvailable(Boolean(st.available && st.enabled));
      })
      .catch(() => {
        if (active) setHardwareKeyAvailable(false);
      });
    return () => {
      active = false;
    };
  }, [effectiveStatus?.is_initialized, effectiveStatus?.is_unlocked]);

  useEffect(() => {
    if (!isTauri()) return;
    let unlistenLocked: (() => void) | null = null;
    let unlistenNavigate: (() => void) | null = null;
    let active = true;

    Promise.resolve()
      .then(async () => {
        if (!active) return;
        unlistenLocked = await listen("vault-locked-from-tray", () => {
          void refreshStatus();
        });
        unlistenNavigate = await listen<string>("tray-navigate", (event) => {
          if (event.payload === "generator") {
            setTargetFieldForGen(null);
            setIsGeneratorOpen(true);
          }
        });
      })
      .catch(() => {});

    return () => {
      active = false;
      if (unlistenLocked) unlistenLocked();
      if (unlistenNavigate) unlistenNavigate();
    };
  }, [refreshStatus]);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // --------------------------------------------------------------------------
  // Section: Automatic Cross-Platform Update Check (Windows & Android Play)
  // - Registers Android Play In-App Updates callback and runs a deferred
  //   startup check when automatic checks are enabled in Settings.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (typeof window === "undefined") return;

    window.__passvisorAndroidUpdateEvent = (status: AndroidUpdateStatus) => {
      if (status === "downloaded") {
        setAndroidUpdateDownloaded(true);
      } else if (status === "up_to_date") {
        notify(t("updater.upToDateToast"), "info");
      } else if (status === "unsupported") {
        notify(t("updater.androidUnsupportedToast"), "info");
      } else if (status === "error") {
        notify(t("updater.errCheckFailed"), "error");
      }
    };

    if (!isTauri() || !getAutoCheckUpdates()) {
      return () => {
        delete window.__passvisorAndroidUpdateEvent;
      };
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      if (hasAndroidPlayUpdater()) {
        triggerAndroidPlayUpdateCheck(false);
        return;
      }
      void checkAppUpdate()
        .then((info) => {
          if (cancelled || !info.available) return;
          const ignored = getIgnoredUpdateVersion();
          if (ignored && ignored === info.latest_version) return;
          setAvailableUpdate(info);
        })
        .catch(() => {
          // Silent on background startup check (offline-first)
        });
    }, 3500);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      delete window.__passvisorAndroidUpdateEvent;
    };
  }, [notify, t]);

  // --------------------------------------------------------------------------
  // Section: Cloud Sync & Synced Mutation Handlers
  // - Connects useSync callbacks and triggers debounced sync after vault writes.
  // --------------------------------------------------------------------------
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const handleRemoteSyncApplied = useCallback(async () => {
    await reloadHeaders();
    if (selectedIdRef.current) {
      await selectEntryById(selectedIdRef.current);
    }
  }, [reloadHeaders, selectEntryById]);

  const {
    syncStatus,
    isSyncing,
    needsRemoteReauth,
    refreshSyncStatus,
    triggerSyncNow,
    scheduleSync,
    completeRemoteReauth,
    dismissRemoteReauth,
  } = useSync({
    isUnlocked,
    onRemoteChangesApplied: handleRemoteSyncApplied,
    onNotify: notify,
    translate: {
      syncedToast: t("sync.syncedToast"),
      conflictPreservedToast: (count) => t("sync.conflictPreservedToast", { count }),
      errVaultMismatch: t("sync.errVaultMismatch"),
      errAuthExpired: t("sync.errAuthExpired"),
      errGeneric: t("sync.errGeneric"),
    },
  });

  const handleSaveEntrySynced = useCallback(
    async (entry: VaultEntry, isNew: boolean) => {
      const ok = await saveEntry(entry, isNew);
      if (ok) scheduleSync();
      return ok;
    },
    [saveEntry, scheduleSync]
  );

  const handleToggleFavoriteSynced = useCallback(
    async (id: string) => {
      await toggleEntryFavorite(id);
      scheduleSync();
    },
    [toggleEntryFavorite, scheduleSync]
  );

  const handleAddCategorySynced = useCallback(
    async (name: string) => {
      const created = await addCategory(name);
      scheduleSync();
      return created;
    },
    [addCategory, scheduleSync]
  );

  const handleVaultChangedSynced = useCallback(async () => {
    await reloadHeaders();
    scheduleSync();
  }, [reloadHeaders, scheduleSync]);

  const handleSubmitRemoteReauth = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!reauthPassword || reauthBusyRef.current || isReauthBusy) return;
    clearReauthError();
    reauthBusyRef.current = true;
    setIsReauthBusy(true);
    const pwd = reauthPassword;
    setReauthPassword("");
    try {
      await completeRemoteReauth(pwd);
      notify(t("sync.reauthSuccessToast"), "info");
    } catch (err: unknown) {
      const code = getErrorCode(err);
      triggerReauthError(
        code === "INVALID_MASTER_PASSWORD"
          ? t("sync.errWrongPassword")
          : t("sync.errGeneric")
      );
    } finally {
      reauthBusyRef.current = false;
      setIsReauthBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Section: Global Desktop Keyboard Shortcuts
  // - Handles Ctrl/Cmd shortcuts for search, lock, new item, generator, and copy.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (isMobile) return;

    const isEditableElement = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || target.isContentEditable;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey;
      if (!isCtrl || !isUnlocked) return;

      const key = e.key.toLowerCase();

      if (key === "/" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setIsShortcutsOpen((prev) => !prev);
        return;
      }

      if (key === "l" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        lock();
        return;
      }

      if (hasOpenModal()) {
        return;
      }

      if ((key === "f" || key === "k") && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setIsSettingsOpen(false);
        setIsAuthenticatorOpen(false);
        setIsSecurityAuditOpen(false);
        setIsGeneratorViewOpen(false);
        setIsShortcutsOpen(false);
        window.requestAnimationFrame(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        });
        return;
      }

      if (isFormOpen || isEditableElement(e.target)) {
        return;
      }

      if (key === "n" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setIsSettingsOpen(false);
        setIsAuthenticatorOpen(false);
        setIsSecurityAuditOpen(false);
        setIsGeneratorViewOpen(false);
        setIsShortcutsOpen(false);
        handleAddNew();
      } else if (key === "g" && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setIsSettingsOpen(false);
        setIsAuthenticatorOpen(false);
        setIsSecurityAuditOpen(false);
        setIsShortcutsOpen(false);
        setIsGeneratorViewOpen(true);
      } else if (e.key === "," && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setIsAuthenticatorOpen(false);
        setIsSecurityAuditOpen(false);
        setIsGeneratorViewOpen(false);
        setIsShortcutsOpen(false);
        setIsSettingsOpen(true);
      } else if (key === "c" && e.shiftKey && !e.altKey && selectedEntry) {
        const pwdField = selectedEntry.fields.find(
          (f) => f.field_type === "concealed" && f.value.length > 0
        );
        if (pwdField) {
          e.preventDefault();
          copyToClipboard(pwdField.value, pwdField.id, true);
        }
      } else if (key === "u" && e.shiftKey && !e.altKey && selectedEntry) {
        const userField = selectedEntry.fields.find(
          (f) => f.field_type === "text" && f.value.trim().length > 0
        );
        if (userField) {
          e.preventDefault();
          copyToClipboard(userField.value, userField.id, false);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMobile, isUnlocked, isFormOpen, selectedEntry, lock, copyToClipboard]);

  // --------------------------------------------------------------------------
  // Section: Vault Lock Cleanup
  // - Resets transient UI dialogs/forms and clears sensitive clipboard on lock.
  // --------------------------------------------------------------------------
  useEffect(() => {
    if (!isUnlocked) {
      setIsAuthenticatorOpen(false);
      setIsSecurityAuditOpen(false);
      setIsGeneratorViewOpen(false);
      setIsShortcutsOpen(false);
      setIsSettingsOpen(false);
      setIsFormOpen(false);
      setEditingEntry(null);
      setNewEntryCategory("login");
      setIsTotpFormOpen(false);
      setEditingTotpEntry(null);
      setInitialTotpSecret(undefined);
      setMobileSettingsSection(null);
      setIsFabOpen(false);
      setIsFabSheetOpen(false);
      setIsPromotingTotp(false);
      setIsGeneratorOpen(false);
      setTargetFieldForGen(null);
      setGeneratedPasswordPayload(null);
      setDeleteCandidate(null);
      setPurgeCandidateId(null);
      setIsEmptyTrashConfirmOpen(false);
      setIsCategoryModalOpen(false);
      setRenameCategoryCandidate(null);
      setDeleteCategoryCandidate(null);
      setReauthPassword("");
      clearReauthError();
      setIsReauthBusy(false);
      setAppNotice(null);
      void clearSensitiveClipboard(true);
    }
  }, [isUnlocked, clearSensitiveClipboard]);

  // --------------------------------------------------------------------------
  // Section: Navigation, Entry Form & TOTP Handlers
  // - Coordinates category/entry selection, TOTP promotion, forms, and generator.
  // --------------------------------------------------------------------------
  const handleSelectCategory = (cat: string) => {
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsGeneratorViewOpen(false);
    setIsSettingsOpen(false);
    setSelectedCategory(cat);
  };

  const handleSelectEntry = (id: string) => {
    if (import.meta.env.DEV && devScreen === "error-pane") {
      applyDevScreen(null);
    }
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsGeneratorViewOpen(false);
    setIsSettingsOpen(false);
    void selectEntryById(id);
  };

  const handleOpenLinkedEntry = async (entryId: string) => {
    await selectEntryById(entryId);
    if (!isMobile) {
      setIsAuthenticatorOpen(false);
      setIsSecurityAuditOpen(false);
      setIsGeneratorViewOpen(false);
      setIsSettingsOpen(false);
      setSelectedCategory("all");
      setSearchQuery("");
    }
  };

  const handlePromoteTotpToCard = (standalone: VaultEntry) => {
    const accountField = standalone.fields.find((f) => f.field_type === "text");
    const totpFields = standalone.fields.filter((f) => f.field_type === "totp");
    const prefilled: VaultEntry = {
      ...standalone,
      category: "login",
      fields: [
        {
          id: generateUuid(),
          label: t("form.tplUsername"),
          field_type: "text",
          value: accountField?.value ?? "",
        },
        {
          id: generateUuid(),
          label: t("form.tplPassword"),
          field_type: "concealed",
          value: "",
        },
        {
          id: generateUuid(),
          label: t("form.tplUrl"),
          field_type: "url",
          value: "",
        },
        ...totpFields,
      ],
    };
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsSettingsOpen(false);
    setSelectedCategory("all");
    setSearchQuery("");
    setMobileTab("vault");
    setIsPromotingTotp(true);
    setEditingEntry(prefilled);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleAddNew = (category = "login") => {
    setIsPromotingTotp(false);
    setEditingEntry(null);
    setNewEntryCategory(category);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleEdit = (entry: VaultEntry) => {
    setIsPromotingTotp(false);
    setEditingEntry(entry);
    setNewEntryCategory(entry.category);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setIsPromotingTotp(false);
    setEditingEntry(null);
    setNewEntryCategory("login");
    setGeneratedPasswordPayload(null);
    setTargetFieldForGen(null);
  };

  const handleOpenAddTotp = (prefillSecret?: string) => {
    setEditingTotpEntry(null);
    setInitialTotpSecret(prefillSecret);
    setIsTotpFormOpen(true);
  };

  const handleOpenEditTotp = (entry: VaultEntry) => {
    setInitialTotpSecret(undefined);
    setEditingTotpEntry(entry);
    setIsTotpFormOpen(true);
  };

  const handleCloseTotpForm = () => {
    setIsTotpFormOpen(false);
    setEditingTotpEntry(null);
    setInitialTotpSecret(undefined);
  };

  const handleMobileTabChange = (tab: MobileTab) => {
    if (tab !== "settings") {
      setMobileSettingsSection(null);
    }
    setMobileTab(tab);
  };

  const handleConsumeGeneratedPassword = useCallback(() => {
    setGeneratedPasswordPayload(null);
  }, []);

  const handleOpenGeneratorForField = (fieldId: string) => {
    setTargetFieldForGen(fieldId);
    setIsGeneratorOpen(true);
  };

  const handleOpenStandaloneGenerator = () => {
    if (!isMobile) {
      setIsAuthenticatorOpen(false);
      setIsSecurityAuditOpen(false);
      setIsSettingsOpen(false);
      setIsGeneratorViewOpen(true);
      return;
    }
    setTargetFieldForGen(null);
    setIsGeneratorOpen(true);
  };

  const handleApplyGeneratedPassword = (pwd: string) => {
    if (targetFieldForGen) {
      setGeneratedPasswordPayload({
        fieldId: targetFieldForGen,
        value: pwd,
      });
      setTargetFieldForGen(null);
      setIsGeneratorOpen(false);
    }
  };

  // --------------------------------------------------------------------------
  // Section: Trash, Bulk Operations & Category Handlers
  // - Executes soft-delete, restore, purge, empty-trash, bulk, and label actions.
  // --------------------------------------------------------------------------
  const confirmDelete = async () => {
    if (!deleteCandidate || deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    const candidateId = deleteCandidate.id;
    try {
      const deleted = await removeEntry(candidateId);
      setDeleteCandidate(null);
      if (deleted) {
        notify(t("trash.movedToast"), "info");
        scheduleSync();
      }
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  const handleRestoreEntry = async (id: string) => {
    const restored = await restoreTrashedEntry(id);
    if (restored) {
      notify(t("trash.restoredToast"), "info");
      scheduleSync();
    }
  };

  const handleDuplicateEntry = async (id: string) => {
    const created = await duplicateVaultEntry(id);
    if (created) {
      notify(t("entry.duplicatedToast"), "info");
      scheduleSync();
    }
  };

  const handleBulkUpdateLabels = async (
    ids: string[],
    addLabels: string[],
    removeLabels: string[]
  ) => {
    const result = await bulkUpdateEntriesLabels(ids, addLabels, removeLabels);
    if (result.skipped_limit > 0) {
      notify(
        t("bulk.labelsLimitToast", { count: result.updated, skipped: result.skipped_limit }),
        "info"
      );
      if (result.updated > 0) scheduleSync();
    } else if (result.updated > 0) {
      notify(t("bulk.labelsUpdatedToast", { count: result.updated }), "info");
      scheduleSync();
    }
    return result;
  };

  const handleBulkSoftDelete = async (ids: string[]) => {
    const deleted = await bulkRemoveEntries(ids);
    if (deleted > 0) {
      notify(t("bulk.deletedToast", { count: deleted }), "info");
      scheduleSync();
    }
    return deleted;
  };

  const handleBulkRestore = async (ids: string[]) => {
    const restored = await bulkRestoreTrashedEntries(ids);
    if (restored > 0) {
      notify(t("bulk.restoredToast", { count: restored }), "info");
      scheduleSync();
    }
    return restored;
  };

  const confirmPurgeEntry = async () => {
    if (!purgeCandidateId || deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    const targetId = purgeCandidateId;
    try {
      const purged = await purgeTrashedEntry(targetId);
      setPurgeCandidateId(null);
      if (purged) {
        notify(t("trash.purgedToast"), "info");
        scheduleSync();
      }
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  const confirmEmptyTrash = async () => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    try {
      const purgedCount = await emptyAllTrash();
      setIsEmptyTrashConfirmOpen(false);
      if (purgedCount > 0) {
        notify(t("trash.emptiedToast"), "info");
        scheduleSync();
      }
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  const confirmDeleteCategory = async () => {
    if (!deleteCategoryCandidate || deletingRef.current) return;
    deletingRef.current = true;
    setIsDeleting(true);
    const targetId = deleteCategoryCandidate.id;
    try {
      const deleted = await removeCategory(targetId);
      setDeleteCategoryCandidate(null);
      if (deleted) {
        scheduleSync();
      }
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  // --------------------------------------------------------------------------
  // Section: Dev Screen Switcher & Mobile Back Navigation
  // - Synchronizes dev preview routes and intercepts Android hardware back presses.
  // --------------------------------------------------------------------------
  const syncDevSubView = useCallback(
    (target: DevScreenTarget | null) => {
      if (!import.meta.env.DEV) return;
      setIsAuthenticatorOpen(false);
      setIsSecurityAuditOpen(false);
      setIsGeneratorViewOpen(false);
      setIsSettingsOpen(false);
      setIsFormOpen(false);
      setIsTotpFormOpen(false);
      setIsGeneratorOpen(false);
      setIsCategoryModalOpen(false);
      setIsShortcutsOpen(false);

      switch (target) {
        case "vault":
          setSelectedCategory("all");
          void selectEntryById(null);
          setMobileTab("vault");
          break;

        case "trash":
          setSelectedCategory("trash");
          void selectEntryById(null);
          setMobileTab("vault");
          break;

        case "authenticator":
          setIsAuthenticatorOpen(true);
          setMobileTab("authenticator");
          break;

        case "audit":
          setIsSecurityAuditOpen(true);
          setMobileTab("vault");
          break;

        case "generator":
          setIsGeneratorViewOpen(true);
          setMobileTab("generator");
          break;

        case "settings":
        case "sync-settings":
        case "sync-empty":
        case "sync-replace":
        case "backup-import":
        case "change-password":
        case "delete-vault":
          setIsSettingsOpen(true);
          setMobileTab("settings");
          break;

        case "new-item":
          setEditingEntry(null);
          setIsFormOpen(true);
          setMobileTab("vault");
          break;

        case "edit-item":
          setEditingEntry(DEV_SAMPLE_EDIT_ENTRY);
          setIsFormOpen(true);
          setMobileTab("vault");
          break;

        case "update-modal":
        case "update-portable":
          setSelectedCategory("all");
          setMobileTab("vault");
          break;

        case "new-totp":
          setEditingTotpEntry(null);
          setInitialTotpSecret(undefined);
          setIsAuthenticatorOpen(true);
          setIsTotpFormOpen(true);
          setMobileTab("authenticator");
          break;

        case "new-category":
          setIsCategoryModalOpen(true);
          setMobileTab("vault");
          break;

        case "generator-modal":
          setTargetFieldForGen(null);
          setIsGeneratorOpen(true);
          setMobileTab("vault");
          break;

        case "shortcuts":
          setIsShortcutsOpen(true);
          setMobileTab("vault");
          break;

        case "error-pane":
          setSelectedCategory("all");
          setMobileTab("vault");
          break;

        default:
          break;
      }
    },
    [selectEntryById, setSelectedCategory]
  );

  const applyDevScreen = useCallback(
    (target: DevScreenTarget | null) => {
      if (!import.meta.env.DEV) return;
      setDevScreen(target);
      syncDevSubView(target);
      if (typeof window !== "undefined") {
        const url = new URL(window.location.href);
        if (target) {
          url.searchParams.set("screen", target);
        } else {
          url.searchParams.delete("screen");
        }
        window.history.replaceState({}, "", url.toString());
      }
    },
    [syncDevSubView]
  );

  useEffect(() => {
    if (import.meta.env.DEV && devScreen) {
      syncDevSubView(devScreen);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useMobileShellEffects(isMobileChrome, () => {
    if (needsRemoteReauth) {
      if (isReauthBusy) return true;
      setReauthPassword("");
      clearReauthError();
      dismissRemoteReauth();
      return true;
    }
    if (isEmptyTrashConfirmOpen) {
      if (isDeleting) return true;
      setIsEmptyTrashConfirmOpen(false);
      return true;
    }
    if (purgeCandidateId) {
      if (isDeleting) return true;
      setPurgeCandidateId(null);
      return true;
    }
    if (deleteCategoryCandidate) {
      if (isDeleting) return true;
      setDeleteCategoryCandidate(null);
      return true;
    }
    if (deleteCandidate) {
      if (isDeleting) return true;
      setDeleteCandidate(null);
      return true;
    }
    if (isFabSheetOpen) {
      setIsFabSheetOpen(false);
      return true;
    }
    if (isFabOpen) {
      setIsFabOpen(false);
      return true;
    }
    if (isCategoryModalOpen) {
      setIsCategoryModalOpen(false);
      return true;
    }
    if (isGeneratorOpen) {
      setIsGeneratorOpen(false);
      setTargetFieldForGen(null);
      return true;
    }
    if (isFormOpen) {
      handleCloseForm();
      return true;
    }
    if (isTotpFormOpen) {
      handleCloseTotpForm();
      return true;
    }
    if (isMobile && selectedEntry) {
      void selectEntryById(null);
      return true;
    }
    if (isMobile && isSecurityAuditOpen) {
      setIsSecurityAuditOpen(false);
      return true;
    }
    if (isMobile && mobileTab === "settings" && mobileSettingsSection !== null) {
      setMobileSettingsSection(null);
      return true;
    }
    if (isMobile && mobileTab !== "vault") {
      handleMobileTabChange("vault");
      return true;
    }
    return false;
  });

  const handleSetupInitialize = async (masterPassword: string) => {
    const ok = await initialize(masterPassword);
    if (ok && import.meta.env.DEV && devScreen !== null) {
      applyDevScreen(null);
    }
    return ok;
  };

  const handleLockUnlock = async (masterPassword: string) => {
    const ok = await unlock(masterPassword);
    if (ok && import.meta.env.DEV && devScreen !== null) {
      applyDevScreen(null);
    }
    return ok;
  };

  const handleLockBiometricUnlock = async (
    prompts?: Parameters<typeof unlockWithBiometric>[0]
  ) => {
    const res = await unlockWithBiometric(prompts);
    if (res.ok && import.meta.env.DEV && devScreen !== null) {
      applyDevScreen(null);
    }
    return res;
  };

  const isShowcasePreview =
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("showcase") === "1";

  const devSwitcher =
    import.meta.env.DEV && !isShowcasePreview ? (
      <DevScreenSwitcher activeScreen={devScreen} onSelect={applyDevScreen} />
    ) : null;

  if (import.meta.env.DEV && devScreen === "error-root") {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobileChrome ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobileChrome && <TitleBar />}
        <ErrorBoundary scope="root" resetKey={devScreen}>
          <DevCrashPreview />
        </ErrorBoundary>
        {devSwitcher}
      </div>
    );
  }

  const effectiveSelectedEntry =
    import.meta.env.DEV && devScreen === "error-pane" ? DEV_MALFORMED_ENTRY : selectedEntry;

  // --------------------------------------------------------------------------
  // Section: Lifecycle Routing (Loading, Error, Setup, Lock)
  // - Renders early auth/error screens before mounting the unlocked vault shell.
  // --------------------------------------------------------------------------
  if ((!import.meta.env.DEV || devScreen === null) && isVaultLoading && !effectiveStatus) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobileChrome ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobileChrome && <TitleBar />}
        <div className="flex-1 flex items-center justify-center text-zinc-500 dark:text-zinc-400 text-xs">
          {t("app.initializing")}
        </div>
        {devSwitcher}
      </div>
    );
  }

  // Early Render: Vault Status Load Error (never misroute to SetupScreen)
  if ((!import.meta.env.DEV || devScreen === null) && !effectiveStatus && vaultError) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 ${isMobileChrome ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobileChrome && <TitleBar />}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-sm border-y border-zinc-200 dark:border-zinc-800 py-3.5 px-2 text-xs text-zinc-800 dark:text-zinc-200">
            <p className="font-semibold mb-1 flex items-center justify-center gap-2">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
              <span>{t("app.storageErrorTitle")}</span>
            </p>
            <p className="text-zinc-500 dark:text-zinc-400 break-words">{vaultError}</p>
          </div>
          <Button variant="primary" size="sm" onClick={() => void refreshStatus()} isLoading={isVaultLoading}>
            {t("app.retry")}
          </Button>
        </div>
        {devSwitcher}
      </div>
    );
  }

  // Lifecycle Router: Uninitialized -> Setup Screen
  if (!effectiveStatus?.is_initialized) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobileChrome ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobileChrome && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <SetupScreen
            onInitialize={handleSetupInitialize}
            isLoading={isVaultLoading}
            onJoinSuccess={refreshStatus}
          />
        </div>
        {import.meta.env.DEV && devScreen === "join-sync" && (
          <JoinSyncModal
            isOpen
            onClose={() => applyDevScreen("setup")}
            onJoinSuccess={async () => {
              applyDevScreen(null);
              await refreshStatus();
            }}
          />
        )}
        {devSwitcher}
      </div>
    );
  }

  // Lifecycle Router: Locked -> Lock Screen
  if (!effectiveStatus?.is_unlocked) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobileChrome ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobileChrome && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <LockScreen
            onUnlock={handleLockUnlock}
            isLoading={isVaultLoading}
            onBiometricUnlock={handleLockBiometricUnlock}
            biometricAvailable={Boolean(biometricStatus?.available && biometricStatus?.enabled)}
            biometricPlatform={biometricStatus?.platform ?? "unsupported"}
            hardwareKeyAvailable={hardwareKeyAvailable}
            onHardwareKeyUnlock={async () => {
              try {
                await unlockVaultWithHardwareKey();
                if (import.meta.env.DEV && devScreen !== null) {
                  applyDevScreen(null);
                }
                await refreshStatus();
                return true;
              } catch {
                return false;
              }
            }}
            recoveryKeyAvailable={recoveryKeyAvailable}
            onRecovered={async () => {
              notify(t("recovery.successToast"), "info");
              await refreshStatus();
            }}
          />
        </div>
        {import.meta.env.DEV && devScreen === "recovery" && (
          <RecoveryUnlockModal
            isOpen
            onClose={() => applyDevScreen("lock")}
            onRecovered={async () => {
              notify(t("recovery.successToast"), "info");
              applyDevScreen(null);
              await refreshStatus();
            }}
          />
        )}
        {devSwitcher}
      </div>
    );
  }

  // --------------------------------------------------------------------------
  // Section: Shared Overlays & Unlocked Shell Render
  // - Mounts modals shared across MobileShell and DesktopShell plus global Toast.
  // --------------------------------------------------------------------------
  const sharedOverlays = (
    <>
      {isGeneratorOpen && (
        <Suspense fallback={null}>
          <PasswordGeneratorModal
            isOpen={isGeneratorOpen}
            onClose={() => {
              setIsGeneratorOpen(false);
              setTargetFieldForGen(null);
            }}
            onApply={targetFieldForGen ? handleApplyGeneratedPassword : undefined}
            onCopy={copyToClipboard}
          />
        </Suspense>
      )}

      <CreateCategoryModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        existingNames={customCategories.map((c) => c.name)}
        onCreateCategory={handleAddCategorySynced}
        onCreated={(created) => handleSelectCategory(created.name)}
      />

      {import.meta.env.DEV && !isMobile && devScreen === "new-totp" && (
        <AddEditTotpModal
          isOpen
          onClose={() => applyDevScreen("authenticator")}
          editingEntry={null}
          vaultHeaders={vaultHeaders}
          onSaveEntry={handleSaveEntrySynced}
          onPromoteToCard={handlePromoteTotpToCard}
          onVaultChanged={handleVaultChangedSynced}
          onNotify={notify}
        />
      )}

      {import.meta.env.DEV &&
        (devScreen === "sync-settings" ||
          devScreen === "sync-empty" ||
          devScreen === "sync-replace") && (
          <Suspense fallback={null}>
            <SyncSettingsModal
              key={devScreen}
              isOpen
              initialView={
                devScreen === "sync-empty"
                  ? "remote-empty"
                  : devScreen === "sync-replace"
                  ? "replace-confirm"
                  : "default"
              }
              onClose={() => applyDevScreen("settings")}
              currentStatus={syncStatus}
              onConfigured={async () => {
                await refreshSyncStatus();
                applyDevScreen("settings");
              }}
              onVaultReplaced={async () => {
                await handleVaultChangedSynced();
                applyDevScreen("settings");
              }}
              onVaultResetForSync={async () => {
                await handleVaultChangedSynced();
                applyDevScreen("settings");
              }}
            />
          </Suspense>
        )}

      {import.meta.env.DEV && devScreen === "delete-vault" && (
        <Suspense fallback={null}>
          <DeleteLocalVaultModal
            isOpen
            onClose={() => applyDevScreen("settings")}
            onDeleted={async () => {
              applyDevScreen(null);
              notify(t("settings.deleteVaultSuccessToast"), "info");
              await refreshStatus();
            }}
          />
        </Suspense>
      )}

      {import.meta.env.DEV && devScreen === "backup-import" && (
        <Suspense fallback={null}>
          <BackupImportModal
            isOpen
            onClose={() => applyDevScreen("settings")}
            onNotify={notify}
            onImported={async () => {
              await handleVaultChangedSynced();
              applyDevScreen("settings");
            }}
          />
        </Suspense>
      )}

      {import.meta.env.DEV && devScreen === "change-password" && (
        <Suspense fallback={null}>
          <ChangePasswordModal
            isOpen
            onClose={() => applyDevScreen("settings")}
            onSuccess={() => {
              notify(t("settings.changePwdSuccess"), "info");
              applyDevScreen("settings");
            }}
          />
        </Suspense>
      )}

      <Modal
        isOpen={needsRemoteReauth}
        onClose={() => {
          if (isReauthBusy) return;
          setReauthPassword("");
          clearReauthError();
          dismissRemoteReauth();
        }}
        title={t("sync.reauthTitle")}
        maxWidth="sm"
        variant="security"
        dismissible={!isReauthBusy}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                setReauthPassword("");
                clearReauthError();
                dismissRemoteReauth();
              }}
              disabled={isReauthBusy}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form="remote-reauth-form"
              variant="primary"
              size="sm"
              isLoading={isReauthBusy}
              disabled={!reauthPassword}
              shake={isReauthShaking}
            >
              {t("sync.reauthSubmit")}
            </Button>
          </div>
        }
      >
        <form id="remote-reauth-form" onSubmit={handleSubmitRemoteReauth} className="flex flex-col gap-3.5 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {t("sync.reauthDesc")}
          </p>
          <Input
            label={t("sync.reauthLabel")}
            isPassword
            spotlight
            autoFocus
            value={reauthPassword}
            onChange={(e) => {
              setReauthPassword(e.target.value);
              if (reauthError) clearReauthError();
            }}
            placeholder={t("sync.reauthPlaceholder")}
            disabled={isReauthBusy}
          />
          <FormErrorSlot error={reauthError} />
        </form>
      </Modal>

      <KeyboardShortcutsModal
        isOpen={isShortcutsOpen}
        onClose={() => setIsShortcutsOpen(false)}
      />

      <Modal
        isOpen={Boolean(deleteCandidate)}
        onClose={() => {
          if (!isDeleting) setDeleteCandidate(null);
        }}
        title={deleteCandidate?.standaloneTitle ? t("auth2fa.deleteAction") : t("delete.title")}
        maxWidth="sm"
        variant="danger"
        dismissible={!isDeleting}
        ariaDescribedBy="delete-entry-confirm-desc"
        initialFocusRef={deleteCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={deleteCancelRef}
              variant="secondary"
              size="sm"
              disabled={isDeleting}
              onClick={() => setDeleteCandidate(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" isLoading={isDeleting} onClick={() => void confirmDelete()}>
              {t("delete.submit")}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-3 text-left">
          <p id="delete-entry-confirm-desc" className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {(() => {
              if (deleteCandidate?.standaloneTitle) {
                return t("auth2fa.deleteConfirm", { title: deleteCandidate.standaloneTitle });
              }
              const entryTitle = deleteCandidate
                ? (vaultHeaders.find((h) => h.id === deleteCandidate.id)?.title ??
                  headers.find((h) => h.id === deleteCandidate.id)?.title)
                : undefined;
              return entryTitle
                ? t("delete.confirmNamed", { title: entryTitle })
                : t("delete.confirm");
            })()}
          </p>
          {!deleteCandidate?.standaloneTitle && deleteCandidate?.hasTotp && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400 leading-relaxed">
              {t("delete.totpWarning")}
            </p>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(purgeCandidateId)}
        onClose={() => {
          if (!isDeleting) setPurgeCandidateId(null);
        }}
        title={t("trash.purgeTitle")}
        maxWidth="sm"
        variant="danger"
        dismissible={!isDeleting}
        ariaDescribedBy="purge-entry-confirm-desc"
        initialFocusRef={purgeCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={purgeCancelRef}
              variant="secondary"
              size="sm"
              disabled={isDeleting}
              onClick={() => setPurgeCandidateId(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" isLoading={isDeleting} onClick={() => void confirmPurgeEntry()}>
              {t("trash.deleteForever")}
            </Button>
          </div>
        }
      >
        <p id="purge-entry-confirm-desc" className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {(() => {
            const purgeTitle = purgeCandidateId
              ? (headers.find((h) => h.id === purgeCandidateId)?.title ??
                vaultHeaders.find((h) => h.id === purgeCandidateId)?.title)
              : undefined;
            return purgeTitle
              ? t("trash.purgeConfirmNamed", { title: purgeTitle })
              : t("trash.purgeConfirm");
          })()}
        </p>
      </Modal>

      <Modal
        isOpen={isEmptyTrashConfirmOpen}
        onClose={() => {
          if (!isDeleting) setIsEmptyTrashConfirmOpen(false);
        }}
        title={t("trash.emptyConfirmTitle")}
        maxWidth="sm"
        variant="danger"
        dismissible={!isDeleting}
        ariaDescribedBy="empty-trash-confirm-desc"
        initialFocusRef={emptyTrashCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={emptyTrashCancelRef}
              variant="secondary"
              size="sm"
              disabled={isDeleting}
              onClick={() => setIsEmptyTrashConfirmOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" isLoading={isDeleting} onClick={() => void confirmEmptyTrash()}>
              {t("trash.emptyConfirmBtn")}
            </Button>
          </div>
        }
      >
        <p id="empty-trash-confirm-desc" className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {counts.trash > 0
            ? t("trash.emptyConfirmBodyCount", { count: counts.trash })
            : t("trash.emptyConfirmBody")}
        </p>
      </Modal>

      <RenameCategoryModal
        category={renameCategoryCandidate}
        existingCategories={customCategories}
        onClose={() => setRenameCategoryCandidate(null)}
        onRename={async (id, newName) => {
          const ok = await renameCustomCategory(id, newName);
          if (ok) {
            notify(t("cat.renameSuccess"), "info");
            scheduleSync();
          }
          return ok;
        }}
      />

      <Modal
        isOpen={Boolean(deleteCategoryCandidate)}
        onClose={() => {
          if (!isDeleting) setDeleteCategoryCandidate(null);
        }}
        title={t("cat.deleteTitle")}
        maxWidth="sm"
        variant="danger"
        dismissible={!isDeleting}
        ariaDescribedBy="delete-category-confirm-desc"
        initialFocusRef={deleteCategoryCancelRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={deleteCategoryCancelRef}
              variant="secondary"
              size="sm"
              disabled={isDeleting}
              onClick={() => setDeleteCategoryCandidate(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" isLoading={isDeleting} onClick={() => void confirmDeleteCategory()}>
              {t("cat.deleteBtn")}
            </Button>
          </div>
        }
      >
        <p id="delete-category-confirm-desc" className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {t("cat.deleteConfirm", { name: deleteCategoryCandidate?.name ?? "" })}
        </p>
      </Modal>
    </>
  );

  return (
    <div className="flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 font-sans transition-colors duration-150">
      {isMobile ? (
        <MobileShell
          theme={theme}
          onThemeChange={setTheme}
          mobileTab={mobileTab}
          onMobileTabChange={handleMobileTabChange}
          mobileSettingsSection={mobileSettingsSection}
          onMobileSettingsSectionChange={setMobileSettingsSection}
          isFormOpen={isFormOpen}
          editingEntry={editingEntry}
          newEntryCategory={newEntryCategory}
          onCloseForm={handleCloseForm}
          onSaveEntry={handleSaveEntrySynced}
          onOpenGeneratorForField={handleOpenGeneratorForField}
          generatedPassword={generatedPasswordPayload}
          onConsumeGeneratedPassword={handleConsumeGeneratedPassword}
          isPromotingFromTotp={isPromotingTotp}
          isTotpFormOpen={isTotpFormOpen}
          editingTotpEntry={editingTotpEntry}
          initialTotpSecret={initialTotpSecret}
          onOpenAddTotp={handleOpenAddTotp}
          onOpenEditTotp={handleOpenEditTotp}
          onCloseTotpForm={handleCloseTotpForm}
          selectedEntry={effectiveSelectedEntry}
          selectedId={selectedId}
          onClearSelectedEntry={() => {
            if (import.meta.env.DEV && devScreen === "error-pane") {
              applyDevScreen(null);
            }
            void selectEntryById(null);
          }}
          onSelectEntry={handleSelectEntry}
          onEdit={handleEdit}
          onDeleteEntry={(id) =>
            setDeleteCandidate({
              id,
              hasTotp: Boolean(
                selectedEntry?.id === id &&
                  selectedEntry.fields.some((f) => f.field_type === "totp")
              ),
            })
          }
          onToggleFavorite={handleToggleFavoriteSynced}
          onCopy={copyToClipboard}
          copiedFieldId={copiedFieldId}
          onAddNew={handleAddNew}
          isFabOpen={isFabOpen}
          onFabOpenChange={setIsFabOpen}
          isFabSheetOpen={isFabSheetOpen}
          onFabSheetOpenChange={setIsFabSheetOpen}
          onOpenGenerator={handleOpenStandaloneGenerator}
          headers={headers}
          vaultHeaders={vaultHeaders}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isListLoading={isListLoading}
          searchInputRef={searchInputRef}
          selectedCategory={selectedCategory}
          onSelectCategory={handleSelectCategory}
          customCategories={customCategories}
          onOpenCreateCategory={() => setIsCategoryModalOpen(true)}
          onCreateCategory={handleAddCategorySynced}
          onRenameCategory={(cat) => setRenameCategoryCandidate(cat)}
          onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
          counts={counts}
          onLock={lock}
          isUnlocked={isUnlocked}
          onOpenLinkedEntry={handleOpenLinkedEntry}
          onDeleteStandaloneTotp={(id, title) =>
            setDeleteCandidate({ id, hasTotp: true, standaloneTitle: title })
          }
          onToggleFavoriteStandalone={async (id) => {
            await handleToggleFavoriteSynced(id);
          }}
          onPromoteTotpToCard={handlePromoteTotpToCard}
          onNotify={notify}
          onVaultChanged={handleVaultChangedSynced}
          onVaultDeleted={async () => {
            setIsSettingsOpen(false);
            setMobileSettingsSection(null);
            setMobileTab("vault");
            notify(t("settings.deleteVaultSuccessToast"), "info");
            await refreshStatus();
          }}
          isTrashView={isTrashView}
          isSelectedEntryTrashed={isSelectedEntryTrashed}
          selectedTrashedDeletedAt={selectedTrashedDeletedAt}
          onRestoreEntry={(id) => void handleRestoreEntry(id)}
          onPurgeEntry={(id) => setPurgeCandidateId(id)}
          onEmptyTrash={() => setIsEmptyTrashConfirmOpen(true)}
          isSecurityAuditOpen={isSecurityAuditOpen}
          onOpenSecurityAudit={() => setIsSecurityAuditOpen(true)}
          onCloseSecurityAudit={() => setIsSecurityAuditOpen(false)}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          onSyncNow={async () => {
            await triggerSyncNow(true);
          }}
          onRefreshSyncStatus={async () => {
            await refreshSyncStatus();
          }}
          sortBy={sortBy}
          onSortChange={setSortBy}
          onDuplicateEntry={(id) => void handleDuplicateEntry(id)}
          onBulkUpdateLabels={handleBulkUpdateLabels}
          onBulkSoftDelete={handleBulkSoftDelete}
          onBulkRestore={handleBulkRestore}
          sharedOverlays={sharedOverlays}
        />
      ) : (
        <DesktopShell
          theme={theme}
          onThemeChange={setTheme}
          selectedCategory={selectedCategory}
          onSelectCategory={handleSelectCategory}
          customCategories={customCategories}
          onOpenCreateCategory={() => setIsCategoryModalOpen(true)}
          onCreateCategory={handleAddCategorySynced}
          onRenameCategory={(cat) => setRenameCategoryCandidate(cat)}
          onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
          onOpenGenerator={handleOpenStandaloneGenerator}
          isAuthenticatorOpen={isAuthenticatorOpen}
          onOpenAuthenticator={() => {
            setIsSecurityAuditOpen(false);
            setIsGeneratorViewOpen(false);
            setIsSettingsOpen(false);
            setIsAuthenticatorOpen(true);
          }}
          onCloseAuthenticator={() => setIsAuthenticatorOpen(false)}
          isSecurityAuditOpen={isSecurityAuditOpen}
          onOpenSecurityAudit={() => {
            setIsAuthenticatorOpen(false);
            setIsGeneratorViewOpen(false);
            setIsSettingsOpen(false);
            setIsSecurityAuditOpen(true);
          }}
          onCloseSecurityAudit={() => setIsSecurityAuditOpen(false)}
          isGeneratorViewOpen={isGeneratorViewOpen}
          isSettingsOpen={isSettingsOpen}
          onOpenSettings={() => {
            setIsAuthenticatorOpen(false);
            setIsSecurityAuditOpen(false);
            setIsGeneratorViewOpen(false);
            setIsSettingsOpen(true);
          }}
          onCloseSettings={() => setIsSettingsOpen(false)}
          onLock={lock}
          counts={counts}
          headers={headers}
          vaultHeaders={vaultHeaders}
          selectedId={selectedId}
          selectedEntry={effectiveSelectedEntry}
          onSelectEntry={handleSelectEntry}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isListLoading={isListLoading}
          searchInputRef={searchInputRef}
          onAddNew={() => handleAddNew()}
          onEdit={handleEdit}
          onDeleteEntry={(id) =>
            setDeleteCandidate({
              id,
              hasTotp: Boolean(
                selectedEntry?.id === id &&
                  selectedEntry.fields.some((f) => f.field_type === "totp")
              ),
            })
          }
          onToggleFavorite={handleToggleFavoriteSynced}
          onCopy={copyToClipboard}
          copiedFieldId={copiedFieldId}
          isFormOpen={isFormOpen}
          editingEntry={editingEntry}
          newEntryCategory={newEntryCategory}
          onCloseForm={handleCloseForm}
          onSaveEntry={handleSaveEntrySynced}
          onOpenGeneratorForField={handleOpenGeneratorForField}
          generatedPassword={generatedPasswordPayload}
          onConsumeGeneratedPassword={handleConsumeGeneratedPassword}
          isPromotingFromTotp={isPromotingTotp}
          isUnlocked={isUnlocked}
          onOpenLinkedEntry={handleOpenLinkedEntry}
          onDeleteStandaloneTotp={(id, title) =>
            setDeleteCandidate({ id, hasTotp: true, standaloneTitle: title })
          }
          onToggleFavoriteStandalone={async (id) => {
            await handleToggleFavoriteSynced(id);
          }}
          onPromoteTotpToCard={handlePromoteTotpToCard}
          onNotify={notify}
          onVaultChanged={handleVaultChangedSynced}
          onVaultDeleted={async () => {
            setIsSettingsOpen(false);
            setMobileSettingsSection(null);
            setMobileTab("vault");
            notify(t("settings.deleteVaultSuccessToast"), "info");
            await refreshStatus();
          }}
          isTrashView={isTrashView}
          isSelectedEntryTrashed={isSelectedEntryTrashed}
          selectedTrashedDeletedAt={selectedTrashedDeletedAt}
          onRestoreEntry={(id) => void handleRestoreEntry(id)}
          onPurgeEntry={(id) => setPurgeCandidateId(id)}
          onEmptyTrash={() => setIsEmptyTrashConfirmOpen(true)}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          onSyncNow={async () => {
            await triggerSyncNow(true);
          }}
          onRefreshSyncStatus={async () => {
            await refreshSyncStatus();
          }}
          onOpenShortcuts={() => setIsShortcutsOpen(true)}
          sortBy={sortBy}
          onSortChange={setSortBy}
          onDuplicateEntry={(id) => void handleDuplicateEntry(id)}
          onBulkUpdateLabels={handleBulkUpdateLabels}
          onBulkSoftDelete={handleBulkSoftDelete}
          onBulkRestore={handleBulkRestore}
          sharedOverlays={sharedOverlays}
        />
      )}

      <Toast
        message={copiedMessage ?? appNotice?.message ?? null}
        type={copiedMessage ? "info" : appNotice?.type ?? "error"}
      />
      <UpdateAvailableModal
        isOpen={
          Boolean(availableUpdate) ||
          (import.meta.env.DEV &&
            (devScreen === "update-modal" || devScreen === "update-portable"))
        }
        updateInfo={
          import.meta.env.DEV &&
          (devScreen === "update-modal" || devScreen === "update-portable")
            ? {
                ...DEV_SAMPLE_UPDATE_INFO,
                can_auto_install: devScreen === "update-modal",
                is_portable: devScreen === "update-portable",
              }
            : availableUpdate
        }
        onClose={() => {
          if (
            import.meta.env.DEV &&
            (devScreen === "update-modal" || devScreen === "update-portable")
          ) {
            applyDevScreen(null);
          } else {
            setAvailableUpdate(null);
          }
        }}
        onSkipVersion={(ver) => {
          if (
            import.meta.env.DEV &&
            (devScreen === "update-modal" || devScreen === "update-portable")
          ) {
            applyDevScreen(null);
          } else {
            setIgnoredUpdateVersion(ver);
          }
        }}
        onNotify={notify}
      />
      <Modal
        isOpen={androidUpdateDownloaded}
        onClose={() => setAndroidUpdateDownloaded(false)}
        title={t("updater.modalTitle")}
        maxWidth="sm"
        footer={
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setAndroidUpdateDownloaded(false)}
            >
              {t("updater.laterBtn")}
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setAndroidUpdateDownloaded(false);
                completeAndroidPlayUpdate();
              }}
            >
              {t("updater.androidRestartBtn")}
            </Button>
          </div>
        }
      >
        <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {t("updater.androidDownloadedToast")}
        </p>
      </Modal>
      {devSwitcher}
    </div>
  );
}

export default App;
