// ============================================================================
// File: EntryForm.tsx
// Description: Reusable vault entry form supporting creation and modification of
//              dynamic fields, category presets, and generator integration.
//              Designed for both desktop modal embedding and full mobile screen views.
// ============================================================================

import React, { useCallback, useEffect, useId, useRef, useState } from "react";
import { Plus, Trash2, Sparkles, Check, X, ChevronUp, ChevronDown, GripVertical, QrCode, Smartphone, ArrowLeftRight, TextCursorInput, SeparatorHorizontal } from "lucide-react";
import {
  BuiltinTemplate,
  CustomCategory,
  CustomField,
  FieldType,
  getEntryCategories,
  getEntryTemplate,
  InstalledAndroidApp,
  isBuiltinTemplate,
  VaultEntry,
} from "../../types";
import { getCategoryIcon } from "../common/categoryIcon";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { FormErrorSlot } from "../common/FormErrorSlot";
import { Tooltip } from "../common/Tooltip";
import { Select } from "../common/Select";
import { SpotlightBorder } from "../common/SpotlightBorder";
import { useI18n } from "../../i18n";
import { useFormError } from "../../hooks/useFormError";
import { usePointerSortable } from "../../hooks/usePointerSortable";
import { generateUuid } from "../../utils/uuid";
import { isAndroidPlatform } from "../../utils/platform";
import { QrScannerModal } from "./QrScannerModal";
import { AndroidAppPickerModal } from "./AndroidAppPickerModal";
import { LabelBar } from "./LabelBar";
import { EntryIconPicker } from "./EntryIconPicker";

const ANDROID_PACKAGE_REGEX = /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/;

