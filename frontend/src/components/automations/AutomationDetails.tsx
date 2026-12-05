"use client";

import React, { useState } from "react";
import {
  Pause,
  Play,
  ShieldCheck,
  Trash2,
  Clock,
  Globe,
  Phone,
  Sparkles,
  RotateCcw,
} from "lucide-react";
import type { Automation } from "@/types/automation";
import AutomationStatusBadge from "./AutomationStatusBadge";
import AutomationConfirmationModal from "./AutomationConfirmationModal";

interface AutomationDetailsProps {
  automation: Automation;
  isActionBusy: boolean;
  onApprove: (notes: string) => Promise<void>;
  onPause: () => Promise<void>;
  onResume: () => Promise<void>;
  onCancel: () => Promise<void>;
}

export default function AutomationDetails({
  automation,
  isActionBusy,
  onApprove,
  onPause,
  onResume,
  onCancel,
}: AutomationDetailsProps) {
  const [showApproveModal, setShowApproveModal] = useState(false);

  const formatInTz = (iso?: string | null) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("en-IN", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: automation.timezone || "Asia/Kolkata",
      });
    } catch {
      return iso;
    }
  };

  const canApprove =
    !automation.is_approved &&
    automation.status !== "CANCELLED" &&
    automation.status !== "COMPLETED";
  const canPause = automation.status === "ACTIVE";
  const canResume = automation.is_approved && automation.status === "PAUSED";
  const canCancel = automation.status !== "CANCELLED" && automation.status !== "COMPLETED";

  const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const cadenceDescription =
    automation.frequency === "ONCE"
      ? "One-time execution"
      : automation.frequency === "DAILY"
      ? `Daily at ${String(automation.run_time_hour).padStart(2, "0")}:${String(
          automation.run_time_minute
        ).padStart(2, "0")}`
      : automation.frequency === "WEEKLY"
      ? `Weekly (${(automation.days_of_week || [])
          .map((d) => weekdayNames[d])
          .join(", ")}) at ${String(automation.run_time_hour).padStart(2, "0")}:${String(
          automation.run_time_minute
        ).padStart(2, "0")}`
      : `Monthly (Day ${automation.day_of_month || 1}) at ${String(
          automation.run_time_hour
        ).padStart(2, "0")}:${String(automation.run_time_minute).padStart(2, "0")}`;

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-5 shadow-xs">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-slate-100 dark:border-slate-800">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                {automation.name}
              </h2>
              <AutomationStatusBadge
                status={automation.status}
                isApproved={automation.is_approved}
              />
            </div>
            {automation.description && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {automation.description}
              </p>
            )}
          </div>

          {/* Lifecycle Action Buttons */}
          <div className="flex flex-wrap items-center gap-2">
            {canApprove && (
              <button
                type="button"
                disabled={isActionBusy}
                onClick={() => setShowApproveModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 shadow-xs disabled:opacity-50"
              >
                <ShieldCheck className="w-4 h-4" />
                <span>Review &amp; Approve</span>
              </button>
            )}

            {canPause && (
              <button
                type="button"
                disabled={isActionBusy}
                onClick={onPause}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 disabled:opacity-50"
              >
                <Pause className="w-4 h-4" />
                <span>Pause</span>
              </button>
            )}

            {canResume && (
              <button
                type="button"
                disabled={isActionBusy}
                onClick={onResume}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 disabled:opacity-50"
              >
                <Play className="w-4 h-4" />
                <span>Resume</span>
              </button>
            )}

            {canCancel && (
              <button
                type="button"
                disabled={isActionBusy}
                onClick={onCancel}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800 disabled:opacity-50"
              >
                <Trash2 className="w-4 h-4" />
                <span>Cancel Automation</span>
              </button>
            )}
          </div>
        </div>

        {/* Configuration Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Phone className="w-3 h-3" /> Target Recipient
            </p>
            <p className="text-sm font-extrabold text-slate-900 dark:text-white">
              {automation.contact?.name || `Contact #${automation.contact_id}`}
            </p>
            <p className="font-mono text-slate-600 dark:text-slate-300">
              {automation.contact?.phone || "—"}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <Clock className="w-3 h-3" /> Schedule &amp; Timezone
            </p>
            <p className="font-bold text-slate-900 dark:text-white">{cadenceDescription}</p>
            <p className="text-slate-600 dark:text-slate-300 flex items-center gap-1 font-mono">
              <Globe className="w-3 h-3 text-brand-500" />
              {automation.timezone}
            </p>
            <p className="text-[11px] text-brand-600 dark:text-brand-400 font-semibold">
              Next Run: {formatInTz(automation.next_run_at)}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/80 space-y-1.5">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1">
              <RotateCcw className="w-3 h-3" /> Voice, Language &amp; Retries
            </p>
            <p className="font-bold text-slate-900 dark:text-white uppercase">
              {automation.language} • {automation.voice_identifier}
            </p>
            <p className="text-slate-600 dark:text-slate-300">
              Max retries: <strong>{automation.max_retries}</strong> (delay{" "}
              {automation.retry_delay_seconds}s × {automation.retry_backoff_multiplier})
            </p>
            <p className="text-[11px] text-slate-500">
              Completed runs: <strong>{automation.occurrence_count}</strong>
              {automation.max_occurrences ? ` / ${automation.max_occurrences}` : ""}
            </p>
          </div>
        </div>

        {automation.message && (
          <div className="p-4 rounded-2xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-900/50 space-y-1">
            <p className="text-[11px] font-bold text-purple-800 dark:text-purple-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Message Script: {automation.message.title}</span>
            </p>
            <p className="text-xs text-slate-700 dark:text-slate-200 italic leading-relaxed">
              &ldquo;{automation.message.content}&rdquo;
            </p>
          </div>
        )}
      </div>

      <AutomationConfirmationModal
        isOpen={showApproveModal}
        onClose={() => setShowApproveModal(false)}
        title="Approve Smart Automation"
        automationName={automation.name}
        recipientName={automation.contact?.name || `Contact #${automation.contact_id}`}
        recipientPhone={automation.contact?.phone || "—"}
        frequencyLabel={automation.frequency}
        scheduleSummary={cadenceDescription}
        timezone={automation.timezone}
        language={automation.language}
        voiceIdentifier={automation.voice_identifier}
        retrySummary={`${automation.max_retries} retries • ${automation.retry_delay_seconds}s × ${automation.retry_backoff_multiplier}`}
        scriptPreview={automation.message?.content}
        isSubmitting={isActionBusy}
        onConfirmActivate={async (notes) => {
          await onApprove(notes);
          setShowApproveModal(false);
        }}
      />
    </div>
  );
}
