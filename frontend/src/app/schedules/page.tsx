"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Calendar,
  Clock,
  User,
  Sparkles,
  Mic,
  Languages,
  CheckCircle2,
  AlertCircle,
  X,
  Plus,
  Play,
  Pause,
  Volume2,
  Search,
  Filter,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Phone,
  FileText,
  AlertTriangle,
  ArrowRight,
  ShieldCheck,
  CalendarDays,
  List,
  Eye,
  Check
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  zonedDateTimeToUtcIso,
  formatDateInputInTz,
  formatTimeInputInTz,
  getSpeechLangTag,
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

interface Message {
  id: number;
  title: string;
  content: string;
  language: string;
  tone?: string;
  is_approved_by_user: boolean;
}

interface AudioAsset {
  id: number;
  title: string;
  duration_seconds: number;
  voice_identifier?: string;
  is_user_recording: boolean;
}

interface CallSchedule {
  id: number;
  user_id: number;
  contact_id: number;
  message_id?: number | null;
  audio_asset_id?: number | null;
  scheduled_time: string;
  timezone: string;
  status: string;
  language: string;
  voice_identifier: string;
  attempts_count: number;
  created_at: string;
  contact?: Contact;
  message?: Message;
}

export default function SchedulesPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  // Navigation tab: 'schedule' | 'list' | 'calendar'
  const [activeTab, setActiveTab] = useState<"schedule" | "list" | "calendar">("schedule");

  // Database records
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<Message[]>([]);
  const [audioAssets, setAudioAssets] = useState<AudioAsset[]>([]);
  const [schedules, setSchedules] = useState<CallSchedule[]>([]);
  const [voices, setVoices] = useState<any[]>([]);
  const [consentRecords, setConsentRecords] = useState<any[]>([]);
  const [isUpdatingConsent, setIsUpdatingConsent] = useState(false);

  // Schedule Form State
  const [selectedContactId, setSelectedContactId] = useState<number | "">("");
  const [contactSearchQuery, setContactSearchQuery] = useState("");
  const [selectedMessageId, setSelectedMessageId] = useState<number | "">("");
  const [selectedAudioId, setSelectedAudioId] = useState<number | "">("");
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("10:00");
  const [selectedLanguage, setSelectedLanguage] = useState<"en" | "kn" | "hi">("en");
  const [selectedVoice, setSelectedVoice] = useState("alloy");
  const [audioMode, setAudioMode] = useState<"ai_voice" | "my_recording">("ai_voice");
  const [hasApprovedCall, setHasApprovedCall] = useState(false);
  const [showScheduleConfirmModal, setShowScheduleConfirmModal] = useState(false);

  // Audio preview playback
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const [playbackAudioDuration, setPlaybackAudioDuration] = useState("0:15");
  const audioPreviewRef = useRef<HTMLAudioElement | null>(null);
  const audioBlobUrlRef = useRef<string | null>(null);

  // Reschedule Modal State
  const [rescheduleTarget, setRescheduleTarget] = useState<CallSchedule | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("11:00");
  const [rescheduleReason, setRescheduleReason] = useState("");
  const [isRescheduling, setIsRescheduling] = useState(false);

  // Detail Modal State
  const [viewDetailTarget, setViewDetailTarget] = useState<CallSchedule | null>(null);

  // Calendar View State
  const [calendarViewMode, setCalendarViewMode] = useState<"day" | "week" | "month">("month");
  const [calendarCurrentDate, setCalendarCurrentDate] = useState<Date>(new Date());
  const [calendarStatusFilter, setCalendarStatusFilter] = useState("ALL");

  // General loading & message state
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [isAddContactModalOpen, setIsAddContactModalOpen] = useState(false);

  // Status Filter for List View
  const [listStatusFilter, setListStatusFilter] = useState("ALL");
  const [listSearchQuery, setListSearchQuery] = useState("");

  const userTimezone = user?.timezone || "Asia/Kolkata";

  const loadAllData = useCallback(async () => {
    setIsLoading(true);
    try {
      const [cList, mList, aList, sList, vList, consentList] = await Promise.all([
        api.listContacts().catch(() => []),
        api.listMessages().catch(() => []),
        api.listAudioAssets().catch(() => []),
        api.listSchedules().catch(() => []),
        api.listVoices().catch(() => []),
        api.listConsentRecords().catch(() => []),
      ]);
      setContacts(cList);
      setMessages(mList);
      setAudioAssets(aList);
      setSchedules(sList);
      setVoices(vList);
      setConsentRecords(consentList || []);

      const contactIdFromQuery =
        typeof window !== "undefined"
          ? Number(new URLSearchParams(window.location.search).get("contact_id") || 0)
          : 0;

      if (cList.length > 0) {
        if (contactIdFromQuery && cList.some((c: Contact) => c.id === contactIdFromQuery)) {
          setSelectedContactId(contactIdFromQuery);
        } else {
          setSelectedContactId((prev) => (prev && cList.some((c: Contact) => c.id === prev) ? prev : cList[0].id));
        }
      }
      if (mList.length > 0) {
        setSelectedMessageId((prev) => (prev && mList.some((m: Message) => m.id === prev) ? prev : mList[0].id));
      }
    } catch (e) {
      console.error("Error loading schedules data:", e);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const stopAudioPreview = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioPreviewRef.current) {
      audioPreviewRef.current.pause();
      audioPreviewRef.current = null;
    }
    if (audioBlobUrlRef.current) {
      window.URL.revokeObjectURL(audioBlobUrlRef.current);
      audioBlobUrlRef.current = null;
    }
    setIsPlayingAudio(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudioPreview();
    };
  }, [stopAudioPreview]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadAllData();
      // Default scheduled date to tomorrow in user's configured timezone
      const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
      const tomorrowStr = formatDateInputInTz(tomorrow, userTimezone);
      setScheduledDate(tomorrowStr);
      setRescheduleDate(tomorrowStr);
    }
  }, [user, authLoading, router, loadAllData, userTimezone]);

  // Filtered contacts based on search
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

  const activeSelectedMessage = useMemo(() => {
    return messages.find((m) => m.id === Number(selectedMessageId));
  }, [messages, selectedMessageId]);

  const activeSelectedAudio = useMemo(() => {
    return audioAssets.find((a) => a.id === Number(selectedAudioId));
  }, [audioAssets, selectedAudioId]);

  const activeContactConsentStatus = useMemo(() => {
    if (!activeSelectedContact) return "GRANTED";
    const latest = consentRecords.find(
      (r) =>
        r.contact_id === activeSelectedContact.id ||
        r.phone_number === activeSelectedContact.phone
    );
    return (latest?.status || "GRANTED").toUpperCase();
  }, [consentRecords, activeSelectedContact]);

  const handleToggleContactConsent = async () => {
    if (!activeSelectedContact) return;
    const nextStatus = activeContactConsentStatus === "REVOKED" ? "GRANTED" : "REVOKED";
    setIsUpdatingConsent(true);
    setStatusMessage(null);
    try {
      const saved = await api.updateConsent({
        contact_id: activeSelectedContact.id,
        phone_number: activeSelectedContact.phone,
        status: nextStatus,
        proof_notes: `User toggled outbound consent to ${nextStatus} in Schedule page`,
      });
      setConsentRecords((prev) => [saved, ...prev]);
      setStatusMessage({
        type: "success",
        text: `Outbound call consent for ${activeSelectedContact.name} updated to ${nextStatus}.`,
      });
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to update consent status." });
    } finally {
      setIsUpdatingConsent(false);
    }
  };

  // Masked phone format helper
  const maskPhone = (phone?: string) => {
    if (!phone) return "—";
    const clean = phone.trim();
    if (clean.length < 8) return clean;
    return `${clean.slice(0, 3)}••••${clean.slice(-3)}`;
  };

  // Audio Preview Handler (plays saved Voice Studio recording or Web Speech synthesis)
  const handleToggleAudioPreview = async () => {
    if (typeof window === "undefined") return;

    if (isPlayingAudio) {
      stopAudioPreview();
      return;
    }

    stopAudioPreview();

    if (audioMode === "my_recording" && selectedAudioId) {
      try {
        const blobUrl = await api.fetchAudioBlobUrl(Number(selectedAudioId));
        audioBlobUrlRef.current = blobUrl;
        const audio = new Audio(blobUrl);
        audioPreviewRef.current = audio;
        const durSec = activeSelectedAudio?.duration_seconds || 0;
        const mins = Math.floor(durSec / 60);
        const secs = Math.round(durSec % 60);
        setPlaybackAudioDuration(`${mins}:${String(secs).padStart(2, "0")}`);
        setIsPlayingAudio(true);
        audio.onended = () => stopAudioPreview();
        audio.onerror = () => stopAudioPreview();
        await audio.play();
        return;
      } catch (err: any) {
        stopAudioPreview();
        setStatusMessage({ type: "error", text: err?.message || "Could not load selected audio recording." });
        return;
      }
    }

    if ("speechSynthesis" in window) {
      const recipientName = activeSelectedContact?.name || "there";
      const sampleText =
        activeSelectedMessage?.content ||
        `Hello ${recipientName}, this is CallMate AI calling with your scheduled personal update.`;

      const utt = new SpeechSynthesisUtterance(sampleText);
      utt.lang = getSpeechLangTag(selectedLanguage);
      utt.rate = 1.0;
      utt.onend = () => setIsPlayingAudio(false);
      utt.onerror = () => setIsPlayingAudio(false);
      window.speechSynthesis.speak(utt);
      setIsPlayingAudio(true);
      setPlaybackAudioDuration(`0:${String(Math.max(5, Math.round(sampleText.length / 14))).padStart(2, "0")}`);
    } else {
      setIsPlayingAudio(true);
      setTimeout(() => setIsPlayingAudio(false), 2000);
    }
  };

  // Convert localized user date & time in userTimezone to UTC ISO string
  const buildUtcIsoString = (dateStr: string, timeStr: string) => {
    return zonedDateTimeToUtcIso(dateStr, timeStr, userTimezone);
  };

  // Validation before opening confirmation modal
  const handleInitiateSchedule = (e: React.FormEvent) => {
    e.preventDefault();
    setStatusMessage(null);

    if (!selectedContactId) {
      setStatusMessage({ type: "error", text: "Please select a contact recipient from your address book." });
      return;
    }
    if (activeContactConsentStatus === "REVOKED") {
      setStatusMessage({
        type: "error",
        text: "Outbound AI call consent is revoked for this contact. Re-grant consent before scheduling.",
      });
      return;
    }
    if (audioMode === "my_recording" && !selectedAudioId) {
      setStatusMessage({
        type: "error",
        text: "Please select a saved Voice Studio recording or switch back to Natural AI Voice.",
      });
      return;
    }
    if (!scheduledDate || !scheduledTime) {
      setStatusMessage({ type: "error", text: "Please choose a valid scheduling date and time." });
      return;
    }

    // Verify scheduled instant in userTimezone is in the future
    const scheduledUtcMs = new Date(buildUtcIsoString(scheduledDate, scheduledTime)).getTime();
    if (Number.isNaN(scheduledUtcMs) || scheduledUtcMs <= Date.now()) {
      setStatusMessage({
        type: "error",
        text: "The scheduled time must be set in the future. Please pick an upcoming date and time.",
      });
      return;
    }

    if (!hasApprovedCall) {
      setStatusMessage({
        type: "error",
        text: "You must review and check 'I have reviewed and approve this message & audio' before scheduling.",
      });
      return;
    }

    // Open confirmation dialog
    setShowScheduleConfirmModal(true);
  };

  // Actual Schedule Save Operation (Persists to real database)
  const handleConfirmAndSaveSchedule = async () => {
    setIsSubmitting(true);
    setStatusMessage(null);

    try {
      const utcIsoTime = buildUtcIsoString(scheduledDate, scheduledTime);
      await api.scheduleCall({
        contact_id: Number(selectedContactId),
        message_id: selectedMessageId ? Number(selectedMessageId) : null,
        audio_asset_id: audioMode === "my_recording" && selectedAudioId ? Number(selectedAudioId) : null,
        scheduled_time: utcIsoTime,
        timezone: userTimezone,
        language: selectedLanguage,
        voice_identifier: selectedVoice,
      });

      setShowScheduleConfirmModal(false);
      setStatusMessage({
        type: "success",
        text: "Call successfully scheduled and enqueued for durable background dispatch!",
      });
      setActiveTab("list");
      loadAllData();
    } catch (err: any) {
      setShowScheduleConfirmModal(false);
      setStatusMessage({
        type: "error",
        text: err.message || "Failed to schedule call. Please check server connection.",
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  // Cancel Schedule Operation (Strictly verifies state)
  const handleCancelSchedule = async (schedule: CallSchedule) => {
    if (schedule.status === "IN_PROGRESS" || schedule.status === "COMPLETED") {
      alert(`Cannot cancel a call that is already ${schedule.status}.`);
      return;
    }

    const recipient = schedule.contact?.name || "this contact";
    if (!confirm(`Are you sure you want to cancel the scheduled call to ${recipient}?`)) {
      return;
    }

    try {
      await api.cancelSchedule(schedule.id);
      setStatusMessage({
        type: "success",
        text: `Scheduled call #${schedule.id} has been cancelled successfully.`,
      });
      loadAllData();
    } catch (err: any) {
      setStatusMessage({
        type: "error",
        text: err.message || "Failed to cancel call schedule.",
      });
    }
  };

  // Reschedule Save Operation
  const handleConfirmReschedule = async () => {
    if (!rescheduleTarget) return;
    setIsRescheduling(true);
    try {
      const utcIsoTime = buildUtcIsoString(rescheduleDate, rescheduleTime);
      await api.rescheduleCall(rescheduleTarget.id, {
        scheduled_time: utcIsoTime,
        timezone: userTimezone,
        reason: rescheduleReason || "User adjusted schedule",
      });

      setRescheduleTarget(null);
      setStatusMessage({
        type: "success",
        text: `Call #${rescheduleTarget.id} successfully rescheduled!`,
      });
      loadAllData();
    } catch (err: any) {
      alert(err.message || "Failed to reschedule call.");
    } finally {
      setIsRescheduling(false);
    }
  };

  // Filtered schedules for List View
  const filteredSchedules = useMemo(() => {
    return schedules.filter((s) => {
      const matchStatus = listStatusFilter === "ALL" || s.status === listStatusFilter;
      const matchQuery =
        !listSearchQuery.trim() ||
        (s.contact?.name && s.contact.name.toLowerCase().includes(listSearchQuery.toLowerCase())) ||
        (s.contact?.phone && s.contact.phone.includes(listSearchQuery)) ||
        (s.message?.title && s.message.title.toLowerCase().includes(listSearchQuery.toLowerCase()));
      return matchStatus && matchQuery;
    });
  }, [schedules, listStatusFilter, listSearchQuery]);

  // Status Badge Helper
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
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500 animate-ping" />
            Queued
          </span>
        );
      case "INITIATING":
      case "IN_PROGRESS":
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
            <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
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

  // Calendar Helpers
  const calendarDays = useMemo(() => {
    const year = calendarCurrentDate.getFullYear();
    const month = calendarCurrentDate.getMonth();
    const firstDay = new Date(year, month, 1).getDay(); // 0 is Sunday
    const totalDays = new Date(year, month + 1, 0).getDate();

    const days = [];
    // Pad previous month empty days
    for (let i = 0; i < firstDay; i++) {
      days.push(null);
    }
    // Add real days of month
    for (let d = 1; d <= totalDays; d++) {
      days.push(new Date(year, month, d));
    }
    return days;
  }, [calendarCurrentDate]);

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header & Section Title */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-2">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <Calendar className="w-7 h-7 text-brand-600 dark:text-brand-400" />
            <span>Scheduling & Call Management</span>
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Schedule voice calls in {userTimezone} with saved contacts, languages, and message previews.
          </p>
        </div>

        {/* View Switcher Tabs (Schedule, List, Calendar) */}
        <div className="inline-flex items-center p-1 rounded-2xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold">
          <button
            type="button"
            onClick={() => setActiveTab("schedule")}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl transition-all ${
              activeTab === "schedule"
                ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Schedule New</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("list")}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl transition-all ${
              activeTab === "list"
                ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <List className="w-3.5 h-3.5" />
            <span>Manage ({schedules.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("calendar")}
            className={`flex items-center gap-1.5 px-3.5 py-2 rounded-xl transition-all ${
              activeTab === "calendar"
                ? "bg-white dark:bg-slate-900 text-brand-600 dark:text-brand-300 shadow-sm"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900"
            }`}
          >
            <CalendarDays className="w-3.5 h-3.5" />
            <span>Calendar</span>
          </button>
        </div>
      </div>

      {/* Global Status Banner */}
      {statusMessage && (
        <div
          className={`p-4 rounded-2xl text-xs flex items-center justify-between gap-3 animate-in fade-in duration-150 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300 dark:border-rose-900"
          }`}
        >
          <div className="flex items-center gap-2.5">
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 flex-shrink-0 text-emerald-600" />
            ) : (
              <AlertCircle className="w-4 h-4 flex-shrink-0 text-rose-600" />
            )}
            <span className="font-medium">{statusMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setStatusMessage(null)}
            className="text-slate-400 hover:text-slate-600 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* =========================================================================
          TAB 1: SCHEDULE NEW CALL (Phase 2)
          ========================================================================= */}
      {activeTab === "schedule" && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Form Parameters (7 cols) */}
          <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-7 space-y-6 shadow-sm">
            <h2 className="text-base font-bold text-slate-900 dark:text-white pb-3 border-b border-slate-100 dark:border-slate-800">
              New Call Parameters
            </h2>

            <form onSubmit={handleInitiateSchedule} className="space-y-5">
              {/* 1. Contact Selection */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-brand-500" />
                    <span>Select Recipient Contact *</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setIsAddContactModalOpen(true)}
                    className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add New Contact</span>
                  </button>
                </div>

                {contacts.length === 0 ? (
                  <div className="p-4 rounded-2xl border border-dashed border-amber-300 dark:border-amber-800 bg-amber-50/50 dark:bg-amber-950/30 text-xs text-amber-800 dark:text-amber-300 flex items-center justify-between">
                    <span>No contacts saved in your database yet.</span>
                    <button
                      type="button"
                      onClick={() => setIsAddContactModalOpen(true)}
                      className="px-3 py-1 rounded-xl bg-amber-600 text-white font-bold hover:bg-amber-500 transition-colors"
                    >
                      Create Contact
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    {/* Quick filter contact search */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
                      <input
                        type="text"
                        placeholder="Search contact by name or phone..."
                        value={contactSearchQuery}
                        onChange={(e) => setContactSearchQuery(e.target.value)}
                        className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500"
                      />
                    </div>

                    <select
                      aria-label="Select contact recipient"
                      required
                      value={selectedContactId}
                      onChange={(e) => setSelectedContactId(Number(e.target.value))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                    >
                      {filteredContacts.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} • {c.phone} {c.relationship_type ? `(${c.relationship_type})` : ""}
                        </option>
                      ))}
                    </select>

                    {activeSelectedContact && (
                      <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 text-[11px]">
                        <div className="flex items-center gap-1.5">
                          <ShieldCheck
                            className={`w-3.5 h-3.5 ${
                              activeContactConsentStatus === "REVOKED" ? "text-rose-500" : "text-emerald-500"
                            }`}
                          />
                          <span className="text-slate-600 dark:text-slate-300 font-semibold">
                            Outbound Call Consent:{" "}
                            <span
                              className={
                                activeContactConsentStatus === "REVOKED"
                                  ? "text-rose-600 dark:text-rose-400 font-bold"
                                  : "text-emerald-600 dark:text-emerald-400 font-bold"
                              }
                            >
                              {activeContactConsentStatus}
                            </span>
                          </span>
                        </div>
                        <button
                          type="button"
                          disabled={isUpdatingConsent}
                          onClick={handleToggleContactConsent}
                          className={`px-2.5 py-1 rounded-lg font-bold transition-colors ${
                            activeContactConsentStatus === "REVOKED"
                              ? "bg-emerald-600 text-white hover:bg-emerald-500"
                              : "bg-slate-200/80 dark:bg-slate-700 text-slate-700 dark:text-slate-200 hover:bg-rose-100 hover:text-rose-700"
                          }`}
                        >
                          {isUpdatingConsent
                            ? "Updating..."
                            : activeContactConsentStatus === "REVOKED"
                            ? "Grant Consent"
                            : "Revoke Consent"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* 2. Message Selection & Link to Message Studio */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                    <span>Select Message Template *</span>
                  </label>
                  <Link
                    href="/composer"
                    className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Create in Message Studio</span>
                  </Link>
                </div>

                {messages.length === 0 ? (
                  <div className="p-4 rounded-2xl border border-dashed border-purple-300 dark:border-purple-800 bg-purple-50/50 dark:bg-purple-950/30 text-xs text-purple-800 dark:text-purple-300 flex items-center justify-between">
                    <span>No pre-composed messages. Compose one in AI Studio or use a direct reminder.</span>
                    <Link
                      href="/composer"
                      className="px-3 py-1 rounded-xl bg-purple-600 text-white font-bold hover:bg-purple-500 transition-colors"
                    >
                      Compose Now
                    </Link>
                  </div>
                ) : (
                  <select
                    aria-label="Select message template"
                    value={selectedMessageId}
                    onChange={(e) => setSelectedMessageId(Number(e.target.value))}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none"
                  >
                    {messages.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({m.language.toUpperCase()})
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* 3. Audio & Voice Choice */}
              <div className="space-y-3">
                <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                  <Volume2 className="w-3.5 h-3.5 text-indigo-500" />
                  <span>Audio & Voice Source *</span>
                </label>

                {/* Voice Mode Toggle */}
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setAudioMode("ai_voice")}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      audioMode === "ai_voice"
                        ? "border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 text-brand-900 dark:text-brand-200 ring-2 ring-brand-400"
                        : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-brand-600" />
                      <span>Natural AI Voice</span>
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Synthesized speech in chosen language
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setAudioMode("my_recording")}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      audioMode === "my_recording"
                        ? "border-brand-500 bg-brand-50/60 dark:bg-brand-950/40 text-brand-900 dark:text-brand-200 ring-2 ring-brand-400"
                        : "border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-300"
                    }`}
                  >
                    <p className="text-xs font-bold flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5 text-rose-500" />
                      <span>My Voice Recording</span>
                    </p>
                    <p className="text-[11px] text-slate-500 mt-1">
                      Saved audio asset from Voice Studio
                    </p>
                  </button>
                </div>

                {audioMode === "ai_voice" ? (
                  <div className="grid grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                        Language
                      </label>
                      <select
                        aria-label="Language selection"
                        value={selectedLanguage}
                        onChange={(e) => setSelectedLanguage(e.target.value as any)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200"
                      >
                        <option value="en">English (Indian Accent)</option>
                        <option value="kn">ಕನ್ನಡ (Kannada Native)</option>
                        <option value="hi">हिंदी (Hindi Native)</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                        Voice Style
                      </label>
                      <select
                        aria-label="Voice style selection"
                        value={selectedVoice}
                        onChange={(e) => setSelectedVoice(e.target.value)}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200"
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
                  </div>
                ) : (
                  <div className="pt-1">
                    <label className="text-[11px] font-semibold text-slate-500 block mb-1">
                      Choose Saved Audio Asset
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
                        aria-label="Choose saved audio asset"
                        value={selectedAudioId}
                        onChange={(e) => setSelectedAudioId(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-semibold"
                      >
                        <option value="">Select a recording...</option>
                        {audioAssets.map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.title} ({a.duration_seconds.toFixed(1)}s)
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {/* 4. Date & Time Scheduling with Timezone */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-blue-500" />
                    <span>Dispatch Date & Time *</span>
                  </label>
                  <span className="text-[11px] font-semibold text-slate-500">
                    Timezone: <span className="text-brand-600 dark:text-brand-400">{userTimezone}</span>
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                      Date (YYYY-MM-DD)
                    </label>
                    <input
                      type="date"
                      required
                      value={scheduledDate}
                      onChange={(e) => setScheduledDate(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-400 block mb-1">
                      Time (HH:MM)
                    </label>
                    <input
                      type="time"
                      required
                      value={scheduledTime}
                      onChange={(e) => setScheduledTime(e.target.value)}
                      className="w-full px-3 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs font-bold text-slate-800 dark:text-slate-200 outline-none focus:ring-2 focus:ring-brand-500"
                    />
                  </div>
                </div>
              </div>

              {/* 5. User Final Verification & Approval Checkbox */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasApprovedCall}
                    onChange={(e) => setHasApprovedCall(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded text-brand-600 focus:ring-brand-500"
                  />
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300 leading-relaxed">
                    I confirm this outbound call is authorized, complies with telecom consent regulations, and has been reviewed before dispatch.
                  </span>
                </label>
              </div>

              {/* Action Buttons */}
              <div className="pt-2">
                <button
                  type="submit"
                  disabled={isSubmitting || contacts.length === 0}
                  className="w-full py-3.5 rounded-2xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 via-indigo-600 to-purple-600 hover:from-brand-500 hover:to-indigo-500 transition-all shadow-glow flex items-center justify-center gap-2 hover:scale-[1.01] active:scale-95 disabled:opacity-50"
                >
                  <Calendar className="w-4 h-4" />
                  <span>Review & Schedule Call</span>
                </button>
              </div>
            </form>
          </div>

          {/* Right Column: Audio & Message Live Preview Card (5 cols) */}
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-5 shadow-sm">
              <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                  Live Dispatch Preview
                </h3>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 dark:bg-brand-950 dark:text-brand-300 border border-brand-200 dark:border-brand-800">
                  {selectedLanguage.toUpperCase()}
                </span>
              </div>

              {/* Recipient Card */}
              <div className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-1 text-xs">
                <p className="text-[10px] font-bold text-slate-400 uppercase">Recipient</p>
                <p className="font-extrabold text-slate-900 dark:text-white">
                  {activeSelectedContact?.name || "No contact selected"}
                </p>
                <p className="font-mono text-slate-500">
                  {activeSelectedContact ? maskPhone(activeSelectedContact.phone) : "—"}
                </p>
              </div>

              {/* Message Content Preview */}
              <div className="p-4 rounded-2xl bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200/80 dark:border-purple-900/60 space-y-2">
                <div className="flex items-center justify-between text-xs font-bold text-purple-800 dark:text-purple-300">
                  <span className="flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-600" />
                    <span>Call Script</span>
                  </span>
                  <span className="text-[10px] font-semibold text-purple-600">
                    {audioMode === "my_recording"
                      ? `Recording: ${activeSelectedAudio?.title || "Not selected"}`
                      : `Voice: ${selectedVoice}`}
                  </span>
                </div>
                <p className="text-xs font-medium text-slate-800 dark:text-slate-200 italic leading-relaxed">
                  &ldquo;
                  {activeSelectedMessage?.content ||
                    `Hello ${activeSelectedContact?.name || "there"}, this is CallMate AI calling with your scheduled personal update.`}
                  &rdquo;
                </p>
              </div>

              {/* Audio Playback Confirmation Widget */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={handleToggleAudioPreview}
                      className="w-10 h-10 rounded-full bg-brand-600 text-white flex items-center justify-center shadow-sm hover:bg-brand-500 transition-transform active:scale-95"
                    >
                      {isPlayingAudio ? (
                        <Pause className="w-4 h-4" />
                      ) : (
                        <Play className="w-4 h-4 fill-white ml-0.5" />
                      )}
                    </button>
                    <div>
                      <p className="text-xs font-bold text-slate-900 dark:text-white">
                        {isPlayingAudio ? "Playing Voice Preview..." : "Audio Preview"}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Duration: {playbackAudioDuration} • {audioMode === "ai_voice" ? "AI Voice" : "Custom Audio"}
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-bold text-emerald-600 bg-emerald-50 dark:bg-emerald-950 px-2.5 py-0.5 rounded-full border border-emerald-200">
                    Ready
                  </span>
                </div>

                {/* Animated Audio Wave Simulation */}
                <div className="flex items-center justify-center gap-1 pt-1 h-6">
                  {[20, 45, 75, 90, 60, 40, 80, 50, 95, 30, 70, 40, 85, 55, 30, 65, 45].map((h, i) => (
                    <div
                      key={i}
                      style={{ height: `${isPlayingAudio ? (h * 0.22) : 4}px` }}
                      className={`w-1 rounded-full transition-all duration-150 ${
                        isPlayingAudio ? "bg-purple-600" : "bg-slate-300 dark:bg-slate-600"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Scheduling Summary Info */}
              <div className="p-3.5 rounded-2xl border border-slate-100 dark:border-slate-800 space-y-1 text-[11px] text-slate-500">
                <div className="flex justify-between">
                  <span>Scheduled Local:</span>
                  <span className="font-bold text-slate-700 dark:text-slate-300">
                    {scheduledDate} at {scheduledTime} ({userTimezone})
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Dispatch Engine:</span>
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    Async Background Scheduler
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          TAB 2: SCHEDULED CALLS MANAGEMENT (Phase 3)
          ========================================================================= */}
      {activeTab === "list" && (
        <div className="space-y-4">
          {/* Controls Bar: Filter & Search */}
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
              <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
              <input
                type="text"
                placeholder="Search contact or message..."
                value={listSearchQuery}
                onChange={(e) => setListSearchQuery(e.target.value)}
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
              />
            </div>
          </div>

          {/* Schedules Table / Cards */}
          {filteredSchedules.length === 0 ? (
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-8">
              <EmptyState
                icon={Calendar}
                title="No scheduled calls match criteria"
                description="There are no scheduled calls matching your current status filter."
                actionText="Schedule a New Call"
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
                      <th className="py-3 px-4">Message</th>
                      <th className="py-3 px-4">Scheduled Date & Time</th>
                      <th className="py-3 px-4">Voice / Audio</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-medium">
                    {filteredSchedules.map((item) => (
                      <tr
                        key={item.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                      >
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
                            {item.message?.title || "Direct Reminder"}
                          </p>
                          <span className="text-[10px] text-purple-600 dark:text-purple-400 uppercase font-bold">
                            {item.language}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="font-bold text-slate-800 dark:text-slate-200">
                            {new Date(item.scheduled_time).toLocaleDateString("en-IN", {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                              timeZone: item.timezone || userTimezone,
                            })}
                          </p>
                          <p className="text-[11px] font-mono text-slate-500">
                            {new Date(item.scheduled_time).toLocaleTimeString("en-IN", {
                              hour: "2-digit",
                              minute: "2-digit",
                              timeZone: item.timezone || userTimezone,
                            })}{" "}
                            ({item.timezone || userTimezone})
                          </p>
                        </td>

                        <td className="py-3.5 px-4">
                          <span className="capitalize font-semibold text-slate-700 dark:text-slate-300">
                            {item.voice_identifier}
                          </span>
                        </td>

                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {getStatusBadge(item.status)}
                        </td>

                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {/* Inspect Detail */}
                            <button
                              type="button"
                              onClick={() => setViewDetailTarget(item)}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800"
                              title="View details"
                            >
                              <Eye className="w-4 h-4" />
                            </button>

                            {/* Reschedule Button (eligible only for unlogged pending/cancelled schedules) */}
                            {["SCHEDULED", "QUEUED", "CANCELLED"].includes(item.status) && (
                              <button
                                type="button"
                                onClick={() => {
                                  const tz = item.timezone || userTimezone;
                                  setRescheduleTarget(item);
                                  setRescheduleDate(formatDateInputInTz(item.scheduled_time, tz));
                                  setRescheduleTime(formatTimeInputInTz(item.scheduled_time, tz));
                                }}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-brand-600 dark:text-brand-400 bg-brand-50 dark:bg-brand-950/60 hover:bg-brand-100 transition-colors"
                              >
                                Reschedule
                              </button>
                            )}

                            {/* Cancel Button (eligible if scheduled or queued) */}
                            {(item.status === "SCHEDULED" || item.status === "QUEUED") && (
                              <button
                                type="button"
                                onClick={() => handleCancelSchedule(item)}
                                className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 transition-colors"
                              >
                                Cancel
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 3: CALENDAR VIEW (Phase 4)
          ========================================================================= */}
      {activeTab === "calendar" && (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-6 shadow-sm">
          {/* Calendar Navigation Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-purple-100 dark:bg-purple-950 text-purple-600 flex items-center justify-center font-bold">
                <CalendarDays className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  {calendarCurrentDate.toLocaleString("en-IN", { month: "long", year: "numeric" })}
                </h3>
                <p className="text-xs text-slate-400">
                  {schedules.length} real call schedules in database
                </p>
              </div>
            </div>

            {/* Date Nav Controls */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const d = new Date(calendarCurrentDate);
                  d.setMonth(d.getMonth() - 1);
                  setCalendarCurrentDate(d);
                }}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => setCalendarCurrentDate(new Date())}
                className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-100"
              >
                Today
              </button>

              <button
                type="button"
                onClick={() => {
                  const d = new Date(calendarCurrentDate);
                  d.setMonth(d.getMonth() + 1);
                  setCalendarCurrentDate(d);
                }}
                className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Month Grid */}
          <div className="grid grid-cols-7 gap-2">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((dayName) => (
              <div
                key={dayName}
                className="text-center py-2 text-xs font-bold uppercase tracking-wider text-slate-400"
              >
                {dayName}
              </div>
            ))}

            {calendarDays.map((day, idx) => {
              if (!day) {
                return (
                  <div
                    key={`empty-${idx}`}
                    className="min-h-[90px] rounded-2xl bg-slate-50/50 dark:bg-slate-800/20 border border-transparent"
                  />
                );
              }

              const dayDateStr = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
              const isToday = dayDateStr === formatDateInputInTz(new Date(), userTimezone);

              // Calls on this day matched in the call/user timezone
              const dayCalls = schedules.filter((s) => {
                const tz = s.timezone || userTimezone;
                return formatDateInputInTz(s.scheduled_time, tz) === dayDateStr;
              });

              return (
                <div
                  key={day.toISOString()}
                  className={`min-h-[100px] p-2 rounded-2xl border transition-all flex flex-col justify-between ${
                    isToday
                      ? "border-purple-400 bg-purple-50/30 dark:bg-purple-950/20"
                      : "border-slate-200/80 dark:border-slate-800 bg-white/70 dark:bg-slate-900/60"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-extrabold ${
                        isToday
                          ? "bg-purple-600 text-white"
                          : "text-slate-700 dark:text-slate-300"
                      }`}
                    >
                      {day.getDate()}
                    </span>

                    {dayCalls.length > 0 && (
                      <span className="text-[10px] font-bold px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">
                        {dayCalls.length}
                      </span>
                    )}
                  </div>

                  {/* Scheduled calls list on that date */}
                  <div className="space-y-1 mt-1 overflow-y-auto max-h-16 no-scrollbar">
                    {dayCalls.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setViewDetailTarget(c)}
                        className="w-full text-left p-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200/80 dark:border-indigo-900 text-[10px] font-bold text-indigo-900 dark:text-indigo-200 truncate hover:scale-[1.02] transition-transform"
                      >
                        {new Date(c.scheduled_time).toLocaleTimeString("en-IN", {
                          hour: "2-digit",
                          minute: "2-digit",
                          timeZone: c.timezone || userTimezone,
                        })}{" "}
                        • {c.contact?.name || "Caller"}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: CONFIRM SCHEDULE (Before saving to DB)
          ========================================================================= */}
      {showScheduleConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-brand-100 dark:bg-brand-950 text-brand-600 flex items-center justify-center">
                <Calendar className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  Confirm Call Schedule
                </h3>
                <p className="text-xs text-slate-500">
                  Verify dispatch parameters before enqueuing
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Recipient:</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {activeSelectedContact?.name} ({activeSelectedContact?.phone})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Scheduled Dispatch:</span>
                <span className="font-bold text-purple-600 dark:text-purple-400">
                  {scheduledDate} at {scheduledTime} ({userTimezone})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Voice / Language:</span>
                <span className="font-bold text-slate-800 dark:text-slate-200 capitalize">
                  {selectedVoice} • {selectedLanguage.toUpperCase()}
                </span>
              </div>
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
                <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                  Message Script:
                </span>
                <p className="text-slate-600 dark:text-slate-400 italic">
                  &ldquo;{activeSelectedMessage?.content || "Automated reminder message."}&rdquo;
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setShowScheduleConfirmModal(false)}
                className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Go Back & Edit
              </button>
              <button
                type="button"
                onClick={handleConfirmAndSaveSchedule}
                disabled={isSubmitting}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 shadow-glow transition-all disabled:opacity-50"
              >
                {isSubmitting ? "Saving to Database..." : "Confirm & Schedule"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: RESCHEDULE CALL
          ========================================================================= */}
      {rescheduleTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-indigo-100 dark:bg-indigo-950 text-indigo-600 flex items-center justify-center">
                  <RotateCcw className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                    Reschedule Call
                  </h3>
                  <p className="text-xs text-slate-500">
                    Recipient: {rescheduleTarget.contact?.name || "Caller"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setRescheduleTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">
                    New Date
                  </label>
                  <input
                    type="date"
                    required
                    value={rescheduleDate}
                    onChange={(e) => setRescheduleDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold bg-white dark:bg-slate-800"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">
                    New Time
                  </label>
                  <input
                    type="time"
                    required
                    value={rescheduleTime}
                    onChange={(e) => setRescheduleTime(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold bg-white dark:bg-slate-800"
                  />
                </div>
              </div>

              <div>
                <label className="text-[11px] font-bold text-slate-500 block mb-1">
                  Reschedule Reason (Optional)
                </label>
                <input
                  type="text"
                  placeholder="e.g., Client requested afternoon time"
                  value={rescheduleReason}
                  onChange={(e) => setRescheduleReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs bg-white dark:bg-slate-800"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setRescheduleTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmReschedule}
                disabled={isRescheduling}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-500 transition-all shadow-glow"
              >
                {isRescheduling ? "Updating..." : "Save New Schedule"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =========================================================================
          MODAL: VIEW CALL DETAIL
          ========================================================================= */}
      {viewDetailTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between pb-2 border-b border-slate-100 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-purple-100 text-purple-600 flex items-center justify-center">
                  <Phone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Schedule #{viewDetailTarget.id} Details
                  </h3>
                  <p className="text-[10px] text-slate-400">
                    Created {new Date(viewDetailTarget.created_at).toLocaleDateString()}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setViewDetailTarget(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Recipient Contact:</span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {viewDetailTarget.contact?.name || "Unknown"}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Phone Number:</span>
                <span className="font-mono font-bold text-slate-800 dark:text-slate-200">
                  {viewDetailTarget.contact?.phone}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Scheduled For:</span>
                <span className="font-bold text-purple-600">
                  {new Date(viewDetailTarget.scheduled_time).toLocaleString("en-IN", {
                    timeZone: viewDetailTarget.timezone || userTimezone,
                  })}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Status:</span>
                <div>{getStatusBadge(viewDetailTarget.status)}</div>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Language & Voice:</span>
                <span className="capitalize font-semibold text-slate-700 dark:text-slate-300">
                  {viewDetailTarget.language} • {viewDetailTarget.voice_identifier}
                </span>
              </div>

              {viewDetailTarget.message && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                  <span className="font-bold text-slate-700 dark:text-slate-300 block mb-1">
                    Spoken Script:
                  </span>
                  <p className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 italic text-slate-600 dark:text-slate-300">
                    &ldquo;{viewDetailTarget.message.content}&rdquo;
                  </p>
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setViewDetailTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Contact Modal */}
      {isAddContactModalOpen && (
        <ContactFormModal
          isOpen={isAddContactModalOpen}
          onClose={() => setIsAddContactModalOpen(false)}
          onSaveSuccess={(newContact) => {
            setIsAddContactModalOpen(false);
            loadAllData();
            setSelectedContactId(newContact.id);
          }}
        />
      )}
    </div>
  );
}
