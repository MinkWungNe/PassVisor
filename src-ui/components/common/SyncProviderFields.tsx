// ============================================================================
// File: SyncProviderFields.tsx
// Description: Shared cloud sync provider selector & credentials form used by
//              both JoinSyncModal (onboarding) and SyncSettingsModal (settings).
// ============================================================================

import React, { useState } from "react";
import { Check, ChevronDown, Database, FolderSync, Globe } from "lucide-react";
import { useI18n } from "../../i18n";
import { Input } from "./Input";
import { Button } from "./Button";
import { SpotlightBorder } from "./SpotlightBorder";
import { GoogleDriveIcon } from "./GoogleDriveIcon";
import { OneDriveIcon } from "./OneDriveIcon";
import { isAndroidPlatform } from "../../utils/platform";

export type SyncProviderChoice =
  | "g_drive"
  | "one_drive"
  | "local_folder"
  | "web_dav"
  | "s3_compatible";

export interface SyncProviderFieldsProps {
  provider: SyncProviderChoice;
  onProviderChange: (next: SyncProviderChoice) => void;
  showAdvanced: boolean;
  onToggleAdvanced: () => void;
  isBusy: boolean;
  onClearError: () => void;
  // Local Folder
  folderPath: string;
  onFolderPathChange: (val: string) => void;
  onBrowseFolder: () => void;
  // WebDAV
  webdavUrl: string;
  onWebdavUrlChange: (val: string) => void;
  webdavUser: string;
  onWebdavUserChange: (val: string) => void;
  webdavPass: string;
  onWebdavPassChange: (val: string) => void;
  // S3 / R2
  s3Endpoint: string;
  onS3EndpointChange: (val: string) => void;
  s3Bucket: string;
  onS3BucketChange: (val: string) => void;
  s3Region: string;
  onS3RegionChange: (val: string) => void;
  s3Prefix: string;
  onS3PrefixChange: (val: string) => void;
  s3AccessKey: string;
  onS3AccessKeyChange: (val: string) => void;
  s3SecretKey: string;
  onS3SecretKeyChange: (val: string) => void;
  s3PathStyle: boolean;
  onS3PathStyleChange: (val: boolean) => void;
}

