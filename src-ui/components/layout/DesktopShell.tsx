// ============================================================================
// File: DesktopShell.tsx
// Description: Desktop 3-column adaptive layout shell managing Sidebar,
//              resizable splitters, EntryList, Settings/EntryDetail, and modals.
// ============================================================================

import React from "react";
import { CustomCategory, VaultEntry, VaultEntryHeader } from "../../types";
import { ThemeMode } from "../../hooks/useTheme";
import { useDesktopSplitters } from "../../hooks/useDesktopSplitters";
import { TitleBar } from "../common/TitleBar";
import { Sidebar } from "../dashboard/Sidebar";
import { EntryList } from "../dashboard/EntryList";
import { EntryDetail } from "../dashboard/EntryDetail";
import { SettingsView } from "../dashboard/SettingsView";
import { AuthenticatorView } from "../dashboard/AuthenticatorView";
import { SecurityAuditView } from "../dashboard/SecurityAuditView";
import { EntryFormModal } from "../dashboard/EntryFormModal";

export interface DesktopShellProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  onOpenGenerator: () => void;
  isAuthenticatorOpen: boolean;
  onOpenAuthenticator: () => void;
  onCloseAuthenticator: () => void;
  isSecurityAuditOpen: boolean;
  onOpenSecurityAudit: () => void;
  onCloseSecurityAudit: () => void;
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
  isDetailLoading: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  onAddNew: () => void;
  onEdit: (entry: VaultEntry) => void;
  onDeleteEntry: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  copiedFieldId: string | null;
  isFormOpen: boolean;
  editingEntry: VaultEntry | null;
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
  isTrashView: boolean;
  isSelectedEntryTrashed: boolean;
  selectedTrashedDeletedAt: number | null;
  onRestoreEntry: (id: string) => void;
  onPurgeEntry: (id: string) => void;
  onEmptyTrash: () => void;
  sharedOverlays: React.ReactNode;
}

export const DesktopShell: React.FC<DesktopShellProps> = ({
  theme,
  onThemeChange,
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onDeleteCategory,
  onOpenGenerator,
  isAuthenticatorOpen,
  onOpenAuthenticator,
  onCloseAuthenticator,
  isSecurityAuditOpen,
  onOpenSecurityAudit,
  onCloseSecurityAudit,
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
  isDetailLoading,
  searchInputRef,
  onAddNew,
  onEdit,
  onDeleteEntry,
  onToggleFavorite,
  onCopy,
  copiedFieldId,
  isFormOpen,
  editingEntry,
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
  isTrashView,
  isSelectedEntryTrashed,
  selectedTrashedDeletedAt,
  onRestoreEntry,
  onPurgeEntry,
  onEmptyTrash,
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
  } = useDesktopSplitters();

  return (
    <>
      <TitleBar />

      <div className="relative flex-1 flex overflow-hidden">
        <Sidebar
          width={sidebarWidth}
          isSnapping={isSnappingSidebar}
          selectedCategory={selectedCategory}
          onSelectCategory={onSelectCategory}
          customCategories={customCategories}
          onOpenCreateCategory={onOpenCreateCategory}
          onDeleteCategory={onDeleteCategory}
          onOpenGenerator={onOpenGenerator}
          onOpenAuthenticator={onOpenAuthenticator}
          onOpenSecurityAudit={onOpenSecurityAudit}
          onOpenSettings={onOpenSettings}
          onLock={onLock}
          isAuthenticatorActive={isAuthenticatorOpen}
          isSecurityAuditActive={isSecurityAuditOpen}
          isSettingsActive={isSettingsOpen}
          counts={counts}
        />

        <div
          ref={sidebarSplitterRef}
          onMouseDown={startSidebarResize}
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
          onSelectId={onSelectEntry}
          searchQuery={searchQuery}
          onSearchChange={onSearchChange}
          onAddNew={onAddNew}
          isLoading={isListLoading}
          searchInputRef={searchInputRef}
          isTrashMode={isTrashView}
          onEmptyTrash={onEmptyTrash}
        />

        <div
          ref={listSplitterRef}
          onMouseDown={startListResize}
          className={`group spotlight-splitter relative w-[7px] -mx-[3.5px] flex justify-center cursor-col-resize select-none shrink-0 z-20 ${
            isResizingList ? "splitter-active" : ""
          }`}
        >
          <span className="splitter-line w-[1.5px] h-full pointer-events-none" />
        </div>

        {isAuthenticatorOpen ? (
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
        ) : isSecurityAuditOpen ? (
          <SecurityAuditView
            isUnlocked={isUnlocked}
            onOpenEntry={onOpenLinkedEntry}
            onClose={onCloseSecurityAudit}
          />
        ) : isSettingsOpen ? (
          <SettingsView
            theme={theme}
            onThemeChange={onThemeChange}
            onClose={onCloseSettings}
            onNotify={onNotify}
            onVaultChanged={onVaultChanged}
            onOpenSecurityAudit={onOpenSecurityAudit}
          />
        ) : (
          <EntryDetail
            entry={selectedEntry}
            isLoading={isDetailLoading}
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
          />
        )}

        <EntryFormModal
          isOpen={isFormOpen}
          onClose={onCloseForm}
          onSave={onSaveEntry}
          initialEntry={editingEntry}
          customCategories={customCategories}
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
