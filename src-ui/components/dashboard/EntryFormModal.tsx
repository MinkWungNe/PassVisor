// ============================================================================
// File: EntryFormModal.tsx
// Description: Desktop modal dialog wrapper managing Template Picker -> EntryForm
//              creation flow and direct EntryForm editing.
// ============================================================================

import React, { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, Pencil } from "lucide-react";
import { BUILTIN_TEMPLATES, BuiltinTemplate, CustomCategory, getEntryCategories, getEntryTemplate, isBuiltinTemplate, VaultEntry } from "../../types";
import { Modal } from "../common/Modal";
import { Button } from "../common/Button";
import { Tooltip } from "../common/Tooltip";
import { getCategoryIcon } from "../common/categoryIcon";
import { EntryForm } from "./EntryForm";
import { EntryIconPicker } from "./EntryIconPicker";
import { LabelBar } from "./LabelBar";
import { TemplatePickerContent } from "./TemplatePickerContent";
import { useI18n } from "../../i18n";

export interface EntryFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSave: (entry: VaultEntry, isNew: boolean) => Promise<boolean>;
  initialEntry?: VaultEntry | null;
  initialCategory?: string;
  customCategories?: CustomCategory[];
  onCreateLabel?: (name: string) => Promise<CustomCategory>;
  onOpenGeneratorForField: (fieldId: string) => void;
  generatedPassword?: { fieldId: string; value: string } | null;
  onConsumeGeneratedPassword?: () => void;
  isPromotingFromTotp?: boolean;
}

