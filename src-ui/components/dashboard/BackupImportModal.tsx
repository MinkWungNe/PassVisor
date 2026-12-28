// ============================================================================
// File: BackupImportModal.tsx
// Description: Two-tab, two-step wizard modal for encrypted `.pvbackup`
//              export/restore and Bitwarden/Chrome migration with smart unlock.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Download,
  FileUp,
  HardDriveUpload,
  Info,
  KeyRound,
  Loader2,
  Lock,
  Shield,
  Upload,
} from "lucide-react";
import { ConflictMode, ExportFormat, ThirdPartyFormat } from "../../types";
import {
  exportVaultBackup,
  exportVaultWithReauth,
  importThirdParty,
  importVaultBackup,
  previewThirdPartyImport,
  previewVaultBackup,
} from "../../services/tauriApi";
import {
  pickOpenImportFile,
  pickSaveBackupPath,
  SelectedImportFile,
} from "../../services/fileTransfer";
import { TranslationKey, useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

type ModalTab = "export" | "import";
type WizardStep = 1 | 2;
type ImportSource = "pvbackup" | ThirdPartyFormat;

const MIN_INSPECT_MS = 450;

interface PreviewState {
  totalEntries: number;
  newEntries: number;
  conflicts: number;
  skippedRows: number;
}

export interface BackupImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotify: (message: string, type?: "info" | "error") => void;
  onImported: () => Promise<void> | void;
}

const IMPORT_SOURCES: Array<{
  id: ImportSource;
  group: "primary" | "managers" | "browsers";
  labelKey: TranslationKey;
  extensions: string[];
  filterName: string;
}> = [
  { id: "pvbackup", group: "primary", labelKey: "backup.sourcePvbackup", extensions: ["pvbackup", "json"], filterName: "PassVisor Backup" },
  { id: "bitwarden_json", group: "managers", labelKey: "backup.sourceBitwardenJson", extensions: ["json"], filterName: "Bitwarden JSON" },
  { id: "bitwarden_csv", group: "managers", labelKey: "backup.sourceBitwardenCsv", extensions: ["csv"], filterName: "Bitwarden CSV" },
  { id: "one_password_1pux", group: "managers", labelKey: "import.onePassword1Pux", extensions: ["1pux"], filterName: "1Password 1PUX" },
  { id: "one_password_csv", group: "managers", labelKey: "backup.sourceOnePasswordCsv", extensions: ["csv"], filterName: "1Password CSV" },
  { id: "keepass_xml", group: "managers", labelKey: "import.keepassXml", extensions: ["xml"], filterName: "KeePass XML" },
  { id: "chrome_csv", group: "browsers", labelKey: "backup.sourceChromeCsv", extensions: ["csv"], filterName: "Browser CSV" },
  { id: "firefox_csv", group: "browsers", labelKey: "backup.sourceFirefoxCsv", extensions: ["csv"], filterName: "Firefox CSV" },
  { id: "google_csv", group: "browsers", labelKey: "import.googleCsv", extensions: ["csv"], filterName: "Google Passwords CSV" },
  { id: "apple_csv", group: "browsers", labelKey: "import.appleCsv", extensions: ["csv"], filterName: "Apple Passwords CSV" },
];

const CONFLICT_MODES: Array<{ id: ConflictMode; labelKey: TranslationKey }> = [
  { id: "skip", labelKey: "backup.conflictSkip" },
  { id: "overwrite", labelKey: "backup.conflictOverwrite" },
  { id: "keep_both", labelKey: "backup.conflictKeepBoth" },
];

// ----------------------------------------------------------------------------
// 1. extractErrorCode
// - Extracts a structured backend error code from an error object or JSON message.
//
// Args:
//   - err: Unknown thrown value from a Tauri command or promise rejection.
//
// Return:
//   - string | null: Extracted error code string, or null if unavailable.
// ----------------------------------------------------------------------------
function extractErrorCode(err: unknown): string | null {
  if (typeof err === "object" && err !== null && "code" in err) {
    return String((err as { code?: unknown }).code);
  }
  if (err instanceof Error) {
    try {
      const parsed = JSON.parse(err.message);
      if (parsed && typeof parsed.code === "string") return parsed.code;
    } catch {
      return null;
    }
  }
  return null;
}

interface WizardStepperProps {
  step: WizardStep;
  labels: [string, string];
}

