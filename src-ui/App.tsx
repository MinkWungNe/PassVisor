// ============================================================================
// File: App.tsx
// Description: Central application coordinator orchestrating lifecycle views
//              (Setup, Lock, DesktopShell, MobileShell), shortcuts, and modals.
// ============================================================================

import { useState, useRef, useEffect, useCallback } from "react";
import { CustomCategory, VaultEntry } from "./types";
import { useVault } from "./hooks/useVault";
import { useEntries } from "./hooks/useEntries";
import { useSecureClipboard } from "./hooks/useSecureClipboard";
import { useActivityTracker } from "./hooks/useActivityTracker";
import { useTheme } from "./hooks/useTheme";
import { useResponsiveLayout } from "./hooks/useResponsiveLayout";
import { useSpotlight } from "./hooks/useSpotlight";
import { useMobileShellEffects } from "./hooks/useMobileShellEffects";
import { useI18n } from "./i18n";

import { SetupScreen } from "./components/auth/SetupScreen";
import { LockScreen } from "./components/auth/LockScreen";
import { CreateCategoryModal } from "./components/dashboard/CreateCategoryModal";
import { PasswordGeneratorModal } from "./components/generator/PasswordGeneratorModal";
import { TitleBar } from "./components/common/TitleBar";
import { Toast } from "./components/common/Toast";
import { Modal } from "./components/common/Modal";
import { Button } from "./components/common/Button";
import { DesktopShell } from "./components/layout/DesktopShell";
import { MobileShell } from "./components/layout/MobileShell";
import { MobileTab } from "./components/mobile/BottomNav";
import {
  DevScreenSwitcher,
  DevScreenTarget,
} from "./components/dev/DevScreenSwitcher";

const DEV_SCREENS: readonly DevScreenTarget[] = [
  "setup",
  "lock",
  "vault",
  "settings",
  "generator",
  "new-item",
  "new-category",
];

function getInitialDevScreen(): DevScreenTarget | null {
  if (!import.meta.env.DEV || typeof window === "undefined") return null;
  const param = new URLSearchParams(window.location.search).get("screen");
  return param && (DEV_SCREENS as readonly string[]).includes(param)
    ? (param as DevScreenTarget)
    : null;
}

