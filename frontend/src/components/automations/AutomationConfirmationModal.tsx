"use client";

import React, { useState } from "react";
import { ShieldCheck, X, Calendar, Phone, Globe, RotateCcw } from "lucide-react";

interface AutomationConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  automationName: string;
  recipientName: string;
  recipientPhone: string;
  frequencyLabel: string;
  scheduleSummary: string;
  timezone: string;
  language: string;
  voiceIdentifier: string;
  retrySummary: string;
  scriptPreview?: string;
  isSubmitting: boolean;
  onConfirmActivate: (approvalNotes: string) => void;
  onSaveDraft?: () => void;
}

export default function AutomationConfirmationModal({
  isOpen,
  onClose,
  title,
  automationName,
  recipientName,
  recipientPhone,
  frequencyLabel,
  scheduleSummary,
  timezone,
  language,
  voiceIdentifier,
  retrySummary,
  scriptPreview,
  isSubmitting,
  onConfirmActivate,
  onSaveDraft,
}: AutomationConfirmationModalProps) {
  const [confirmedConsent, setConfirmedConsent] = useState(false);
  const [approvalNotes, setApprovalNotes] = useState("");

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-5 shadow-2xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-brand-100 dark:bg-brand-950 text-brand-600 dark:text-brand-300 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                {title}
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Explicit review and consent confirmation required before background execution
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2.5 text-xs">
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Automation Rule:</span>
            <span className="font-bold text-slate-900 dark:text-white text-right">{automationName}</span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500 flex items-center gap-1">
              <Phone className="w-3 h-3" /> Recipient:
            </span>
            <span className="font-bold text-slate-900 dark:text-white text-right">
              {recipientName} ({recipientPhone})
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500 flex items-center gap-1">
              <Calendar className="w-3 h-3" /> Cadence:
            </span>
            <span className="font-bold text-brand-600 dark:text-brand-400 text-right">
              {frequencyLabel} • {scheduleSummary}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500 flex items-center gap-1">
              <Globe className="w-3 h-3" /> Timezone:
            </span>
            <span className="font-mono font-bold text-slate-800 dark:text-slate-200 text-right">
              {timezone}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500">Language & Voice:</span>
            <span className="font-semibold uppercase text-slate-800 dark:text-slate-200 text-right">
              {language} • {voiceIdentifier}
            </span>
          </div>
          <div className="flex justify-between gap-3">
            <span className="text-slate-500 flex items-center gap-1">
              <RotateCcw className="w-3 h-3" /> Retry Policy:
            </span>
            <span className="font-semibold text-slate-800 dark:text-slate-200 text-right">
              {retrySummary}
            </span>
          </div>
          {scriptPreview && (
            <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
              <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                Message Script:
              </span>
              <p className="text-slate-600 dark:text-slate-300 italic leading-relaxed">
                &ldquo;{scriptPreview}&rdquo;
              </p>
            </div>
          )}
        </div>

        <div>
          <label className="text-[11px] font-bold text-slate-500 dark:text-slate-400 block mb-1">
            Approval Notes (Optional)
          </label>
          <input
            type="text"
            value={approvalNotes}
            onChange={(e) => setApprovalNotes(e.target.value)}
            placeholder="e.g., Confirmed recipient opt-in and local calling hours"
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <label className="flex items-start gap-2.5 p-3 rounded-2xl bg-emerald-50/60 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 cursor-pointer">
          <input
            type="checkbox"
            checked={confirmedConsent}
            onChange={(e) => setConfirmedConsent(e.target.checked)}
            className="mt-0.5 w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
          />
          <span className="text-xs font-medium text-slate-700 dark:text-slate-200 leading-relaxed">
            I confirm the recipient has valid outbound AI call consent, the timezone &amp; cadence are accurate,
            and I authorize automated background execution.
          </span>
        </label>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Back
          </button>

          {onSaveDraft && (
            <button
              type="button"
              onClick={onSaveDraft}
              disabled={isSubmitting}
              className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
            >
              Save Pending Approval
            </button>
          )}

          <button
            type="button"
            disabled={isSubmitting || !confirmedConsent}
            onClick={() => onConfirmActivate(approvalNotes)}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all disabled:opacity-50"
          >
            {isSubmitting ? "Activating..." : "Confirm & Activate"}
          </button>
        </div>
      </div>
    </div>
  );
}