// ----------------------------------------------------------------------------
// 2. WizardStepper
// - Renders a compact 2-step progress indicator for the export and import wizards.
//
// Args:
//   - step: Active wizard step (1 or 2).
//   - labels: Pair of localized step labels.
//
// Return:
//   - React.ReactElement: Rendered horizontal stepper header.
// ----------------------------------------------------------------------------
const WizardStepper: React.FC<WizardStepperProps> = ({ step, labels }) => (
  <div className="flex items-center justify-center gap-2.5 py-0.5 text-[11px] font-medium select-none">
    {labels.map((label, idx) => {
      const num = (idx + 1) as WizardStep;
      const isDone = step > num;
      const isActive = step === num;
      return (
        <React.Fragment key={label}>
          {idx > 0 && (
            <ChevronRight
              size={13}
              className="text-zinc-400 dark:text-zinc-500 shrink-0"
              aria-hidden="true"
            />
          )}
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] font-bold shrink-0 transition-colors ${
                isActive || isDone
                  ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                  : "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
              }`}
            >
              {isDone ? <Check size={10} /> : num}
            </span>
            <span
              className={`truncate transition-colors ${
                isActive
                  ? "text-zinc-900 dark:text-zinc-100 font-semibold"
                  : isDone
                  ? "text-zinc-600 dark:text-zinc-400"
                  : "text-zinc-400 dark:text-zinc-500"
              }`}
            >
              {label}
            </span>
          </div>
        </React.Fragment>
      );
    })}
  </div>
);

// ----------------------------------------------------------------------------
// 3. BackupImportModal
// - Two-tab wizard modal for exporting encrypted/CSV backups and importing vault data.
//
// Args:
//   - isOpen: Controls modal visibility and resets wizard state on close.
//   - onClose: Callback invoked when closing the modal.
//   - onNotify: Displays status or error toast notifications.
//   - onImported: Refreshes vault data after a successful import.
//
// Return:
//   - React.ReactElement: Rendered backup export and import wizard modal.
// ----------------------------------------------------------------------------
export const BackupImportModal: React.FC<BackupImportModalProps> = ({
  isOpen,
  onClose,
  onNotify,
  onImported,
}) => {
  const { t } = useI18n();
  const [tab, setTab] = useState<ModalTab>("export");
  const [exportStep, setExportStep] = useState<WizardStep>(1);
  const [importStep, setImportStep] = useState<WizardStep>(1);

  // Export state
  const [exportFormat, setExportFormat] = useState<ExportFormat>("pv_backup");
  const [exportMasterPassword, setExportMasterPassword] = useState("");
  const [useCustomPassword, setUseCustomPassword] = useState(false);
  const [customPassword, setCustomPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Import state
  const [importSource, setImportSource] = useState<ImportSource>("pvbackup");
  const [selectedFile, setSelectedFile] = useState<SelectedImportFile | null>(null);
  const [importPassword, setImportPassword] = useState("");
  const [needsPassword, setNeedsPassword] = useState(false);
  const [isInspecting, setIsInspecting] = useState(false);
  const [conflictMode, setConflictMode] = useState<ConflictMode>("skip");
  const [preview, setPreview] = useState<PreviewState | null>(null);

  // Status
  const [error, setError] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
  const inspectIdRef = useRef(0);

  const resetFlowState = () => {
    inspectIdRef.current += 1;
    setExportMasterPassword("");
    setCustomPassword("");
    setConfirmPassword("");
    setImportPassword("");
    setSelectedFile(null);
    setNeedsPassword(false);
    setIsInspecting(false);
    setPreview(null);
    setError(null);
  };

  useEffect(() => {
    if (!isOpen) {
      resetFlowState();
      setExportStep(1);
      setImportStep(1);
      setExportFormat("pv_backup");
      setUseCustomPassword(false);
      setIsBusy(false);
    }
  }, [isOpen]);

  const handleClose = () => {
    if (isBusy || isInspecting) return;
    resetFlowState();
    onClose();
  };

  const handleSwitchTab = (nextTab: ModalTab) => {
    if (nextTab === tab || isBusy || isInspecting) return;
    resetFlowState();
    setExportStep(1);
    setImportStep(1);
    setTab(nextTab);
  };

  const mapBackendError = (err: unknown): string => {
    const code = extractErrorCode(err);
    if (code === "INVALID_MASTER_PASSWORD" || code === "CRYPTO_ERROR") {
      return t("backup.errWrongPwd");
    }
    if (code === "INVALID_INPUT") {
      return t("backup.errInvalidFile");
    }
    return t("backup.errGeneric");
  };

  // --------------------------------------------------------------------------
  // Handler: handleExport
  // - Validates export credentials, prompts for a save path, and writes the backup file.
  // --------------------------------------------------------------------------
  const handleExport = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current || isBusy) return;
    setError(null);

    const requiresMasterReauth = exportFormat !== "pv_backup";
    if (requiresMasterReauth && !exportMasterPassword) {
      setError(t("export.errEmptyMaster"));
      return;
    }

    if (exportFormat !== "plaintext_csv" && useCustomPassword) {
      if (!customPassword.trim() || Array.from(customPassword).length < 8) {
        setError(t("backup.errPwdShort"));
        return;
      }
      if (customPassword !== confirmPassword) {
        setError(t("backup.errPwdMismatch"));
        return;
      }
    }

    busyRef.current = true;
    setIsBusy(true);
    try {
      const targetPath =
        exportFormat === "encrypted_json"
          ? await pickSaveBackupPath("passvisor-encrypted.json", "Encrypted JSON", ["json"])
          : exportFormat === "plaintext_csv"
            ? await pickSaveBackupPath("passvisor-plaintext.csv", "Plaintext CSV", ["csv"])
            : await pickSaveBackupPath("passvisor-backup.pvbackup");
      if (!targetPath) {
        return;
      }

      if (requiresMasterReauth || exportMasterPassword) {
        await exportVaultWithReauth(
          targetPath,
          exportFormat,
          exportMasterPassword,
          exportFormat !== "plaintext_csv" && useCustomPassword ? customPassword : null
        );
      } else {
        await exportVaultBackup(targetPath, useCustomPassword ? customPassword : null);
      }
      resetFlowState();
      onNotify(
        exportFormat === "pv_backup" ? t("backup.exportSuccess") : t("export.successToast"),
        "info"
      );
      onClose();
    } catch (err) {
      setExportMasterPassword("");
      setError(mapBackendError(err));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  const handlePickFile = async () => {
    if (isBusy || isInspecting) return;
    setError(null);
    const meta = IMPORT_SOURCES.find((s) => s.id === importSource) ?? IMPORT_SOURCES[0];
    try {
      const picked = await pickOpenImportFile(meta.filterName, meta.extensions);
      if (picked) {
        setSelectedFile(picked);
        setPreview(null);
        setNeedsPassword(false);
        setImportPassword("");
      }
    } catch {
      setError(t("backup.errGeneric"));
    }
  };

  // --------------------------------------------------------------------------
  // Handler: runInspection
  // - Previews the selected backup or third-party file and detects whether a password is needed.
  // --------------------------------------------------------------------------
  const runInspection = async (file: SelectedImportFile, passwordAttempt: string | null) => {
    const reqId = ++inspectIdRef.current;
    setIsInspecting(true);
    setError(null);
    setPreview(null);

    const minDelay = new Promise<void>((resolve) => window.setTimeout(resolve, MIN_INSPECT_MS));
    const apiPromise =
      importSource === "pvbackup"
        ? previewVaultBackup(file.path, passwordAttempt, file.webText).then<PreviewState>((res) => ({
            totalEntries: res.total_entries,
            newEntries: res.new_entries,
            conflicts: res.conflicts,
            skippedRows: 0,
          }))
        : previewThirdPartyImport(file.path, importSource, file.webText).then<PreviewState>((res) => ({
            totalEntries: res.total_entries,
            newEntries: res.new_entries,
            conflicts: res.conflicts,
            skippedRows: res.skipped_rows,
          }));

    const [apiSettled] = await Promise.allSettled([apiPromise, minDelay]);
    if (reqId !== inspectIdRef.current) return;

    setIsInspecting(false);

    if (apiSettled.status === "fulfilled") {
      setNeedsPassword(false);
      setPreview(apiSettled.value);
      return;
    }

    const err = apiSettled.reason;
    const code = extractErrorCode(err);
    const isAuthFailure = code === "INVALID_MASTER_PASSWORD" || code === "CRYPTO_ERROR";

    if (importSource === "pvbackup" && isAuthFailure) {
      setNeedsPassword(true);
      // Only show red error if the user explicitly typed a password attempt
      if (passwordAttempt !== null) {
        setError(t("backup.errWrongPwd"));
      }
      return;
    }

    setError(mapBackendError(err));
  };

  const handleContinueImport = () => {
    if (!selectedFile || isBusy || isInspecting) return;
    setImportStep(2);
    setNeedsPassword(false);
    setImportPassword("");
    void runInspection(selectedFile, null);
  };

  const handleUnlockAndInspect = (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!selectedFile || isBusy || isInspecting) return;
    if (!importPassword) {
      setError(t("backup.errWrongPwd"));
      return;
    }
    void runInspection(selectedFile, importPassword);
  };

  const handleBackImport = () => {
    if (isBusy) return;
    inspectIdRef.current += 1;
    setIsInspecting(false);
    setImportStep(1);
    setPreview(null);
    setNeedsPassword(false);
    setImportPassword("");
    setError(null);
  };

  // --------------------------------------------------------------------------
  // Handler: handleExecuteImport
  // - Commits the inspected backup or third-party file into the vault using the chosen conflict mode.
  // --------------------------------------------------------------------------
  const handleExecuteImport = async () => {
    if (!selectedFile || busyRef.current || isBusy || isInspecting) return;
    setError(null);
    busyRef.current = true;
    setIsBusy(true);
    try {
      const result =
        importSource === "pvbackup"
          ? await importVaultBackup(
              selectedFile.path,
              importPassword || null,
              conflictMode,
              selectedFile.webText
            )
          : await importThirdParty(
              selectedFile.path,
              importSource,
              conflictMode,
              selectedFile.webText
            );

      await onImported();
      onNotify(
        t("backup.importSuccess", {
          imported: result.imported,
          overwritten: result.overwritten,
          skipped: result.skipped,
        }),
        "info"
      );
      resetFlowState();
      onClose();
    } catch (err) {
      setError(mapBackendError(err));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  const activeSourceMeta = IMPORT_SOURCES.find((s) => s.id === importSource) ?? IMPORT_SOURCES[0];
  const exportFormId = useId();
  const unlockFormId = useId();
  const isDirectMasterExport = exportFormat === "pv_backup" && !useCustomPassword;

  const selectImportSource = (id: ImportSource) => {
    setImportSource(id);
    setSelectedFile(null);
    setPreview(null);
    setNeedsPassword(false);
    setImportPassword("");
    setError(null);
  };

  const modalFooter =
    tab === "export" ? (
      exportStep === 1 ? (
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={isBusy}>
            {t("common.cancel")}
          </Button>
          {isDirectMasterExport ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              isLoading={isBusy}
              onClick={(e) => void handleExport(e)}
            >
              <Download size={14} />
              <span>{isBusy ? t("backup.exporting") : t("backup.exportBtn")}</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => {
                setError(null);
                setExportStep(2);
              }}
            >
              <span>{t("backup.nextBtn")}</span>
              <ArrowRight size={14} />
            </Button>
          )}
        </div>
      ) : (
        <div className="flex justify-between gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              setError(null);
              setExportMasterPassword("");
              setCustomPassword("");
              setConfirmPassword("");
              setExportStep(1);
            }}
            disabled={isBusy}
          >
            <ArrowLeft size={14} />
            <span>{t("backup.backBtn")}</span>
          </Button>
          <Button
            type="submit"
            form={exportFormId}
            variant={exportFormat === "plaintext_csv" ? "danger" : "primary"}
            size="sm"
            isLoading={isBusy}
          >
            <Download size={14} />
            <span>{isBusy ? t("backup.exporting") : t("backup.exportBtn")}</span>
          </Button>
        </div>
      )
    ) : importStep === 1 ? (
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={isBusy}>
          {t("common.cancel")}
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={!selectedFile}
          onClick={handleContinueImport}
        >
          <span>{t("backup.nextBtn")}</span>
          <ArrowRight size={14} />
        </Button>
      </div>
    ) : (
      <div className="flex justify-between gap-2">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleBackImport}
          disabled={isBusy}
        >
          <ArrowLeft size={14} />
          <span>{t("backup.backBtn")}</span>
        </Button>

        {needsPassword && !preview ? (
          <Button
            type="submit"
            form={unlockFormId}
            variant="primary"
            size="sm"
            disabled={isInspecting}
          >
            <KeyRound size={14} />
            <span>{t("backup.unlockBtn")}</span>
          </Button>
        ) : (
          <Button
            type="button"
            variant="primary"
            size="sm"
            disabled={!preview || isInspecting}
            isLoading={isBusy}
            onClick={() => void handleExecuteImport()}
          >
            <HardDriveUpload size={14} />
            <span>{isBusy ? t("backup.importing") : t("backup.importBtn")}</span>
          </Button>
        )}
      </div>
    );

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("backup.modalTitle")}
      maxWidth="md"
      dismissible={!isBusy && !isInspecting}
      footer={modalFooter}
    >
      <div className="flex flex-col gap-4">
        {/* Tabs */}
        <div
          role="tablist"
          className="p-1 rounded-xl bg-zinc-200 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-800 grid grid-cols-2 gap-1"
        >
          {(["export", "import"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              role="tab"
              aria-selected={tab === mode}
              disabled={isBusy || isInspecting}
              onClick={() => handleSwitchTab(mode)}
              className={`py-2 px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                tab === mode
                  ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200"
              }`}
            >
              {mode === "export" ? <Download size={13} /> : <Upload size={13} />}
              <span>{t(mode === "export" ? "backup.tabExport" : "backup.tabImport")}</span>
            </button>
          ))}
        </div>

        {/* 2-Step Progress Bar (hidden when direct 1-step Master export is active) */}
        {!(tab === "export" && isDirectMasterExport) && (
          <WizardStepper
            step={tab === "export" ? exportStep : importStep}
            labels={
              tab === "export"
                ? [t("backup.stepExport1"), t("backup.stepExport2")]
                : [t("backup.stepImport1"), t("backup.stepImport2")]
            }
          />
        )}

        {tab === "export" ? (
          exportStep === 1 ? (
            <div className="flex flex-col gap-4">
              {/* Export Format Selector */}
              <div className="flex flex-col gap-1.5">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                  {t("export.formatLabel")}
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: "pv_backup", label: ".pvbackup" },
                      { id: "encrypted_json", label: "Encrypted JSON" },
                      { id: "plaintext_csv", label: "CSV (Plaintext)" },
                    ] as Array<{ id: ExportFormat; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setExportFormat(opt.id);
                        if (opt.id === "plaintext_csv") setUseCustomPassword(false);
                        setError(null);
                      }}
                      className={`px-2.5 py-2 rounded-xl text-[11px] font-semibold border transition-colors cursor-pointer ${
                        exportFormat === opt.id
                          ? opt.id === "plaintext_csv"
                            ? "bg-rose-600 text-white border-rose-600"
                            : "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                          : "bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {exportFormat === "plaintext_csv" ? (
                <div className="py-4 px-4 rounded-2xl bg-zinc-50/80 dark:bg-zinc-950/60 border border-zinc-200 dark:border-zinc-800 flex flex-col items-center text-center gap-1.5">
                  <AlertTriangle size={24} aria-hidden="true" className="text-rose-600 dark:text-rose-400 shrink-0 mb-0.5" />
                  <p className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("export.csvWarningHeading")}
                  </p>
                  <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300 text-pretty max-w-sm">
                    {t("export.csvWarning")}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setUseCustomPassword(false);
                      setError(null);
                    }}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1.5 transition-colors cursor-pointer ${
                      !useCustomPassword
                        ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                        : "bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <Shield size={15} className="shrink-0" />
                      <span className="text-sm font-bold">{t("backup.useMasterPwd")}</span>
                    </div>
                    <p
                      className={`text-xs leading-relaxed ${
                        !useCustomPassword
                          ? "text-zinc-300 dark:text-zinc-600"
                          : "text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {t("backup.useMasterPwdDesc")}
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setUseCustomPassword(true);
                      setError(null);
                    }}
                    className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1.5 transition-colors cursor-pointer ${
                      useCustomPassword
                        ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                        : "bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                    }`}
                  >
                    <div className="flex items-center gap-2">
                      <KeyRound size={15} className="shrink-0" />
                      <span className="text-sm font-bold">{t("backup.useCustomPwd")}</span>
                    </div>
                    <p
                      className={`text-xs leading-relaxed ${
                        useCustomPassword
                          ? "text-zinc-300 dark:text-zinc-600"
                          : "text-zinc-500 dark:text-zinc-400"
                      }`}
                    >
                      {t("backup.useCustomPwdDesc")}
                    </p>
                  </button>
                </div>
              )}

              {isDirectMasterExport && (
                <>
                  <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400 leading-relaxed">
                    <Info size={15} aria-hidden="true" className="shrink-0" />
                    <p className="text-pretty">
                      <strong className="font-bold">{t("backup.warningPrefix")}</strong>{" "}
                      <span>{t("backup.warningForgetPwd")}</span>
                    </p>
                  </div>
                  <FormErrorSlot error={error} />
                </>
              )}
            </div>
          ) : (
            <form id={exportFormId} onSubmit={handleExport} className="flex flex-col gap-4">
              {exportFormat !== "pv_backup" && (
                <Input
                  label={t("export.masterPasswordLabel")}
                  isPassword
                  value={exportMasterPassword}
                  onChange={(e) => {
                    setExportMasterPassword(e.target.value);
                    setError(null);
                  }}
                  placeholder={t("export.masterPasswordPlaceholder")}
                  disabled={isBusy}
                  spotlight
                  autoFocus
                />
              )}
              {exportFormat === "plaintext_csv" ? (
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t("export.formatCsvDesc")}
                </p>
              ) : !useCustomPassword ? (
                <p className="text-xs leading-relaxed text-zinc-600 dark:text-zinc-300">
                  {t("backup.masterConfirmDesc")}
                </p>
              ) : (
                <div className="flex flex-col gap-3">
                  <Input
                    label={t("backup.customPwdLabel")}
                    isPassword
                    value={customPassword}
                    onChange={(e) => {
                      setCustomPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder={t("backup.customPwdPlaceholder")}
                    disabled={isBusy}
                    spotlight
                    autoFocus={exportFormat === "pv_backup"}
                  />
                  <Input
                    label={t("backup.confirmCustomPwdLabel")}
                    isPassword
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      setError(null);
                    }}
                    placeholder={t("backup.confirmCustomPwdPlaceholder")}
                    disabled={isBusy}
                    spotlight
                  />
                </div>
              )}

              {/* Encrypted-backup password reminder (omitted for Plaintext CSV) */}
              {exportFormat !== "plaintext_csv" && (
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700 dark:text-amber-400 leading-relaxed">
                  <Info size={15} aria-hidden="true" className="shrink-0" />
                  <p className="text-pretty">
                    <strong className="font-bold">{t("backup.warningPrefix")}</strong>{" "}
                    <span>{t("backup.warningForgetPwd")}</span>
                  </p>
                </div>
              )}

              <FormErrorSlot error={error} />
            </form>
          )
        ) : importStep === 1 ? (
          <div className="flex flex-col gap-3.5">
            {/* Tier 1: Primary PassVisor Encrypted Backup Card */}
            <button
              type="button"
              disabled={isBusy}
              onClick={() => selectImportSource("pvbackup")}
              className={`p-3.5 rounded-2xl border text-left flex flex-col gap-1.5 transition-colors cursor-pointer ${
                importSource === "pvbackup"
                  ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                  : "bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Lock size={14} aria-hidden="true" className="shrink-0" />
                  <span className="text-xs font-bold truncate">
                    {t("backup.sourcePvbackup")}
                  </span>
                </div>
                <span
                  className={`text-[10px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    importSource === "pvbackup"
                      ? "bg-white/15 text-white dark:bg-zinc-900/15 dark:text-zinc-900"
                      : "bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300"
                  }`}
                >
                  {t("backup.importPrimaryBadge")}
                </span>
              </div>
              <p
                className={`text-[11px] leading-relaxed ${
                  importSource === "pvbackup"
                    ? "text-zinc-300 dark:text-zinc-600"
                    : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                {t("backup.importPrimaryDesc")}
              </p>
            </button>

            {/* Tier 2: Grouped Third-Party Sources */}
            <div className="flex flex-col gap-2.5 pt-2 border-t border-zinc-200/80 dark:border-zinc-800/80">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                {t("backup.importOtherHeading")}
              </span>

              {(
                [
                  { key: "managers" as const, heading: t("backup.importOtherGroupManagers") },
                  { key: "browsers" as const, heading: t("backup.importOtherGroupBrowsers") },
                ]
              ).map((grp) => (
                <div key={grp.key} className="flex flex-col gap-1">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-zinc-400 dark:text-zinc-500 px-0.5">
                    {grp.heading}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {IMPORT_SOURCES.filter((s) => s.group === grp.key).map((src) => (
                      <button
                        key={src.id}
                        type="button"
                        disabled={isBusy}
                        onClick={() => selectImportSource(src.id)}
                        className={`py-2 px-2.5 rounded-xl border text-xs font-medium text-left transition-colors cursor-pointer ${
                          importSource === src.id
                            ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                            : "bg-white dark:bg-zinc-950 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:bg-zinc-50 dark:hover:bg-zinc-800/60"
                        }`}
                      >
                        {t(src.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* File Selector */}
            <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60">
              <div className="flex items-center gap-2 min-w-0">
                <FileUp size={15} aria-hidden="true" className="shrink-0 text-zinc-500" />
                <span className="text-xs text-zinc-700 dark:text-zinc-300 truncate">
                  {selectedFile ? selectedFile.displayName : `${t("backup.selectedFileLabel")}: —`}
                </span>
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handlePickFile()}
                disabled={isBusy}
                className="shrink-0"
              >
                {t("backup.chooseFileBtn")}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">
            {/* Compact Selected File Line */}
            <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50/70 dark:bg-zinc-950/60">
              <div className="flex items-center gap-2 min-w-0">
                <FileUp size={14} aria-hidden="true" className="shrink-0 text-zinc-500" />
                <span className="text-xs font-medium text-zinc-800 dark:text-zinc-200 truncate">
                  {selectedFile?.displayName}
                </span>
              </div>
              <span className="text-[11px] text-zinc-500 dark:text-zinc-400 shrink-0">
                {t(activeSourceMeta.labelKey)}
              </span>
            </div>

            {isInspecting ? (
              <div className="py-6 flex flex-col items-center justify-center gap-2.5 text-center">
                <Loader2 size={22} className="animate-spin text-zinc-500 dark:text-zinc-400" />
                <span className="text-xs font-medium text-zinc-600 dark:text-zinc-300">
                  {t("backup.inspectingFile")}
                </span>
              </div>
            ) : needsPassword && !preview ? (
              <form id={unlockFormId} onSubmit={handleUnlockAndInspect} className="flex flex-col gap-3">
                <p className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
                  {t("backup.unlockNeededHint")}
                </p>
                <Input
                  label={t("backup.importPwdLabel")}
                  isPassword
                  value={importPassword}
                  onChange={(e) => {
                    setImportPassword(e.target.value);
                    setError(null);
                  }}
                  placeholder={t("backup.importPwdPlaceholder")}
                  spotlight
                  autoFocus
                />
                <FormErrorSlot error={error} align="center" />
              </form>
            ) : (
              <div className="flex flex-col gap-3">
                {/* 1. Inspection Result */}
                {preview && (
                  <div className="flex flex-col gap-1 px-0.5 animate-fade-in">
                    <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 size={15} aria-hidden="true" className="shrink-0" />
                      <p className="text-xs font-semibold">
                        {t("backup.previewSummary", {
                          total: preview.totalEntries,
                          newCount: preview.newEntries,
                          conflicts: preview.conflicts,
                        })}
                      </p>
                    </div>
                    {preview.skippedRows > 0 && (
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400 pl-[21px]">
                        {t("backup.previewSkipped", { count: preview.skippedRows })}
                      </p>
                    )}
                  </div>
                )}

                {/* 2. Connected Conflict Resolution (only when conflicts > 0) */}
                {preview && preview.conflicts > 0 && (
                  <div className="flex flex-col gap-1.5 pt-3 border-t border-zinc-200/70 dark:border-zinc-800/70 animate-fade-in">
                    <span className="text-xs font-medium text-zinc-700 dark:text-zinc-300 px-0.5">
                      {t("backup.conflictLabel", { count: preview.conflicts })}
                    </span>
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-zinc-200 dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-800">
                      {CONFLICT_MODES.map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          disabled={isBusy}
                          onClick={() => setConflictMode(m.id)}
                          className={`py-1.5 px-1.5 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                            conflictMode === m.id
                              ? "bg-white dark:bg-zinc-800 text-zinc-950 dark:text-white shadow-xs"
                              : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-zinc-200"
                          }`}
                        >
                          {t(m.labelKey)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <FormErrorSlot error={error} />
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
};