export function App() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const { isMobile } = useResponsiveLayout();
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
      ? devScreen === "setup"
        ? { is_initialized: false, is_unlocked: false }
        : devScreen === "lock"
        ? { is_initialized: true, is_unlocked: false }
        : { is_initialized: true, is_unlocked: true }
      : status;
  const isUnlocked = Boolean(
    effectiveStatus?.is_initialized && effectiveStatus?.is_unlocked
  );

  useActivityTracker(isUnlocked);
  const { copiedFieldId, copiedMessage, copyToClipboard, clearSensitiveClipboard } =
    useSecureClipboard();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const {
    headers,
    vaultHeaders,
    customCategories,
    counts,
    selectedEntry,
    selectedId,
    selectedCategory,
    isTrashView,
    isSelectedEntryTrashed,
    selectedTrashedDeletedAt,
    searchQuery,
    isLoading: isListLoading,
    isDetailLoading,
    error: entriesError,
    setSelectedCategory,
    setSearchQuery,
    selectEntryById,
    reloadHeaders,
    saveEntry,
    removeEntry,
    restoreTrashedEntry,
    purgeTrashedEntry,
    emptyAllTrash,
    toggleEntryFavorite,
    addCategory,
    removeCategory,
  } = useEntries(isUnlocked);

  // View & Modal Dialog States
  const [isAuthenticatorOpen, setIsAuthenticatorOpen] = useState(false);
  const [isSecurityAuditOpen, setIsSecurityAuditOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VaultEntry | null>(null);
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
  const [deleteCategoryCandidate, setDeleteCategoryCandidate] =
    useState<CustomCategory | null>(null);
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

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Global Keyboard Shortcuts (Desktop environment)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isCtrl = e.ctrlKey || e.metaKey;
      if (!isCtrl) return;

      if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        if (isUnlocked) {
          setIsSettingsOpen(false);
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }
      } else if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        if (isUnlocked) {
          setIsSettingsOpen(false);
          handleAddNew();
        }
      } else if (e.key === "l" || e.key === "L") {
        e.preventDefault();
        if (isUnlocked) {
          lock();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isUnlocked, lock]);

  // Clear transient modal/form states and sensitive clipboard when vault locks
  useEffect(() => {
    if (!isUnlocked) {
      setIsAuthenticatorOpen(false);
      setIsSecurityAuditOpen(false);
      setIsSettingsOpen(false);
      setIsFormOpen(false);
      setEditingEntry(null);
      setIsPromotingTotp(false);
      setIsGeneratorOpen(false);
      setTargetFieldForGen(null);
      setGeneratedPasswordPayload(null);
      setDeleteCandidate(null);
      setPurgeCandidateId(null);
      setIsEmptyTrashConfirmOpen(false);
      setIsCategoryModalOpen(false);
      setDeleteCategoryCandidate(null);
      setAppNotice(null);
      void clearSensitiveClipboard();
    }
  }, [isUnlocked, clearSensitiveClipboard]);

  const handleSelectCategory = (cat: string) => {
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsSettingsOpen(false);
    setSelectedCategory(cat);
  };

  const handleSelectEntry = (id: string) => {
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsSettingsOpen(false);
    void selectEntryById(id);
  };

  const handleOpenLinkedEntry = (entryId: string) => {
    setIsAuthenticatorOpen(false);
    setIsSecurityAuditOpen(false);
    setIsSettingsOpen(false);
    setSelectedCategory("all");
    setSearchQuery("");
    setMobileTab("vault");
    void selectEntryById(entryId);
  };

  const handlePromoteTotpToCard = (standalone: VaultEntry) => {
    const accountField = standalone.fields.find((f) => f.field_type === "text");
    const totpFields = standalone.fields.filter((f) => f.field_type === "totp");
    const prefilled: VaultEntry = {
      ...standalone,
      category: "login",
      fields: [
        {
          id: crypto.randomUUID(),
          label: t("form.tplUsername"),
          field_type: "text",
          value: accountField?.value ?? "",
        },
        {
          id: crypto.randomUUID(),
          label: t("form.tplPassword"),
          field_type: "concealed",
          value: "",
        },
        {
          id: crypto.randomUUID(),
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

  const handleAddNew = () => {
    setIsPromotingTotp(false);
    setEditingEntry(null);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleEdit = (entry: VaultEntry) => {
    setIsPromotingTotp(false);
    setEditingEntry(entry);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setIsPromotingTotp(false);
    setEditingEntry(null);
    setGeneratedPasswordPayload(null);
    setTargetFieldForGen(null);
  };

  const handleConsumeGeneratedPassword = useCallback(() => {
    setGeneratedPasswordPayload(null);
  }, []);

  const handleOpenGeneratorForField = (fieldId: string) => {
    setTargetFieldForGen(fieldId);
    setIsGeneratorOpen(true);
  };

  const handleOpenStandaloneGenerator = () => {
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

  const confirmDelete = async () => {
    if (deleteCandidate) {
      const deleted = await removeEntry(deleteCandidate.id);
      setDeleteCandidate(null);
      if (deleted) {
        notify(t("trash.movedToast"), "info");
      }
    }
  };

  const handleRestoreEntry = async (id: string) => {
    const restored = await restoreTrashedEntry(id);
    if (restored) {
      notify(t("trash.restoredToast"), "info");
    }
  };

  const confirmPurgeEntry = async () => {
    if (purgeCandidateId) {
      const purged = await purgeTrashedEntry(purgeCandidateId);
      setPurgeCandidateId(null);
      if (purged) {
        notify(t("trash.purgedToast"), "info");
      }
    }
  };

  const confirmEmptyTrash = async () => {
    const purgedCount = await emptyAllTrash();
    setIsEmptyTrashConfirmOpen(false);
    if (purgedCount > 0) {
      notify(t("trash.emptiedToast"), "info");
    }
  };

  const confirmDeleteCategory = async () => {
    if (deleteCategoryCandidate) {
      await removeCategory(deleteCategoryCandidate.id);
      setDeleteCategoryCandidate(null);
    }
  };

  const syncDevSubView = useCallback(
    (target: DevScreenTarget | null) => {
      if (!import.meta.env.DEV) return;
      if (target === "vault") {
        setIsSettingsOpen(false);
        setIsFormOpen(false);
        setIsGeneratorOpen(false);
        setIsCategoryModalOpen(false);
        void selectEntryById(null);
        setMobileTab("vault");
      } else if (target === "settings") {
        setIsFormOpen(false);
        setIsGeneratorOpen(false);
        setIsCategoryModalOpen(false);
        setIsSettingsOpen(true);
        setMobileTab("settings");
      } else if (target === "generator") {
        setIsFormOpen(false);
        setIsCategoryModalOpen(false);
        setTargetFieldForGen(null);
        setIsGeneratorOpen(true);
        setMobileTab("generator");
      } else if (target === "new-item") {
        setIsSettingsOpen(false);
        setIsGeneratorOpen(false);
        setIsCategoryModalOpen(false);
        setEditingEntry(null);
        setIsFormOpen(true);
        setMobileTab("vault");
      } else if (target === "new-category") {
        setIsFormOpen(false);
        setIsGeneratorOpen(false);
        setIsCategoryModalOpen(true);
        setMobileTab("vault");
      } else {
        setIsSettingsOpen(false);
        setIsFormOpen(false);
        setIsGeneratorOpen(false);
        setIsCategoryModalOpen(false);
      }
    },
    [selectEntryById]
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

  useMobileShellEffects(isMobile, () => {
    if (isEmptyTrashConfirmOpen) {
      setIsEmptyTrashConfirmOpen(false);
      return true;
    }
    if (purgeCandidateId) {
      setPurgeCandidateId(null);
      return true;
    }
    if (deleteCategoryCandidate) {
      setDeleteCategoryCandidate(null);
      return true;
    }
    if (deleteCandidate) {
      setDeleteCandidate(null);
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
    if (isMobile && selectedEntry) {
      void selectEntryById(null);
      return true;
    }
    if (isMobile && isSecurityAuditOpen) {
      setIsSecurityAuditOpen(false);
      return true;
    }
    if (isMobile && mobileTab !== "vault") {
      setMobileTab("vault");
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

  const devSwitcher = import.meta.env.DEV ? (
    <DevScreenSwitcher activeScreen={devScreen} onSelect={applyDevScreen} />
  ) : null;

  // Early Render: Loading State
  if ((!import.meta.env.DEV || devScreen === null) && isVaultLoading && !effectiveStatus) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobile ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobile && <TitleBar />}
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
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 ${isMobile ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobile && <TitleBar />}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6 text-center">
          <div className="max-w-sm rounded-2xl border border-rose-500/20 bg-rose-500/10 p-4 text-xs text-rose-600 dark:text-rose-400">
            <p className="font-semibold mb-1">{t("app.storageErrorTitle")}</p>
            <p className="opacity-90 break-words">{vaultError}</p>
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
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobile ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobile && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <SetupScreen onInitialize={handleSetupInitialize} isLoading={isVaultLoading} />
        </div>
        {devSwitcher}
      </div>
    );
  }

  // Lifecycle Router: Locked -> Lock Screen
  if (!effectiveStatus?.is_unlocked) {
    return (
      <div className={`flex flex-col h-full w-full overflow-hidden bg-zinc-100 dark:bg-zinc-950 ${isMobile ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""}`}>
        {!isMobile && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <LockScreen
            onUnlock={handleLockUnlock}
            isLoading={isVaultLoading}
            onBiometricUnlock={handleLockBiometricUnlock}
            biometricAvailable={Boolean(biometricStatus?.available && biometricStatus?.enabled)}
            biometricPlatform={biometricStatus?.platform ?? "unsupported"}
          />
        </div>
        {devSwitcher}
      </div>
    );
  }

  // Shared overlays rendered once across both Mobile and Desktop shells
  const sharedOverlays = (
    <>
      <PasswordGeneratorModal
        isOpen={isGeneratorOpen}
        onClose={() => {
          setIsGeneratorOpen(false);
          setTargetFieldForGen(null);
        }}
        onApply={targetFieldForGen ? handleApplyGeneratedPassword : undefined}
        onCopy={copyToClipboard}
      />

      <CreateCategoryModal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        existingNames={customCategories.map((c) => c.name)}
        onCreateCategory={addCategory}
        onCreated={(created) => handleSelectCategory(created.name)}
      />

      <Modal
        isOpen={Boolean(deleteCandidate)}
        onClose={() => setDeleteCandidate(null)}
        title={deleteCandidate?.standaloneTitle ? t("auth2fa.deleteAction") : t("delete.title")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {deleteCandidate?.standaloneTitle
              ? t("auth2fa.deleteConfirm", { title: deleteCandidate.standaloneTitle })
              : t("delete.confirm")}
          </p>
          {!deleteCandidate?.standaloneTitle && deleteCandidate?.hasTotp && (
            <p className="text-xs font-medium text-rose-600 dark:text-rose-400 leading-relaxed">
              {t("delete.totpWarning")}
            </p>
          )}
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setDeleteCandidate(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmDelete}>
              {t("delete.submit")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(purgeCandidateId)}
        onClose={() => setPurgeCandidateId(null)}
        title={t("trash.purgeTitle")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {t("trash.purgeConfirm")}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setPurgeCandidateId(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmPurgeEntry}>
              {t("trash.deleteForever")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={isEmptyTrashConfirmOpen}
        onClose={() => setIsEmptyTrashConfirmOpen(false)}
        title={t("trash.emptyConfirmTitle")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {t("trash.emptyConfirmBody")}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setIsEmptyTrashConfirmOpen(false)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmEmptyTrash}>
              {t("trash.emptyConfirmBtn")}
            </Button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={Boolean(deleteCategoryCandidate)}
        onClose={() => setDeleteCategoryCandidate(null)}
        title={t("cat.deleteTitle")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {t("cat.deleteConfirm", { name: deleteCategoryCandidate?.name ?? "" })}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDeleteCategoryCandidate(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmDeleteCategory}>
              {t("cat.deleteBtn")}
            </Button>
          </div>
        </div>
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
          onMobileTabChange={setMobileTab}
          isFormOpen={isFormOpen}
          editingEntry={editingEntry}
          onCloseForm={handleCloseForm}
          onSaveEntry={saveEntry}
          onOpenGeneratorForField={handleOpenGeneratorForField}
          generatedPassword={generatedPasswordPayload}
          onConsumeGeneratedPassword={handleConsumeGeneratedPassword}
          isPromotingFromTotp={isPromotingTotp}
          selectedEntry={selectedEntry}
          selectedId={selectedId}
          isDetailLoading={isDetailLoading}
          onClearSelectedEntry={() => void selectEntryById(null)}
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
          onToggleFavorite={toggleEntryFavorite}
          onCopy={copyToClipboard}
          copiedFieldId={copiedFieldId}
          onAddNew={handleAddNew}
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
          onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
          counts={counts}
          onLock={lock}
          isUnlocked={isUnlocked}
          onOpenLinkedEntry={handleOpenLinkedEntry}
          onDeleteStandaloneTotp={(id, title) =>
            setDeleteCandidate({ id, hasTotp: true, standaloneTitle: title })
          }
          onToggleFavoriteStandalone={async (id) => {
            await toggleEntryFavorite(id);
          }}
          onPromoteTotpToCard={handlePromoteTotpToCard}
          onNotify={notify}
          onVaultChanged={reloadHeaders}
          isTrashView={isTrashView}
          isSelectedEntryTrashed={isSelectedEntryTrashed}
          selectedTrashedDeletedAt={selectedTrashedDeletedAt}
          onRestoreEntry={(id) => void handleRestoreEntry(id)}
          onPurgeEntry={(id) => setPurgeCandidateId(id)}
          onEmptyTrash={() => setIsEmptyTrashConfirmOpen(true)}
          isSecurityAuditOpen={isSecurityAuditOpen}
          onOpenSecurityAudit={() => setIsSecurityAuditOpen(true)}
          onCloseSecurityAudit={() => setIsSecurityAuditOpen(false)}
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
          onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
          onOpenGenerator={handleOpenStandaloneGenerator}
          isAuthenticatorOpen={isAuthenticatorOpen}
          onOpenAuthenticator={() => {
            setIsSecurityAuditOpen(false);
            setIsSettingsOpen(false);
            setIsAuthenticatorOpen(true);
          }}
          onCloseAuthenticator={() => setIsAuthenticatorOpen(false)}
          isSecurityAuditOpen={isSecurityAuditOpen}
          onOpenSecurityAudit={() => {
            setIsAuthenticatorOpen(false);
            setIsSettingsOpen(false);
            setIsSecurityAuditOpen(true);
          }}
          onCloseSecurityAudit={() => setIsSecurityAuditOpen(false)}
          isSettingsOpen={isSettingsOpen}
          onOpenSettings={() => {
            setIsAuthenticatorOpen(false);
            setIsSecurityAuditOpen(false);
            setIsSettingsOpen(true);
          }}
          onCloseSettings={() => setIsSettingsOpen(false)}
          onLock={lock}
          counts={counts}
          headers={headers}
          vaultHeaders={vaultHeaders}
          selectedId={selectedId}
          selectedEntry={selectedEntry}
          onSelectEntry={handleSelectEntry}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          isListLoading={isListLoading}
          isDetailLoading={isDetailLoading}
          searchInputRef={searchInputRef}
          onAddNew={handleAddNew}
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
          onToggleFavorite={toggleEntryFavorite}
          onCopy={copyToClipboard}
          copiedFieldId={copiedFieldId}
          isFormOpen={isFormOpen}
          editingEntry={editingEntry}
          onCloseForm={handleCloseForm}
          onSaveEntry={saveEntry}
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
            await toggleEntryFavorite(id);
          }}
          onPromoteTotpToCard={handlePromoteTotpToCard}
          onNotify={notify}
          onVaultChanged={reloadHeaders}
          isTrashView={isTrashView}
          isSelectedEntryTrashed={isSelectedEntryTrashed}
          selectedTrashedDeletedAt={selectedTrashedDeletedAt}
          onRestoreEntry={(id) => void handleRestoreEntry(id)}
          onPurgeEntry={(id) => setPurgeCandidateId(id)}
          onEmptyTrash={() => setIsEmptyTrashConfirmOpen(true)}
          sharedOverlays={sharedOverlays}
        />
      )}

      <Toast
        message={copiedMessage ?? appNotice?.message ?? entriesError}
        type={copiedMessage ? "info" : appNotice?.type ?? "error"}
      />
      {devSwitcher}
    </div>
  );
}

export default App;
