// ============================================================================
// File: JoinSyncModal.tsx
// Description: Two-step wizard modal on SetupScreen allowing Device B to pick
//              a BYOS storage provider (Google Drive default, Local/WebDAV in
//              Advanced options), verify a remote vault, and unlock it atomically.
// ============================================================================

import React, { useEffect, useState } from "react";
import {
  Check,
  ChevronDown, ChevronRight,
  Database,
  FolderSync,
  Globe,
  KeyRound,
} from "lucide-react";
import { RemoteProviderInput, RemoteVaultInspectResult } from "../../types";
import {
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
import { GoogleDriveIcon } from "../common/GoogleDriveIcon";
import { OneDriveIcon } from "../common/OneDriveIcon";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";

type ProviderChoice = "g_drive" | "local_folder" | "web_dav" | "s3_compatible" | "one_drive";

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
      setIsBusy(false);
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleJoin
  // - Submits Master Password to join and unlock the inspected remote vault.
  // --------------------------------------------------------------------------
  const handleJoin = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!masterPassword) return;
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

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={t("sync.joinTitle")} maxWidth="md">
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
          <form onSubmit={handleInspect} className="flex flex-col gap-3.5">
            <p className="text-xs text-zinc-500 dark:text-zinc-400">
              {t("sync.joinStep1Desc")}
            </p>

            {/* Primary Consumer Providers: Google Drive & OneDrive */}
            <div className="flex flex-col gap-2 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setProvider("g_drive");
                  clearError();
                }}
                className={`spotlight-card relative w-full rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                  provider === "g_drive"
                    ? "border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-950/70"
                    : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700"
                }`}
              >
                <SpotlightBorder radius={16} glowSize={160} />
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/60 flex items-center justify-center shrink-0">
                      <GoogleDriveIcon size={18} />
                    </div>
                    <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                      {t("sync.providerGdrive")}
                    </span>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                      provider === "g_drive"
                        ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                        : "border-zinc-300 dark:border-zinc-700 text-transparent"
                    }`}
                  >
                    <Check size={12} strokeWidth={2.5} />
                  </span>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  setProvider("one_drive");
                  clearError();
                }}
                className={`spotlight-card relative w-full rounded-2xl border p-3.5 text-left transition-colors cursor-pointer ${
                  provider === "one_drive"
                    ? "border-zinc-900 dark:border-zinc-100 bg-zinc-50 dark:bg-zinc-950/70"
                    : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/50 hover:border-zinc-300 dark:hover:border-zinc-700"
                }`}
              >
                <SpotlightBorder radius={16} glowSize={160} />
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-white dark:bg-zinc-800/90 border border-zinc-200/80 dark:border-zinc-700/60 flex items-center justify-center shrink-0">
                      <OneDriveIcon size={18} />
                    </div>
                    <span className="text-sm font-semibold text-zinc-950 dark:text-white">
                      OneDrive
                    </span>
                  </div>
                  <span
                    className={`w-5 h-5 rounded-full flex items-center justify-center border transition-colors shrink-0 ${
                      provider === "one_drive"
                        ? "bg-zinc-900 border-zinc-900 text-white dark:bg-zinc-100 dark:border-zinc-100 dark:text-zinc-950"
                        : "border-zinc-300 dark:border-zinc-700 text-transparent"
                    }`}
                  >
                    <Check size={12} strokeWidth={2.5} />
                  </span>
                </div>
              </button>
            </div>

            {/* Collapsible Advanced Options (Self-hosted / Technical) — flat, zero nested cards */}
            <div className="flex flex-col gap-3 border-t border-zinc-200/80 dark:border-zinc-800/80 pt-3">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced((v) => !v)}
                className="flex items-center justify-between w-full px-0.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
              >
                <span>{t("sync.advancedOptions")}</span>
                <ChevronDown
                  size={14}
                  className={`transition-transform duration-200 ${showAdvanced ? "rotate-180" : ""}`}
                />
              </button>

              {showAdvanced && (
                <div className="flex flex-col gap-3">
                  <div className="grid grid-cols-3 gap-2 p-0.5">
                    {(
                      [
                        { id: "local_folder" as ProviderChoice, label: t("sync.providerLocal"), icon: FolderSync },
                        { id: "web_dav" as ProviderChoice, label: "WebDAV", icon: Globe },
                        { id: "s3_compatible" as ProviderChoice, label: "S3 / R2", icon: Database },
                      ]
                    ).map((opt) => {
                      const Icon = opt.icon;
                      const active = provider === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setProvider(opt.id);
                            clearError();
                          }}
                          className={`spotlight-card relative flex items-center justify-center gap-1.5 py-2 px-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? "bg-zinc-100 dark:bg-zinc-800 border-zinc-900 dark:border-zinc-100 text-zinc-950 dark:text-white"
                              : "bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:border-zinc-300 dark:hover:border-zinc-700"
                          }`}
                        >
                          <SpotlightBorder radius={12} glowSize={110} />
                          <Icon size={13} className="shrink-0" />
                          <span className="truncate">{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {provider === "local_folder" && (
                    <div className="flex flex-col gap-2">
                      <div className="flex items-end gap-2">
                        <div className="flex-1 min-w-0">
                          <Input
                            label={t("sync.folderLabel")}
                            value={folderPath}
                            onChange={(e) => {
                              setFolderPath(e.target.value);
                              if (error) clearError();
                            }}
                            placeholder={t("sync.folderPlaceholder")}
                            disabled={isBusy}
                          />
                        </div>
                        <Button
                          type="button"
                          variant="secondary"
                          size="md"
                          onClick={() => void handleBrowseFolder()}
                          disabled={isBusy}
                        >
                          {t("sync.pickFolderBtn")}
                        </Button>
                      </div>
                      <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                        {t("sync.folderHint")}
                      </p>
                    </div>
                  )}

                  {provider === "web_dav" && (
                    <div className="flex flex-col gap-3">
                      <Input
                        label={t("sync.webdavUrlLabel")}
                        value={webdavUrl}
                        onChange={(e) => {
                          setWebdavUrl(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.webdavUrlPlaceholder")}
                        disabled={isBusy}
                      />
                      <Input
                        label={t("sync.webdavUserLabel")}
                        value={webdavUser}
                        onChange={(e) => {
                          setWebdavUser(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.webdavUserPlaceholder")}
                        disabled={isBusy}
                      />
                      <Input
                        label={t("sync.webdavPassLabel")}
                        isPassword
                        value={webdavPass}
                        onChange={(e) => {
                          setWebdavPass(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.webdavPassPlaceholder")}
                        disabled={isBusy}
                      />
                    </div>
                  )}

                  {provider === "s3_compatible" && (
                    <div className="flex flex-col gap-2.5">
                      <Input
                        label={t("sync.s3EndpointLabel")}
                        value={s3Endpoint}
                        onChange={(e) => {
                          setS3Endpoint(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.s3EndpointPlaceholder")}
                        disabled={isBusy}
                      />
                      <div className="grid grid-cols-2 gap-2">
                        <Input
                          label={t("sync.s3BucketLabel")}
                          value={s3Bucket}
                          onChange={(e) => {
                            setS3Bucket(e.target.value);
                            if (error) clearError();
                          }}
                          placeholder={t("sync.s3BucketPlaceholder")}
                          disabled={isBusy}
                        />
                        <Input
                          label={t("sync.s3RegionLabel")}
                          value={s3Region}
                          onChange={(e) => {
                            setS3Region(e.target.value);
                            if (error) clearError();
                          }}
                          placeholder={t("sync.s3RegionPlaceholder")}
                          disabled={isBusy}
                        />
                      </div>
                      <Input
                        label={t("sync.s3PrefixLabel")}
                        value={s3Prefix}
                        onChange={(e) => setS3Prefix(e.target.value)}
                        placeholder={t("sync.s3PrefixPlaceholder")}
                        disabled={isBusy}
                      />
                      <Input
                        label={t("sync.s3AccessKeyLabel")}
                        value={s3AccessKey}
                        onChange={(e) => {
                          setS3AccessKey(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.s3AccessKeyPlaceholder")}
                        disabled={isBusy}
                      />
                      <Input
                        label={t("sync.s3SecretKeyLabel")}
                        isPassword
                        value={s3SecretKey}
                        onChange={(e) => {
                          setS3SecretKey(e.target.value);
                          if (error) clearError();
                        }}
                        placeholder={t("sync.s3SecretKeyPlaceholder")}
                        disabled={isBusy}
                      />
                      <label className="flex items-center gap-2 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={s3PathStyle}
                          onChange={(e) => setS3PathStyle(e.target.checked)}
                          disabled={isBusy}
                          className="rounded border-zinc-300 dark:border-zinc-700"
                        />
                        <span>{t("sync.s3PathStyleLabel")}</span>
                      </label>
                    </div>
                  )}

                </div>
              )}
            </div>

            <FormErrorSlot error={error} />

            <div className="flex justify-end gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={onClose} disabled={isBusy}>
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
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
          </form>
        ) : (
          <form onSubmit={handleJoin} className="flex flex-col gap-3.5">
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

            <div className="flex justify-between gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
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
          </form>
        )}
      </div>
    </Modal>
  );
};
