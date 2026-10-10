// ============================================================================
// File: App.tsx
// Description: Central application coordinator orchestrating lifecycle views
//              (Setup, Lock, Dashboard, Settings), custom categories, i18n,
//              dual theme management, clipboard feedback, and shared overlays.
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
import { useI18n } from "./i18n";
import { validateCategoryName } from "./services/categoryValidation";

import { SetupScreen } from "./components/auth/SetupScreen";
import { LockScreen } from "./components/auth/LockScreen";
import { Sidebar } from "./components/dashboard/Sidebar";
import { EntryList } from "./components/dashboard/EntryList";
import { EntryDetail } from "./components/dashboard/EntryDetail";
import { SettingsView } from "./components/dashboard/SettingsView";
import { EntryForm } from "./components/dashboard/EntryForm";
import { EntryFormModal } from "./components/dashboard/EntryFormModal";
import { PasswordGeneratorModal } from "./components/generator/PasswordGeneratorModal";
import { TitleBar } from "./components/common/TitleBar";
import { Toast } from "./components/common/Toast";
import { Modal } from "./components/common/Modal";
import { Button } from "./components/common/Button";
import { Input } from "./components/common/Input";

// Mobile-specific components
import { MobileAppBar } from "./components/mobile/MobileAppBar";
import { BottomNav, MobileTab } from "./components/mobile/BottomNav";
import { CategoryFilterChips } from "./components/mobile/CategoryFilterChips";
import { MobileFloatingActionButton } from "./components/mobile/MobileFloatingActionButton";
import { MobileGeneratorView } from "./components/mobile/MobileGeneratorView";

