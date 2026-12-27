# PassVisor UI Test Coverage Checklist

Danh sách theo dõi toàn bộ file giao diện (`src-ui/components/`) và các module hỗ trợ (`hooks/`, `i18n/`, `services/`) cùng file test tương ứng trong `src-ui/__tests__/`.

---

## 1. Giao diện xác thực (`components/auth/`)

- [x] `JoinSyncModal.tsx` → `components/auth/JoinSyncModal.test.tsx`
- [x] `LockScreen.tsx` → `components/auth/LockScreen.test.tsx`
- [x] `RecoveryUnlockModal.tsx` → `components/auth/RecoveryUnlockModal.test.tsx`
- [x] `SetupScreen.tsx` → `components/auth/SetupScreen.test.tsx`

## 2. Component dùng chung (`components/common/`)

- [x] `Button.tsx` → `components/common/CommonUi.test.tsx`
- [x] `categoryIcon.tsx` → `components/common/CommonUi.test.tsx`
- [x] `FormErrorSlot.tsx` → `components/common/CommonUi.test.tsx`
- [x] `GoogleDriveIcon.tsx` → `components/common/CommonUi.test.tsx`
- [x] `Input.tsx` → `components/common/CommonUi.test.tsx`
- [x] `KeyboardShortcutsModal.tsx` → `components/common/KeyboardShortcutsModal.test.tsx`
- [x] `LabelIcon.tsx` → `components/common/CommonUi.test.tsx`
- [x] `Modal.tsx` → `components/common/Modal.test.tsx`
- [x] `OneDriveIcon.tsx` → `components/common/CommonUi.test.tsx`
- [x] `RubberBandGlowBars.tsx` → `components/common/CommonUi.test.tsx`
- [x] `SearchBar.tsx` → `components/common/CommonUi.test.tsx`
- [x] `Select.tsx` → `components/common/Select.test.tsx`
- [x] `SpotlightBorder.tsx` → `components/common/CommonUi.test.tsx`
- [x] `TitleBar.tsx` → `components/common/KeyboardShortcutsModal.test.tsx` (test nút shortcuts & fallback non-Tauri)
- [x] `Toast.tsx` → `components/common/Toast.test.tsx`
- [x] `Tooltip.tsx` → `components/common/Tooltip.test.tsx`

## 3. Giao diện chính (`components/dashboard/`)

- [x] `AddEditTotpModal.tsx` → `components/dashboard/DashboardModals.test.tsx`
- [x] `AndroidAppPickerModal.tsx` → `components/dashboard/DashboardModals.test.tsx`
- [x] `AuthenticatorView.tsx` → `components/dashboard/AuthenticatorView.test.tsx`
- [x] `BackupImportModal.tsx` → `components/dashboard/BackupImportModal.test.tsx`
- [x] `ChangePasswordModal.tsx` → `components/dashboard/ChangePasswordModal.test.tsx`
- [x] `CreateCategoryModal.tsx` → `components/dashboard/CreateCategoryModal.test.tsx`
- [x] `EntryDetail.tsx` → `components/dashboard/EntryDetail.test.tsx`
- [x] `EntryForm.tsx` → `components/dashboard/EntryForm.test.tsx`
- [x] `EntryFormModal.tsx` → `components/dashboard/v070Features.test.tsx`
- [x] `EntryList.tsx` → `components/dashboard/EntryList.test.tsx`
- [x] `LabelBar.tsx` → `components/dashboard/LabelsUi.test.tsx`
- [x] `LabelPickerModal.tsx` → `components/dashboard/LabelsUi.test.tsx`
- [x] `LabelStyleControls.tsx` → `components/dashboard/LabelsUi.test.tsx`
- [x] `QrScannerModal.tsx` → `components/dashboard/DashboardModals.test.tsx`
- [x] `RenameCategoryModal.tsx` → `components/dashboard/RenameCategoryModal.test.tsx`
- [x] `SecurityAuditView.tsx` → `components/dashboard/SecurityAuditView.test.tsx`
- [x] `SettingsView.tsx` → `components/dashboard/SettingsView.test.tsx`
- [x] `Sidebar.tsx` → `components/dashboard/Sidebar.test.tsx`
- [x] `SyncSettingsModal.tsx` → `components/dashboard/SyncSettingsModal.test.tsx`
- [x] `TemplatePickerContent.tsx` → `components/dashboard/DashboardModals.test.tsx`
- [x] `TotpFieldView.tsx` → `components/dashboard/TotpFieldView.test.tsx`
- [x] `TotpForm.tsx` → `components/dashboard/TotpForm.test.tsx`

## 4. Trình tạo mật khẩu (`components/generator/`)

- [x] `DesktopGeneratorView.tsx` → `components/generator/PasswordGenerator.test.tsx`
- [x] `PasswordGeneratorContent.tsx` → `components/generator/PasswordGenerator.test.tsx`
- [x] `PasswordGeneratorModal.tsx` → `components/generator/PasswordGenerator.test.tsx`

## 5. Khung bố cục & Tray (`components/layout/`)

- [x] `DesktopShell.tsx` → `components/layout/LayoutShells.test.tsx`
- [x] `MobileShell.tsx` → `components/layout/LayoutShells.test.tsx`
- [x] `TrayMenuPopup.tsx` → `components/layout/TrayMenuPopup.test.tsx`

## 6. Giao diện Mobile (`components/mobile/`)

- [x] `BottomNav.tsx` → `components/mobile/MobileComponents.test.tsx`
- [x] `CategoryFilterChips.tsx` → `components/mobile/MobileComponents.test.tsx`
- [x] `MobileAppBar.tsx` → `components/mobile/MobileAppBar.test.tsx`
- [x] `MobileFloatingActionButton.tsx` → `components/mobile/MobileComponents.test.tsx`
- [x] `MobileGeneratorView.tsx` → `components/mobile/MobileComponents.test.tsx`
- [x] `TotpFabSpeedDial.tsx` → `components/mobile/MobileComponents.test.tsx`
- [x] `VaultFabSpeedDial.tsx` → `components/mobile/VaultFabSpeedDial.test.tsx`

## 7. Công cụ Dev (`components/dev/`)

- [x] `DevScreenSwitcher.tsx` → `components/dev/DevScreenSwitcher.test.tsx`

---

## 8. Hooks, i18n & Services (tham khảo)

- [x] `hooks/useEntries.ts` → `hooks/useEntries.test.ts`
- [x] `hooks/useRubberBand.ts` → `hooks/useRubberBand.test.tsx`
- [x] `hooks/useSecureClipboard.ts` → `hooks/useSecureClipboard.test.ts`
- [x] `hooks/useSpotlight.ts` → `hooks/useSpotlight.test.tsx`
- [x] `hooks/useSync.ts` → `hooks/useSync.test.ts`
- [x] `i18n/` (`en.ts`, `vi.ts`, `index.tsx`) → `i18n/i18n.test.ts`
- [x] `services/categoryValidation.ts` → `services/categoryValidation.test.ts`
- [x] `services/mockApi.ts` → `services/mockApi.test.ts`
- [x] `services/passwordGen.ts` → `services/passwordGen.test.ts`
- [ ] Các hook thuần phụ trợ khác (`useActivityTracker`, `useAnimatedPresence`, `useDesktopSplitters`, `useFormError`, `useMobileShellEffects`, `usePointerSortable`, `useResponsiveLayout`, `useTheme`, `useVault`) và `utils/` — hiện được phủ gián tiếp qua các component test.
