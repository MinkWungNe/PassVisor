// ============================================================================
// File: MobileShell.tsx
// Description: Mobile single-column navigation shell with MobileAppBar,
//              CategoryFilterChips, fullscreen form/detail, generator, settings,
//              and BottomNav.
// ============================================================================

import React from "react";
import { Trash2 } from "lucide-react";
import { CustomCategory, VaultEntry, VaultEntryHeader } from "../../types";
import { ThemeMode } from "../../hooks/useTheme";
import { useI18n } from "../../i18n";
import { MobileAppBar } from "../mobile/MobileAppBar";
import { BottomNav, MobileTab } from "../mobile/BottomNav";
import { CategoryFilterChips } from "../mobile/CategoryFilterChips";
import { MobileFloatingActionButton } from "../mobile/MobileFloatingActionButton";
import { MobileGeneratorView } from "../mobile/MobileGeneratorView";
import { EntryForm } from "../dashboard/EntryForm";
import { EntryDetail } from "../dashboard/EntryDetail";
import { EntryList } from "../dashboard/EntryList";
import { SettingsView } from "../dashboard/SettingsView";
import { AuthenticatorView } from "../dashboard/AuthenticatorView";
import { SecurityAuditView } from "../dashboard/SecurityAuditView";

export interface MobileShellProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
  mobileTab: MobileTab;
  onMobileTabChange: (tab: MobileTab) => void;
  isFormOpen: boolean;
  editingEntry: VaultEntry | null;
  onCloseForm: () => void;
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword: () => void;
  isPromotingFromTotp: boolean;
  selectedEntry: VaultEntry | null;
  selectedId: string | null;
  isDetailLoading: boolean;
  onClearSelectedEntry: () => void;
  onSelectEntry: (id: string) => void;
  onEdit: (entry: VaultEntry) => void;
  onDeleteEntry: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  copiedFieldId: string | null;
  onAddNew: () => void;
  onOpenGenerator: () => void;
  headers: VaultEntryHeader[];
  vaultHeaders: VaultEntryHeader[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  isListLoading: boolean;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  selectedCategory: string;
  onSelectCategory: (cat: string) => void;
  customCategories: CustomCategory[];
  onOpenCreateCategory: () => void;
  onDeleteCategory: (cat: CustomCategory) => void;
  counts: Record<string, number>;
  onLock: () => void;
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
  isSecurityAuditOpen: boolean;
  onOpenSecurityAudit: () => void;
  onCloseSecurityAudit: () => void;
  sharedOverlays: React.ReactNode;
}