export function App() {
  const { t } = useI18n();
  const { theme, setTheme } = useTheme();
  const { isMobile } = useResponsiveLayout();
  useSpotlight();
  const [mobileTab, setMobileTab] = useState<MobileTab>("vault");

  const {
    status,
    isLoading: isVaultLoading,
    error: vaultError,
    initialize,
    unlock,
    lock,
    refreshStatus,
  } = useVault();
  const isUnlocked = Boolean(status?.is_initialized && status?.is_unlocked);

  useActivityTracker(isUnlocked);
  const { copiedFieldId, copiedMessage, copyToClipboard, clearSensitiveClipboard } =
    useSecureClipboard();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const {
    headers,
    customCategories,
    counts,
    selectedEntry,
    selectedId,
    selectedCategory,
    searchQuery,
    isLoading: isListLoading,
    isDetailLoading,
    error: entriesError,
    setSelectedCategory,
    setSearchQuery,
    selectEntryById,
    saveEntry,
    removeEntry,
    toggleEntryFavorite,
    addCategory,
    removeCategory,
  } = useEntries(isUnlocked);

  // View & Modal Dialog States
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<VaultEntry | null>(null);

  const [isGeneratorOpen, setIsGeneratorOpen] = useState(false);
  const [targetFieldForGen, setTargetFieldForGen] = useState<string | null>(null);
  const [generatedPasswordPayload, setGeneratedPasswordPayload] = useState<{
    fieldId: string;
    value: string;
  } | null>(null);

  const [deleteCandidateId, setDeleteCandidateId] = useState<string | null>(null);

  // Custom Category Dialog States
  const [isCategoryModalOpen, setIsCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [isSavingCategory, setIsSavingCategory] = useState(false);
  const [deleteCategoryCandidate, setDeleteCategoryCandidate] =
    useState<CustomCategory | null>(null);

  // Resize Splitter States (Desktop only)
  const [sidebarWidth, setSidebarWidth] = useState<number>(224);
  const sidebarWidthRef = useRef<number>(sidebarWidth);
  sidebarWidthRef.current = sidebarWidth;
  const [isSnappingSidebar, setIsSnappingSidebar] = useState<boolean>(false);
  const sidebarSnapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [entryListWidth, setEntryListWidth] = useState<number>(320);
  const [isResizingSidebar, setIsResizingSidebar] = useState<boolean>(false);
  const [isResizingList, setIsResizingList] = useState<boolean>(false);
  const sidebarSplitterRef = useRef<HTMLDivElement>(null);
  const listSplitterRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      if (sidebarSnapTimerRef.current) {
        clearTimeout(sidebarSnapTimerRef.current);
        sidebarSnapTimerRef.current = null;
      }
    };
  }, []);

  const updateSplitterY = (el: HTMLDivElement | null, clientY: number) => {
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mouse-y", `${clientY - rect.top}px`);
  };

  useEffect(() => {
    if (!isResizingSidebar && !isResizingList) return;

    const handleMouseMove = (e: MouseEvent) => {
      if (isResizingSidebar) {
        updateSplitterY(sidebarSplitterRef.current, e.clientY);
        const rawWidth = e.clientX;
        const newWidth = rawWidth < 140 ? 64 : Math.min(Math.max(rawWidth, 160), 340);
        const wasCollapsed = sidebarWidthRef.current < 100;
        const willCollapse = newWidth < 100;
        if (wasCollapsed !== willCollapse) {
          setIsSnappingSidebar(true);
          if (sidebarSnapTimerRef.current) clearTimeout(sidebarSnapTimerRef.current);
          sidebarSnapTimerRef.current = setTimeout(() => {
            setIsSnappingSidebar(false);
            sidebarSnapTimerRef.current = null;
          }, 220);
        }
        sidebarWidthRef.current = newWidth;
        setSidebarWidth(newWidth);
      } else if (isResizingList) {
        updateSplitterY(listSplitterRef.current, e.clientY);
        const newWidth = Math.min(Math.max(e.clientX - sidebarWidthRef.current, 230), 480);
        setEntryListWidth(newWidth);
      }
    };

    const handleMouseUp = () => {
      setIsResizingSidebar(false);
      setIsResizingList(false);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => {
      window.removeEventListener("mousemove", handleMouseMove);
      window.removeEventListener("mouseup", handleMouseUp);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [isResizingSidebar, isResizingList]);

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
      setIsSettingsOpen(false);
      setIsFormOpen(false);
      setEditingEntry(null);
      setIsGeneratorOpen(false);
      setTargetFieldForGen(null);
      setGeneratedPasswordPayload(null);
      setDeleteCandidateId(null);
      setIsCategoryModalOpen(false);
      setNewCategoryName("");
      setCategoryError(null);
      setDeleteCategoryCandidate(null);
      void clearSensitiveClipboard();
    }
  }, [isUnlocked, clearSensitiveClipboard]);

  const handleSelectCategory = (cat: string) => {
    setIsSettingsOpen(false);
    setSelectedCategory(cat);
  };

  const handleSelectEntry = (id: string) => {
    setIsSettingsOpen(false);
    void selectEntryById(id);
  };

  const handleAddNew = () => {
    setEditingEntry(null);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleEdit = (entry: VaultEntry) => {
    setEditingEntry(entry);
    setGeneratedPasswordPayload(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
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
    if (deleteCandidateId) {
      await removeEntry(deleteCandidateId);
      setDeleteCandidateId(null);
    }
  };

  const handleOpenCreateCategory = () => {
    setNewCategoryName("");
    setCategoryError(null);
    setIsCategoryModalOpen(true);
  };

  const handleCreateCategorySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateCategoryName(
      newCategoryName,
      customCategories.map((c) => c.name)
    );
    if (!check.ok) {
      setCategoryError(t(check.errorKey, check.params));
      return;
    }

    setIsSavingCategory(true);
    setCategoryError(null);
    try {
      const created = await addCategory(check.name);
      setIsCategoryModalOpen(false);
      setNewCategoryName("");
      handleSelectCategory(created.name);
    } catch (err: unknown) {
      const msg =
        typeof err === "object" && err !== null && "message" in err
          ? String((err as { message: unknown }).message)
          : t("cat.errSave");
      setCategoryError(msg);
    } finally {
      setIsSavingCategory(false);
    }
  };

  const confirmDeleteCategory = async () => {
    if (deleteCategoryCandidate) {
      await removeCategory(deleteCategoryCandidate.id);
      setDeleteCategoryCandidate(null);
    }
  };

  // Early Render: Loading State
  if (isVaultLoading && !status) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-zinc-100 dark:bg-zinc-950">
        {!isMobile && <TitleBar />}
        <div className="flex-1 flex items-center justify-center text-zinc-500 dark:text-zinc-400 text-xs">
          {t("app.initializing")}
        </div>
      </div>
    );
  }

  // Early Render: Vault Status Load Error (never misroute to SetupScreen)
  if (!status && vaultError) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100">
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
      </div>
    );
  }

  // Lifecycle Router: Uninitialized -> Setup Screen
  if (!status?.is_initialized) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-zinc-100 dark:bg-zinc-950">
        {!isMobile && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <SetupScreen onInitialize={initialize} isLoading={isVaultLoading} />
        </div>
      </div>
    );
  }

  // Lifecycle Router: Locked -> Lock Screen
  if (!status?.is_unlocked) {
    return (
      <div className="flex flex-col h-screen w-screen overflow-hidden bg-zinc-100 dark:bg-zinc-950">
        {!isMobile && <TitleBar />}
        <div className="flex-1 overflow-auto">
          <LockScreen onUnlock={unlock} isLoading={isVaultLoading} />
        </div>
      </div>
    );
  }

  // Shared overlays rendered once across both Mobile and Desktop layouts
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

      <Modal
        isOpen={isCategoryModalOpen}
        onClose={() => setIsCategoryModalOpen(false)}
        title={t("cat.modalTitle")}
        maxWidth="sm"
      >
        <form onSubmit={handleCreateCategorySubmit} className="flex flex-col gap-4 text-left">
          <Input
            label={t("cat.nameLabel")}
            value={newCategoryName}
            onChange={(e) => {
              setNewCategoryName(e.target.value);
              if (categoryError) setCategoryError(null);
            }}
            placeholder={t("cat.namePlaceholder")}
            error={categoryError ?? undefined}
            maxLength={32}
            autoFocus
            disabled={isSavingCategory}
          />
          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 -mt-2">
            {t("cat.nameHint")}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsCategoryModalOpen(false)}
              disabled={isSavingCategory}
            >
              {t("common.cancel")}
            </Button>
            <Button type="submit" variant="primary" size="sm" isLoading={isSavingCategory}>
              {t("cat.create")}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={Boolean(deleteCandidateId)}
        onClose={() => setDeleteCandidateId(null)}
        title={t("delete.title")}
        maxWidth="sm"
      >
        <div className="flex flex-col gap-4 text-left">
          <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
            {t("delete.confirm")}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" size="sm" onClick={() => setDeleteCandidateId(null)}>
              {t("common.cancel")}
            </Button>
            <Button variant="danger" size="sm" onClick={confirmDelete}>
              {t("delete.submit")}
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

  const mobileTitle = isFormOpen
    ? editingEntry
      ? t("mobile.editCard")
      : t("mobile.addCard")
    : selectedEntry
    ? selectedEntry.title
    : mobileTab === "generator"
    ? t("gen.title")
    : mobileTab === "settings"
    ? t("nav.settings")
    : t("nav.vault");

  return (
    <div className="flex flex-col h-screen w-screen overflow-hidden bg-zinc-100 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 font-sans transition-colors duration-150">
      {isMobile ? (
        <>
          <MobileAppBar
            title={mobileTitle}
            showBack={Boolean(isFormOpen || selectedEntry)}
            onBack={() => {
              if (isFormOpen) {
                handleCloseForm();
              } else if (selectedEntry) {
                void selectEntryById(null);
              }
            }}
            onLock={lock}
          />

          <main className="relative flex-1 overflow-hidden flex flex-col">
            {isFormOpen ? (
              <div className="flex-1 overflow-y-auto animate-view-fade">
                <EntryForm
                  initialEntry={editingEntry}
                  customCategories={customCategories}
                  onSave={saveEntry}
                  onCancel={handleCloseForm}
                  onOpenGeneratorForField={handleOpenGeneratorForField}
                  generatedPassword={generatedPasswordPayload}
                  onConsumeGeneratedPassword={handleConsumeGeneratedPassword}
                  isMobilePage={true}
                />
              </div>
            ) : selectedEntry ? (
              <div className="flex-1 overflow-y-auto animate-view-fade">
                <EntryDetail
                  entry={selectedEntry}
                  isLoading={isDetailLoading}
                  onEdit={handleEdit}
                  onDelete={(id) => setDeleteCandidateId(id)}
                  onToggleFavorite={toggleEntryFavorite}
                  onCopy={copyToClipboard}
                  copiedFieldId={copiedFieldId}
                  onAddNew={handleAddNew}
                  onOpenGenerator={() => {
                    setTargetFieldForGen(null);
                    setIsGeneratorOpen(true);
                  }}
                />
              </div>
            ) : mobileTab === "vault" ? (
              <div className="flex-1 flex flex-col overflow-hidden relative animate-view-fade">
                <CategoryFilterChips
                  selectedCategory={selectedCategory}
                  onSelectCategory={handleSelectCategory}
                  customCategories={customCategories}
                  onOpenCreateCategory={handleOpenCreateCategory}
                  onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
                  counts={counts}
                />

                <div className="flex-1 overflow-hidden">
                  <EntryList
                    width="100%"
                    headers={headers}
                    selectedId={selectedId}
                    onSelectId={handleSelectEntry}
                    searchQuery={searchQuery}
                    onSearchChange={setSearchQuery}
                    onAddNew={handleAddNew}
                    isLoading={isListLoading}
                    searchInputRef={searchInputRef}
                    isMobile={true}
                  />
                </div>

                <MobileFloatingActionButton onClick={handleAddNew} />
              </div>
            ) : mobileTab === "generator" ? (
              <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
                <MobileGeneratorView onCopy={copyToClipboard} />
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto animate-view-fade">
                <SettingsView
                  theme={theme}
                  onThemeChange={setTheme}
                  onClose={() => setMobileTab("vault")}
                />
              </div>
            )}

            {sharedOverlays}
          </main>

          {!selectedEntry && !isFormOpen && (
            <BottomNav currentTab={mobileTab} onTabChange={setMobileTab} />
          )}
        </>
      ) : (
        <>
          <TitleBar />

          <div className="relative flex-1 flex overflow-hidden">
            <Sidebar
              width={sidebarWidth}
              isSnapping={isSnappingSidebar}
              selectedCategory={selectedCategory}
              onSelectCategory={handleSelectCategory}
              customCategories={customCategories}
              onOpenCreateCategory={handleOpenCreateCategory}
              onDeleteCategory={(cat) => setDeleteCategoryCandidate(cat)}
              onOpenGenerator={() => {
                setTargetFieldForGen(null);
                setIsGeneratorOpen(true);
              }}
              onOpenSettings={() => setIsSettingsOpen(true)}
              onLock={lock}
              isSettingsActive={isSettingsOpen}
              counts={counts}
            />

            <div
              ref={sidebarSplitterRef}
              onMouseDown={(e) => {
                updateSplitterY(sidebarSplitterRef.current, e.clientY);
                setIsResizingSidebar(true);
              }}
              className={`group spotlight-splitter relative w-[7px] -mx-[3.5px] flex justify-center cursor-col-resize select-none shrink-0 z-20 ${
                isResizingSidebar ? "splitter-active" : ""
              }`}
            >
              <span className="splitter-line w-[1.5px] h-full pointer-events-none" />
            </div>

            <EntryList
              width={entryListWidth}
              headers={headers}
              selectedId={selectedId}
              onSelectId={handleSelectEntry}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              onAddNew={handleAddNew}
              isLoading={isListLoading}
              searchInputRef={searchInputRef}
            />

            <div
              ref={listSplitterRef}
              onMouseDown={(e) => {
                updateSplitterY(listSplitterRef.current, e.clientY);
                setIsResizingList(true);
              }}
              className={`group spotlight-splitter relative w-[7px] -mx-[3.5px] flex justify-center cursor-col-resize select-none shrink-0 z-20 ${
                isResizingList ? "splitter-active" : ""
              }`}
            >
              <span className="splitter-line w-[1.5px] h-full pointer-events-none" />
            </div>

            {isSettingsOpen ? (
              <SettingsView
                theme={theme}
                onThemeChange={setTheme}
                onClose={() => setIsSettingsOpen(false)}
              />
            ) : (
              <EntryDetail
                entry={selectedEntry}
                isLoading={isDetailLoading}
                onEdit={handleEdit}
                onDelete={(id) => setDeleteCandidateId(id)}
                onToggleFavorite={toggleEntryFavorite}
                onCopy={copyToClipboard}
                copiedFieldId={copiedFieldId}
                onAddNew={handleAddNew}
                onOpenGenerator={() => {
                  setTargetFieldForGen(null);
                  setIsGeneratorOpen(true);
                }}
              />
            )}

            <EntryFormModal
              isOpen={isFormOpen}
              onClose={handleCloseForm}
              onSave={saveEntry}
              initialEntry={editingEntry}
              customCategories={customCategories}
              onOpenGeneratorForField={handleOpenGeneratorForField}
              generatedPassword={generatedPasswordPayload}
              onConsumeGeneratedPassword={handleConsumeGeneratedPassword}
            />

            {sharedOverlays}
          </div>
        </>
      )}

      <Toast
        message={copiedMessage ?? entriesError}
        type={copiedMessage ? "info" : "error"}
      />
    </div>
  );
}

export default App;
