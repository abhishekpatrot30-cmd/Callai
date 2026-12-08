"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Clock,
  User,
  CheckCircle2,
  AlertCircle,
  X,
  Plus,
  Search,
  Filter,
  List,
  AlertTriangle,
  Globe,
  FileText,
  PhoneOff,
  RotateCcw,
} from "lucide-react";
import { api } from "@/lib/api";
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from "@/lib/languages";
import { useAuth } from "@/lib/auth-context";
import {
  zonedDateTimeToUtcIso,
  formatDateInputInTz,
  formatTimeInputInTz,
} from "@/lib/timezone";
import EmptyState from "@/components/EmptyState";
import ContactFormModal from "@/components/ContactFormModal";

interface Contact {
  id: number;
  name: string;
  phone: string;
  email?: string;
  preferred_language?: string;
  relationship_type?: string;
}

interface CallSchedule {
  id: number;
  user_id: number;
  contact_id: number;
  scheduled_time: string;
  timezone: string;
  status: string;
  language: string;
  call_purpose?: string | null;
  ai_instructions?: string | null;
  attempts_count: number;
  created_at: string;
  contact?: Contact;
  message?: { id: number; title: string; content: string } | null;
}

function formatDatePartSafe(value: string, timeZone: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Invalid date";
  try {
    return d.toLocaleDateString("en-IN", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone,
    });
  } catch {
    return d.toLocaleDateString("en-IN");
  }
}

function formatTimePartSafe(value: string, timeZone: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  try {
    return d.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    });
  } catch {
    return d.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" });
  }
}

