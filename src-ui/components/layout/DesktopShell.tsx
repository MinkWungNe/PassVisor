// ============================================================================
// File: DesktopShell.tsx
// Description: Desktop 3-column adaptive layout shell managing Sidebar,
//              resizable splitters, EntryList, Settings/EntryDetail, and modals.
// ============================================================================

import React, { lazy, Suspense } from "react";
import { BulkLabelUpdateResult, CustomCategory, EntrySortBy, SyncStatus, VaultEntry, VaultEntryHeader } from "../../types";
import { ThemeMode, ThemeTransitionOrigin } from "../../hooks/useTheme";
import { useDesktopSplitters } from "../../hooks/useDesktopSplitters";
import { TitleBar } from "../common/TitleBar";
import { Sidebar } from "../dashboard/Sidebar";
import { EntryList } from "../dashboard/EntryList";
import { EntryDetail } from "../dashboard/EntryDetail";
const SettingsView = lazy(() =>
  import("../dashboard/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const AuthenticatorView = lazy(() =>
  import("../dashboard/AuthenticatorView").then((m) => ({ default: m.AuthenticatorView }))
);
const SecurityAuditView = lazy(() =>
  import("../dashboard/SecurityAuditView").then((m) => ({ default: m.SecurityAuditView }))
);
import { EntryFormModal } from "../dashboard/EntryFormModal";
const DesktopGeneratorView = lazy(() =>
  import("../generator/DesktopGeneratorView").then((m) => ({ default: m.DesktopGeneratorView }))
);
import { ErrorBoundary } from "../common/ErrorBoundary";
import { isAndroidPlatform } from "../../utils/platform";

export interface DesktopShellProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onCreateCategory?: (name: string) => Promise<CustomCategory>;
  onRenameCategory?: (cat: CustomCategory) => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  onOpenGenerator: () => void;
  isAuthenticatorOpen: boolean;
  onOpenAuthenticator: () => void;
  onCloseAuthenticator: () => void;
  isSecurityAuditOpen: boolean;
  onOpenSecurityAudit: () => void;
  onCloseSecurityAudit: () => void;
  isGeneratorViewOpen?: boolean;
  isSettingsOpen: boolean;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onLock: () => void;
  counts: Record<string, number>;
  headers: VaultEntryHeader[];
  vaultHeaders: VaultEntryHeader[];
  selectedId: string | null;
  selectedEntry: VaultEntry | null;
  onSelectEntry: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isListLoading: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onAddNew: () => void;
  onEdit: (entry: VaultEntry) => void;
  onDeleteEntry: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  copiedFieldId: string | null;
  isFormOpen: boolean;
  editingEntry: VaultEntry | null;
  newEntryCategory?: string;
  onCloseForm: () => void;
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword: () => void;
  isPromotingFromTotp: boolean;
  isUnlocked: boolean;
  onOpenLinkedEntry: (entryId: string) => void;
  onDeleteStandaloneTotp: (entryId: string, title: string) => void;
  onToggleFavoriteStandalone: (entryId: string) => Promise<void>;
  onPromoteTotpToCard: (entry: VaultEntry) => void;
  onNotify: (message: string, type?: "info" | "error") => void;
  onVaultChanged: () => Promise<void> | void;
  onVaultDeleted?: () => Promise<void> | void;
  isTrashView: boolean;
  isSelectedEntryTrashed: boolean;
  selectedTrashedDeletedAt: number | null;
  onRestoreEntry: (id: string) => void;
  onPurgeEntry: (id: string) => void;
  onEmptyTrash: () => void;
  syncStatus?: SyncStatus | null;
  isSyncing?: boolean;
  onSyncNow?: () => Promise<void> | void;
  onRefreshSyncStatus?: () => Promise<void> | void;
  onOpenShortcuts?: () => void;
  sortBy?: EntrySortBy;
  onSortChange?: (sort: EntrySortBy) => void;
  onDuplicateEntry?: (id: string) => void;
  onBulkUpdateLabels?: (
    ids: string[],
    addLabels: string[],
    removeLabels: string[]
  ) => Promise<BulkLabelUpdateResult>;
  onBulkSoftDelete?: (ids: string[]) => Promise<number>;
  onBulkRestore?: (ids: string[]) => Promise<number>;
  sharedOverlays: React.ReactNode;
}