export const MAX_FIELDS_PER_ENTRY = 30;
const MAX_TITLE_CHARS = 256;
const MAX_FIELD_LABEL_CHARS = 256;
const MAX_FIELD_VALUE_BYTES = 64 * 1024;
const MAX_NOTES_BYTES = 256 * 1024;
const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export interface EntryFormProps {
  initialEntry?: VaultEntry | null;
  initialCategory?: string;
  initialTemplate?: BuiltinTemplate | null;
  onChangeTemplate?: () => void;
  customCategories?: CustomCategory[];
  onCreateLabel?: (name: string) => Promise<CustomCategory>;
  onSave: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onSaved?: () => void;
  onCancel: () => void;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword?: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword?: () => void;
  isMobilePage?: boolean;
  isPromotingFromTotp?: boolean;
  isAndroid?: boolean;
  formId?: string;
  hideFooterActions?: boolean;
  externalTitle?: string;
  onExternalTitleChange?: (value: string) => void;
  externalIcon?: string | null;
  onExternalIconChange?: (value: string | null) => void;
  onSuggestedUrlChange?: (url: string) => void;
  externalLabels?: string[];
  onExternalToggleLabel?: (labelName: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  onSavingChange?: (saving: boolean) => void;
}

// ----------------------------------------------------------------------------
// 1. EntryForm
// - Reusable vault entry editor supporting templates, dynamic fields, labels, and Android app links.
//
// Args:
//   - initialEntry: Existing entry to edit, or null/undefined when creating a new card.
//   - initialCategory: Active sidebar category or custom label used to seed defaults.
//   - initialTemplate: Explicit built-in template selected before opening the form.
//   - onChangeTemplate: Optional callback to return to the template picker for new entries.
//   - customCategories: Available custom labels for multi-label assignment.
//   - onSave: Persists the assembled VaultEntry and returns whether saving succeeded.
//   - onCancel: Closes the form or modal without saving.
//   - onOpenGeneratorForField: Opens the password generator targeting a concealed field ID.
//   - generatedPassword: Newly generated password payload to inject into the target field.
//   - onConsumeGeneratedPassword: Clears the pending generated password after injection.
//   - isMobilePage: Adjusts spacing when rendered as a full-screen mobile page.
//   - isPromotingFromTotp: Preserves TOTP fields when converting a standalone 2FA entry into a card.
//   - isAndroid: Optional platform override controlling Android app linker visibility.
//
// Return:
//   - React.ReactElement: Rendered vault entry creation/editing form.
// ----------------------------------------------------------------------------
export const EntryForm: React.FC<EntryFormProps> = ({
  initialEntry,
  initialCategory,
  initialTemplate,
  onChangeTemplate,
  customCategories = [],
  onCreateLabel,
  onSave,
  onSaved,
  onCancel,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isMobilePage = false,
  isPromotingFromTotp = false,
  isAndroid,
  formId,
  hideFooterActions = false,
  externalTitle,
  onExternalTitleChange,
  externalIcon,
  onExternalIconChange,
  onSuggestedUrlChange,
  externalLabels,
  onExternalToggleLabel,
  onDirtyChange,
  onSavingChange,
}) => {
  const { t } = useI18n();
  const notesId = useId();
  const showAndroidAppLinker = isAndroid ?? isAndroidPlatform();
  const [internalTitle, setInternalTitle] = useState("");
  const isTitleControlled = externalTitle !== undefined;
  const title = isTitleControlled ? externalTitle : internalTitle;
  const setTitle = useCallback(
    (next: string) => {
      if (isTitleControlled) {
        onExternalTitleChange?.(next);
      } else {
        setInternalTitle(next);
      }
    },
    [isTitleControlled, onExternalTitleChange]
  );
  const resolvedInitialTpl = initialTemplate
    ? initialTemplate
    : initialCategory && isBuiltinTemplate(initialCategory) && initialCategory !== "totp"
      ? initialCategory
      : "login";
  const [template, setTemplate] = useState<string>(resolvedInitialTpl);
  const [internalLabels, setInternalLabels] = useState<string[]>(() =>
    initialCategory && !isBuiltinTemplate(initialCategory) ? [initialCategory] : []
  );
  const isLabelsControlled = externalLabels !== undefined;
  const selectedLabels = isLabelsControlled ? externalLabels : internalLabels;
  const setSelectedLabels = useCallback(
    (updater: string[] | ((prev: string[]) => string[])) => {
      if (!isLabelsControlled) {
        setInternalLabels(updater);
      }
    },
    [isLabelsControlled]
  );
  const [internalIcon, setInternalIcon] = useState<string | null>(initialEntry?.icon ?? null);
  const isIconControlled = externalIcon !== undefined;
  const icon = isIconControlled ? externalIcon : internalIcon;
  const setIcon = useCallback(
    (next: string | null) => {
      if (isIconControlled) {
        onExternalIconChange?.(next);
      } else {
        setInternalIcon(next);
      }
    },
    [isIconControlled, onExternalIconChange]
  );
  const [fields, setFields] = useState<CustomField[]>([]);
  const [notes, setNotes] = useState("");
  const [androidPackages, setAndroidPackages] = useState<string[]>([]);
  const [appLabelsByPackage, setAppLabelsByPackage] = useState<Record<string, string>>({});
  const [isAppPickerOpen, setIsAppPickerOpen] = useState(false);
  const [showManualPackage, setShowManualPackage] = useState(false);
  const [newPackageInput, setNewPackageInput] = useState("");
  const [packageError, setPackageError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [isAddMenuOpen, setIsAddMenuOpen] = useState(false);
  const [openReorderMenuId, setOpenReorderMenuId] = useState<string | null>(null);
  const savingRef = useRef(false);
  const isMountedRef = useRef(true);
  const addMenuRef = useRef<HTMLDivElement | null>(null);
  const reorderMenuRef = useRef<HTMLDivElement | null>(null);
  const pendingFocusFieldIdRef = useRef<string | null>(null);
  const fieldsRef = useRef(fields);
  fieldsRef.current = fields;
  const { error, isShaking, triggerError, clearError } = useFormError();
  const promotedAccountRef = useRef<string>("");
  const [scanTargetFieldId, setScanTargetFieldId] = useState<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const handleReorderField = useCallback((fromIndex: number, toIndex: number) => {
    setFields((prev) => {
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const handleGripClick = useCallback((index: number) => {
    const list = fieldsRef.current;
    if (list.length <= 1) return;
    const target = list[index];
    if (!target) return;
    setIsAddMenuOpen(false);
    setOpenReorderMenuId((prev) => (prev === target.id ? null : target.id));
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
    onHandleClick: handleGripClick,
  });

  useEffect(() => {
    if (draggedIndex !== null) {
      setOpenReorderMenuId(null);
      setIsAddMenuOpen(false);
    }
  }, [draggedIndex]);

  useEffect(() => {
    if (!isAddMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (addMenuRef.current && !addMenuRef.current.contains(e.target as Node)) {
        setIsAddMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setIsAddMenuOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isAddMenuOpen]);

  useEffect(() => {
    if (!openReorderMenuId) return;
    const onPointerDown = (e: PointerEvent) => {
      if (reorderMenuRef.current && !reorderMenuRef.current.contains(e.target as Node)) {
        setOpenReorderMenuId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenReorderMenuId(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [openReorderMenuId]);

  // --------------------------------------------------------------------------
  // Handler: getTemplateFields
  // - Returns the default field list for a given built-in entry template.
  // --------------------------------------------------------------------------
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
          { id: "cvv", label: t("form.tplCvv"), field_type: "pin", value: "" },
        ];
      case "identity":
        return [
          { id: "full_name", label: "Full Name", field_type: "text", value: "" },
          { id: "id_number", label: "ID / Passport Number", field_type: "concealed", value: "" },
          { id: "issue_date", label: "Issue Date", field_type: "date", value: "" },
          { id: "expiry_date", label: "Expiration Date", field_type: "date", value: "" },
          { id: "email", label: "Email", field_type: "text", value: "" },
          { id: "phone", label: "Phone", field_type: "text", value: "" },
        ];
      case "wifi":
        return [
          { id: "ssid", label: "Network Name (SSID)", field_type: "text", value: "" },
          { id: "wifi_password", label: "Password", field_type: "concealed", value: "" },
          { id: "security", label: "Security (WPA2/WPA3)", field_type: "text", value: "WPA3" },
          { id: "router_ip", label: "Router URL / IP", field_type: "url", value: "" },
        ];
      case "ssh_key":
        return [
          { id: "host", label: "Host / Service", field_type: "url", value: "" },
          { id: "username", label: "Username / Key ID", field_type: "text", value: "" },
          { id: "public_key", label: "Public Key", field_type: "text", value: "" },
          { id: "private_key", label: "Private Key / API Token", field_type: "concealed", value: "" },
          { id: "expiry_date", label: "Expiration Date", field_type: "date", value: "" },
        ];
      case "bank":
        return [
          { id: "bank_name", label: "Bank Name", field_type: "text", value: "" },
          { id: "account_holder", label: "Account Holder", field_type: "text", value: "" },
          { id: "account_number", label: "Account Number / IBAN", field_type: "text", value: "" },
          { id: "routing", label: "Routing / SWIFT", field_type: "text", value: "" },
          { id: "pin", label: "PIN", field_type: "pin", value: "" },
          { id: "expiry_date", label: "Expiration Date", field_type: "date", value: "" },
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
      setIcon(initialEntry.icon ?? null);
      const resolvedTpl = getEntryTemplate(initialEntry);
      setTemplate(resolvedTpl === "custom" || resolvedTpl === "totp" ? "login" : resolvedTpl);
      setSelectedLabels(
        getEntryCategories(initialEntry).filter((c) => !isBuiltinTemplate(c))
      );
      setFields([...initialEntry.fields]);
      setNotes(initialEntry.notes || "");
      setAndroidPackages(initialEntry.android_packages ?? []);
      setNewPackageInput("");
      setPackageError(null);
      setShowManualPackage(false);
      const acc = initialEntry.fields.find((f) => f.field_type === "text")?.value ?? "";
      promotedAccountRef.current = isPromotingFromTotp ? acc : "";
    } else {
      const startTpl = initialTemplate
        ? initialTemplate
        : initialCategory && isBuiltinTemplate(initialCategory) && initialCategory !== "totp"
          ? initialCategory
          : "login";
      const startLabels =
        initialCategory && !isBuiltinTemplate(initialCategory) ? [initialCategory] : [];
      setTitle("");
      setIcon(null);
      setTemplate(startTpl);
      setSelectedLabels(startLabels);
      setFields(getTemplateFields(startTpl));
      setNotes("");
      setAndroidPackages([]);
      setNewPackageInput("");
      setPackageError(null);
      setShowManualPackage(false);
      promotedAccountRef.current = "";
    }
    clearError();
  }, [initialEntry, initialCategory, initialTemplate, isPromotingFromTotp, clearError]);

  useEffect(() => {
    onSavingChange?.(isSaving);
  }, [isSaving, onSavingChange]);

  const firstUrlValue =
    fields.find((f) => f.field_type === "url" && f.value.trim().length > 0)?.value.trim() ?? "";

  useEffect(() => {
    onSuggestedUrlChange?.(firstUrlValue);
  }, [firstUrlValue, onSuggestedUrlChange]);

  useEffect(() => {
    if (initialEntry && !isPromotingFromTotp) {
      const origLabels = getEntryCategories(initialEntry).filter((c) => !isBuiltinTemplate(c));
      const origPackages = initialEntry.android_packages ?? [];
      const changed =
        title !== initialEntry.title ||
        (icon ?? null) !== (initialEntry.icon ?? null) ||
        notes !== (initialEntry.notes || "") ||
        JSON.stringify(selectedLabels) !== JSON.stringify(origLabels) ||
        JSON.stringify(androidPackages) !== JSON.stringify(origPackages) ||
        JSON.stringify(fields) !== JSON.stringify(initialEntry.fields);
      onDirtyChange?.(changed);
      return;
    }
    const defaultLabels =
      initialCategory && !isBuiltinTemplate(initialCategory) ? [initialCategory] : [];
    const hasTypedContent =
      title.trim().length > 0 ||
      Boolean(icon) ||
      notes.trim().length > 0 ||
      fields.some((f) => f.value.trim().length > 0 || f.field_type === "divider") ||
      androidPackages.length > 0 ||
      JSON.stringify(selectedLabels) !== JSON.stringify(defaultLabels);
    onDirtyChange?.(hasTypedContent);
  }, [
    initialEntry,
    initialCategory,
    isPromotingFromTotp,
    title,
    icon,
    notes,
    selectedLabels,
    androidPackages,
    fields,
    onDirtyChange,
  ]);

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

  const templateDisplayLabel = (tpl: string): string => {
    switch (tpl) {
      case "login":
        return t("cat.login");
      case "card":
        return t("cat.card");
      case "note":
        return t("cat.note");
      case "identity":
        return t("tpl.identity");
      case "wifi":
        return t("tpl.wifi");
      case "ssh_key":
        return t("tpl.sshKey");
      case "bank":
        return t("tpl.bank");
      default:
        return tpl;
    }
  };

  const handleRequestChangeTemplate = () => {
    // Clear all form inputs completely before switching template so no misformatted data leaks
    setTitle("");
    setFields([]);
    setNotes("");
    setSelectedLabels([]);
    setAndroidPackages([]);
    setNewPackageInput("");
    setPackageError(null);
    clearError();
    onChangeTemplate?.();
  };

  const handleToggleLabel = (labelName: string) => {
    if (isLabelsControlled) {
      onExternalToggleLabel?.(labelName);
      return;
    }
    setSelectedLabels((prev) =>
      prev.includes(labelName) ? prev.filter((l) => l !== labelName) : [...prev, labelName]
    );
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

  // --------------------------------------------------------------------------
  // Handler: handleAddField
  // - Appends a new blank custom field up to MAX_FIELDS_PER_ENTRY and schedules focus/scroll.
  // --------------------------------------------------------------------------
  const handleAddField = useCallback(() => {
    setFields((prev) => {
      if (prev.length >= MAX_FIELDS_PER_ENTRY) return prev;
      const newId = `field_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      pendingFocusFieldIdRef.current = newId;
      return [
        ...prev,
        { id: newId, label: t("form.tplCustomField"), field_type: "text", value: "" },
      ];
    });
    setIsAddMenuOpen(false);
  }, [t]);

  // --------------------------------------------------------------------------
  // Handler: handleAddDivider
  // - Appends a visual divider separator field up to MAX_FIELDS_PER_ENTRY and schedules scroll.
  // --------------------------------------------------------------------------
  const handleAddDivider = useCallback(() => {
    setFields((prev) => {
      if (prev.length >= MAX_FIELDS_PER_ENTRY) return prev;
      const newId = `divider_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      pendingFocusFieldIdRef.current = newId;
      return [
        ...prev,
        { id: newId, label: "", field_type: "divider", value: "" },
      ];
    });
    setIsAddMenuOpen(false);
  }, []);

  useEffect(() => {
    const targetId = pendingFocusFieldIdRef.current;
    if (!targetId) return;
    const idx = fields.findIndex((f) => f.id === targetId);
    if (idx === -1) return;
    pendingFocusFieldIdRef.current = null;
    const rowEl = fieldRowRefs.current[idx];
    if (!rowEl) return;
    if (typeof rowEl.scrollIntoView === "function") {
      rowEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
    if (fields[idx].field_type !== "divider") {
      const labelInput = rowEl.querySelector<HTMLInputElement>('input[type="text"]');
      if (labelInput) {
        labelInput.focus();
        labelInput.select();
      }
    }
  }, [fields, fieldRowRefs]);

  const handleMoveField = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= fields.length) return;
    handleReorderField(index, targetIndex);
  };

  const handleRemoveField = (id: string) => {
    setFields((prev) => prev.filter((f) => f.id !== id));
    setOpenReorderMenuId((prev) => (prev === id ? null : prev));
  };

  // --------------------------------------------------------------------------
  // Handler: handleAddAndroidPackage
  // - Validates and appends a manually entered Android package identifier.
  // --------------------------------------------------------------------------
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

  // --------------------------------------------------------------------------
  // Handler: handleSubmit
  // - Validates the entry title & field bounds, builds VaultEntry, and submits it via onSave.
  // --------------------------------------------------------------------------
  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (savingRef.current) return;

    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      triggerError(t("form.errTitleRequired"));
      return;
    }
    if (Array.from(trimmedTitle).length > MAX_TITLE_CHARS || CONTROL_CHAR_REGEX.test(trimmedTitle)) {
      triggerError(t("form.errSave"));
      return;
    }
    for (const f of fields) {
      if (
        Array.from(f.label).length > MAX_FIELD_LABEL_CHARS ||
        CONTROL_CHAR_REGEX.test(f.label) ||
        f.value.includes("\0") ||
        utf8ByteLength(f.value) > MAX_FIELD_VALUE_BYTES
      ) {
        triggerError(t("form.errSave"));
        return;
      }
    }
    if (notes.includes("\0") || utf8ByteLength(notes) > MAX_NOTES_BYTES) {
      triggerError(t("form.errSave"));
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    clearError();

    const finalCategories = [template, ...selectedLabels];

    const now = Math.floor(Date.now() / 1000);
    const entryPayload: VaultEntry = {
      id: initialEntry ? initialEntry.id : generateUuid(),
      title: trimmedTitle,
      category: template,
      categories: finalCategories,
      template,
      icon: icon ?? null,
      is_favorite: initialEntry ? initialEntry.is_favorite : false,
      fields,
      notes: notes.trim() || undefined,
      android_packages: androidPackages,
      created_at: initialEntry ? initialEntry.created_at : now,
      updated_at: now,
    };

    try {
      const success = await onSave(entryPayload, !initialEntry);
      if (!isMountedRef.current) return;
      if (success) {
        (onSaved ?? onCancel)();
      } else {
        triggerError(t("form.errSave"));
      }
    } finally {
      savingRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  return (
    <form
      id={formId}
      onSubmit={handleSubmit}
      className={`flex flex-col gap-5 text-left w-full max-w-full ${
        isMobilePage ? "p-4 pb-20" : ""
      }`}
    >
      {/* Title & Template Switcher + Labels (hidden when rendered in EntryFormModal header) */}
      {(!isTitleControlled || !isLabelsControlled || isPromotingFromTotp) && (
      <div className="flex flex-col gap-3">
        {!isTitleControlled && (
        <div
          className={
            !initialEntry && onChangeTemplate
              ? "grid grid-cols-1 sm:grid-cols-[1fr_32%] gap-3 items-end"
              : "flex flex-col"
          }
        >
          <div className="flex items-end gap-2.5">
            <EntryIconPicker
              template={template}
              icon={icon}
              suggestedUrl={firstUrlValue}
              onChange={setIcon}
              sizeClass="w-[38px] h-[38px] rounded-xl"
              fallbackSize={17}
              disabled={isSaving}
            />
            <div className="flex-1 min-w-0">
              <Input
                label={t("form.titleLabel")}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (error) clearError();
                }}
                placeholder={t("form.titlePlaceholder")}
                maxLength={MAX_TITLE_CHARS}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                spotlight
                autoFocus
                required
              />
            </div>
          </div>
          {!initialEntry && onChangeTemplate && (
            <div className="flex flex-col gap-1.5 w-full text-left">
              <span className="text-xs font-medium text-zinc-600 dark:text-zinc-400 select-none tracking-wide">
                {t("tpl.fieldLabel")}
              </span>
              <Tooltip content={t("tpl.changeBtn")} placement="top">
                <button
                  type="button"
                  onClick={handleRequestChangeTemplate}
                  aria-label={`${t("tpl.changeBtn")}: ${templateDisplayLabel(template)}`}
                  className="spotlight-card relative h-[38px] w-full flex items-center justify-between gap-2 px-3 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-700 text-zinc-800 dark:text-zinc-200 transition-colors cursor-pointer"
                >
                  <SpotlightBorder radius={12} glowSize={140} />
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className="text-zinc-600 dark:text-zinc-300 shrink-0">
                      {getCategoryIcon(template, 14)}
                    </span>
                    <span className="text-xs font-semibold truncate">
                      {templateDisplayLabel(template)}
                    </span>
                  </span>
                  <ArrowLeftRight size={13} aria-hidden="true" className="text-zinc-400 dark:text-zinc-500 shrink-0" />
                </button>
              </Tooltip>
            </div>
          )}
        </div>
        )}

        {isPromotingFromTotp ? (
          <div className="flex flex-col gap-1.5">
            <label className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
              {t("form.categoryLabel")}
            </label>
            <Select
              ariaLabel={t("form.categoryLabel")}
              value={template}
              spotlight
              size="md"
              className="w-full"
              onChange={(nextCat) => {
                setTemplate(nextCat);
                setFields((prev) => {
                  const preservedTotp = prev.filter((f) => f.field_type === "totp");
                  const nextTemplates = getTemplateFields(nextCat).map((f) =>
                    nextCat === "login" && f.id === "username" && promotedAccountRef.current
                      ? { ...f, value: promotedAccountRef.current }
                      : f
                  );
                  return [...nextTemplates, ...preservedTotp];
                });
              }}
              options={[
                { value: "login", label: t("cat.login") },
                { value: "card", label: t("cat.card") },
                { value: "note", label: t("cat.note") },
              ]}
            />
          </div>
        ) : (
          !isLabelsControlled && (
            <LabelBar
              selectedLabels={selectedLabels}
              availableLabels={customCategories}
              onToggleLabel={handleToggleLabel}
              onCreateLabel={onCreateLabel}
              isMobile={isMobilePage}
            />
          )
        )}
      </div>
      )}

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
            <div ref={addMenuRef} className="relative inline-flex items-center">
              <button
                type="button"
                onClick={() => setIsAddMenuOpen((v) => !v)}
                disabled={fields.length >= MAX_FIELDS_PER_ENTRY}
                aria-haspopup="menu"
                aria-expanded={isAddMenuOpen}
                className={`flex items-center gap-1 text-xs font-medium px-2 py-1 rounded-lg transition-colors ${
                  fields.length >= MAX_FIELDS_PER_ENTRY
                    ? "text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
                    : isAddMenuOpen
                      ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950 cursor-pointer"
                      : "text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-200/60 dark:hover:bg-zinc-800 cursor-pointer"
                }`}
              >
                <Plus size={14} />
                <span>{t("form.addMenu")}</span>
              </button>

              {isAddMenuOpen && fields.length < MAX_FIELDS_PER_ENTRY && (
                <div
                  role="menu"
                  aria-label={t("form.addMenu")}
                  className="absolute right-0 top-[calc(100%+6px)] z-50 w-max max-w-[calc(100vw-2rem)] rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl py-1 animate-pop-in"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleAddField}
                    className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium whitespace-nowrap text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <TextCursorInput size={13} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
                    <span>{t("form.tplCustomField")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={handleAddDivider}
                    className="w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium whitespace-nowrap text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                  >
                    <SeparatorHorizontal size={13} className="shrink-0 text-zinc-500 dark:text-zinc-400" />
                    <span>{t("form.addDivider")}</span>
                  </button>
                </div>
              )}
            </div>
          </Tooltip>
        </div>

        <div ref={listContainerRef} className="relative flex flex-col gap-3">
          {draggedIndex !== null && placeholderBox && (
            <div
              ref={placeholderRef}
              aria-hidden="true"
              data-testid="field-drop-placeholder"
              style={{ top: placeholderBox.top, height: placeholderBox.height }}
              className="absolute inset-x-0 z-0 pointer-events-none rounded-xl border-2 border-dashed border-zinc-400/70 dark:border-zinc-600/80 bg-zinc-200/40 dark:bg-zinc-900/50 transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          )}
          {fields.map((field, index) => {
            const isDivider = field.field_type === "divider";
            const isReorderMenuOpen = openReorderMenuId === field.id;
            const dragHandleNode = (
              <div
                ref={isReorderMenuOpen ? reorderMenuRef : undefined}
                className="relative shrink-0"
              >
                <Tooltip
                  content={t("form.dragReorder")}
                  placement="top"
                  disabled={draggedIndex !== null || isReorderMenuOpen}
                >
                  <button
                    type="button"
                    aria-label={t("form.dragReorder")}
                    aria-haspopup={fields.length > 1 ? "menu" : undefined}
                    aria-expanded={fields.length > 1 ? isReorderMenuOpen : undefined}
                    {...getHandleProps(index)}
                    className={`touch-target-compact touch-none w-6 h-7 sm:w-auto sm:h-auto sm:p-1 flex items-center justify-center rounded-md cursor-grab active:cursor-grabbing select-none shrink-0 transition-colors ${
                      isReorderMenuOpen
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-950"
                        : "text-zinc-400 dark:text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                    }`}
                  >
                    <GripVertical size={15} />
                  </button>
                </Tooltip>

                {isReorderMenuOpen && fields.length > 1 && (
                  <div
                    role="menu"
                    aria-label={t("form.dragReorder")}
                    className="absolute left-0 top-[calc(100%+4px)] z-50 w-40 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 shadow-xl py-1 animate-pop-in"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      disabled={index === 0}
                      onClick={() => handleMoveField(index, "up")}
                      className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium transition-colors ${
                        index === 0
                          ? "text-zinc-300 dark:text-zinc-600 cursor-not-allowed"
                          : "text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      }`}
                    >
                      <ChevronUp size={13} className="shrink-0" />
                      <span className="truncate">{t("form.moveUp")}</span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={index === fields.length - 1}
                      onClick={() => handleMoveField(index, "down")}
                      className={`w-full px-3 py-1.5 flex items-center gap-2 text-left text-xs font-medium transition-colors ${
                        index === fields.length - 1
                          ? "text-zinc-300 dark:text-zinc-600 cursor-not-allowed"
                          : "text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 cursor-pointer"
                      }`}
                    >
                      <ChevronDown size={13} className="shrink-0" />
                      <span className="truncate">{t("form.moveDown")}</span>
                    </button>
                  </div>
                )}
              </div>
            );

            return (
            <div
              key={field.id}
              ref={(el) => {
                fieldRowRefs.current[index] = el;
              }}
              data-testid={isDivider ? `form-divider-${field.id}` : undefined}
              className={`${
                isDivider ? "px-2.5 py-2 sm:px-3.5 sm:py-2.5" : "p-2.5 sm:p-3.5"
              } border rounded-xl flex flex-col gap-1.5 sm:gap-2.5 shadow-2xs w-full max-w-full transition-colors relative ${
                draggedIndex === index
                  ? "bg-white dark:bg-zinc-900 border-zinc-500 dark:border-zinc-400 ring-2 ring-zinc-400/35 dark:ring-zinc-500/40 shadow-xl z-30 select-none"
                  : isReorderMenuOpen
                    ? "bg-zinc-100 dark:bg-zinc-950 border-zinc-400 dark:border-zinc-700 z-40"
                    : "bg-zinc-100 dark:bg-zinc-950 border-zinc-300 dark:border-zinc-800 z-10"
              }`}
            >
              {isDivider ? (
                <div className="flex items-center justify-between gap-2 w-full">
                  {dragHandleNode}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    className="flex-1 flex items-center px-1"
                  >
                    <div className="w-full h-px bg-zinc-300 dark:bg-zinc-700 rounded-full" />
                  </div>
                  <div className="flex items-center shrink-0 select-none">
                    <Tooltip content={t("form.removeField")} placement="top">
                      <button
                        type="button"
                        onClick={() => handleRemoveField(field.id)}
                        aria-label={t("form.removeField")}
                        className="touch-target-compact w-7 h-7 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <Trash2 size={14} />
                      </button>
                    </Tooltip>
                  </div>
                </div>
              ) : (
                <>
              {/* Single compact header row (drag/reorder handle + label + type + actions) */}
              <div className="flex items-center justify-between gap-1 sm:gap-2 w-full">
                <div className="flex items-center gap-1 sm:gap-1.5 flex-1 min-w-0">
                  {dragHandleNode}
                  <input
                    type="text"
                    value={field.label}
                    onChange={(e) => handleLabelChange(field.id, e.target.value)}
                    placeholder={t("form.fieldLabelPlaceholder")}
                    aria-label={t("form.fieldLabelPlaceholder")}
                    maxLength={MAX_FIELD_LABEL_CHARS}
                    autoComplete="off"
                    autoCorrect="off"
                    spellCheck={false}
                    className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-zinc-700 dark:text-zinc-300 focus:outline-none focus:text-zinc-950 dark:focus:text-white truncate"
                  />
                </div>

                <div className="flex items-center gap-0.5 sm:gap-1 shrink-0 select-none">
                  <Select
                    ariaLabel={field.label || t("form.fieldsLabel")}
                    value={field.field_type}
                    onChange={(val) => handleTypeChange(field.id, val as FieldType)}
                    size="xs"
                    align="right"
                    menuMinWidth={136}
                    className="max-w-[96px] sm:max-w-[112px] sm:ml-1"
                    options={[
                      { value: "text", label: t("form.typeText") },
                      { value: "concealed", label: t("form.typePassword") },
                      { value: "pin", label: t("fieldType.pin") },
                      { value: "url", label: t("form.typeUrl") },
                      { value: "totp", label: t("form.typeTotp") },
                      { value: "date", label: t("fieldType.date") },
                    ]}
                  />

                  {field.field_type === "concealed" && (
                    <Tooltip content={t("form.genForField")} placement="top">
                      <button
                        type="button"
                        onClick={() => onOpenGeneratorForField(field.id)}
                        aria-label={t("form.genForField")}
                        className="touch-target-compact w-7 h-7 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1 rounded-md text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-zinc-800 hover:shadow-xs transition-colors cursor-pointer"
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
                        className="touch-target-compact w-7 h-7 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1 rounded-md text-zinc-700 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-white dark:hover:bg-zinc-800 hover:shadow-xs transition-colors cursor-pointer"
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
                      className="touch-target-compact w-7 h-7 sm:w-auto sm:h-auto flex items-center justify-center sm:p-1 rounded-md text-zinc-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer"
                    >
                      <Trash2 size={14} />
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Value Input */}
              <Input
                type={
                  field.field_type === "concealed" ||
                  field.field_type === "pin" ||
                  field.field_type === "totp"
                    ? "password"
                    : field.field_type === "date"
                      ? "date"
                      : "text"
                }
                inputMode={field.field_type === "pin" ? "numeric" : undefined}
                isPassword={
                  field.field_type === "concealed" ||
                  field.field_type === "pin" ||
                  field.field_type === "totp"
                }
                value={field.value}
                onChange={(e) => handleFieldChange(field.id, e.target.value)}
                autoComplete="off"
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder={
                  field.field_type === "totp"
                    ? t("form.totpPlaceholder")
                    : t("form.valuePlaceholder", { label: field.label.toLowerCase() })
                }
              />
                </>
              )}
            </div>
            );
          })}
        </div>

        {/* Inline Bottom Quick-Add Bar (always reachable right after the last field) */}
        <Tooltip
          content={t("form.maxFieldsTitle")}
          placement="top"
          disabled={fields.length < MAX_FIELDS_PER_ENTRY}
        >
          <div className="grid grid-cols-2 gap-2 pt-0.5">
            <button
              type="button"
              onClick={handleAddField}
              disabled={fields.length >= MAX_FIELDS_PER_ENTRY}
              className={`group spotlight-card relative h-9 px-3 rounded-xl border border-transparent flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                fields.length >= MAX_FIELDS_PER_ENTRY
                  ? "text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
                  : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100/70 dark:hover:bg-zinc-900 cursor-pointer"
              }`}
            >
              <SpotlightBorder
                radius={12}
                glowSize={115}
                strokeWidth={1.25}
                dashArray="6 4"
                baseStrokeClassName={
                  fields.length >= MAX_FIELDS_PER_ENTRY
                    ? "text-zinc-200 dark:text-zinc-800"
                    : "text-zinc-300 dark:text-zinc-700/90 group-hover:text-zinc-400 dark:group-hover:text-zinc-600"
                }
              />
              <Plus size={13} className="shrink-0" />
              <span className="truncate">{t("form.tplCustomField")}</span>
            </button>
            <button
              type="button"
              onClick={handleAddDivider}
              disabled={fields.length >= MAX_FIELDS_PER_ENTRY}
              className={`group spotlight-card relative h-9 px-3 rounded-xl border border-transparent flex items-center justify-center gap-1.5 text-xs font-medium transition-colors ${
                fields.length >= MAX_FIELDS_PER_ENTRY
                  ? "text-zinc-400 dark:text-zinc-600 cursor-not-allowed"
                  : "text-zinc-600 dark:text-zinc-300 hover:text-zinc-950 dark:hover:text-white hover:bg-zinc-100/70 dark:hover:bg-zinc-900 cursor-pointer"
              }`}
            >
              <SpotlightBorder
                radius={12}
                glowSize={115}
                strokeWidth={1.25}
                dashArray="6 4"
                baseStrokeClassName={
                  fields.length >= MAX_FIELDS_PER_ENTRY
                    ? "text-zinc-200 dark:text-zinc-800"
                    : "text-zinc-300 dark:text-zinc-700/90 group-hover:text-zinc-400 dark:group-hover:text-zinc-600"
                }
              />
              <SeparatorHorizontal size={13} className="shrink-0" />
              <span className="truncate">{t("form.addDivider")}</span>
            </button>
          </div>
        </Tooltip>
      </div>

      {/* Linked Android Apps (Android only; hidden on Desktop while preserving array) */}
      {showAndroidAppLinker && (template === "login" || androidPackages.length > 0) && (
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
                  aria-label={t("form.androidAppsPlaceholder")}
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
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
                <p role="alert" className="text-[11px] text-rose-600 dark:text-rose-400">{packageError}</p>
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
        <label htmlFor={notesId} className="text-xs font-medium text-zinc-600 dark:text-zinc-400">
          {t("form.notesLabel")}
        </label>
        <textarea
          id={notesId}
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t("form.notesPlaceholder")}
          className="w-full bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-800 rounded-xl p-3 text-sm text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none focus:border-zinc-800 dark:focus:border-zinc-400 font-sans"
        />
      </div>

      <FormErrorSlot error={error} />

      {/* Form Action Buttons (omitted when hosted in Modal sticky footer) */}
      {!hideFooterActions && (
        <div className="flex justify-end gap-2.5 pt-3 border-t border-zinc-200 dark:border-zinc-800">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onCancel}
            disabled={isSaving}
          >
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
      )}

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
