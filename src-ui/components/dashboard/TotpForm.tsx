// ============================================================================
// File: TotpForm.tsx
// Description: Reusable 2FA TOTP form for Desktop modal embedding and Mobile
//              full-screen page creation/editing, linking, and QR scanning.
// ============================================================================

import React, { useEffect, useRef, useState } from "react";
import { KeyRound, Link2, PlusSquare, QrCode, ShieldCheck } from "lucide-react";
import { VaultEntry, VaultEntryHeader } from "../../types";
import { getEntry, linkTotpToEntry, parseTotpUri } from "../../services/tauriApi";
import { useFormError } from "../../hooks/useFormError";
import { useI18n } from "../../i18n";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { Select } from "../common/Select";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { Tooltip } from "../common/Tooltip";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { QrScannerModal } from "./QrScannerModal";
import { generateUuid } from "../../utils/uuid";

export interface TotpFormProps {
  editingEntry: VaultEntry | null;
  initialSecret?: string;
  vaultHeaders: VaultEntryHeader[];
  onSaveEntry: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onPromoteToCard: (entry: VaultEntry) => void;
  onVaultChanged: () => Promise<void> | void;
  onNotify: (message: string, type?: "info" | "error") => void;
  onCancel: () => void;
  onSaved?: () => void;
  isMobilePage?: boolean;
  formId?: string;
  hideFooterActions?: boolean;
  onBusyChange?: (busy: boolean) => void;
}

