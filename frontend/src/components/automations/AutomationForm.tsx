"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Languages,
  Mic,
  Plus,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { formatDateInputInTz, zonedDateTimeToUtcIso } from "@/lib/timezone";
import type { Automation, AutomationCreatePayload, AutomationFrequency } from "@/types/automation";
import ContactFormModal from "@/components/ContactFormModal";
import AutomationRecipientSelector, { type RecipientContact } from "./AutomationRecipientSelector";
import AutomationScheduleForm from "./AutomationScheduleForm";
import AutomationRetrySettings from "./AutomationRetrySettings";
import AutomationConfirmationModal from "./AutomationConfirmationModal";

interface AutomationFormProps {
  onSuccess: (created: Automation) => void;
}

export default function AutomationForm({ onSuccess }: AutomationFormProps) {
  const { user } = useAuth();

  // Remote DB records
  const [contacts, setContacts] = useState<RecipientContact[]>([]);
  const [messages, setMessages] = useState<any[]>([]);
  const [audioAssets, setAudioAssets] = useState<any[]>([]);
  const [voices, setVoices] = useState<any[]>([]);
  const [consentRecords, setConsentRecords] = useState<any[]>([]);

  // Form fields
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [selectedContactId, setSelectedContactId] = useState<number | "">("");
  const [selectedMessageId, setSelectedMessageId] = useState<number | "">("");
  const [audioMode, setAudioMode] = useState<"ai_voice" | "my_recording">("ai_voice");
  const [selectedAudioId, setSelectedAudioId] = useState<number | "">("");
  const [language, setLanguage] = useState<"en" | "hi" | "kn">("en");
  const [voiceIdentifier, setVoiceIdentifier] = useState("alloy");

  // Schedule & Retry
  const [frequency, setFrequency] = useState<AutomationFrequency>("DAILY");
  const [timezone, setTimezone] = useState("Asia/Kolkata");
  const [startDate, setStartDate] = useState("");
  const [runTime, setRunTime] = useState("09:30");
  const [endDate, setEndDate] = useState("");
  const [daysOfWeek, setDaysOfWeek] = useState<number[]>([0, 2, 4]);
  const [dayOfMonth, setDayOfMonth] = useState<number>(1);
  const [maxOccurrences, setMaxOccurrences] = useState("");
  const [maxRetries, setMaxRetries] = useState(3);
  const [retryDelaySeconds, setRetryDelaySeconds] = useState(60);
  const [retryBackoffMultiplier, setRetryBackoffMultiplier] = useState(2);

  // UI state
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isUpdatingConsent, setIsUpdatingConsent] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isConfirmModalOpen, setIsConfirmModalOpen] = useState(false);
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const loadFormDependencies = useCallback(async () => {
    setIsLoadingData(true);
    try {
      const [cList, mList, aList, vList, consentList] = await Promise.all([
        api.listContacts("", 0, 100),
        api.listMessages().catch(() => []),
        api.listAudioAssets().catch(() => []),
        api.listVoices().catch(() => []),
        api.listConsentRecords().catch(() => []),
      ]);
      setContacts(cList || []);
      setMessages(mList || []);
      setAudioAssets(aList || []);
      setVoices(vList || []);
      setConsentRecords(consentList || []);

      if (cList?.length > 0) {
        setSelectedContactId((prev) => (prev && cList.some((c: any) => c.id === prev) ? prev : cList[0].id));
      }
      if (mList?.length > 0) {
        setSelectedMessageId((prev) => (prev && mList.some((m: any) => m.id === prev) ? prev : mList[0].id));
      }
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to load contacts and templates." });
    } finally {
      setIsLoadingData(false);
    }
  }, []);

  useEffect(() => {
    const userTz = user?.timezone || "Asia/Kolkata";
    setTimezone(userTz);
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
    setStartDate(formatDateInputInTz(tomorrow, userTz));
    if (user?.preferred_language === "hi" || user?.preferred_language === "kn" || user?.preferred_language === "en") {
      setLanguage(user.preferred_language);
    }
    if (user?.preferred_voice) {
      setVoiceIdentifier(user.preferred_voice);
    }
    loadFormDependencies();
  }, [user, loadFormDependencies]);

  const activeContact = useMemo(
    () => contacts.find((c) => c.id === Number(selectedContactId)),
    [contacts, selectedContactId]
  );

  const activeMessage = useMemo(
    () => messages.find((m) => m.id === Number(selectedMessageId)),
    [messages, selectedMessageId]
  );

  const activeConsentStatus: "GRANTED" | "REVOKED" = useMemo(() => {
    if (!activeContact) return "GRANTED";
    const latest = consentRecords.find(
      (r) => r.contact_id === activeContact.id || r.phone_number === activeContact.phone
    );
    return (latest?.status || "GRANTED").toUpperCase() === "REVOKED" ? "REVOKED" : "GRANTED";
  }, [consentRecords, activeContact]);

  const handleToggleConsent = async () => {
    if (!activeContact) return;
    const nextStatus = activeConsentStatus === "REVOKED" ? "GRANTED" : "REVOKED";
    setIsUpdatingConsent(true);
    setStatusMessage(null);
    try {
      const updated = await api.updateConsent({
        contact_id: activeContact.id,
        phone_number: activeContact.phone,
        status: nextStatus,
        proof_notes: `User updated consent to ${nextStatus} in Automation Builder`,
      });
      setConsentRecords((prev) => [updated, ...prev]);
      setStatusMessage({
        type: "success",
        text: `Consent for ${activeContact.name} set to ${nextStatus}.`,
      });
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to update consent." });
    } finally {
      setIsUpdatingConsent(false);
    }
  };

  const handleOpenConfirmation = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!name.trim()) {
      setStatusMessage({ type: "error", text: "Please enter a name for this Smart Automation." });
      return;
    }
    if (!activeContact) {
      setStatusMessage({ type: "error", text: "Please select a recipient contact." });
      return;
    }
    if (activeConsentStatus === "REVOKED") {
      setStatusMessage({
        type: "error",
        text: "Outbound call consent is revoked for this contact. Grant consent before creating an automation.",
      });
      return;
    }
    if (audioMode === "my_recording" && !selectedAudioId) {
      setStatusMessage({
        type: "error",
        text: "Please select a Voice Studio recording or switch to AI Voice.",
      });
      return;
    }
    if (!startDate || !runTime) {
      setStatusMessage({ type: "error", text: "Start date and call time are required." });
      return;
    }

    const startUtcIso = zonedDateTimeToUtcIso(startDate, runTime, timezone);
    if (frequency === "ONCE" && new Date(startUtcIso).getTime() <= Date.now()) {
      setStatusMessage({
        type: "error",
        text: "One-time automation start date & time must be in the future.",
      });
      return;
    }
    if (endDate) {
      const endUtcIso = zonedDateTimeToUtcIso(endDate, "23:59", timezone);
      if (new Date(endUtcIso).getTime() <= new Date(startUtcIso).getTime()) {
        setStatusMessage({ type: "error", text: "End date must be after start date." });
        return;
      }
    }

    setIsConfirmModalOpen(true);
  };

  const submitAutomation = async (confirmExecution: boolean, approvalNotes?: string) => {
    if (!activeContact) return;
    setIsSubmitting(true);
    setStatusMessage(null);
    try {
      const [hh, mm] = runTime.split(":").map(Number);
      const startAtIso = zonedDateTimeToUtcIso(startDate, runTime, timezone);
      const endAtIso = endDate && frequency !== "ONCE" ? zonedDateTimeToUtcIso(endDate, "23:59", timezone) : null;

      const payload: AutomationCreatePayload = {
        name: name.trim(),
        description: description.trim() || null,
        contact_id: activeContact.id,
        message_id: selectedMessageId ? Number(selectedMessageId) : null,
        audio_asset_id: audioMode === "my_recording" && selectedAudioId ? Number(selectedAudioId) : null,
        frequency,
        timezone,
        language,
        voice_identifier: voiceIdentifier,
        start_at: startAtIso,
        end_at: endAtIso,
        run_time_hour: Number.isFinite(hh) ? hh : 9,
        run_time_minute: Number.isFinite(mm) ? mm : 0,
        days_of_week: frequency === "WEEKLY" ? daysOfWeek : null,
        day_of_month: frequency === "MONTHLY" ? dayOfMonth : null,
        max_occurrences: frequency !== "ONCE" && maxOccurrences ? Number(maxOccurrences) : null,
        max_retries: maxRetries,
        retry_delay_seconds: retryDelaySeconds,
        retry_backoff_multiplier: retryBackoffMultiplier,
        confirm_execution: confirmExecution,
        approval_notes: approvalNotes?.trim() || null,
      };

      const created = await api.createAutomation(payload);
      setIsConfirmModalOpen(false);
      onSuccess(created);
    } catch (err: any) {
      setIsConfirmModalOpen(false);
      setStatusMessage({ type: "error", text: err?.message || "Failed to create automation." });
    } finally {
      setIsSubmitting(false);
    }
  };

  const weekdayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const scheduleSummaryText =
    frequency === "ONCE"
      ? `${startDate} at ${runTime}`
      : frequency === "DAILY"
      ? `Every day at ${runTime} starting ${startDate}`
      : frequency === "WEEKLY"
      ? `Weekly (${daysOfWeek.map((d) => weekdayNames[d]).join(", ")}) at ${runTime}`
      : `Monthly (Day ${dayOfMonth}) at ${runTime}`;

  if (isLoadingData) {
    return (
      <div className="glass-card p-12 text-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-500 font-medium">Loading contacts, scripts, and voices...</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {statusMessage && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between gap-3 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
          <button type="button" onClick={() => setStatusMessage(null)} className="p-1">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <form
        onSubmit={handleOpenConfirmation}
        className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-5 sm:p-7 space-y-6 shadow-sm"
      >
        {/* Basic Metadata */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
              Automation Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Daily Evening Medicine Reminder"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
              Description (Optional)
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Brief note about purpose of automated calls"
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>

        {/* Recipient Selector */}
        <AutomationRecipientSelector
          contacts={contacts}
          selectedContactId={selectedContactId}
          onSelectContact={(cid) => {
            setSelectedContactId(cid);
            const c = contacts.find((item) => item.id === cid);
            const pref = (c?.preferred_language || "").toLowerCase();
            if (pref === "en" || pref === "hi" || pref === "kn") {
              setLanguage(pref);
            }
          }}
          consentStatus={activeConsentStatus}
          isUpdatingConsent={isUpdatingConsent}
          onToggleConsent={handleToggleConsent}
          onOpenAddContact={() => setIsAddContactOpen(true)}
        />

        {/* Message Template */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-purple-500" />
              <span>Call Message Script</span>
            </label>
            <Link
              href="/composer"
              className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              <span>Create in AI Composer</span>
            </Link>
          </div>

          <select
            aria-label="Select call message template"
            value={selectedMessageId}
            onChange={(e) => setSelectedMessageId(e.target.value ? Number(e.target.value) : "")}
            className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          >
            <option value="">Use built-in localized greeting ({language.toUpperCase()})</option>
            {messages.map((m) => (
              <option key={m.id} value={m.id}>
                {m.title} ({(m.language || "en").toUpperCase()})
              </option>
            ))}
          </select>

          {activeMessage && (
            <p className="p-3 rounded-xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/70 dark:border-purple-900/50 text-xs text-slate-700 dark:text-slate-200 italic">
              &ldquo;{activeMessage.content}&rdquo;
            </p>
          )}
        </div>

        {/* Language & Audio/Voice Choice */}
        <div className="space-y-3">
          <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
            <Volume2 className="w-3.5 h-3.5 text-indigo-500" />
            <span>Language &amp; Voice Output *</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-semibold text-slate-500 flex items-center gap-1 mb-1">
                <Languages className="w-3 h-3" />
                <span>Language (EN / HI / KN)</span>
              </label>
              <select
                aria-label="Select automation language"
                value={language}
                onChange={(e) => setLanguage(e.target.value as "en" | "hi" | "kn")}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
              >
                <option value="en">English (en-IN)</option>
                <option value="hi">हिंदी — Hindi (hi-IN)</option>
                <option value="kn">ಕನ್ನಡ — Kannada (kn-IN)</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                Audio Source
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setAudioMode("ai_voice")}
                  className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    audioMode === "ai_voice"
                      ? "border-brand-500 bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300"
                      : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>AI Voice</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAudioMode("my_recording")}
                  className={`py-2 px-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                    audioMode === "my_recording"
                      ? "border-brand-500 bg-brand-50 dark:bg-brand-950/40 text-brand-700 dark:text-brand-300"
                      : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
                  }`}
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Recording</span>
                </button>
              </div>
            </div>
          </div>

          {audioMode === "ai_voice" ? (
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                AI Voice Profile
              </label>
              <select
                aria-label="Select AI voice"
                value={voiceIdentifier}
                onChange={(e) => setVoiceIdentifier(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-900 dark:text-white"
              >
                {(voices.length > 0
                  ? voices
                  : [
                      { id: "alloy", name: "Alloy (Neutral & Balanced)" },
                      { id: "echo", name: "Echo (Warm & Authoritative)" },
                      { id: "shimmer", name: "Shimmer (Bright & Friendly)" },
                      { id: "kannada_female", name: "Kavya (Kannada Native)" },
                      { id: "hindi_male", name: "Aarav (Hindi Native)" },
                    ]
                ).map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                Voice Studio Audio Asset
              </label>
              {audioAssets.length === 0 ? (
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs flex items-center justify-between">
                  <span className="text-slate-500">No recordings in Voice Studio.</span>
                  <Link href="/voices" className="text-brand-600 font-bold hover:underline">
                    Record Audio
                  </Link>
                </div>
              ) : (
                <select
                  aria-label="Select voice studio recording"
                  value={selectedAudioId}
                  onChange={(e) => setSelectedAudioId(e.target.value ? Number(e.target.value) : "")}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white"
                >
                  <option value="">Select a recording...</option>
                  {audioAssets.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({Number(a.duration_seconds || 0).toFixed(1)}s)
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}
        </div>

        {/* Schedule Config */}
        <AutomationScheduleForm
          frequency={frequency}
          onChangeFrequency={setFrequency}
          timezone={timezone}
          onChangeTimezone={setTimezone}
          startDate={startDate}
          onChangeStartDate={setStartDate}
          runTime={runTime}
          onChangeRunTime={setRunTime}
          endDate={endDate}
          onChangeEndDate={setEndDate}
          daysOfWeek={daysOfWeek}
          onChangeDaysOfWeek={setDaysOfWeek}
          dayOfMonth={dayOfMonth}
          onChangeDayOfMonth={setDayOfMonth}
          maxOccurrences={maxOccurrences}
          onChangeMaxOccurrences={setMaxOccurrences}
        />

        {/* Retry Policy */}
        <AutomationRetrySettings
          maxRetries={maxRetries}
          onChangeMaxRetries={setMaxRetries}
          retryDelaySeconds={retryDelaySeconds}
          onChangeRetryDelaySeconds={setRetryDelaySeconds}
          retryBackoffMultiplier={retryBackoffMultiplier}
          onChangeRetryBackoffMultiplier={setRetryBackoffMultiplier}
        />

        <div className="pt-2 flex flex-wrap items-center justify-end gap-3">
          <Link
            href="/automations"
            className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isSubmitting || contacts.length === 0}
            className="px-6 py-3 rounded-2xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all disabled:opacity-50"
          >
            Review &amp; Confirm Automation
          </button>
        </div>
      </form>

      <AutomationConfirmationModal
        isOpen={isConfirmModalOpen}
        onClose={() => setIsConfirmModalOpen(false)}
        title="Confirm Smart Automation"
        automationName={name || "Untitled Automation"}
        recipientName={activeContact?.name || "Unknown"}
        recipientPhone={activeContact?.phone || "—"}
        frequencyLabel={frequency}
        scheduleSummary={scheduleSummaryText}
        timezone={timezone}
        language={language}
        voiceIdentifier={
          audioMode === "my_recording" ? `Recording #${selectedAudioId || "—"}` : voiceIdentifier
        }
        retrySummary={`${maxRetries} max retries • ${retryDelaySeconds}s delay × ${retryBackoffMultiplier}`}
        scriptPreview={activeMessage?.content}
        isSubmitting={isSubmitting}
        onConfirmActivate={(notes) => submitAutomation(true, notes)}
        onSaveDraft={() => submitAutomation(false)}
      />

      {isAddContactOpen && (
        <ContactFormModal
          isOpen={isAddContactOpen}
          onClose={() => setIsAddContactOpen(false)}
          onSaveSuccess={(newContact) => {
            setIsAddContactOpen(false);
            loadFormDependencies();
            if (newContact?.id) {
              setSelectedContactId(newContact.id);
            }
          }}
        />
      )}
    </div>
  );
}
