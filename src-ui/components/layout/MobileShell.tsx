// ============================================================================
// File: MobileShell.tsx
// Description: Mobile single-column navigation shell with MobileAppBar,
//              CategoryFilterChips, fullscreen form/2FA/settings sub-pages, and
//              BottomNav.
// ============================================================================

import React, { lazy, Suspense, useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { BuiltinTemplate, BulkLabelUpdateResult, CustomCategory, EntrySortBy, isBuiltinTemplate, SyncStatus, VaultEntry, VaultEntryHeader } from "../../types";
import { ThemeMode, ThemeTransitionOrigin } from "../../hooks/useTheme";
import { useI18n } from "../../i18n";
import { MobileAppBar } from "../mobile/MobileAppBar";
import { BottomNav, MobileTab } from "../mobile/BottomNav";
import { CategoryFilterChips } from "../mobile/CategoryFilterChips";
import { VaultFabSpeedDial } from "../mobile/VaultFabSpeedDial";
const MobileGeneratorView = lazy(() =>
  import("../mobile/MobileGeneratorView").then((m) => ({ default: m.MobileGeneratorView }))
);
import { EntryForm } from "../dashboard/EntryForm";
import { TemplatePickerContent } from "../dashboard/TemplatePickerContent";
import { EntryDetail } from "../dashboard/EntryDetail";
import { EntryList } from "../dashboard/EntryList";
import type { MobileSettingsSection } from "../dashboard/SettingsView";
const SettingsView = lazy(() =>
  import("../dashboard/SettingsView").then((m) => ({ default: m.SettingsView }))
);
const AuthenticatorView = lazy(() =>
  import("../dashboard/AuthenticatorView").then((m) => ({ default: m.AuthenticatorView }))
);
import { TotpForm } from "../dashboard/TotpForm";
const SecurityAuditView = lazy(() =>
  import("../dashboard/SecurityAuditView").then((m) => ({ default: m.SecurityAuditView }))
);
import { ErrorBoundary } from "../common/ErrorBoundary";

export interface MobileShellProps {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode, origin?: ThemeTransitionOrigin) => void;
  mobileTab: MobileTab;
  onMobileTabChange: (tab: MobileTab) => void;
  mobileSettingsSection: MobileSettingsSection | null;
  onMobileSettingsSectionChange: (section: MobileSettingsSection | null) => void;
  isFormOpen: boolean;
  editingEntry: VaultEntry | null;
  newEntryCategory?: string;
  onCloseForm: () => void;
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword: () => void;
  isPromotingFromTotp: boolean;
  isTotpFormOpen: boolean;
  editingTotpEntry: VaultEntry | null;
  initialTotpSecret?: string;
  onOpenAddTotp: (initialSecret?: string) => void;
  onOpenEditTotp: (entry: VaultEntry) => void;
  onCloseTotpForm: () => void;
  selectedEntry: VaultEntry | null;
  selectedId: string | null;
  onClearSelectedEntry: () => void;
  onSelectEntry: (id: string) => void;
  onEdit: (entry: VaultEntry) => void;
  onDeleteEntry: (id: string) => void;
  onToggleFavorite: (id: string) => void;
  onCopy: (text: string, fieldId?: string, isSensitive?: boolean) => void;
  copiedFieldId: string | null;
  onAddNew: (category?: string) => void;
  isFabOpen: boolean;
  onFabOpenChange: (open: boolean) => void;
  isFabSheetOpen: boolean;
  onFabSheetOpenChange: (open: boolean) => void;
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
  onCreateCategory?: (name: string) => Promise<CustomCategory>;
  onRenameCategory?: (cat: CustomCategory) => void;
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
  onVaultDeleted?: () => Promise<void> | void;
  isTrashView: boolean;
  isSelectedEntryTrashed: boolean;
  selectedTrashedDeletedAt: number | null;
  onRestoreEntry: (id: string) => void;
  onPurgeEntry: (id: string) => void;
  onEmptyTrash: () => void;
  isSecurityAuditOpen: boolean;
  onOpenSecurityAudit: () => void;
  onCloseSecurityAudit: () => void;
  syncStatus?: SyncStatus | null;
  isSyncing?: boolean;
  onSyncNow?: () => Promise<void> | void;
  onRefreshSyncStatus?: () => Promise<void> | void;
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
// 1. MobileShell
// - Mobile single-column layout managing AppBar, sub-pages, FAB, and BottomNav.
//
// Args:
//   - props: Mobile tab state, vault data, CRUD callbacks, and shared overlays.
//
// Return:
//   - JSX.Element: Rendered mobile navigation shell and active sub-view.
// ----------------------------------------------------------------------------
export const MobileShell: React.FC<MobileShellProps> = ({
  theme,
  onThemeChange,
  mobileTab,
  onMobileTabChange,
  mobileSettingsSection,
  onMobileSettingsSectionChange,
  isFormOpen,
  editingEntry,
  newEntryCategory,
  onCloseForm,
  onSaveEntry,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp,
  isTotpFormOpen,
  editingTotpEntry,
  initialTotpSecret,
  onOpenAddTotp,
  onOpenEditTotp,
  onCloseTotpForm,
  selectedEntry,
  selectedId,
  onClearSelectedEntry,
  onSelectEntry,
  onEdit,
  onDeleteEntry,
  onToggleFavorite,
  onCopy,
  copiedFieldId,
  onAddNew,
  isFabOpen,
  onFabOpenChange,
  isFabSheetOpen,
  onFabSheetOpenChange,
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
  onCreateCategory,
  onRenameCategory,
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
  onVaultDeleted,
  isTrashView,
  isSelectedEntryTrashed,
  selectedTrashedDeletedAt,
  onRestoreEntry,
  onPurgeEntry,
  onEmptyTrash,
  isSecurityAuditOpen,
  onOpenSecurityAudit,
  onCloseSecurityAudit,
  syncStatus,
  isSyncing = false,
  onSyncNow,
  onRefreshSyncStatus,
  sortBy = "favorites_first",
  onSortChange,
  onDuplicateEntry,
  onBulkUpdateLabels,
  onBulkSoftDelete,
  onBulkRestore,
  sharedOverlays,
}) => {
  const { t } = useI18n();
  const [isMobileFormBusy, setIsMobileFormBusy] = useState(false);
  const [pickedTemplate, setPickedTemplate] = useState<BuiltinTemplate | null>(() =>
    isFormOpen && !editingEntry && !isPromotingFromTotp && newEntryCategory && isBuiltinTemplate(newEntryCategory)
      ? (newEntryCategory as BuiltinTemplate)
      : null
  );
  const [previousTemplate, setPreviousTemplate] = useState<BuiltinTemplate | null>(null);

  useEffect(() => {
    if (!isFormOpen && !isTotpFormOpen) {
      setIsMobileFormBusy(false);
    }
  }, [isFormOpen, isTotpFormOpen]);

  useEffect(() => {
    if (!isFormOpen) {
      setPickedTemplate(null);
      setPreviousTemplate(null);
      return;
    }
    if (!editingEntry && !isPromotingFromTotp && newEntryCategory && isBuiltinTemplate(newEntryCategory)) {
      setPickedTemplate(newEntryCategory as BuiltinTemplate);
    }
  }, [isFormOpen, editingEntry, isPromotingFromTotp, newEntryCategory]);

  const showMobileTemplatePicker =
    isFormOpen && !editingEntry && !isPromotingFromTotp && pickedTemplate === null;

  // --------------------------------------------------------------------------
  // Handler: settingsSectionTitle
  // - Resolves localized AppBar title for the active mobile settings sub-page.
  // --------------------------------------------------------------------------
  const settingsSectionTitle = (sec: MobileSettingsSection): string => {
    switch (sec) {
      case "appearance":
        return t("settings.menuAppearance");
      case "security":
        return t("settings.menuSecurity");
      case "autofill":
        return t("settings.menuAutofill");
      case "sync":
        return t("settings.menuSync");
      case "data":
        return t("settings.menuDataHealth");
      case "about":
        return t("settings.menuAbout");
    }
  };

  const isInSettingsSubPage =
    mobileTab === "settings" && mobileSettingsSection !== null && !isSecurityAuditOpen;

  const mobileTitle = isFormOpen
    ? editingEntry && !isPromotingFromTotp
      ? t("mobile.editCard")
      : t("mobile.addCard")
    : isTotpFormOpen
    ? editingTotpEntry
      ? t("auth2fa.editTitle")
      : t("auth2fa.addTitle")
    : selectedEntry
    ? t("mobile.cardDetail")
    : isSecurityAuditOpen
    ? t("health.title")
    : isInSettingsSubPage && mobileSettingsSection
    ? settingsSectionTitle(mobileSettingsSection)
    : mobileTab === "authenticator"
    ? t("auth2fa.title")
    : mobileTab === "generator"
    ? t("gen.title")
    : mobileTab === "settings"
    ? t("nav.settings")
    : isTrashView
    ? t("cat.trash")
    : t("nav.vault");

  const showBack = Boolean(
    isFormOpen ||
      isTotpFormOpen ||
      selectedEntry ||
      isSecurityAuditOpen ||
      isInSettingsSubPage ||
      (mobileTab === "vault" && isTrashView)
  );

  return (
    <>
      <MobileAppBar
        title={mobileTitle}
        showBack={showBack}
        onBack={() => {
          if (isFormOpen) {
            if (isMobileFormBusy) return;
            if (showMobileTemplatePicker && previousTemplate) {
              setPickedTemplate(previousTemplate);
              setPreviousTemplate(null);
              return;
            }
            onCloseForm();
          } else if (isTotpFormOpen) {
            if (isMobileFormBusy) return;
            onCloseTotpForm();
          } else if (selectedEntry) {
            onClearSelectedEntry();
          } else if (isSecurityAuditOpen) {
            onCloseSecurityAudit();
          } else if (isInSettingsSubPage) {
            onMobileSettingsSectionChange(null);
          } else if (mobileTab === "vault" && isTrashView) {
            onSelectCategory("all");
          }
        }}
        onOpenTrash={
          mobileTab === "vault" && !isTrashView ? () => onSelectCategory("trash") : undefined
        }
        trashCount={counts.trash ?? 0}
        onLock={onLock}
        syncStatus={syncStatus}
        isSyncing={isSyncing}
        onSyncNow={onSyncNow ? () => void onSyncNow() : undefined}
      />

      <main className="relative flex-1 overflow-hidden flex flex-col">
        {showMobileTemplatePicker ? (
          <div className="flex-1 overflow-y-auto animate-view-fade">
            <TemplatePickerContent
              isMobilePage={true}
              onSelectTemplate={(template) => {
                setPreviousTemplate(null);
                setPickedTemplate(template);
              }}
            />
          </div>
        ) : isFormOpen ? (
          <div className="flex-1 overflow-y-auto animate-view-fade">
            <EntryForm
              key={pickedTemplate ?? editingEntry?.id ?? "mobile-form"}
              initialEntry={editingEntry}
              initialTemplate={pickedTemplate}
              initialCategory={pickedTemplate ?? newEntryCategory}
              onChangeTemplate={
                !editingEntry && !isPromotingFromTotp
                  ? () => {
                      setPreviousTemplate(pickedTemplate);
                      setPickedTemplate(null);
                    }
                  : undefined
              }
              customCategories={customCategories}
              onCreateLabel={onCreateCategory}
              onSave={onSaveEntry}
              onCancel={onCloseForm}
              onOpenGeneratorForField={onOpenGeneratorForField}
              generatedPassword={generatedPassword}
              onConsumeGeneratedPassword={onConsumeGeneratedPassword}
              isMobilePage={true}
              isPromotingFromTotp={isPromotingFromTotp}
              onSavingChange={setIsMobileFormBusy}
            />
          </div>
        ) : isTotpFormOpen ? (
          <div className="flex-1 overflow-y-auto animate-view-fade">
            <TotpForm
              editingEntry={editingTotpEntry}
              initialSecret={initialTotpSecret}
              vaultHeaders={vaultHeaders}
              onSaveEntry={onSaveEntry}
              onPromoteToCard={onPromoteTotpToCard}
              onVaultChanged={onVaultChanged}
              onNotify={onNotify}
              onCancel={onCloseTotpForm}
              onBusyChange={setIsMobileFormBusy}
              isMobilePage={true}
            />
          </div>
        ) : selectedEntry ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <ErrorBoundary resetKey={selectedEntry.id} onLock={onLock}>
              <EntryDetail
                entry={selectedEntry}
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
                onDuplicate={onDuplicateEntry}
                onToast={(msg, variant) => onNotify(msg, variant === "error" ? "error" : "info")}
              />
            </ErrorBoundary>
          </div>
        ) : isSecurityAuditOpen ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <ErrorBoundary onLock={onLock}>
              <Suspense fallback={null}>
                <SecurityAuditView
                  isUnlocked={isUnlocked}
                  onOpenEntry={onOpenLinkedEntry}
                  onClose={onCloseSecurityAudit}
                  isMobile={true}
                />
              </Suspense>
            </ErrorBoundary>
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
                sortBy={sortBy}
                onSortChange={onSortChange}
                customCategories={customCategories}
                onOpenCreateCategory={onOpenCreateCategory}
                onBulkUpdateLabels={onBulkUpdateLabels}
                onBulkSoftDelete={onBulkSoftDelete}
                onBulkRestore={onBulkRestore}
                afterSearch={
                  <>
                    {!isTrashView && (
                      <CategoryFilterChips
                        selectedCategory={selectedCategory}
                        onSelectCategory={onSelectCategory}
                        customCategories={customCategories}
                        onOpenCreateCategory={onOpenCreateCategory}
                        onRenameCategory={onRenameCategory}
                        onDeleteCategory={onDeleteCategory}
                        counts={counts}
                      />
                    )}
                    {isTrashView && headers.length > 0 && (
                      <div className="px-3 py-2 border-b border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950 flex items-center justify-between gap-2 min-w-0">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 truncate min-w-0">
                          {t("trash.itemsCount", { count: headers.length })}
                        </span>
                        <button
                          type="button"
                          onClick={onEmptyTrash}
                          className="shrink-0 whitespace-nowrap flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-xs font-semibold bg-rose-500/10 text-rose-600 dark:text-rose-400 active:bg-rose-500/20 cursor-pointer"
                        >
                          <Trash2 size={12} className="shrink-0" />
                          <span>{t("trash.emptyBtn")}</span>
                        </button>
                      </div>
                    )}
                  </>
                }
              />
            </div>

            {!isTrashView && (
              <VaultFabSpeedDial
                customCategories={customCategories}
                isOpen={isFabOpen}
                onOpenChange={onFabOpenChange}
                isSheetOpen={isFabSheetOpen}
                onSheetOpenChange={onFabSheetOpenChange}
                onSelectCategory={(cat) => onAddNew(cat)}
              />
            )}
          </div>
        ) : mobileTab === "authenticator" ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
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
                  onOpenAddTotp={onOpenAddTotp}
                  onOpenEditTotp={onOpenEditTotp}
                  isMobile={true}
                />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : mobileTab === "generator" ? (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <Suspense fallback={null}>
              <MobileGeneratorView onCopy={onCopy} />
            </Suspense>
          </div>
        ) : (
          <div className="flex-1 flex flex-col overflow-hidden animate-view-fade">
            <Suspense fallback={null}>
              <SettingsView
                theme={theme}
                onThemeChange={onThemeChange}
                onClose={() => onMobileTabChange("vault")}
                onCopy={onCopy}
                onNotify={onNotify}
                onVaultChanged={onVaultChanged}
                onVaultDeleted={onVaultDeleted}
                onOpenSecurityAudit={onOpenSecurityAudit}
                syncStatus={syncStatus}
                isSyncing={isSyncing}
                onSyncNow={onSyncNow}
                onRefreshSyncStatus={onRefreshSyncStatus}
                isMobile={true}
                mobileSection={mobileSettingsSection}
                onMobileSectionChange={onMobileSettingsSectionChange}
              />
            </Suspense>
          </div>
        )}

        {sharedOverlays}
      </main>

      {!selectedEntry &&
        !isFormOpen &&
        !isTotpFormOpen &&
        !isSecurityAuditOpen &&
        !isInSettingsSubPage && (
          <BottomNav currentTab={mobileTab} onTabChange={onMobileTabChange} />
        )}
    </>
  );
};