// ----------------------------------------------------------------------------
// 1. DesktopShell
// - Desktop 3-column adaptive layout hosting Sidebar, splitters, list, and views.
//
// Args:
//   - props: Vault state, navigation flags, CRUD callbacks, and shared overlays.
//
// Return:
//   - JSX.Element: Rendered desktop application shell with TitleBar and panes.
// ----------------------------------------------------------------------------
export const DesktopShell: React.FC<DesktopShellProps> = ({
  theme,
  onThemeChange,
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onCreateCategory,
  onRenameCategory,
  onDeleteCategory,
  onOpenGenerator,
  isAuthenticatorOpen,
  onOpenAuthenticator,
  onCloseAuthenticator,
  isSecurityAuditOpen,
  onOpenSecurityAudit,
  onCloseSecurityAudit,
  isGeneratorViewOpen = false,
  isSettingsOpen,
  onOpenSettings,
  onCloseSettings,
  onLock,
  counts,
  headers,
  vaultHeaders,
  selectedId,
  selectedEntry,
  onSelectEntry,
  searchQuery,
  onSearchChange,
  isListLoading,
  searchInputRef,
  onAddNew,
  onEdit,
  onDeleteEntry,
  onToggleFavorite,
  onCopy,
  copiedFieldId,
  isFormOpen,
  editingEntry,
  newEntryCategory,
  onCloseForm,
  onSaveEntry,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp,
  isUnlocked,
  onOpenLinkedEntry,
  onDeleteStandaloneTotp,
  onToggleFavoriteStandalone,
  onPromoteTotpToCard,
  onNotify,
  onVaultChanged,
  onVaultDeleted,
  isTrashView,
  isSelectedEntryTrashed,
  selectedTrashedDeletedAt,
  onRestoreEntry,
  onPurgeEntry,
  onEmptyTrash,
  syncStatus,
  isSyncing = false,
  onSyncNow,
  onRefreshSyncStatus,
  onOpenShortcuts,
  sortBy = "favorites_first",
  onSortChange,
  onDuplicateEntry,
  onBulkUpdateLabels,
  onBulkSoftDelete,
  onBulkRestore,
  sharedOverlays,
}) => {
  const {
    sidebarWidth,
    entryListWidth,
    isSnappingSidebar,
    isResizingSidebar,
    isResizingList,
    sidebarSplitterRef,
    listSplitterRef,
    startSidebarResize,
    startListResize,
    resetSidebarWidth,
    resetListWidth,
    nudgeSidebarWidth,
    nudgeListWidth,
  } = useDesktopSplitters();

  const isAndroid = isAndroidPlatform();
  const isFullCanvasView =
    isAuthenticatorOpen || isSecurityAuditOpen || isGeneratorViewOpen || isSettingsOpen;

  return (
    <>
      {!isAndroid && <TitleBar onOpenShortcuts={onOpenShortcuts} />}

      <div
        className={`relative flex-1 flex overflow-hidden ${
          isAndroid ? "pt-[var(--safe-top,env(safe-area-inset-top,0px))]" : ""
        }`}
      >
        <Sidebar
          width={sidebarWidth}
          isSnapping={isSnappingSidebar}
          selectedCategory={selectedCategory}
          onSelectCategory={onSelectCategory}
          customCategories={customCategories}
          onOpenCreateCategory={onOpenCreateCategory}
          onRenameCategory={onRenameCategory}
          onDeleteCategory={onDeleteCategory}
          onOpenGenerator={onOpenGenerator}
          onOpenAuthenticator={onOpenAuthenticator}
          onOpenSecurityAudit={onOpenSecurityAudit}
          onOpenSettings={onOpenSettings}
          onLock={onLock}
          isAuthenticatorActive={isAuthenticatorOpen}
          isSecurityAuditActive={isSecurityAuditOpen}
          isGeneratorActive={isGeneratorViewOpen}
          isSettingsActive={isSettingsOpen}
          counts={counts}
          syncStatus={syncStatus}
          isSyncing={isSyncing}
          onSyncNow={onSyncNow ? () => void onSyncNow() : undefined}
        />

        <div
          ref={sidebarSplitterRef}
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize sidebar"
          tabIndex={0}
          onMouseDown={startSidebarResize}
          onDoubleClick={resetSidebarWidth}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") {
              e.preventDefault();
              nudgeSidebarWidth(-16);
            } else if (e.key === "ArrowRight") {
              e.preventDefault();
              nudgeSidebarWidth(16);
            } else if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              resetSidebarWidth();
            }
          }}
          className={`group spotlight-splitter relative w-[7px] -mx-[3.5px] flex justify-center cursor-col-resize select-none shrink-0 z-20 ${
            isResizingSidebar ? "splitter-active" : ""
          }`}
        >
          <span className="splitter-line w-[1.5px] h-full pointer-events-none" />
        </div>

        <main className="flex-1 min-w-0 flex overflow-hidden">
        {!isFullCanvasView && (
          <>
            <EntryList
              width={entryListWidth}
              headers={headers}
              selectedId={selectedId}
              onSelectId={onSelectEntry}
              searchQuery={searchQuery}
              onSearchChange={onSearchChange}
              onAddNew={onAddNew}
              isLoading={isListLoading}
              searchInputRef={searchInputRef}
              isTrashMode={isTrashView}
              onEmptyTrash={onEmptyTrash}
              sortBy={sortBy}
              onSortChange={onSortChange}
              customCategories={customCategories}
              onOpenCreateCategory={onOpenCreateCategory}
              onBulkUpdateLabels={onBulkUpdateLabels}
              onBulkSoftDelete={onBulkSoftDelete}
              onBulkRestore={onBulkRestore}
            />

            <div
              ref={listSplitterRef}
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize entry list"
              tabIndex={0}
              onMouseDown={startListResize}
              onDoubleClick={resetListWidth}
              onKeyDown={(e) => {
                if (e.key === "ArrowLeft") {
                  e.preventDefault();
                  nudgeListWidth(-16);
                } else if (e.key === "ArrowRight") {
                  e.preventDefault();
                  nudgeListWidth(16);
                } else if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  resetListWidth();
                }
              }}
              className={`group spotlight-splitter relative w-[7px] -mx-[3.5px] flex justify-center cursor-col-resize select-none shrink-0 z-20 ${
                isResizingList ? "splitter-active" : ""
              }`}
            >
              <span className="splitter-line w-[1.5px] h-full pointer-events-none" />
            </div>
          </>
        )}

        {isAuthenticatorOpen ? (
          <ErrorBoundary onLock={onLock}>
            <Suspense fallback={null}>
              <AuthenticatorView
                isUnlocked={isUnlocked}
                vaultHeaders={vaultHeaders}
                copiedFieldId={copiedFieldId}
                onCopy={onCopy}
                onOpenLinkedEntry={onOpenLinkedEntry}
                onSaveEntry={onSaveEntry}
                onDeleteStandalone={onDeleteStandaloneTotp}
                onToggleFavoriteStandalone={onToggleFavoriteStandalone}
                onPromoteToCard={onPromoteTotpToCard}
                onVaultChanged={onVaultChanged}
                onNotify={onNotify}
                onClose={onCloseAuthenticator}
              />
            </Suspense>
          </ErrorBoundary>
        ) : isSecurityAuditOpen ? (
          <ErrorBoundary onLock={onLock}>
            <Suspense fallback={null}>
              <SecurityAuditView
                isUnlocked={isUnlocked}
                onOpenEntry={onOpenLinkedEntry}
                onClose={onCloseSecurityAudit}
              />
            </Suspense>
          </ErrorBoundary>
        ) : isGeneratorViewOpen ? (
          <Suspense fallback={null}>
            <DesktopGeneratorView onCopy={onCopy} />
          </Suspense>
        ) : isSettingsOpen ? (
          <Suspense fallback={null}>
            <SettingsView
              theme={theme}
              onThemeChange={onThemeChange}
              onClose={onCloseSettings}
              onCopy={onCopy}
              onNotify={onNotify}
              onVaultChanged={onVaultChanged}
              onVaultDeleted={onVaultDeleted}
              onOpenSecurityAudit={onOpenSecurityAudit}
              syncStatus={syncStatus}
              isSyncing={isSyncing}
              onSyncNow={onSyncNow}
              onRefreshSyncStatus={onRefreshSyncStatus}
            />
          </Suspense>
        ) : (
          <ErrorBoundary resetKey={selectedEntry?.id ?? null} onLock={onLock}>
            <EntryDetail
              entry={selectedEntry}
              onEdit={onEdit}
              onDelete={onDeleteEntry}
              onToggleFavorite={onToggleFavorite}
              onCopy={onCopy}
              copiedFieldId={copiedFieldId}
              onAddNew={onAddNew}
              onOpenGenerator={onOpenGenerator}
              isTrashed={isSelectedEntryTrashed}
              deletedAt={selectedTrashedDeletedAt}
              onRestore={onRestoreEntry}
              onPurge={onPurgeEntry}
              onDuplicate={onDuplicateEntry}
              onToast={(msg, variant) => onNotify(msg, variant === "error" ? "error" : "info")}
            />
          </ErrorBoundary>
        )}
        </main>

        <EntryFormModal
          isOpen={isFormOpen}
          onClose={onCloseForm}
          onSave={onSaveEntry}
          initialEntry={editingEntry}
          initialCategory={newEntryCategory}
          customCategories={customCategories}
          onCreateLabel={onCreateCategory}
          onOpenGeneratorForField={onOpenGeneratorForField}
          generatedPassword={generatedPassword}
          onConsumeGeneratedPassword={onConsumeGeneratedPassword}
          isPromotingFromTotp={isPromotingFromTotp}
        />

        {sharedOverlays}
      </div>
    </>
  );
};
