"use client";

import React, { useState } from "react";
import { Save, CheckCircle2, AlertCircle, SlidersHorizontal } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from "@/lib/languages";
import type { UserPreference } from "@/types/assistant";

interface PersonalPreferenceFormProps {
  initialPreference: UserPreference;
  onSaved: (updated: UserPreference) => void;
}

const TIMEZONES = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata — India Standard Time (IST • UTC+05:30)" },
];

export default function PersonalPreferenceForm({
  initialPreference,
  onSaved,
}: PersonalPreferenceFormProps) {
  const { updateUser } = useAuth();
  const [assistantName, setAssistantName] = useState(initialPreference.assistant_name);
  const [language, setLanguage] = useState<SupportedLanguageCode>(initialPreference.preferred_language);
  const [voice, setVoice] = useState(initialPreference.preferred_voice);
  const [style, setStyle] = useState<"polite" | "formal" | "friendly" | "concise">(
    initialPreference.communication_style
  );
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [quietStart, setQuietStart] = useState(initialPreference.quiet_hours_start);
  const [quietEnd, setQuietEnd] = useState(initialPreference.quiet_hours_end);
  const [requireConfirm, setRequireConfirm] = useState(initialPreference.require_call_confirmation);
  const [maxRetries, setMaxRetries] = useState(initialPreference.default_max_retries);
  const [customInstructions, setCustomInstructions] = useState(
    initialPreference.custom_instructions || ""
  );

  const [isSaving, setIsSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMsg(null);
    try {
      const updated = await api.updateAssistantPreferences({
        assistant_name: assistantName.trim() || "CallMate",
        preferred_language: language,
        preferred_voice: voice,
        communication_style: style,
        timezone,
        quiet_hours_start: quietStart,
        quiet_hours_end: quietEnd,
        require_call_confirmation: requireConfirm,
        default_max_retries: maxRetries,
        custom_instructions: customInstructions.trim() || undefined,
      });
      updateUser({
        preferred_language: updated.preferred_language,
        preferred_voice: updated.preferred_voice,
        timezone: updated.timezone,
      });
      onSaved(updated);
      setStatusMsg({ type: "success", text: "Personal AI preferences saved successfully." });
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err.message || "Failed to save preferences." });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-5"
    >
      <div className="flex items-center gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
        <div className="w-10 h-10 rounded-2xl bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-300 flex items-center justify-center">
          <SlidersHorizontal className="w-5 h-5" />
        </div>
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Personal AI Assistant Preferences
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure your assistant identity, 7-language defaults, calling hours, and safety rules.
          </p>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`p-3 rounded-2xl text-xs flex items-center gap-2 border ${
            statusMsg.type === "success"
              ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300"
              : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300"
          }`}
        >
          {statusMsg.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">Assistant Name</span>
          <input
            type="text"
            value={assistantName}
            onChange={(e) => setAssistantName(e.target.value)}
            maxLength={80}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          />
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Default Language
          </span>
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value as SupportedLanguageCode)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            {SUPPORTED_LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.displayLabel}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">Preferred Voice</span>
          <select
            value={voice}
            onChange={(e) => setVoice(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <option value="alloy">Alloy (Balanced)</option>
            <option value="echo">Echo (Authoritative)</option>
            <option value="shimmer">Shimmer (Friendly)</option>
            <option value="kannada_female">Kavya (Kannada Native)</option>
            <option value="hindi_male">Aarav (Hindi Native)</option>
          </select>
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Communication Style
          </span>
          <select
            value={style}
            onChange={(e) =>
              setStyle(e.target.value as "polite" | "formal" | "friendly" | "concise")
            }
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            <option value="polite">Polite</option>
            <option value="formal">Formal</option>
            <option value="friendly">Friendly</option>
            <option value="concise">Concise</option>
          </select>
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">System Timezone</span>
          <select
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Default Max Retries (0–10)
          </span>
          <input
            type="number"
            min={0}
            max={10}
            value={maxRetries}
            onChange={(e) => setMaxRetries(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          />
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Quiet Hours Start (0–23)
          </span>
          <input
            type="number"
            min={0}
            max={23}
            value={quietStart}
            onChange={(e) => setQuietStart(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          />
        </label>

        <label className="space-y-1.5 text-xs">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            Quiet Hours End (0–23)
          </span>
          <input
            type="number"
            min={0}
            max={23}
            value={quietEnd}
            onChange={(e) => setQuietEnd(Number(e.target.value))}
            className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
          />
        </label>
      </div>

      <label className="flex items-center gap-2.5 text-xs font-medium text-slate-700 dark:text-slate-300">
        <input
          type="checkbox"
          checked={requireConfirm}
          onChange={(e) => setRequireConfirm(e.target.checked)}
          className="rounded border-slate-300 text-brand-600 focus:ring-brand-500"
        />
        <span>Always require my explicit confirmation before placing or scheduling AI calls</span>
      </label>

      <label className="block space-y-1.5 text-xs">
        <span className="font-semibold text-slate-700 dark:text-slate-300">
          User-Approved Calling Instructions (Optional)
        </span>
        <textarea
          rows={3}
          maxLength={1000}
          value={customInstructions}
          onChange={(e) => setCustomInstructions(e.target.value)}
          placeholder="e.g. Always greet contacts respectfully and keep medical reminders concise."
          className="w-full px-3.5 py-2.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
        />
      </label>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-2xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 disabled:opacity-50 shadow-glow transition-all"
        >
          <Save className="w-4 h-4" />
          <span>{isSaving ? "Saving..." : "Save AI Preferences"}</span>
        </button>
      </div>
    </form>
  );
}