export default function SchedulesPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<"schedule" | "list">("schedule");

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [schedules, setSchedules] = useState<CallSchedule[]>([]);

  // Essential Schedule Form State
  const [selectedContactId, setSelectedContactId] = useState<number | "">("");
  const [contactSearchQuery, setContactSearchQuery] = useState("");
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("10:00");
  const [selectedLanguage, setSelectedLanguage] = useState<SupportedLanguageCode>("en");
  const [callPurpose, setCallPurpose] = useState("");
  const [aiInstructions, setAiInstructions] = useState("");
  const [consentConfirmed, setConsentConfirmed] = useState(false);

  // Reschedule Modal State
  const [rescheduleTarget, setRescheduleTarget] = useState<CallSchedule | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("11:00");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [isRescheduling, setIsRescheduling] = useState(false);

  // UI States
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isAddContactModalOpen, setIsAddContactModalOpen] = useState(false);

  // Filter for Scheduled Calls List
  const [listStatusFilter, setListStatusFilter] = useState("ALL");
  const [listSearchQuery, setListSearchQuery] = useState("");

  const userTimezone = user?.timezone || "Asia/Kolkata";

  const loadAllData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [cList, sList] = await Promise.all([
        api.listContacts(),
        api.listSchedules(),
      ]);
      const contactRows = Array.isArray(cList) ? cList : [];
      const scheduleRows = Array.isArray(sList) ? sList : [];
      setContacts(contactRows);
      setSchedules(scheduleRows);

      const contactIdFromQuery =
        typeof window !== "undefined"
          ? Number(new URLSearchParams(window.location.search).get("contact_id") || 0)
          : 0;

      if (contactRows.length > 0) {
        if (contactIdFromQuery && contactRows.some((c: Contact) => c.id === contactIdFromQuery)) {
          setSelectedContactId(contactIdFromQuery);
        } else {
          setSelectedContactId((prev) =>
            prev && contactRows.some((c: Contact) => c.id === prev) ? prev : contactRows[0].id
          );
        }
      }
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
        return;
      }
      setStatusMessage({
        type: "error",
        text: e?.message || "Failed to load contacts or scheduled calls.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadAllData();
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowStr = formatDateInputInTz(tomorrow, userTimezone);
      setScheduledDate(tomorrowStr);
      setRescheduleDate(tomorrowStr);
      const lang = String(user.preferred_language || "en").toLowerCase();
      if (lang === "en" || lang === "hi" || lang === "kn") {
        setSelectedLanguage(lang);
      }
    }
  }, [user, authLoading, router, loadAllData, userTimezone]);

  const filteredContacts = useMemo(() => {
    if (!contactSearchQuery.trim()) return contacts;
    const q = contactSearchQuery.toLowerCase();
    return contacts.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.email && c.email.toLowerCase().includes(q))
    );
  }, [contacts, contactSearchQuery]);

  const activeSelectedContact = useMemo(() => {
    return contacts.find((c) => c.id === Number(selectedContactId));
  }, [contacts, selectedContactId]);

  const maskPhone = (phone?: string) => {
    if (!phone) return "—";
    const clean = phone.trim();
    if (clean.length < 8) return clean;
    return `${clean.slice(0, 3)}••••${clean.slice(-3)}`;
  };

  const handleScheduleCall = async (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!selectedContactId) {
      setStatusMessage({ type: "error", text: "Please select a recipient contact." });
      return;
    }
    if (!scheduledDate || !scheduledTime) {
      setStatusMessage({ type: "error", text: "Please select a valid date and time." });
      return;
    }

    const utcIsoTime = zonedDateTimeToUtcIso(scheduledDate, scheduledTime, userTimezone);
    const scheduledUtcMs = new Date(utcIsoTime).getTime();
    if (Number.isNaN(scheduledUtcMs) || scheduledUtcMs <= Date.now()) {
      setStatusMessage({
        type: "error",
        text: "Scheduled time must be in the future. Please pick an upcoming date and time.",
      });
      return;
    }

    if (!callPurpose.trim()) {
      setStatusMessage({
        type: "error",
        text: "Please enter the call purpose so CallMate AI knows why it is calling.",
      });
      return;
    }

    if (!consentConfirmed) {
      setStatusMessage({
        type: "error",
        text: "Please confirm call authorization before scheduling.",
      });
      return;
    }

    setIsSubmitting(true);
    try {
      await api.scheduleCall({
        contact_id: Number(selectedContactId),
        scheduled_time: utcIsoTime,
        timezone: userTimezone,
        language: selectedLanguage,
        call_purpose: callPurpose.trim(),
        ai_instructions: aiInstructions.trim() || undefined,
        consent_confirmed: true,
        consent_channel: "schedule_form",
      });

      setStatusMessage({
        type: "success",
        text: `Call scheduled for ${activeSelectedContact?.name || "contact"} at ${scheduledTime} (${userTimezone}).`,
      });
      setCallPurpose("");
      setAiInstructions("");
      setConsentConfirmed(false);
      setActiveTab("list");
      await loadAllData();
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err?.message || "Failed to schedule call. Please verify details and retry.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelSchedule = async (schedule: CallSchedule) => {
    if (schedule.status === "IN_PROGRESS" || schedule.status === "COMPLETED") {
      setStatusMessage({
        type: "error",
        text: `Cannot cancel a call that is already ${schedule.status}.`,
      });
      return;
    }

    try {
      await api.cancelSchedule(schedule.id);
      setStatusMessage({
        type: "success",
        text: `Scheduled call to ${schedule.contact?.name || "contact"} cancelled.`,
      });
      await loadAllData();
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err?.message || "Failed to cancel call schedule.",
      });
    }
  };

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleDate || !rescheduleTime) return;
    setIsRescheduling(true);
    setStatusMessage(null);
    try {
      const utcIsoTime = zonedDateTimeToUtcIso(rescheduleDate, rescheduleTime, userTimezone);
      await api.rescheduleCall(rescheduleTarget.id, {
        scheduled_time: utcIsoTime,
        timezone: userTimezone,
        reason: rescheduleReason.trim() || "User adjusted schedule",
      });

      setRescheduleTarget(null);
      setRescheduleReason("");
      setStatusMessage({
        type: "success",
        text: `Call #${rescheduleTarget.id} rescheduled successfully.`,
      });
      await loadAllData();
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err?.message || "Failed to reschedule call.",
      });
    } finally {
      setIsRescheduling(false);
    }
  };

  const filteredSchedules = useMemo(() => {
    return schedules.filter((s) => {
      const matchStatus = listStatusFilter === "ALL" || s.status === listStatusFilter;
      const q = listSearchQuery.trim().toLowerCase();
      const matchQuery =
        !q ||
        (s.contact?.name && s.contact.name.toLowerCase().includes(q)) ||
        (s.contact?.phone && s.contact.phone.toLowerCase().includes(q)) ||
        (s.call_purpose && s.call_purpose.toLowerCase().includes(q));
      return matchStatus && matchQuery;
    });
  }, [schedules, listStatusFilter, listSearchQuery]);

  const getStatusBadge = (statusStr: string) => {
    const s = statusStr.toUpperCase();
    switch (s) {
      case "SCHEDULED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
            <Clock className="w-3 h-3 text-indigo-500" />
            Scheduled
          </span>
        );
      case "QUEUED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
            Queued
          </span>
        );
      case "INITIATING":
      case "IN_PROGRESS":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
            In Progress
          </span>
        );
      case "COMPLETED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
            <CheckCircle2 className="w-3 h-3 text-emerald-500" />
            Completed
          </span>
        );
      case "FAILED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
            <AlertTriangle className="w-3 h-3 text-rose-500" />
            Failed
          </span>
        );
      case "CANCELLED":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
            Cancelled
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600">
            {statusStr}
          </span>
        );
    }
  };

  if (authLoading || !user) return null;

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header & Clean Tab Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Calendar className="w-7 h-7 text-brand-600 dark:text-brand-400" />
            <span>Schedule Call</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Choose a contact, date &amp; time, language, and call purpose to schedule an AI call.
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold self-start sm:self-center">
          <button
            type="button"
            onClick={() => setActiveTab("schedule")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all ${
              activeTab === "schedule"
                ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Schedule New</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("list")}
            className={`flex items-center gap-1.5 px-4 py-2 rounded-xl transition-all ${
              activeTab === "list"
                ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Scheduled Calls ({schedules.length})</span>
          </button>
        </div>
      </div>

      {/* Status Banner */}
      {statusMessage && (
        <div
          className={`p-4 rounded-2xl text-xs flex items-center justify-between gap-3 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-600" />
            )}
            <span className="font-medium">{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-slate-600 p-1"
            aria-label="Dismiss status message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="py-16 flex flex-col items-center justify-center gap-3">
          <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-500">Loading contacts and scheduled calls...</p>
        </div>
      ) : activeTab === "schedule" ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Essential Schedule Call Form */}
          <form
            onSubmit={handleScheduleCall}
            className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-7 space-y-5 shadow-sm"
          >
            <h2 className="text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-100 dark:border-slate-800">
              Call Details
            </h2>

            {/* 1. Recipient Contact */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <User className="w-3.5 h-3.5 text-brand-500" />
                  <span>1. Recipient Contact *</span>
                </label>
                <button
                  type="button"
                  onClick={() => setIsAddContactModalOpen(true)}
                  className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  <span>Add Contact</span>
                </button>
              </div>

              {contacts.length === 0 ? (
                <div className="p-4 rounded-2xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between gap-2">
                  <span>No contacts saved yet. Add a contact to schedule a call.</span>
                  <button
                    type="button"
                    onClick={() => setIsAddContactModalOpen(true)}
                    className="px-3 py-1.5 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-500 shrink-0"
                  >
                    Add Contact
                  </button>
                </div>
              ) : (
                <div className="space-y-2">
                  {contacts.length > 6 && (
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Filter contacts by name or phone..."
                        value={contactSearchQuery}
                        onChange={(e) => setContactSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500"
                      />
                    </div>
                  )}

                  <select
                    aria-label="Select recipient contact"
                    required
                    value={selectedContactId}
                    onChange={(e) => setSelectedContactId(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                  >
                    {filteredContacts.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} • {c.phone}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            {/* 2. Date & Time + Language */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-500" />
                  <span>2. Date, Time &amp; Language *</span>
                </label>
                <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                  <Globe className="w-3 h-3" />
                  <span>{userTimezone}</span>
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    required
                    value={scheduledDate}
                    onChange={(e) => setScheduledDate(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Time
                  </label>
                  <input
                    type="time"
                    required
                    value={scheduledTime}
                    onChange={(e) => setScheduledTime(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                    Call Language
                  </label>
                  <select
                    aria-label="Call language"
                    value={selectedLanguage}
                    onChange={(e) => setSelectedLanguage(e.target.value as SupportedLanguageCode)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
                  >
                    {SUPPORTED_LANGUAGES.map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.displayLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* 3. Call Purpose & Optional Instructions */}
            <div className="space-y-3">
              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5 mb-1.5">
                  <FileText className="w-3.5 h-3.5 text-emerald-500" />
                  <span>3. Call Purpose *</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={255}
                  value={callPurpose}
                  onChange={(e) => setCallPurpose(e.target.value)}
                  placeholder="e.g. Confirm clinic appointment tomorrow at 5 PM"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 block mb-1.5">
                  Additional AI Instructions <span className="font-normal text-slate-400">(optional)</span>
                </label>
                <textarea
                  rows={3}
                  maxLength={2000}
                  value={aiInstructions}
                  onChange={(e) => setAiInstructions(e.target.value)}
                  placeholder="Optional details or questions the AI should cover during the call..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500 resize-none"
                />
              </div>
            </div>

            {/* 4. Call Authorization Checkbox */}
            <label className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={consentConfirmed}
                onChange={(e) => setConsentConfirmed(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
              />
              <span className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                I confirm this contact consented to receive this scheduled AI call.
              </span>
            </label>

            <button
              type="submit"
              disabled={isSubmitting || contacts.length === 0}
              className="w-full py-3.5 rounded-2xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 transition-all shadow-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Calendar className="w-4 h-4" />
              <span>{isSubmitting ? "Scheduling..." : "Schedule Call"}</span>
            </button>
          </form>

          {/* Compact Right Summary */}
          <div className="lg:col-span-5 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4 shadow-sm">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400 pb-3 border-b border-slate-100 dark:border-slate-800">
              Schedule Summary
            </h3>

            <div className="space-y-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Recipient</p>
                <p className="font-bold text-slate-900 dark:text-white">
                  {activeSelectedContact?.name || "No contact selected"}
                </p>
                <p className="font-mono text-slate-500">
                  {activeSelectedContact ? maskPhone(activeSelectedContact.phone) : "—"}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1.5">
                <div className="flex justify-between">
                  <span className="text-slate-500">Date &amp; Time:</span>
                  <span className="font-bold text-slate-900 dark:text-white">
                    {scheduledDate || "—"} {scheduledTime ? `at ${scheduledTime}` : ""}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Timezone:</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">{userTimezone}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Language:</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300 uppercase">
                    {selectedLanguage}
                  </span>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Call Purpose</p>
                <p className="text-slate-800 dark:text-slate-200 font-medium">
                  {callPurpose.trim() || "Enter a call purpose to preview it here."}
                </p>
                {aiInstructions.trim() && (
                  <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-200 dark:border-slate-700 mt-2">
                    {aiInstructions.trim()}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/90 dark:border-slate-800 shadow-xs">
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-slate-400" />
              <select
                aria-label="Filter by status"
                value={listStatusFilter}
                onChange={(e) => setListStatusFilter(e.target.value)}
                className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
              >
                <option value="ALL">All Statuses ({schedules.length})</option>
                <option value="SCHEDULED">Scheduled</option>
                <option value="QUEUED">Queued</option>
                <option value="IN_PROGRESS">In Progress</option>
                <option value="COMPLETED">Completed</option>
                <option value="FAILED">Failed</option>
                <option value="CANCELLED">Cancelled</option>
              </select>
            </div>

            <div className="relative min-w-[240px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                placeholder="Search contact or purpose..."
                value={listSearchQuery}
                onChange={(e) => setListSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
              />
            </div>
          </div>

          {filteredSchedules.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-8">
              <EmptyState
                icon={Calendar}
                title="No scheduled calls found"
                description="Schedule a call using only the contact, time, and call purpose."
                actionText="Schedule a Call"
                onActionClick={() => setActiveTab("schedule")}
              />
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 overflow-hidden shadow-sm">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-800/70 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                    <tr>
                      <th className="py-3 px-4">Contact</th>
                      <th className="py-3 px-4">Purpose</th>
                      <th className="py-3 px-4">Scheduled Time</th>
                      <th className="py-3 px-4">Language</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-medium">
                    {filteredSchedules.map((item) => {
                      const tz = item.timezone || userTimezone;
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40">
                          <td className="py-3.5 px-4">
                            <p className="font-bold text-slate-900 dark:text-white">
                              {item.contact?.name || "Unknown"}
                            </p>
                            <p className="text-[11px] font-mono text-slate-400">
                              {maskPhone(item.contact?.phone)}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 max-w-xs">
                            <p className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                              {item.call_purpose || item.message?.title || "Scheduled voice call"}
                            </p>
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <p className="font-bold text-slate-800 dark:text-slate-200">
                              {formatDatePartSafe(item.scheduled_time, tz)}
                            </p>
                            <p className="text-[11px] font-mono text-slate-500">
                              {formatTimePartSafe(item.scheduled_time, tz)} ({tz})
                            </p>
                          </td>

                          <td className="py-3.5 px-4 uppercase font-bold text-slate-600 dark:text-slate-300">
                            {item.language || "en"}
                          </td>

                          <td className="py-3.5 px-4 whitespace-nowrap">{getStatusBadge(item.status)}</td>

                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1.5">
                              {["SCHEDULED", "QUEUED", "CANCELLED"].includes(item.status) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setRescheduleTarget(item);
                                    setRescheduleDate(formatDateInputInTz(item.scheduled_time, tz));
                                    setRescheduleTime(formatTimeInputInTz(item.scheduled_time, tz));
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/60 hover:bg-brand-100"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>Reschedule</span>
                                </button>
                              )}

                              {(item.status === "SCHEDULED" || item.status === "QUEUED") && (
                                <button
                                  type="button"
                                  onClick={() => handleCancelSchedule(item)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50"
                                >
                                  <PhoneOff className="w-3 h-3" />
                                  <span>Cancel</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Reschedule Modal */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs">
          <form
            onSubmit={handleConfirmReschedule}
            className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Reschedule Call
              </h3>
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="p-1 text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Update scheduled time for <strong>{rescheduleTarget.contact?.name || `#${rescheduleTarget.id}`}</strong> ({userTimezone}).
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
              <div>
                <label className="text-[11px] font-semibold text-slate-500 block mb-1">Time</label>
                <input
                  type="time"
                  required
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
                />
              </div>
            </div>
            <div>
              <label className="text-[11px] font-semibold text-slate-500 block mb-1">Reason (optional)</label>
              <input
                type="text"
                value={rescheduleReason}
                onChange={(e) => setRescheduleReason(e.target.value)}
                placeholder="Reason for rescheduling"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300"
              >
                Close
              </button>
              <button
                type="submit"
                disabled={isRescheduling}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 disabled:opacity-50"
              >
                {isRescheduling ? "Saving..." : "Save Time"}
              </button>
            </div>
          </form>
        </div>
      )}

      {isAddContactModalOpen && (
        <ContactFormModal
          isOpen={isAddContactModalOpen}
          onClose={() => setIsAddContactModalOpen(false)}
          onSaveSuccess={(newContact) => {
            setIsAddContactModalOpen(false);
            loadAllData();
            if (newContact?.id) {
              setSelectedContactId(newContact.id);
            }
          }}
        />
      )}
    </div>
  );
}
