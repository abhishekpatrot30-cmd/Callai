"use client";

import React, { useEffect, useState } from "react";
import { X, Save, Sparkles, Eye, EyeOff, Loader2, AlertCircle, Building2 } from "lucide-react";
import type { AvailabilityMode, CallRuleConfig, CallRuleRecord } from "@/types/call-manager";
import type { AssistantLanguageOption } from "@/lib/languages";
import RuleConditionEditor from "./RuleConditionEditor";
import RuleActionEditor from "./RuleActionEditor";
import AIResponsePreview from "./AIResponsePreview";

interface CallRuleEditorProps {
  record: CallRuleRecord | null;
  mode: "apply" | "edit";
  ownerStatus: AvailabilityMode;
  language: AssistantLanguageOption;
  onClose: () => void;
  onSave: (record: CallRuleRecord, updatedConfig: CallRuleConfig) => Promise<void>;
}

export default function CallRuleEditor({
  record,
  mode,
  ownerStatus,
  language,
  onClose,
  onSave,
}: CallRuleEditorProps) {
  const [draft, setDraft] = useState<CallRuleConfig | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (record) {
      setDraft({ ...record.config });
      setValidationError(null);
      setShowPreview(false);
    } else {
      setDraft(null);
    }
  }, [record]);

  if (!record || !draft) return null;

  const isBusinessRule =
    draft.section === "business" || (draft.aiGreeting || "").includes("{{businessName}}");

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft.ruleName.trim()) {
      setValidationError("Rule name cannot be empty.");
      return;
    }
    if (!draft.triggerCondition.trim()) {
      setValidationError("Please specify when this rule activates.");
      return;
    }
    if (!draft.aiGreeting.trim() || !draft.aiInstructions.trim()) {
      setValidationError("Please provide both an AI greeting and AI handling instructions.");
      return;
    }
    if (isBusinessRule && !(draft.businessName || "").trim()) {
      setValidationError("Please enter your business name for this business assistant rule.");
      return;
    }

    setValidationError(null);
    setSaving(true);
    try {
      const cleaned: CallRuleConfig = {
        ...draft,
        ruleName: draft.ruleName.trim(),
        triggerCondition: draft.triggerCondition.trim(),
        whenActivates: draft.triggerCondition.trim(),
        aiGreeting: draft.aiGreeting.trim(),
        aiInstructions: draft.aiInstructions.trim(),
        businessName: draft.businessName?.trim() || undefined,
      };
      await onSave(record, cleaned);
      onClose();
    } catch (err: any) {
      setValidationError(
        err?.response?.data?.detail ||
          err?.message ||
          "Could not save rule to the backend. Please verify your connection."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/70 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="call-rule-editor-title"
    >
      <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] shadow-2xl">
        {/* Sticky modal header */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 px-6 py-4 bg-white/95 dark:bg-[#191D19]/95 backdrop-blur-md border-b border-[#DCE4D5] dark:border-[#262C26]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
                {mode === "apply" ? "Apply & Activate Rule" : "Edit Call Rule Configuration"}
                {record.isPersisted ? " • Existing Rule" : " • Preset Template"}
              </p>
              <h2
                id="call-rule-editor-title"
                className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate"
              >
                {draft.ruleName || record.preset.ruleName}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowPreview((prev) => !prev)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                showPreview
                  ? "bg-[#B7F34A] text-[#090B0A] border-[#B7F34A]"
                  : "bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60"
              }`}
            >
              {showPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">Preview AI Response</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close rule editor"
              className="p-2 rounded-xl text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#111411] transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          {validationError && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs font-semibold text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{validationError}</span>
            </div>
          )}

          {/* Basic identity & Business name */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className={isBusinessRule ? "" : "sm:col-span-2"}>
              <label className="block text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] mb-1.5">
                Rule Name
              </label>
              <input
                type="text"
                value={draft.ruleName}
                onChange={(e) => setDraft({ ...draft, ruleName: e.target.value })}
                placeholder="e.g. I'm busy, take a message."
                className="w-full px-3.5 py-2.5 rounded-xl text-sm font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>

            {isBusinessRule && (
              <div>
                <label className="flex items-center gap-1.5 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] mb-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                  <span>Business / Studio Name</span>
                </label>
                <input
                  type="text"
                  value={draft.businessName || ""}
                  onChange={(e) => setDraft({ ...draft, businessName: e.target.value })}
                  placeholder="e.g. Apex Dental Care"
                  className="w-full px-3.5 py-2.5 rounded-xl text-sm font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
                />
              </div>
            )}
          </div>

          {/* Conditions */}
          <RuleConditionEditor
            triggerCondition={draft.triggerCondition}
            callerCategory={draft.callerCategory}
            activeHoursStart={draft.activeHoursStart}
            activeHoursEnd={draft.activeHoursEnd}
            days={draft.days}
            onChange={(patch) => setDraft({ ...draft, ...patch })}
          />

          {/* AI Greeting & Instructions */}
          <div className="space-y-4 p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              AI Greeting & Spoken Instructions
            </h4>

            <div>
              <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                AI Opening Greeting
              </label>
              <textarea
                rows={2}
                value={draft.aiGreeting}
                onChange={(e) => setDraft({ ...draft, aiGreeting: e.target.value })}
                placeholder="What should CallMate AI say first when answering?"
                className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
                AI Behavior Instructions
              </label>
              <textarea
                rows={3}
                value={draft.aiInstructions}
                onChange={(e) => setDraft({ ...draft, aiInstructions: e.target.value })}
                placeholder="Describe step by step how CallMate AI should handle callers under this rule..."
                className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>

          {/* Actions, Notifications & Priority */}
          <RuleActionEditor
            actions={draft.actions}
            notifyInApp={draft.notifyInApp}
            notifyEmail={draft.notifyEmail}
            notifyUrgent={draft.notifyUrgent}
            priority={draft.priority}
            onChange={(patch) => setDraft({ ...draft, ...patch })}
          />

          {/* Interactive AI Response Preview inside modal */}
          {showPreview && (
            <AIResponsePreview
              selectedRule={draft}
              ownerStatus={ownerStatus}
              language={language}
            />
          )}

          {/* Footer Controls */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#DCE4D5] dark:border-[#262C26]">
            <button
              type="button"
              onClick={() => setShowPreview((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#EEF2EA] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60 transition-colors cursor-pointer"
            >
              {showPreview ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>{showPreview ? "Hide AI Preview" : "Preview AI Response"}</span>
            </button>

            <div className="flex items-center gap-2.5 ml-auto">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="px-4 py-2 rounded-xl text-xs font-bold text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#111411] transition-colors cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all cursor-pointer disabled:opacity-60"
              >
                {saving ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Saving Rule...</span>
                  </>
                ) : (
                  <>
                    <Save className="w-3.5 h-3.5" />
                    <span>{mode === "apply" ? "Save & Apply Rule" : "Save Changes"}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
