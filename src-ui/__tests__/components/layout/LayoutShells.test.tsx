import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { DesktopShell } from "../../../components/layout/DesktopShell";
import { MobileShell } from "../../../components/layout/MobileShell";
import { I18nProvider } from "../../../i18n";

vi.mock("../../../services/tauriApi", () => ({
  isTauri: vi.fn(() => false),
  listEntryAttachments: vi.fn(async () => []),
  listTotpItems: vi.fn(async () => []),
  getSyncStatus: vi.fn(async () => null),
  getBiometricAvailability: vi.fn(async () => ({ available: false, reason: "unsupported" })),
  getRecoveryKeyStatus: vi.fn(async () => ({ enabled: false })),
  getMinimizeToTray: vi.fn(async () => false),
  getExtensionHostStatus: vi.fn(async () => ({ registered: false })),
}));

describe("Layout Shells (DesktopShell & MobileShell)", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("DesktopShell renders Sidebar, EntryList, and shared overlays", () => {
    render(
      <I18nProvider>
        <DesktopShell
          theme="dark"
          onThemeChange={vi.fn()}
          selectedCategory="all"
          onSelectCategory={vi.fn()}
          customCategories={[]}
          onOpenCreateCategory={vi.fn()}
          onDeleteCategory={vi.fn()}
          onOpenGenerator={vi.fn()}
          isAuthenticatorOpen={false}
          onOpenAuthenticator={vi.fn()}
          onCloseAuthenticator={vi.fn()}
          isSecurityAuditOpen={false}
          onOpenSecurityAudit={vi.fn()}
          onCloseSecurityAudit={vi.fn()}
          isSettingsOpen={false}
          onOpenSettings={vi.fn()}
          onCloseSettings={vi.fn()}
          onLock={vi.fn()}
          counts={{ all: 0 }}
          headers={[]}
          vaultHeaders={[]}
          selectedId={null}
          selectedEntry={null}
          onSelectEntry={vi.fn()}
          searchQuery=""
          onSearchChange={vi.fn()}
          isListLoading={false}
          searchInputRef={createRef<HTMLInputElement>()}
          onAddNew={vi.fn()}
          onEdit={vi.fn()}
          onDeleteEntry={vi.fn()}
          onToggleFavorite={vi.fn()}
          onCopy={vi.fn()}
          copiedFieldId={null}
          isFormOpen={false}
          editingEntry={null}
          onCloseForm={vi.fn()}
          onSaveEntry={vi.fn(async () => true)}
          onOpenGeneratorForField={vi.fn()}
          generatedPassword={null}
          onConsumeGeneratedPassword={vi.fn()}
          isPromotingFromTotp={false}
          isUnlocked={true}
          onOpenLinkedEntry={vi.fn()}
          onDeleteStandaloneTotp={vi.fn()}
          onToggleFavoriteStandalone={vi.fn(async () => {})}
          onPromoteTotpToCard={vi.fn()}
          onNotify={vi.fn()}
          onVaultChanged={vi.fn()}
          isTrashView={false}
          isSelectedEntryTrashed={false}
          selectedTrashedDeletedAt={null}
          onRestoreEntry={vi.fn()}
          onPurgeEntry={vi.fn()}
          onEmptyTrash={vi.fn()}
          sharedOverlays={<div data-testid="shared-overlay" />}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("shared-overlay")).toBeTruthy();
    expect(screen.getByText("Lock Vault")).toBeTruthy();
  });

  it("MobileShell renders MobileAppBar, BottomNav, and shared overlays", () => {
    render(
      <I18nProvider>
        <MobileShell
          theme="dark"
          onThemeChange={vi.fn()}
          mobileTab="vault"
          onMobileTabChange={vi.fn()}
          mobileSettingsSection={null}
          onMobileSettingsSectionChange={vi.fn()}
          isFormOpen={false}
          editingEntry={null}
          onCloseForm={vi.fn()}
          onSaveEntry={vi.fn(async () => true)}
          onOpenGeneratorForField={vi.fn()}
          generatedPassword={null}
          onConsumeGeneratedPassword={vi.fn()}
          isPromotingFromTotp={false}
          isTotpFormOpen={false}
          editingTotpEntry={null}
          onOpenAddTotp={vi.fn()}
          onOpenEditTotp={vi.fn()}
          onCloseTotpForm={vi.fn()}
          selectedEntry={null}
          selectedId={null}
          onClearSelectedEntry={vi.fn()}
          onSelectEntry={vi.fn()}
          onEdit={vi.fn()}
          onDeleteEntry={vi.fn()}
          onToggleFavorite={vi.fn()}
          onCopy={vi.fn()}
          copiedFieldId={null}
          onAddNew={vi.fn()}
          isFabOpen={false}
          onFabOpenChange={vi.fn()}
          isFabSheetOpen={false}
          onFabSheetOpenChange={vi.fn()}
          onOpenGenerator={vi.fn()}
          headers={[]}
          vaultHeaders={[]}
          searchQuery=""
          onSearchChange={vi.fn()}
          isListLoading={false}
          searchInputRef={createRef<HTMLInputElement>()}
          selectedCategory="all"
          onSelectCategory={vi.fn()}
          customCategories={[]}
          onOpenCreateCategory={vi.fn()}
          onDeleteCategory={vi.fn()}
          counts={{ all: 0 }}
          onLock={vi.fn()}
          isUnlocked={true}
          onOpenLinkedEntry={vi.fn()}
          onDeleteStandaloneTotp={vi.fn()}
          onToggleFavoriteStandalone={vi.fn(async () => {})}
          onPromoteTotpToCard={vi.fn()}
          onNotify={vi.fn()}
          onVaultChanged={vi.fn()}
          isTrashView={false}
          isSelectedEntryTrashed={false}
          selectedTrashedDeletedAt={null}
          onRestoreEntry={vi.fn()}
          onPurgeEntry={vi.fn()}
          onEmptyTrash={vi.fn()}
          isSecurityAuditOpen={false}
          onOpenSecurityAudit={vi.fn()}
          onCloseSecurityAudit={vi.fn()}
          sharedOverlays={<div data-testid="mobile-shared-overlay" />}
        />
      </I18nProvider>
    );

    expect(screen.getByTestId("mobile-shared-overlay")).toBeTruthy();
    expect(screen.getByRole("navigation", { name: "Bottom Navigation" })).toBeTruthy();
  });
});