export const EntryFormModal: React.FC<EntryFormModalProps> = ({
  isOpen,
  onClose,
  onSave,
  initialEntry,
  initialCategory,
  customCategories = [],
  onCreateLabel,
  onOpenGeneratorForField,
  generatedPassword,
  onConsumeGeneratedPassword,
  isPromotingFromTotp = false,
}) => {
  const { t } = useI18n();
  const entryFormId = useId();
  const discardDescId = useId();
  const keepEditingRef = useRef<HTMLButtonElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const templateTriggerRef = useRef<HTMLButtonElement | null>(null);
  const templateMenuRef = useRef<HTMLDivElement | null>(null);
  const [pickedTemplate, setPickedTemplate] = useState<BuiltinTemplate | null>(null);
  const [isTemplateMenuOpen, setIsTemplateMenuOpen] = useState(false);
  const [templateMenuPos, setTemplateMenuPos] = useState<{ top: number; left: number } | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftIcon, setDraftIcon] = useState<string | null>(null);
  const [suggestedUrl, setSuggestedUrl] = useState("");
  const [draftLabels, setDraftLabels] = useState<string[]>([]);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isDiscardConfirmOpen, setIsDiscardConfirmOpen] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setPickedTemplate(null);
      setIsTemplateMenuOpen(false);
      setTemplateMenuPos(null);
      setDraftTitle("");
      setDraftIcon(null);
      setSuggestedUrl("");
      setDraftLabels([]);
      setIsDirty(false);
      setIsSaving(false);
      setIsDiscardConfirmOpen(false);
    } else {
      setDraftTitle(initialEntry?.title ?? "");
      setDraftIcon(initialEntry?.icon ?? null);
      setSuggestedUrl(
        initialEntry?.fields.find((f) => f.field_type === "url" && f.value.trim().length > 0)?.value.trim() ?? ""
      );
      if (initialEntry) {
        setDraftLabels(
          getEntryCategories(initialEntry).filter((c) => !isBuiltinTemplate(c))
        );
      } else {
        setDraftLabels(
          initialCategory && !isBuiltinTemplate(initialCategory) ? [initialCategory] : []
        );
      }
    }
  }, [isOpen, initialEntry, initialCategory]);

  useEffect(() => {
    if (!isTemplateMenuOpen) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node;
      if (
        templateTriggerRef.current?.contains(target) ||
        templateMenuRef.current?.contains(target)
      ) {
        return;
      }
      setIsTemplateMenuOpen(false);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setIsTemplateMenuOpen(false);
        templateTriggerRef.current?.focus();
      }
    };
    const handleReposition = () => {
      const rect = templateTriggerRef.current?.getBoundingClientRect();
      if (rect) {
        setTemplateMenuPos({ top: rect.bottom + 6, left: rect.left });
      }
    };
    document.addEventListener("pointerdown", handleOutside);
    document.addEventListener("keydown", handleKey, true);
    window.addEventListener("resize", handleReposition);
    window.addEventListener("scroll", handleReposition, true);
    return () => {
      document.removeEventListener("pointerdown", handleOutside);
      document.removeEventListener("keydown", handleKey, true);
      window.removeEventListener("resize", handleReposition);
      window.removeEventListener("scroll", handleReposition, true);
    };
  }, [isTemplateMenuOpen]);

  const toggleTemplateMenu = () => {
    if (isTemplateMenuOpen) {
      setIsTemplateMenuOpen(false);
      return;
    }
    const rect = templateTriggerRef.current?.getBoundingClientRect();
    if (rect) {
      setTemplateMenuPos({ top: rect.bottom + 6, left: rect.left });
    }
    setIsTemplateMenuOpen(true);
  };

  const handleToggleDraftLabel = (labelName: string) => {
    setDraftLabels((prev) =>
      prev.includes(labelName) ? prev.filter((l) => l !== labelName) : [...prev, labelName]
    );
  };

  const isCreating = !initialEntry && !isPromotingFromTotp;
  const showTemplatePicker = isCreating && pickedTemplate === null;

  const activeTemplate = pickedTemplate
    ? pickedTemplate
    : initialEntry
      ? (() => {
          const tpl = getEntryTemplate(initialEntry);
          return tpl === "custom" || tpl === "totp" ? "login" : tpl;
        })()
      : initialCategory && isBuiltinTemplate(initialCategory) && initialCategory !== "totp"
        ? initialCategory
        : "login";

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

  const modalTitle = showTemplatePicker
    ? t("tpl.pickerTitle")
    : initialEntry && !isPromotingFromTotp
      ? t("form.editTitle")
      : t("form.newTitle");

  const handleRequestClose = () => {
    if (isSaving) return;
    if (!showTemplatePicker && isDirty) {
      setIsDiscardConfirmOpen(true);
      return;
    }
    onClose();
  };

  return (
    <>
      <Modal
        isOpen={isOpen}
        onClose={handleRequestClose}
        title={modalTitle}
        headerContent={
          showTemplatePicker ? undefined : (
            <div className="flex flex-col gap-2.5 flex-1 min-w-0">
              {/* Row 1: Compact 32x32 clickable Icon Picker + primary Title (aligned with Close button) */}
              <div className="flex items-center gap-2.5 min-w-0">
                <EntryIconPicker
                  template={activeTemplate}
                  icon={draftIcon}
                  suggestedUrl={suggestedUrl}
                  onChange={setDraftIcon}
                  sizeClass="w-8 h-8 rounded-lg"
                  fallbackSize={16}
                  disabled={isSaving}
                />
                <div className="flex-1 min-w-0 flex items-center">
                  <div
                    onMouseDown={(e) => {
                      if (e.target === titleInputRef.current) return;
                      const input = titleInputRef.current;
                      if (!input) return;
                      e.preventDefault();
                      input.focus();
                      const end = input.value.length;
                      input.setSelectionRange(end, end);
                    }}
                    className="group inline-flex items-center gap-2 max-w-full min-w-0 py-0.5 border-b border-transparent hover:border-zinc-300 dark:hover:border-zinc-700 focus-within:border-zinc-900 dark:focus-within:border-zinc-100 transition-colors duration-150 cursor-text"
                  >
                    <span className="inline-grid items-center min-w-0 max-w-full">
                      <span
                        aria-hidden="true"
                        className="col-start-1 row-start-1 invisible whitespace-pre text-lg leading-snug font-semibold tracking-tight truncate"
                      >
                        {draftTitle || t("form.titlePlaceholder")}
                      </span>
                      <input
                        ref={titleInputRef}
                        type="text"
                        size={1}
                        form={entryFormId}
                        value={draftTitle}
                        onChange={(e) => setDraftTitle(e.target.value)}
                        placeholder={t("form.titlePlaceholder")}
                        aria-label={t("form.titleLabel")}
                        maxLength={256}
                        autoComplete="off"
                        autoCorrect="off"
                        spellCheck={false}
                        autoFocus
                        required
                        className="col-start-1 row-start-1 w-full min-w-0 bg-transparent text-lg leading-snug font-semibold tracking-tight text-zinc-950 dark:text-white placeholder-zinc-400 dark:placeholder-zinc-500 focus:outline-none"
                      />
                    </span>
                    <Pencil
                      size={15}
                      aria-hidden="true"
                      className="shrink-0 text-zinc-400 dark:text-zinc-500 opacity-45 group-hover:opacity-80 group-focus-within:opacity-0 transition-opacity duration-150 pointer-events-none select-none"
                    />
                  </div>
                </div>
              </div>

              {/* Row 2: Left-aligned metadata strip (Template + Labels) flush with body axis */}
              <div className="flex items-center flex-wrap gap-1.5 min-w-0">
                {isCreating ? (
                  <Tooltip content={t("tpl.changeBtn")} placement="bottom" disabled={isTemplateMenuOpen}>
                    <button
                      ref={templateTriggerRef}
                      type="button"
                      onClick={toggleTemplateMenu}
                      aria-label={`${t("tpl.changeBtn")}: ${templateDisplayLabel(activeTemplate)}`}
                      aria-haspopup="menu"
                      aria-expanded={isTemplateMenuOpen}
                      className={`shrink-0 inline-flex items-center gap-1 h-6 px-2 rounded-lg border text-[11px] font-semibold transition-colors cursor-pointer ${
                        isTemplateMenuOpen
                          ? "bg-zinc-900 text-white border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950 dark:border-zinc-100"
                          : "bg-white dark:bg-zinc-800/90 border-zinc-200 dark:border-zinc-700 hover:border-zinc-300 dark:hover:border-zinc-600 text-zinc-700 dark:text-zinc-200"
                      }`}
                    >
                      <span>{templateDisplayLabel(activeTemplate)}</span>
                      <ChevronDown
                        size={11}
                        aria-hidden="true"
                        className={`shrink-0 transition-transform duration-150 ${
                          isTemplateMenuOpen ? "rotate-180" : "text-zinc-400 dark:text-zinc-500"
                        }`}
                      />
                    </button>
                  </Tooltip>
                ) : (
                  <span className="shrink-0 inline-flex items-center h-6 px-2 rounded-lg bg-zinc-200/70 dark:bg-zinc-800 text-[10px] font-semibold uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                    {templateDisplayLabel(activeTemplate)}
                  </span>
                )}

                {!isPromotingFromTotp && (
                  <>
                    <span
                      aria-hidden="true"
                      className="w-px h-3.5 bg-zinc-200 dark:bg-zinc-700/80 mx-0.5 shrink-0"
                    />
                    <LabelBar
                      variant="compact"
                      selectedLabels={draftLabels}
                      availableLabels={customCategories}
                      onToggleLabel={handleToggleDraftLabel}
                      onCreateLabel={onCreateLabel}
                      isMobile={false}
                    />
                  </>
                )}
              </div>
            </div>
          )
        }
        maxWidth="lg"
        dismissible={!isSaving}
        closeOnBackdrop={showTemplatePicker || !isDirty}
        footer={
          showTemplatePicker ? undefined : (
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleRequestClose}
                disabled={isSaving}
              >
                {t("common.cancel")}
              </Button>
              <Button
                type="submit"
                form={entryFormId}
                variant="primary"
                size="sm"
                isLoading={isSaving}
                icon={<Check size={15} />}
              >
                <span>
                  {initialEntry && !isPromotingFromTotp ? t("form.saveChanges") : t("form.createItem")}
                </span>
              </Button>
            </div>
          )
        }
      >
        {showTemplatePicker ? (
          <TemplatePickerContent
            onSelectTemplate={(template) => setPickedTemplate(template)}
          />
        ) : (
          <EntryForm
            key={pickedTemplate ?? initialEntry?.id ?? "form"}
            formId={entryFormId}
            hideFooterActions
            externalTitle={draftTitle}
            onExternalTitleChange={setDraftTitle}
            externalIcon={draftIcon}
            onExternalIconChange={setDraftIcon}
            onSuggestedUrlChange={setSuggestedUrl}
            externalLabels={isPromotingFromTotp ? undefined : draftLabels}
            onExternalToggleLabel={isPromotingFromTotp ? undefined : handleToggleDraftLabel}
            initialEntry={initialEntry}
            initialTemplate={pickedTemplate}
            initialCategory={pickedTemplate ?? initialCategory}
            onChangeTemplate={isCreating ? toggleTemplateMenu : undefined}
            customCategories={customCategories}
            onCreateLabel={onCreateLabel}
            onSave={onSave}
            onSaved={() => {
              setIsDirty(false);
              onClose();
            }}
            onCancel={handleRequestClose}
            onOpenGeneratorForField={onOpenGeneratorForField}
            generatedPassword={generatedPassword}
            onConsumeGeneratedPassword={onConsumeGeneratedPassword}
            isMobilePage={false}
            isPromotingFromTotp={isPromotingFromTotp}
            onDirtyChange={setIsDirty}
            onSavingChange={setIsSaving}
          />
        )}
      </Modal>

      {isTemplateMenuOpen &&
        templateMenuPos &&
        createPortal(
          <div
            ref={templateMenuRef}
            role="menu"
            aria-label={t("tpl.changeBtn")}
            style={{ top: templateMenuPos.top, left: templateMenuPos.left }}
            className="fixed z-[90] w-max min-w-[172px] rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-700/90 shadow-2xl p-1 flex flex-col gap-0.5 animate-pop-in"
          >
            {BUILTIN_TEMPLATES.map((tpl) => {
              const isCurrent = tpl === activeTemplate;
              return (
                <button
                  key={tpl}
                  type="button"
                  role="menuitemradio"
                  aria-checked={isCurrent}
                  onClick={() => {
                    setIsTemplateMenuOpen(false);
                    if (tpl !== pickedTemplate) {
                      setDraftTitle("");
                      setDraftIcon(null);
                      setSuggestedUrl("");
                      setDraftLabels(
                        initialCategory && !isBuiltinTemplate(initialCategory)
                          ? [initialCategory]
                          : []
                      );
                      setIsDirty(false);
                      setPickedTemplate(tpl);
                    }
                  }}
                  className={`w-full px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-3 text-left text-xs whitespace-nowrap transition-colors cursor-pointer ${
                    isCurrent
                      ? "font-semibold text-zinc-950 dark:text-white bg-zinc-100 dark:bg-zinc-800"
                      : "font-medium text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70"
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <span className="text-zinc-500 dark:text-zinc-400 shrink-0">
                      {getCategoryIcon(tpl, 13)}
                    </span>
                    <span>{templateDisplayLabel(tpl)}</span>
                  </span>
                  {isCurrent && <Check size={12} className="shrink-0 text-zinc-900 dark:text-white" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}

      <Modal
        isOpen={isDiscardConfirmOpen}
        onClose={() => setIsDiscardConfirmOpen(false)}
        title={t("common.discardTitle")}
        maxWidth="sm"
        variant="danger"
        ariaDescribedBy={discardDescId}
        initialFocusRef={keepEditingRef}
        footer={
          <div className="flex justify-end gap-2">
            <Button
              ref={keepEditingRef}
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsDiscardConfirmOpen(false)}
            >
              {t("common.keepEditing")}
            </Button>
            <Button
              type="button"
              variant="danger"
              size="sm"
              onClick={() => {
                setIsDiscardConfirmOpen(false);
                setIsDirty(false);
                onClose();
              }}
            >
              {t("common.discardBtn")}
            </Button>
          </div>
        }
      >
        <p id={discardDescId} className="text-xs text-zinc-600 dark:text-zinc-300 leading-relaxed">
          {t("common.discardBody")}
        </p>
      </Modal>
    </>
  );
};
