// ============================================================================
// File: EntryForm.tsx
// Description: Reusable vault entry form supporting creation and modification of
//              dynamic fields, category presets, and generator integration.
//              Designed for both desktop modal embedding and full mobile screen views.
// ============================================================================

import React, { useEffect, useState } from "react";
import { Plus, Trash2, Sparkles, Check, X, ChevronUp, ChevronDown, GripVertical } from "lucide-react";
import { CustomCategory, CustomField, FieldType, VaultEntry } from "../../types";
import { Input } from "../common/Input";
import { Button } from "../common/Button";
import { Tooltip } from "../common/Tooltip";
import { useI18n } from "../../i18n";

export const MAX_FIELDS_PER_ENTRY = 30;

export interface EntryFormProps {
  initialEntry?: VaultEntry | null;
  customCategories?: CustomCategory[];
  onSave: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  onCancel: () => void;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword?: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword?: () => void;
  isMobilePage?: boolean;
}

export const EntryForm: React.FC<EntryFormProps> = ({
  initialEntry,
  customCategories = [],
  onSave,
  onCancel,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isMobilePage = false,
}) => {
  const { t } = useI18n();
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<string>("login");
  const [fields, setFields] = useState<CustomField[]>([]);
  const [notes, setNotes] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);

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
    } else {
      setTitle("");
      setCategory("login");
      setFields(getTemplateFields("login"));
      setNotes("");
    }
    setError(null);
  }, [initialEntry]);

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
    setFields((prev) => {
      const next = [...prev];
      const temp = next[index];
      next[index] = next[targetIndex];
      next[targetIndex] = temp;
      return next;
    });
  };

  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;
    setFields((prev) => {
      const next = [...prev];
      const [draggedItem] = next.splice(draggedIndex, 1);
      next.splice(index, 0, draggedItem);
      return next;
    });
    setDraggedIndex(index);
  };

  const handleDragEnd = () => {
    setDraggedIndex(null);
  };

  const handleRemoveField = (id: string) => {
    setFields((prev) => prev.filter((f) => f.id !== id));
  };

  const handleSubmit = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError(t("form.errTitleRequired"));
      return;
    }

    setIsSaving(true);
    setError(null);

    const now = Math.floor(Date.now() / 1000);
    const entryPayload: VaultEntry = {
      id: initialEntry ? initialEntry.id : crypto.randomUUID(),
      title: title.trim(),
      category,
      is_favorite: initialEntry ? initialEntry.is_favorite : false,
      fields,
      notes: notes.trim() || undefined,
      created_at: initialEntry ? initialEntry.created_at : now,
      updated_at: now,
    };

    const success = await onSave(entryPayload, !initialEntry);
    setIsSaving(false);
    if (success) {
      onCancel();
    } else {
      setError(t("form.errSave"));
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
            onChange={(e) => setTitle(e.target.value)}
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
            <option value="custom">{t("cat.custom")}</option>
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

        <div className="flex flex-col gap-3">
          {fields.map((field, index) => (
            <div
              key={field.id}
              draggable
              onDragStart={(e) => handleDragStart(e, index)}
              onDragOver={(e) => handleDragOver(e, index)}
              onDragEnd={handleDragEnd}
              className={`p-3.5 bg-zinc-100 dark:bg-zinc-950 border rounded-2xl flex flex-col gap-2.5 shadow-2xs w-full max-w-full overflow-hidden transition-all ${
                draggedIndex === index
                  ? "border-zinc-400 dark:border-zinc-600 opacity-60 scale-[0.99]"
                  : "border-zinc-300 dark:border-zinc-800"
              }`}
            >
              {/* Header row with responsive wrapping so controls never overflow */}
              <div className="flex flex-wrap items-center justify-between gap-2 w-full">
                <div className="flex items-center gap-1.5 flex-1 min-w-[140px]">
                  {/* Drag Handle */}
                  <Tooltip content={t("form.dragReorder")} placement="top">
                    <div
                      className="p-1 text-zinc-400 dark:text-zinc-600 hover:text-zinc-700 dark:hover:text-zinc-300 cursor-grab active:cursor-grabbing select-none"
                    >
                      <GripVertical size={14} />
                    </div>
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
                type={field.field_type === "concealed" ? "password" : "text"}
                isPassword={field.field_type === "concealed"}
                value={field.value}
                onChange={(e) => handleFieldChange(field.id, e.target.value)}
                placeholder={t("form.valuePlaceholder", { label: field.label.toLowerCase() })}
              />
            </div>
          ))}
        </div>
      </div>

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

      {error && (
        <div className="text-xs text-rose-400 bg-rose-500/10 p-2.5 rounded-xl border border-rose-500/20">
          {error}
        </div>
      )}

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
        <Button type="submit" variant="primary" size="sm" isLoading={isSaving}>
          <Check size={15} />
          <span>{initialEntry ? t("form.saveChanges") : t("form.createItem")}</span>
        </Button>
      </div>
    </form>
  );
};