// ----------------------------------------------------------------------------
// 1. TotpForm
// - Reusable 2FA TOTP creation/edit form supporting QR scanning, card linking, and promotion.
//
// Args:
//   - editingEntry: Existing standalone TOTP entry being edited, or null when creating.
//   - initialSecret: Optional prefilled secret or otpauth URI.
//   - vaultHeaders: Vault entry headers available for linking TOTP codes.
//   - onSaveEntry: Persists a standalone TOTP entry or appends a TOTP field to an existing card.
//   - onPromoteToCard: Opens the entry form to convert a standalone TOTP entry into a full card.
//   - onVaultChanged: Refreshes vault state after TOTP changes.
//   - onNotify: Displays status or error toast notifications.
//   - onCancel: Closes the form or modal.
//   - isMobilePage: Adjusts spacing and autofocus behavior for full-screen mobile pages.
//
// Return:
//   - React.ReactElement: Rendered TOTP creation/edit form and QR scanner modal.
// ----------------------------------------------------------------------------
export const TotpForm: React.FC<TotpFormProps> = ({
  editingEntry,
  initialSecret,
  vaultHeaders,
  onSaveEntry,
  onPromoteToCard,
  onVaultChanged,
  onNotify,
  onCancel,
  onSaved,
  isMobilePage = false,
  formId,
  hideFooterActions = false,
  onBusyChange,
}) => {
  const { t } = useI18n();
  const [serviceName, setServiceName] = useState("");
  const [accountName, setAccountName] = useState("");
  const [secretInput, setSecretInput] = useState("");
  const [saveTarget, setSaveTarget] = useState<"standalone" | "existing">("standalone");
  const [selectedCardId, setSelectedCardId] = useState("");
  const [linkCardId, setLinkCardId] = useState("");
  const [isQrOpen, setIsQrOpen] = useState(false);
  const [isBusy, setIsBusy] = useState(false);
  const busyRef = useRef(false);
  const isMountedRef = useRef(true);
  const { error, isShaking, triggerError, clearError } = useFormError();

  const isEditing = Boolean(editingEntry);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    if (editingEntry) {
      const textField = editingEntry.fields.find((f) => f.field_type === "text");
      const totpField = editingEntry.fields.find((f) => f.field_type === "totp");
      setServiceName(editingEntry.title);
      setAccountName(textField?.value ?? "");
      setSecretInput(totpField?.value ?? "");

      if (!textField && totpField?.value) {
        void parseTotpUri(totpField.value)
          .then((parsed) => {
            if (active && parsed.account) {
              setAccountName(parsed.account);
            }
          })
          .catch(() => {});
      }
    } else {
      setServiceName("");
      setAccountName("");
      setSecretInput(initialSecret ?? "");
      setSaveTarget("standalone");
    }

    clearError();
    return () => {
      active = false;
    };
  }, [editingEntry, initialSecret, clearError]);

  useEffect(() => {
    const defaultCardId = vaultHeaders[0]?.id ?? "";
    setSelectedCardId((prev) =>
      prev && vaultHeaders.some((h) => h.id === prev) ? prev : defaultCardId
    );
    setLinkCardId((prev) =>
      prev && vaultHeaders.some((h) => h.id === prev) ? prev : defaultCardId
    );
  }, [vaultHeaders]);

  const handleClose = (force = false) => {
    if (!force && (isBusy || busyRef.current)) return;
    setSecretInput("");
    if (force && onSaved) {
      onSaved();
    } else {
      onCancel();
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleQrScanned
  // - Populates secret, service name, and account hint from a scanned otpauth URI.
  // --------------------------------------------------------------------------
  const handleQrScanned = async (uri: string) => {
    setSecretInput(uri);
    clearError();
    try {
      const parsed = await parseTotpUri(uri);
      if (!serviceName.trim() && parsed.issuer) {
        setServiceName(parsed.issuer);
      }
      if (!accountName.trim() && parsed.account) {
        setAccountName(parsed.account);
      }
    } catch {
      // QR modal already validated otpauth://totp
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates TOTP inputs and saves either a standalone entry or a field on an existing card.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (busyRef.current || isBusy) return;
    clearError();

    const cleanSecret = secretInput.trim();
    if (!cleanSecret || cleanSecret.includes("\0")) {
      triggerError(t("auth2fa.errInvalidSecret"));
      return;
    }

    if (
      /[\u0000-\u001F\u007F]/.test(serviceName) ||
      Array.from(serviceName.trim()).length > 256 ||
      accountName.includes("\0") ||
      Array.from(accountName.trim()).length > 256
    ) {
      triggerError(t("form.errSave"));
      return;
    }

    if (!isEditing && saveTarget === "existing" && !selectedCardId) {
      triggerError(t("auth2fa.errSelectCard"));
      return;
    }

    busyRef.current = true;
    setIsBusy(true);
    try {
      let resolvedTitle = editingEntry?.title ?? "";
      let parsedAccountFromUri = "";
      if (!isEditing) {
        let parsedUri;
        try {
          parsedUri = await parseTotpUri(cleanSecret);
        } catch {
          if (isMountedRef.current) triggerError(t("auth2fa.errInvalidSecret"));
          return;
        }
        if (!isMountedRef.current) return;

        resolvedTitle = serviceName.trim() || parsedUri.issuer || "";
        if (!resolvedTitle) {
          triggerError(t("auth2fa.errServiceRequired"));
          return;
        }
        parsedAccountFromUri = parsedUri.account ?? "";
      }

      const now = Math.floor(Date.now() / 1000);

      if (!isEditing && saveTarget === "existing") {
        const target = await getEntry(selectedCardId);
        if (!isMountedRef.current) return;
        if (!target) {
          triggerError(t("auth2fa.errSelectCard"));
          return;
        }
        const ok = await onSaveEntry(
          {
            ...target,
            fields: [
              ...target.fields,
              {
                id: generateUuid(),
                label:
                  serviceName.trim() && serviceName.trim() !== target.title
                    ? serviceName.trim()
                    : t("form.typeTotp"),
                field_type: "totp",
                value: cleanSecret,
              },
            ],
            updated_at: now,
          },
          false
        );
        if (ok && isMountedRef.current) {
          await onVaultChanged();
          onNotify(t("auth2fa.addedToast"), "info");
          handleClose(true);
        }
        return;
      }

      const existingTotpId = editingEntry?.fields.find((f) => f.field_type === "totp")?.id;
      const existingTextId = editingEntry?.fields.find((f) => f.field_type === "text")?.id;

      const fields = isEditing
        ? [
            {
              id: existingTextId ?? generateUuid(),
              label: "Account",
              field_type: "text" as const,
              value: accountName.trim(),
            },
            {
              id: existingTotpId ?? generateUuid(),
              label: "2FA Authenticator",
              field_type: "totp" as const,
              value: cleanSecret,
            },
          ]
        : [
            ...(() => {
              const resolvedAccount = accountName.trim() || parsedAccountFromUri;
              return resolvedAccount
                ? [
                    {
                      id: generateUuid(),
                      label: "Account",
                      field_type: "text" as const,
                      value: resolvedAccount,
                    },
                  ]
                : [];
            })(),
            {
              id: generateUuid(),
              label: "2FA Authenticator",
              field_type: "totp" as const,
              value: cleanSecret,
            },
          ];

      const payload: VaultEntry = {
        id: editingEntry ? editingEntry.id : generateUuid(),
        title: resolvedTitle,
        category: "totp",
        is_favorite: editingEntry ? editingEntry.is_favorite : false,
        fields,
        created_at: editingEntry ? editingEntry.created_at : now,
        updated_at: now,
      };

      const ok = await onSaveEntry(payload, !editingEntry);
      if (ok && isMountedRef.current) {
        await onVaultChanged();
        onNotify(editingEntry ? t("auth2fa.updatedToast") : t("auth2fa.addedToast"), "info");
        handleClose(true);
      }
    } finally {
      busyRef.current = false;
      if (isMountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  // --------------------------------------------------------------------------
  // Handler: handleLinkToExisting
  // - Moves a standalone TOTP entry onto the selected existing vault card.
  // --------------------------------------------------------------------------
  const handleLinkToExisting = async () => {
    if (!editingEntry || !linkCardId || busyRef.current || isBusy) return;
    clearError();
    busyRef.current = true;
    setIsBusy(true);
    try {
      await linkTotpToEntry(editingEntry.id, linkCardId);
      if (!isMountedRef.current) return;
      await onVaultChanged();
      onNotify(t("auth2fa.linkedToast"), "info");
      handleClose(true);
    } catch {
      if (isMountedRef.current) triggerError(t("backup.errGeneric"));
    } finally {
      busyRef.current = false;
      if (isMountedRef.current) {
        setIsBusy(false);
      }
    }
  };

  useEffect(() => {
    onBusyChange?.(isBusy);
  }, [isBusy, onBusyChange]);

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      className={`flex flex-col gap-4 text-left w-full max-w-full ${
        isMobilePage ? "p-4 pb-20" : ""
      }`}
    >
      {!isEditing && (
        <Input
          label={t("auth2fa.serviceLabel")}
          value={serviceName}
          onChange={(e) => {
            setServiceName(e.target.value);
            if (error) clearError();
          }}
          placeholder={t("auth2fa.servicePlaceholder")}
          maxLength={256}
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={isBusy}
          spotlight
          autoFocus={!isMobilePage}
        />
      )}

      <Input
        label={isEditing ? t("auth2fa.codeNameLabel") : t("auth2fa.accountLabel")}
        value={accountName}
        onChange={(e) => {
          setAccountName(e.target.value);
          if (error) clearError();
        }}
        placeholder={t("auth2fa.accountPlaceholder")}
        maxLength={256}
        autoComplete="off"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={isBusy}
        spotlight
        autoFocus={isEditing && !isMobilePage}
      />

      {!isEditing && (
        <div className="flex flex-col gap-1.5 w-full text-left">
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400 select-none tracking-wide">
            {t("auth2fa.secretLabel")}
          </label>
          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <Input
                isPassword
                value={secretInput}
                onChange={(e) => {
                  setSecretInput(e.target.value);
                  if (error) clearError();
                }}
                placeholder={t("auth2fa.secretPlaceholder")}
                disabled={isBusy}
                spotlight
              />
            </div>
            <Tooltip content={t("form.scanQr")} placement="top">
              <button
                type="button"
                onClick={() => setIsQrOpen(true)}
                disabled={isBusy}
                aria-label={t("form.scanQr")}
                className="relative spotlight-card h-[38px] w-[38px] shrink-0 rounded-xl border border-zinc-300 dark:border-zinc-800 bg-white dark:bg-zinc-900 flex items-center justify-center text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white transition-colors cursor-pointer disabled:opacity-50"
              >
                <SpotlightBorder radius={12} glowSize={140} />
                <QrCode size={16} />
              </button>
            </Tooltip>
          </div>
        </div>
      )}

      {/* Save mode toggle (Create mode only) */}
      {!isEditing && (
        <div className="flex flex-col gap-2 pt-1">
          <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            {t("auth2fa.targetLabel")}
          </span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setSaveTarget("standalone")}
              className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-colors cursor-pointer ${
                saveTarget === "standalone"
                  ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                  : "bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-zinc-800"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <ShieldCheck size={14} />
                <span className="text-xs font-bold">{t("auth2fa.targetStandalone")}</span>
              </div>
              <span
                className={`text-[11px] ${
                  saveTarget === "standalone"
                    ? "text-zinc-300 dark:text-zinc-600"
                    : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                {t("auth2fa.targetStandaloneDesc")}
              </span>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => setSaveTarget("existing")}
              className={`p-3 rounded-xl border text-left flex flex-col gap-1 transition-colors cursor-pointer ${
                saveTarget === "existing"
                  ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                  : "bg-white dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100 border-zinc-200 dark:border-zinc-800"
              }`}
            >
              <div className="flex items-center gap-1.5">
                <Link2 size={14} />
                <span className="text-xs font-bold">{t("auth2fa.targetExisting")}</span>
              </div>
              <span
                className={`text-[11px] ${
                  saveTarget === "existing"
                    ? "text-zinc-300 dark:text-zinc-600"
                    : "text-zinc-500 dark:text-zinc-400"
                }`}
              >
                {t("auth2fa.targetExistingDesc")}
              </span>
            </button>
          </div>

          {saveTarget === "existing" && (
            <div className="flex flex-col gap-1 pt-1">
              <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
                {t("auth2fa.selectCardLabel")}
              </label>
              {vaultHeaders.length > 0 ? (
                <Select
                  ariaLabel={t("auth2fa.selectCardLabel")}
                  value={selectedCardId}
                  onChange={setSelectedCardId}
                  disabled={isBusy}
                  size="sm"
                  spotlight
                  className="w-full"
                  options={vaultHeaders.map((h) => ({ value: h.id, label: h.title }))}
                />
              ) : (
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  {t("auth2fa.noCardsAvailable")}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Standalone Edit Mode: Link to existing OR Promote to a new card */}
      {editingEntry && editingEntry.category === "totp" && (
        <div className="flex flex-col gap-2.5 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <span className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
            {t("auth2fa.linkSectionTitle")}
          </span>

          {vaultHeaders.length > 0 && (
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <Select
                ariaLabel={t("auth2fa.linkSectionTitle")}
                value={linkCardId}
                onChange={setLinkCardId}
                disabled={isBusy}
                size="sm"
                spotlight
                className="flex-1 min-w-0"
                options={vaultHeaders.map((h) => ({ value: h.id, label: h.title }))}
              />
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={isBusy || !linkCardId}
                onClick={() => void handleLinkToExisting()}
                className={isMobilePage ? "w-full sm:w-auto" : "shrink-0"}
              >
                <Link2 size={13} />
                <span>{t("auth2fa.linkExistingBtn")}</span>
              </Button>
            </div>
          )}

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={isBusy}
            onClick={() => {
              onCancel();
              onPromoteToCard(editingEntry);
            }}
            className="self-start text-zinc-700 dark:text-zinc-300"
          >
            <PlusSquare size={13} />
            <span>{t("auth2fa.createNewCardBtn")}</span>
          </Button>
        </div>
      )}

      <FormErrorSlot error={error} />

      {!hideFooterActions && (
        <div className="flex justify-end gap-2 pt-2 border-t border-zinc-200 dark:border-zinc-800">
          <Button type="button" variant="secondary" size="sm" onClick={() => handleClose()} disabled={isBusy}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="sm"
            isLoading={isBusy}
            shake={isShaking}
            icon={<KeyRound size={14} />}
          >
            <span>{t("auth2fa.saveBtn")}</span>
          </Button>
        </div>
      )}

      <QrScannerModal
        isOpen={isQrOpen}
        onClose={() => setIsQrOpen(false)}
        onScanned={(uri) => void handleQrScanned(uri)}
      />
    </form>
  );
};
