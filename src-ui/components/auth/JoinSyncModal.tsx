// ============================================================================
// File: JoinSyncModal.tsx
// Description: Two-step wizard modal on SetupScreen allowing Device B to pick
//              a BYOS storage provider (Google Drive default, Local/WebDAV in
//              Advanced options), verify a remote vault, and unlock it atomically.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { ChevronRight, KeyRound } from "lucide-react";
import { RemoteProviderInput, RemoteVaultInspectResult } from "../../types";
import {
  cancelPendingJoinOAuth,
  inspectRemoteSyncVault,
  joinRemoteSyncVault,
  startGDriveOAuthForJoin,
  startOneDriveOAuthForJoin,
} from "../../services/tauriApi";
import { pickSyncFolder } from "../../services/fileTransfer";
import { getErrorCode, getErrorMessage } from "../../utils/error";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Modal } from "../common/Modal";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { SyncProviderChoice, SyncProviderFields } from "../common/SyncProviderFields";

type ProviderChoice = SyncProviderChoice;

export interface JoinSyncModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJoinSuccess: () => Promise<void> | void;
}

// ----------------------------------------------------------------------------
// 1. JoinSyncModal
// - Two-step wizard modal to inspect a remote BYOS vault and join it atomically.
//
// Args:
//   - isOpen: Controls modal visibility and resets wizard state on close.
//   - onClose: Callback closing the modal dialog.
//   - onJoinSuccess: Async callback invoked after remote vault join succeeds.
//
// Return:
//   - JSX.Element: Rendered two-step remote sync join modal.
// ----------------------------------------------------------------------------
export const JoinSyncModal: React.FC<JoinSyncModalProps> = ({
  isOpen,
  onClose,
  onJoinSuccess,
}) => {
  const { t } = useI18n();
  const step1FormId = useId();
  const step2FormId = useId();
  const [step, setStep] = useState<1 | 2>(1);
  const [provider, setProvider] = useState<ProviderChoice>("g_drive");
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Local folder state
  const [folderPath, setFolderPath] = useState("");

  // WebDAV state
  const [webdavUrl, setWebdavUrl] = useState("");
  const [webdavUser, setWebdavUser] = useState("");
  const [webdavPass, setWebdavPass] = useState("");

  // S3 state
  const [s3Endpoint, setS3Endpoint] = useState("");
  const [s3Region, setS3Region] = useState("auto");
  const [s3Bucket, setS3Bucket] = useState("");
  const [s3Prefix, setS3Prefix] = useState("");
  const [s3AccessKey, setS3AccessKey] = useState("");
  const [s3SecretKey, setS3SecretKey] = useState("");
  const [s3PathStyle, setS3PathStyle] = useState(true);

  // Step 2 state
  const [inspectResult, setInspectResult] = useState<RemoteVaultInspectResult | null>(null);
  const [masterPassword, setMasterPassword] = useState("");

  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
  const { error, isShaking, triggerError, clearError } = useFormError();

  useEffect(() => {
    if (!isOpen) {
      setStep(1);
      setProvider("g_drive");
      setShowAdvanced(false);
      setFolderPath("");
      setWebdavUrl("");
      setWebdavUser("");
      setWebdavPass("");
      setS3Endpoint("");
      setS3Region("auto");
      setS3Bucket("");
      setS3Prefix("");
      setS3AccessKey("");
      setS3SecretKey("");
      setS3PathStyle(true);
      setInspectResult(null);
      setMasterPassword("");
      busyRef.current = false;
      setIsBusy(false);
      clearError();
    }
  }, [isOpen, clearError]);

  // --------------------------------------------------------------------------
  // Handler: mapSyncError
  // - Maps backend sync error codes to localized user-facing messages.
  // --------------------------------------------------------------------------
  const mapSyncError = (err: unknown): string => {
    switch (getErrorCode(err)) {
      case "SYNC_REMOTE_NOT_FOUND":
        return t("sync.errRemoteNotFound");

      case "INVALID_MASTER_PASSWORD":
        return t("sync.errWrongPassword");

      case "SYNC_VAULT_MISMATCH":
        return t("sync.errVaultMismatch");

      case "SYNC_AUTH_EXPIRED":
      case "SYNC_AUTH_CANCELLED":
        return t("sync.errAuthExpired");

      default:
        return getErrorMessage(err, t("sync.errGeneric"));
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleBrowseFolder
  // - Opens native folder picker for local folder sync configuration.
  // --------------------------------------------------------------------------
  const handleBrowseFolder = async () => {
    clearError();
    try {
      const picked = await pickSyncFolder();
      if (picked) {
        setFolderPath(picked);
      }
    } catch (err: unknown) {
      triggerError(getErrorMessage(err, t("sync.errGeneric")));
    }
  };

  // --------------------------------------------------------------------------
  // Handler: buildRemoteProviderInput
  // - Builds the typed RemoteProviderInput payload for the selected provider.
  // --------------------------------------------------------------------------
  const buildRemoteProviderInput = (): RemoteProviderInput => {
    switch (provider) {
      case "local_folder":
        return { type: "local_folder", folder_path: folderPath.trim() };

      case "web_dav":
        return {
          type: "web_dav",
          url: webdavUrl.trim(),
          username: webdavUser.trim(),
          password: webdavPass,
        };

      case "s3_compatible":
        return {
          type: "s3_compatible",
          endpoint: s3Endpoint.trim(),
          region: s3Region.trim() || "auto",
          bucket: s3Bucket.trim(),
          prefix: s3Prefix.trim() || null,
          access_key_id: s3AccessKey.trim(),
          secret_access_key: s3SecretKey,
          force_path_style: s3PathStyle,
        };

      case "one_drive":
        return { type: "one_drive_pending" };

      case "g_drive":
        return { type: "g_drive_pending" };
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleInspect
  // - Verifies remote vault existence via OAuth or direct provider inspection.
  // --------------------------------------------------------------------------
  const handleInspect = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    clearError();
    setIsBusy(true);
    try {
      let result: RemoteVaultInspectResult;
      if (provider === "g_drive") {
        result = await startGDriveOAuthForJoin(null, null);
      } else if (provider === "one_drive") {
        result = await startOneDriveOAuthForJoin(null);
      } else {
        result = await inspectRemoteSyncVault(buildRemoteProviderInput());
      }
      setInspectResult(result);
      setStep(2);
    } catch (err: unknown) {
      triggerError(mapSyncError(err));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleJoin
  // - Submits Master Password to join and unlock the inspected remote vault.
  // --------------------------------------------------------------------------
  const handleJoin = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!masterPassword || busyRef.current) return;
    busyRef.current = true;
    clearError();
    setIsBusy(true);

    const pwd = masterPassword;
    setMasterPassword("");

    try {
      await joinRemoteSyncVault(buildRemoteProviderInput(), pwd);
      setWebdavPass("");
      setS3SecretKey("");
      await onJoinSuccess();
      onClose();
    } catch (err: unknown) {
      triggerError(mapSyncError(err));
    } finally {
      busyRef.current = false;
      setIsBusy(false);
    }
  };

  const canInspect =
    provider === "local_folder"
      ? folderPath.trim().length > 0
      : provider === "web_dav"
      ? webdavUrl.trim().length > 0 && webdavUser.trim().length > 0 && webdavPass.length > 0
      : provider === "s3_compatible"
      ? s3Endpoint.trim().length > 0 &&
        s3Bucket.trim().length > 0 &&
        s3AccessKey.trim().length > 0 &&
        s3SecretKey.length > 0
      : true;

  const handleClose = () => {
    if (isBusy || busyRef.current) return;
    if (step === 2 && (provider === "one_drive" || provider === "g_drive")) {
      cancelPendingJoinOAuth().catch(() => {});
    }
    onClose();
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={handleClose}
      title={t("sync.joinTitle")}
      maxWidth="md"
      dismissible={!isBusy}
      footer={
        step === 1 ? (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={handleClose} disabled={isBusy}>
              {t("common.cancel")}
            </Button>
            <Button
              type="submit"
              form={step1FormId}
              variant="primary"
              size="sm"
              isLoading={isBusy}
              disabled={!canInspect}
              shake={isShaking}
            >
              {provider === "g_drive"
                ? t("sync.gdriveSignInBtn")
                : provider === "one_drive"
                ? t("sync.onedriveSignInBtn")
                : t("sync.joinInspectBtn")}
            </Button>
          </div>
        ) : (
          <div className="flex justify-between gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                if (provider === "one_drive" || provider === "g_drive") {
                  cancelPendingJoinOAuth().catch(() => {});
                }
                setStep(1);
                clearError();
                setMasterPassword("");
              }}
              disabled={isBusy}
            >
              {t("common.back")}
            </Button>
            <Button
              type="submit"
              form={step2FormId}
              variant="primary"
              size="sm"
              isLoading={isBusy}
              disabled={!masterPassword}
              shake={isShaking}
              icon={<KeyRound size={13} />}
            >
              <span>{t("sync.joinSubmitBtn")}</span>
            </Button>
          </div>
        )
      }
    >
      <div className="flex flex-col gap-3.5 text-left">
        {/* Stepper */}
        <div className="flex items-center justify-center gap-2.5 py-0.5 text-[11px] font-medium select-none">
          {[t("sync.joinStep1"), t("sync.joinStep2")].map((label, idx) => {
            const num = (idx + 1) as 1 | 2;
            const active = step >= num;
            return (
              <React.Fragment key={label}>
                {idx > 0 && (
                  <ChevronRight size={13} className="text-zinc-400 dark:text-zinc-500 shrink-0" />
                )}
                <span
                  className={`px-2.5 py-1 rounded-full ${
                    active
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 font-semibold"
                      : "bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400"
                  }`}
                >
                  {label}
                </span>
              </React.Fragment>
            );
          })}
        </div>

        {step === 1 ? (
          <form id={step1FormId} onSubmit={handleInspect} className="flex flex-col gap-3.5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t("sync.joinStep1Desc")}
            </p>

            <SyncProviderFields
              provider={provider}
              onProviderChange={setProvider}
              showAdvanced={showAdvanced}
              onToggleAdvanced={() => setShowAdvanced((v) => !v)}
              isBusy={isBusy}
              onClearError={clearError}
              folderPath={folderPath}
              onFolderPathChange={setFolderPath}
              onBrowseFolder={() => void handleBrowseFolder()}
              webdavUrl={webdavUrl}
              onWebdavUrlChange={setWebdavUrl}
              webdavUser={webdavUser}
              onWebdavUserChange={setWebdavUser}
              webdavPass={webdavPass}
              onWebdavPassChange={setWebdavPass}
              s3Endpoint={s3Endpoint}
              onS3EndpointChange={setS3Endpoint}
              s3Bucket={s3Bucket}
              onS3BucketChange={setS3Bucket}
              s3Region={s3Region}
              onS3RegionChange={setS3Region}
              s3Prefix={s3Prefix}
              onS3PrefixChange={setS3Prefix}
              s3AccessKey={s3AccessKey}
              onS3AccessKeyChange={setS3AccessKey}
              s3SecretKey={s3SecretKey}
              onS3SecretKeyChange={setS3SecretKey}
              s3PathStyle={s3PathStyle}
              onS3PathStyleChange={setS3PathStyle}
            />

            <FormErrorSlot error={error} />
          </form>
        ) : (
          <form id={step2FormId} onSubmit={handleJoin} className="flex flex-col gap-3.5">
            {inspectResult && (
              <div className="border-y border-zinc-200/80 dark:border-zinc-800/80 py-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                  <span className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">
                    {t("sync.joinFoundBanner")}
                  </span>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-zinc-500 dark:text-zinc-400">
                  {new Date(inspectResult.updated_at * 1000).toLocaleString()}
                </span>
              </div>
            )}

            <Input
              label={t("sync.joinPasswordLabel")}
              isPassword
              spotlight
              autoFocus
              value={masterPassword}
              onChange={(e) => {
                setMasterPassword(e.target.value);
                if (error) clearError();
              }}
              placeholder={t("sync.joinPasswordPlaceholder")}
              disabled={isBusy}
            />

            <FormErrorSlot error={error} />
          </form>
        )}
      </div>
    </Modal>
  );
};
