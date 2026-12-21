// ============================================================================
// File: EntryForm.tsx
// Description: Reusable vault entry form supporting creation and modification of
//              dynamic fields, category presets, and generator integration.
//              Designed for both desktop modal embedding and full mobile screen views.
// ============================================================================

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Plus, Trash2, Sparkles, Check, X, ChevronUp, ChevronDown, GripVertical, QrCode, Smartphone } from "lucide-react";
import { CustomCategory, CustomField, FieldType, InstalledAndroidApp, VaultEntry } from "../../types";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { Tooltip } from "../common/Tooltip";
import { useI18n } from "../../i18n";
import { useFormError } from "../../hooks/useFormError";
import { usePointerSortable } from "../../hooks/usePointerSortable";
import { isAndroidPlatform } from "../../utils/platform";
import { QrScannerModal } from "./QrScannerModal";
import { AndroidAppPickerModal } from "./AndroidAppPickerModal";

const ANDROID_PACKAGE_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

export const MAX_FIELDS_PER_ENTRY = 30;

export interface EntryFormProps {
  initialEntry?: VaultEntry | null;
  initialCategory?: string;
  customCategories?: CustomCategory[];
  onSave: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onCancel: () => void;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword?: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword?: () => void;
  isMobilePage?: boolean;
  isPromotingFromTotp?: boolean;
  isAndroid?: boolean;
}