export const MobileShell: React.FC<MobileShellProps> = ({
  theme,
  onThemeChange,
  mobileTab,
  onMobileTabChange,
  isFormOpen,
  editingEntry,
  onCloseForm,
  onSaveEntry,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp,
  selectedEntry,
  selectedId,
  isDetailLoading,
  onClearSelectedEntry,
  onSelectEntry,
  onEdit,
  onDeleteEntry,
  onToggleFavorite,
  onCopy,
  copiedFieldId,
  onAddNew,
  onOpenGenerator,
  headers,
  vaultHeaders,
  searchQuery,
  onSearchChange,
  isListLoading,
  searchInputRef,
  selectedCategory,
  onSelectCategory,
  customCategories,
  onOpenCreateCategory,
  onDeleteCategory,
  counts,
  onLock,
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
  isSecurityAuditOpen,
  onOpenSecurityAudit,
  onCloseSecurityAudit,
  sharedOverlays,
}) => {
  const { t } = useI18n();

  const mobileTitle = isFormOpen
    ? editingEntry && !isPromotingFromTotp
      ? t("mobile.editCard")
      : t("mobile.addCard")
    : selectedEntry
    ? t("mobile.cardDetail")
    : isSecurityAuditOpen
    ? t("health.title")
    : mobileTab === "authenticator"
    ? t("auth2fa.title")
    : mobileTab === "generator"
    ? t("gen.title")
    : mobileTab === "settings"
    ? t("nav.settings")
    : t("nav.vault");

  return (
    <>
      <MobileAppBar
        title={mobileTitle}
        showBack={Boolean(isFormOpen || selectedEntry || isSecurityAuditOpen)}
        onBack={() => {
          if (isFormOpen) {
            onCloseForm();
          } else if (selectedEntry) {
            onClearSelectedEntry();
          } else if (isSecurityAuditOpen) {
            onCloseSecurityAudit();
          }
        }}
        onLock={onLock}
      />

      <main className="relative flex-1 overflow-hidden flex flex-col">
        {isFormOpen ? (
          <div className="flex-1 overflow-y-auto animate-view-fade">
            <EntryForm
              initialEntry={editingEntry}
              customCategories={customCategories}
              onSave={onSaveEntry}
              onCancel={onCloseForm}
              onOpenGeneratorForField={onOpenGeneratorForField}
              generatedPassword={generatedPassword}
              onConsumeGeneratedPassword={onConsumeGeneratedPassword}
              isMobilePage={true}
              isPromotingFromTotp={isPromotingFromTotp}
            />
          </div>
        ) : selectedEntry ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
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
              isMobile={true}
              isTrashed={isSelectedEntryTrashed}
              deletedAt={selectedTrashedDeletedAt}
              onRestore={onRestoreEntry}
              onPurge={onPurgeEntry}
            />
          </div>
        ) : isSecurityAuditOpen ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <SecurityAuditView
              isUnlocked={isUnlocked}
              onOpenEntry={onOpenLinkedEntry}
              onClose={onCloseSecurityAudit}
              isMobile={true}
            />
          </div>
        ) : mobileTab === "vault" ? (
          <div className="flex-1 flex flex-col overflow-hidden relative animate-view-fade">
            <div className="flex-1 overflow-hidden">
              <EntryList
                width="100%"
                headers={headers}
                selectedId={selectedId}
                onSelectId={onSelectEntry}
                searchQuery={searchQuery}
                onSearchChange={onSearchChange}
                onAddNew={onAddNew}
                isLoading={isListLoading}
                searchInputRef={searchInputRef}
                isMobile={true}
                isTrashMode={isTrashView}
                onEmptyTrash={onEmptyTrash}
                afterSearch={
                  <>
                    <CategoryFilterChips
                      selectedCategory={selectedCategory}
                      onSelectCategory={onSelectCategory}
                      customCategories={customCategories}
                      onOpenCreateCategory={onOpenCreateCategory}
                      onDeleteCategory={onDeleteCategory}
                      counts={counts}
                    />
                    {isTrashView && headers.length > 0 && (
                      <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
                          {t("trash.itemsCount", { count: headers.length })}
                        </span>
                        <button
                          type="button"
                          onClick={onEmptyTrash}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 active:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>{t("trash.emptyBtn")}</span>
                        </button>
                      </div>
                    )}
                  </>
                }
              />
            </div>

            {!isTrashView && <MobileFloatingActionButton onClick={onAddNew} />}
          </div>
        ) : mobileTab === "authenticator" ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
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
              isMobile={true}
            />
          </div>
        ) : mobileTab === "generator" ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <MobileGeneratorView onCopy={onCopy} />
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <SettingsView
              theme={theme}
              onThemeChange={onThemeChange}
              onClose={() => onMobileTabChange("vault")}
              onNotify={onNotify}
              onVaultChanged={onVaultChanged}
              onOpenSecurityAudit={onOpenSecurityAudit}
              isMobile={true}
            />
          </div>
        )}

        {sharedOverlays}
      </main>

      {!selectedEntry && !isFormOpen && !isSecurityAuditOpen && (
        <BottomNav currentTab={mobileTab} onTabChange={onMobileTabChange} />
      )}
    </>
  );
};