export const SyncProviderFields: React.FC<SyncProviderFieldsProps> = ({
  provider,
  onProviderChange,
  showAdvanced,
  onToggleAdvanced,
  isBusy,
  onClearError,
  folderPath,
  onFolderPathChange,
  onBrowseFolder,
  webdavUrl,
  onWebdavUrlChange,
  webdavUser,
  onWebdavUserChange,
  webdavPass,
  onWebdavPassChange,
  s3Endpoint,
  onS3EndpointChange,
  s3Bucket,
  onS3BucketChange,
  s3Region,
  onS3RegionChange,
  s3Prefix,
  onS3PrefixChange,
  s3AccessKey,
  onS3AccessKeyChange,
  s3SecretKey,
  onS3SecretKeyChange,
  s3PathStyle,
  onS3PathStyleChange,
}) => {
  const { t } = useI18n();
  const isAndroid = isAndroidPlatform();
  const [showMoreS3, setShowMoreS3] = useState(Boolean(s3Prefix || !s3PathStyle));

  const selectProvider = (next: SyncProviderChoice) => {
    onProviderChange(next);
    onClearError();
  };

  return (
    <>
      {/* Primary Consumer Providers: Google Drive & OneDrive */}
      <div className="flex flex-col gap-2 p-0.5">
        <button
          type="button"
          onClick={() => selectProvider("g_drive")}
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
          onClick={() => selectProvider("one_drive")}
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

      {/* Collapsible Advanced Options (Self-hosted / Technical) */}
      <div className="flex flex-col gap-3 border-t border-zinc-200/80 dark:border-zinc-800/80 pt-3">
        <button
          type="button"
          aria-expanded={showAdvanced}
          onClick={onToggleAdvanced}
          className="flex items-center justify-between w-full min-h-[36px] sm:min-h-0 px-0.5 text-xs font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
        >
          <span>{t("sync.advancedOptions")}</span>
          <ChevronDown
            size={14}
            className={`transition-transform duration-200 motion-reduce:transition-none ${
              showAdvanced ? "rotate-180" : ""
            }`}
          />
        </button>

        {showAdvanced && (
          <div className="flex flex-col gap-3">
            <div className={`grid ${isAndroid ? "grid-cols-2" : "grid-cols-3"} gap-2 p-0.5`}>
              {(
                [
                  ...(!isAndroid
                    ? [{ id: "local_folder" as SyncProviderChoice, label: t("sync.providerLocal"), icon: FolderSync }]
                    : []),
                  { id: "web_dav" as SyncProviderChoice, label: "WebDAV", icon: Globe },
                  { id: "s3_compatible" as SyncProviderChoice, label: "S3 / R2", icon: Database },
                ]
              ).map((opt) => {
                const Icon = opt.icon;
                const active = provider === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => selectProvider(opt.id)}
                    className={`spotlight-card relative flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-0 py-2 px-2 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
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
                        onFolderPathChange(e.target.value);
                        onClearError();
                      }}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t("sync.folderPlaceholder")}
                      spotlight
                      disabled={isBusy}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="md"
                    onClick={onBrowseFolder}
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
                    onWebdavUrlChange(e.target.value);
                    onClearError();
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t("sync.webdavUrlPlaceholder")}
                  spotlight
                  disabled={isBusy}
                />
                <Input
                  label={t("sync.webdavUserLabel")}
                  value={webdavUser}
                  onChange={(e) => {
                    onWebdavUserChange(e.target.value);
                    onClearError();
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t("sync.webdavUserPlaceholder")}
                  spotlight
                  disabled={isBusy}
                />
                <Input
                  label={t("sync.webdavPassLabel")}
                  isPassword
                  value={webdavPass}
                  onChange={(e) => {
                    onWebdavPassChange(e.target.value);
                    onClearError();
                  }}
                  placeholder={t("sync.webdavPassPlaceholder")}
                  spotlight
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
                    onS3EndpointChange(e.target.value);
                    onClearError();
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t("sync.s3EndpointPlaceholder")}
                  spotlight
                  disabled={isBusy}
                />
                <div className="grid grid-cols-2 gap-2">
                  <Input
                    label={t("sync.s3BucketLabel")}
                    value={s3Bucket}
                    onChange={(e) => {
                      onS3BucketChange(e.target.value);
                      onClearError();
                    }}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={t("sync.s3BucketPlaceholder")}
                    spotlight
                    disabled={isBusy}
                  />
                  <Input
                    label={t("sync.s3RegionLabel")}
                    value={s3Region}
                    onChange={(e) => {
                      onS3RegionChange(e.target.value);
                      onClearError();
                    }}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    placeholder={t("sync.s3RegionPlaceholder")}
                    spotlight
                    disabled={isBusy}
                  />
                </div>
                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 -mt-1">
                  {t("sync.s3RegionHint")}
                </p>
                <Input
                  label={t("sync.s3AccessKeyLabel")}
                  value={s3AccessKey}
                  onChange={(e) => {
                    onS3AccessKeyChange(e.target.value);
                    onClearError();
                  }}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={t("sync.s3AccessKeyPlaceholder")}
                  spotlight
                  disabled={isBusy}
                />
                <Input
                  label={t("sync.s3SecretKeyLabel")}
                  isPassword
                  value={s3SecretKey}
                  onChange={(e) => {
                    onS3SecretKeyChange(e.target.value);
                    onClearError();
                  }}
                  placeholder={t("sync.s3SecretKeyPlaceholder")}
                  spotlight
                  disabled={isBusy}
                />

                {/* Collapsible Optional S3 Settings */}
                <button
                  type="button"
                  aria-expanded={showMoreS3}
                  onClick={() => setShowMoreS3((v) => !v)}
                  className="flex items-center justify-between w-full min-h-[32px] pt-1 text-[11px] font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100 transition-colors cursor-pointer"
                >
                  <span>{t("sync.s3MoreOptions")}</span>
                  <ChevronDown
                    size={13}
                    className={`transition-transform duration-200 motion-reduce:transition-none ${
                      showMoreS3 ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {showMoreS3 && (
                  <div className="flex flex-col gap-2">
                    <Input
                      label={t("sync.s3PrefixLabel")}
                      value={s3Prefix}
                      onChange={(e) => onS3PrefixChange(e.target.value)}
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder={t("sync.s3PrefixPlaceholder")}
                      spotlight
                      disabled={isBusy}
                    />
                    <label className="flex items-start gap-2.5 min-h-[44px] sm:min-h-0 py-1 text-xs text-zinc-600 dark:text-zinc-400 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={s3PathStyle}
                        onChange={(e) => onS3PathStyleChange(e.target.checked)}
                        disabled={isBusy}
                        className="mt-0.5 w-4 h-4 rounded border-zinc-300 dark:border-zinc-700 shrink-0"
                      />
                      <span className="flex flex-col gap-0.5">
                        <span className="text-zinc-700 dark:text-zinc-300 font-medium">
                          {t("sync.s3PathStyleLabel")}
                        </span>
                        <span className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
                          {t("sync.s3PathStyleHint")}
                        </span>
                      </span>
                    </label>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </>
  );
};