export const EntryForm: React.FC<EntryFormProps> = ({
  initialEntry,
  initialCategory,
  customCategories = [],
  onSave,
  onCancel,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isMobilePage = false,
  isPromotingFromTotp = false,
  isAndroid,
}) => {
  const { t } = useI18n();
  const showAndroidAppLinker = isAndroid ?? isAndroidPlatform();
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>(initialCategory || "login");
  const [fields, setFields] = useState<CustomField[]>([]);
  const [notes, setNotes] = useState("");
  const [androidPackages, setAndroidPackages] = useState<string[]>([]);
  const [appLabelsByPackage, setAppLabelsByPackage] = useState<Record<string, string>>({});
  const [isAppPickerOpen, setIsAppPickerOpen] = useState(false);
  const [showManualPackage, setShowManualPackage] = useState(false);
  const [newPackageInput, setNewPackageInput] = useState("");
  const [packageError, setPackageError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const { error, isShaking, triggerError, clearError } = useFormError();
  const promotedAccountRef = useRef<string>("");
  const [scanTargetFieldId, setScanTargetFieldId] = useState<string | null>(null);

  const handleReorderField = useCallback((fromIndex: number, toIndex: number) => {
    setFields((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const {
    listContainerRef,
    placeholderRef,
    rowRefs: fieldRowRefs,
    draggedIndex,
    placeholderBox,
    getHandleProps,
  } = usePointerSortable({
    itemCount: fields.length,
    onReorder: handleReorderField,
  });

  const getTemplateFields = (cat: string): CustomField[] => {
    switch (cat) {
      case "login":
        return [
          { id: "username", label: t("form.tplUsername"), field_type: "text", value: "" },
          { id: "password", label: t("form.tplPassword"), field_type: "concealed", value: "" },
          { id: "url", label: t("form.tplUrl"), field_type: "url", value: "" },
        ];
      case "card":
        return [
          { id: "cardholder", label: t("form.tplCardholder"), field_type: "text", value: "" },
          { id: "card_number", label: t("form.tplCardNumber"), field_type: "concealed", value: "" },
          { id: "expiry", label: t("form.tplExpiry"), field_type: "text", value: "" },
          { id: "cvv", label: t("form.tplCvv"), field_type: "concealed", value: "" },
        ];
      case "note":
        return [];
      default:
        return [{ id: "field_1", label: t("form.tplCustomField"), field_type: "text", value: "" }];
    }
  };

  useEffect(() => {
    if (initialEntry) {
      setTitle(initialEntry.title);
      setCategory(initialEntry.category);
      setFields([...initialEntry.fields]);
      setNotes(initialEntry.notes || "");
      setAndroidPackages(initialEntry.android_packages ?? []);
      setNewPackageInput("");
      setPackageError(null);
      setShowManualPackage(false);
      const acc = initialEntry.fields.find((f) => f.field_type === "text")?.value ?? "";
      promotedAccountRef.current = isPromotingFromTotp ? acc : "";
    } else {
      const startCat = initialCategory || "login";
      setTitle("");
      setCategory(startCat);
      setFields(getTemplateFields(startCat));
      setNotes("");
      setAndroidPackages([]);
      setNewPackageInput("");
      setPackageError(null);
      setShowManualPackage(false);
      promotedAccountRef.current = "";
    }
    clearError();
  }, [initialEntry, initialCategory, isPromotingFromTotp, clearError]);

  useEffect(() => {
    if (generatedPassword) {
      setFields((prev) =>
        prev.map((f) =>
          f.id === generatedPassword.fieldId ? { ...f, value: generatedPassword.value } : f
        )
      );
      onConsumeGeneratedPassword?.();
    }
  }, [generatedPassword, onConsumeGeneratedPassword]);

  const handleCategoryChange = (newCat: string) => {
    setCategory(newCat);
    if (!initialEntry) {
      setFields(getTemplateFields(newCat));
    } else if (isPromotingFromTotp) {
      setFields((prev) => {
        const preservedTotp = prev.filter((f) => f.field_type === "totp");
        const nextTemplates = getTemplateFields(newCat).map((f) =>
          newCat === "login" && f.id === "username" && promotedAccountRef.current
            ? { ...f, value: promotedAccountRef.current }
            : f
        );
        return [...nextTemplates, ...preservedTotp];
      });
    }
  };

  const handleFieldChange = (id: string, value: string) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, value } : f)));
  };

  const handleLabelChange = (id: string, label: string) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, label } : f)));
  };

  const handleTypeChange = (id: string, field_type: FieldType) => {
    setFields((prev) => prev.map((f) => (f.id === id ? { ...f, field_type } : f)));
  };

  const handleAddField = () => {
    if (fields.length >= MAX_FIELDS_PER_ENTRY) return;
    const newId = `field_${Date.now()}`;
    setFields((prev) => [
      ...prev,
      { id: newId, label: t("form.tplCustomField"), field_type: "text", value: "" },
    ]);
  };

  const handleMoveField = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= fields.length) return;
    handleReorderField(index, targetIndex);
  };

  const handleRemoveField = (id: string) => {
    setFields((prev) => prev.filter((f) => f.id !== id));
  };

  const handleAddAndroidPackage = () => {
    const normalized = newPackageInput.trim().toLowerCase();
    if (!normalized) return;
    if (!ANDROID_PACKAGE_REGEX.test(normalized) || normalized.length > 255) {
      setPackageError(t("form.androidAppsInvalid"));
      return;
    }
    if (androidPackages.includes(normalized)) {
      setPackageError(t("form.androidAppsDuplicate"));
      return;
    }
    setAndroidPackages((prev) => [...prev, normalized]);
    setNewPackageInput("");
    setPackageError(null);
  };

  const handleRemoveAndroidPackage = (pkg: string) => {
    setAndroidPackages((prev) => prev.filter((p) => p !== pkg));
  };

  const handleTogglePickedApp = (packageName: string, appLabel?: string) => {
    const normalized = packageName.trim().toLowerCase();
    if (!normalized) return;
    if (appLabel) {
      setAppLabelsByPackage((prev) => ({ ...prev, [normalized]: appLabel }));
    }
    setAndroidPackages((prev) =>
      prev.includes(normalized)
        ? prev.filter((p) => p !== normalized)
        : [...prev, normalized]
    );
  };

  const handleAppsLoaded = useCallback((apps: InstalledAndroidApp[]) => {
    setAppLabelsByPackage((prev) => {
      const next = { ...prev };
      for (const app of apps) {
        next[app.package_name.toLowerCase()] = app.label;
      }
      return next;
    });
  }, []);

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      triggerError(t("form.errTitleRequired"));
      return;
    }

    setIsSaving(true);
    clearError();

    const now = Math.floor(Date.now() / 1000);
    const entryPayload: VaultEntry = {
      id: initialEntry ? initialEntry.id : crypto.randomUUID(),
      title: title.trim(),
      category,
      is_favorite: initialEntry ? initialEntry.is_favorite : false,
      fields,
      notes: notes.trim() || undefined,
      android_packages: androidPackages,
      created_at: initialEntry ? initialEntry.created_at : now,
      updated_at: now,
    };

    const success = await onSave(entryPayload, !initialEntry);
    setIsSaving(false);
    if (success) {
      onCancel();
    } else {
      triggerError(t("form.errSave"));
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={`flex flex-col gap-5 text-left w-full max-w-full ${
        isMobilePage ? "p-4 pb-20" : ""
      }`}
    >
      {/* Title and Category */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="flex-1">
          <Input
            label={t("form.titleLabel")}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              if (error) clearError();
            }}
            placeholder={t("form.titlePlaceholder")}
            autoFocus
            required
          />
        </div>

        <div className="flex flex-col gap-1.5 w-full sm:w-44">
          <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
            {t("form.categoryLabel")}
          </label>
          <select
            value={category}
            onChange={(e) => handleCategoryChange(e.target.value)}
            className="bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-xl px-3 py-2 text-sm text-zinc-900 dark:text-zinc-100 focus:outline-none focus:border-zinc-800 dark:focus:border-zinc-400 cursor-pointer"
          >
            <option value="login">{t("cat.login")}</option>
            <option value="card">{t("cat.card")}</option>
            <option value="note">{t("cat.note")}</option>
            {!["login", "card", "note"].includes(category) &&
              !customCategories.some((c) => c.name === category) && (
                <option value={category}>{category}</option>
              )}
            {customCategories.map((cat) => (
              <option key={cat.id} value={cat.name}>
                {cat.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Dynamic Fields Section */}
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-1.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400 uppercase tracking-wider">
              {t("form.fieldsLabel")}
            </span>
            <span className="text-[10px] font-mono font-medium px-1.5 py-0.5 rounded-md bg-zinc-200/80 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400">
              {fields.length}/{MAX_FIELDS_PER_ENTRY}
            </span>
          </div>
          <Tooltip
            content={t("form.maxFieldsTitle")}
            placement="top"
            disabled={fields.length < MAX_FIELDS_PER_ENTRY}
          >
            <span className="inline-flex">
              <button
                type="button"
                onClick={handleAddField}
                disabled={fields.length >= MAX_FIELDS_PER_ENTRY}
                className={`flex items-center gap-1 text-xs font-medium transition-colors ${
                  fields.length >= MAX_FIELDS_PER_ENTRY
                    ? "text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
                    : "text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white cursor-pointer"
                }`}
              >
                <Plus size={14} />
                <span>{t("form.addField")}</span>
              </button>
            </span>
          </Tooltip>
        </div>

        <div ref={listContainerRef} className="relative flex flex-col gap-3">
          {draggedIndex !== null && placeholderBox && (
            <div
              ref={placeholderRef}
              aria-hidden="true"
              data-testid="field-drop-placeholder"
              style={{ top: placeholderBox.top, height: placeholderBox.height }}
              className="absolute inset-x-0 z-0 pointer-events-none rounded-2xl border-2 border-dashed border-zinc-400/70 dark:border-zinc-600/80 bg-zinc-200/40 dark:bg-zinc-900/50 transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          )}
          {fields.map((field, index) => (
            <div
              key={field.id}
              ref={(el) => {
                fieldRowRefs.current[index] = el;
              }}
              className={`p-3.5 border rounded-2xl flex flex-col gap-2.5 shadow-2xs w-full max-w-full overflow-hidden transition-colors relative ${
                draggedIndex === index
                  ? "bg-white dark:bg-zinc-900 border-zinc-500 dark:border-zinc-400 ring-2 ring-zinc-400/35 dark:ring-zinc-500/40 shadow-xl z-30 select-none"
                  : "bg-zinc-100 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-800 z-10"
              }`}
            >
              {/* Header row with responsive wrapping so controls never overflow */}
              <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                  {/* Touch & Mouse Pointer Drag Handle */}
                  <Tooltip content={t("form.dragReorder")} placement="top" disabled={draggedIndex !== null}>
                    <button
                      type="button"
                      aria-label={t("form.dragReorder")}
                      {...getHandleProps(index)}
                      className="touch-none p-2 -ml-1 sm:p-1 sm:ml-0 rounded-md text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300 cursor-grab active:cursor-grabbing select-none"
                    >
                      <GripVertical size={15} />
                    </button>
                  </Tooltip>
                  <input
                    type="text"
                    value={field.label}
                    onChange={(e) => handleLabelChange(field.id, e.target.value)}
                    placeholder={t("form.fieldLabelPlaceholder")}
                    className="flex-1 min-w-[100px] bg-transparent text-xs font-semibold text-zinc-700 dark:text-zinc-300 focus:outline-none focus:text-zinc-950 dark:focus:text-white truncate"
                  />
                </div>

                <div className="flex items-center gap-1 shrink-0 select-none">
                  {/* Reorder Arrows */}
                  <Tooltip content={t("form.moveUp")} placement="top" disabled={index === 0}>
                    <button
                      type="button"
                      onClick={() => handleMoveField(index, "up")}
                      disabled={index === 0}
                      aria-label={t("form.moveUp")}
                      className={`p-1 rounded-md transition-colors ${
                        index === 0
                          ? "text-zinc-300 dark:text-zinc-700 cursor-not-allowed"
                          : "text-zinc-500 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                      }`}
                    >
                      <ChevronUp size={13} />
                    </button>
                  </Tooltip>
                  <Tooltip content={t("form.moveDown")} placement="top" disabled={index === fields.length - 1}>
                    <button
                      type="button"
                      onClick={() => handleMoveField(index, "down")}
                      disabled={index === fields.length - 1}
                      aria-label={t("form.moveDown")}
                      className={`p-1 rounded-md transition-colors ${
                        index === fields.length - 1
                          ? "text-zinc-300 dark:text-zinc-700 cursor-not-allowed"
                          : "text-zinc-500 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                      }`}
                    >
                      <ChevronDown size={13} />
                    </button>
                  </Tooltip>

                  <select
                    value={field.field_type}
                    onChange={(e) =>
                      handleTypeChange(field.id, e.target.value as FieldType)
                    }
                    className="bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 rounded-lg px-2 py-1 text-[11px] text-zinc-700 dark:text-zinc-300 focus:outline-none cursor-pointer max-w-[100px] ml-1"
                  >
                    <option value="text">{t("form.typeText")}</option>
                    <option value="concealed">{t("form.typePassword")}</option>
                    <option value="url">{t("form.typeUrl")}</option>
                    <option value="totp">{t("form.typeTotp")}</option>
                  </select>

                  {field.field_type === "concealed" && (
                    <Tooltip content={t("form.genForField")} placement="top">
                      <button
                        type="button"
                        onClick={() => onOpenGeneratorForField(field.id)}
                        aria-label={t("form.genForField")}
                        className="p-1 rounded-md text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-zinc-800 hover:shadow-xs transition-colors cursor-pointer"
                      >
                        <Sparkles size={14} />
                      </button>
                    </Tooltip>
                  )}

                  {field.field_type === "totp" && (
                    <Tooltip content={t("form.scanQr")} placement="top">
                      <button
                        type="button"
                        onClick={() => setScanTargetFieldId(field.id)}
                        aria-label={t("form.scanQr")}
                        className="p-1 rounded-md text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-zinc-800 hover:shadow-xs transition-colors cursor-pointer"
                      >
                        <QrCode size={14} />
                      </button>
                    </Tooltip>
                  )}

                  <Tooltip content={t("form.removeField")} placement="top">
                    <button
                      type="button"
                      onClick={() => handleRemoveField(field.id)}
                      aria-label={t("form.removeField")}
                      className="p-1 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Value Input */}
              <Input
                type={field.field_type === "concealed" || field.field_type === "totp" ? "password" : "text"}
                isPassword={field.field_type === "concealed" || field.field_type === "totp"}
                value={field.value}
                onChange={(e) => handleFieldChange(field.id, e.target.value)}
                placeholder={
                  field.field_type === "totp"
                    ? t("form.totpPlaceholder")
                    : t("form.valuePlaceholder", { label: field.label.toLowerCase() })
                }
              />
            </div>
          ))}
        </div>
      </div>

      {/* Linked Android Apps (Android only; hidden on Desktop while preserving array) */}
      {showAndroidAppLinker && (category === "login" || androidPackages.length > 0) && (
        <div className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              {t("form.androidAppsLabel")}
            </label>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
              {t("form.androidAppsHint")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsAppPickerOpen(true)}
            >
              <Smartphone size={13} />
              <span>{t("form.androidAppsPickBtn")}</span>
            </Button>
            <button
              type="button"
              onClick={() => setShowManualPackage((v) => !v)}
              className="text-[11px] font-medium text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200 underline cursor-pointer"
            >
              {t("form.androidAppsManualToggle")}
            </button>
          </div>

          {showManualPackage && (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newPackageInput}
                  onChange={(e) => {
                    setNewPackageInput(e.target.value);
                    if (packageError) setPackageError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAddAndroidPackage();
                    }
                  }}
                  placeholder={t("form.androidAppsPlaceholder")}
                  className="flex-1 min-w-0 bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 rounded-xl px-3 py-2 text-xs font-mono text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-800 dark:focus:border-zinc-400"
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleAddAndroidPackage}
                >
                  <Plus size={13} />
                  <span>{t("form.androidAppsAdd")}</span>
                </Button>
              </div>
              {packageError && (
                <p className="text-[11px] text-rose-600 dark:text-rose-400">{packageError}</p>
              )}
            </div>
          )}

          {androidPackages.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {androidPackages.map((pkg) => {
                const displayLabel = appLabelsByPackage[pkg.toLowerCase()];
                return (
                  <span
                    key={pkg}
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-700 dark:text-zinc-300"
                  >
                    <span className={displayLabel ? "font-medium" : "font-mono"}>
                      {displayLabel ?? pkg}
                    </span>
                    <Tooltip content={t("form.androidAppsRemove")} placement="top">
                      <button
                        type="button"
                        onClick={() => handleRemoveAndroidPackage(pkg)}
                        aria-label={`${t("form.androidAppsRemove")} ${pkg}`}
                        className="p-0.5 rounded-md text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <X size={12} />
                      </button>
                    </Tooltip>
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Notes Textarea */}
      <div className="flex flex-col gap-1.5">
        <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
          {t("form.notesLabel")}
        </label>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder={t("form.notesPlaceholder")}
          className="w-full bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 rounded-xl p-3 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-800 dark:focus:border-zinc-400 font-sans"
        />
      </div>

      <FormErrorSlot error={error} />

      {/* Form Action Buttons */}
      <div className="flex justify-end gap-2.5 pt-3 border-t border-zinc-200 dark:border-zinc-800">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={onCancel}
          disabled={isSaving}
        >
          <X size={15} />
          <span>{t("common.cancel")}</span>
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          isLoading={isSaving}
          shake={isShaking}
          icon={<Check size={15} />}
        >
          <span>{initialEntry && !isPromotingFromTotp ? t("form.saveChanges") : t("form.createItem")}</span>
        </Button>
      </div>

      <AndroidAppPickerModal
        isOpen={isAppPickerOpen}
        onClose={() => setIsAppPickerOpen(false)}
        selectedPackages={androidPackages}
        onTogglePackage={handleTogglePickedApp}
        onAppsLoaded={handleAppsLoaded}
      />

      <QrScannerModal
        isOpen={scanTargetFieldId !== null}
        onClose={() => setScanTargetFieldId(null)}
        onScanned={(uri) => {
          if (scanTargetFieldId) {
            handleFieldChange(scanTargetFieldId, uri);
          }
        }}
      />
    </form>
  );
};
