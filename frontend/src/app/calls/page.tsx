"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PhoneCall,
  PhoneOff,
  Mic,
  MicOff,
  Grid,
  Pause,
  Calendar,
  Sparkles,
  User,
  Mail,
  Phone,
  Check,
  Plus,
  CheckCircle2,
  AlertCircle,
  Send
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { SUPPORTED_LANGUAGES, normalizeLanguageCode, type SupportedLanguageCode } from "@/lib/languages";
import { zonedDateTimeToUtcIso, formatDateInputInTz } from "@/lib/timezone";
import DashboardSidebar from "@/components/DashboardSidebar";
import ContactFormModal from "@/components/ContactFormModal";

interface Contact {
  id: number;
  name: string;
  phone: string;
  email?: string | null;
  company?: string | null;
  relationship_type?: string;
  preferred_language?: string;
  created_at?: string;
}

export default function LiveCallsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  // Contacts state (strictly from database)
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [messages, setMessages] = useState<Array<{ id: number; title: string; content: string; language: string }>>([]);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [selectedMessageId, setSelectedMessageId] = useState<number | "">("");
  const [selectedLanguage, setSelectedLanguage] = useState<SupportedLanguageCode>("en");
  const [callPurpose, setCallPurpose] = useState("");
  const [aiInstructions, setAiInstructions] = useState("");
  const [isDialingOutbound, setIsDialingOutbound] = useState(false);
  const [explicitConsentConfirmed, setExplicitConsentConfirmed] = useState(true);
  const [isLoadingContacts, setIsLoadingContacts] = useState(true);
  const [isAddContactModalOpen, setIsAddContactModalOpen] = useState(false);

  // Call status state (starts Ready/Idle until user initiates a call)
  const [callActive, setCallActive] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [isOnHold, setIsOnHold] = useState(false);
  const [showKeypad, setShowKeypad] = useState(false);
  const [enteredDigits, setEnteredDigits] = useState("");
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    return () => {
      if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
        audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, []);
  const [callSeconds, setCallSeconds] = useState(0);
  const [callCompletedData, setCallCompletedData] = useState<any | null>(null);
  const [isSavingCall, setIsSavingCall] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Dynamic upcoming dates from today
  const upcomingDays = React.useMemo(() => {
    const list: Array<{ day: string; dateNum: number; label: string; isoDate: Date }> = [];
    const base = new Date();
    for (let i = 1; i <= 6; i++) {
      const d = new Date(base);
      d.setDate(base.getDate() + i);
      list.push({
        day: d.toLocaleDateString("en-US", { weekday: "short" }).toUpperCase(),
        dateNum: d.getDate(),
        label: d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }),
        isoDate: d
      });
    }
    return list;
  }, []);

  const [selectedDayIndex, setSelectedDayIndex] = useState(0);
  const [bookedSlot, setBookedSlot] = useState<string | null>(null);
  const [isBookingAppointment, setIsBookingAppointment] = useState(false);

  // Live transcript state (user-driven, starts empty)
  const [transcriptInput, setTranscriptInput] = useState("");
  const [transcriptLines, setTranscriptLines] = useState<
    Array<{ sender: "caller" | "ai"; text: string; time: string }>
  >([]);

  const [waveHeights, setWaveHeights] = useState<number[]>(
    Array.from({ length: 36 }, (_, i) => 20 + ((i * 17) % 55))
  );

  const isSelfPhone = useCallback(
    (candidatePhone?: string | null) => {
      if (!user?.phone || !candidatePhone) return false;
      const own = user.phone.replace(/\D/g, "").slice(-10);
      const cand = candidatePhone.replace(/\D/g, "").slice(-10);
      return Boolean(own && cand && own === cand);
    },
    [user?.phone]
  );

  const loadContacts = useCallback(async () => {
    setIsLoadingContacts(true);
    try {
      const [data, msgList] = await Promise.all([
        api.listContacts("", 0, 50),
        api.listMessages().catch(() => []),
      ]);
      const list: Contact[] = data || [];
      setContacts(list);
      setMessages(msgList || []);
      if (list.length > 0) {
        const externalContacts = list.filter((c) => !isSelfPhone(c.phone));
        const defaultPick = externalContacts[0] || list[0];
        setSelectedContact((prev) => {
          const next = prev && list.some((c: Contact) => c.id === prev.id) ? prev : defaultPick;
          const pref = normalizeLanguageCode(next.preferred_language || user?.preferred_language);
          setSelectedLanguage(pref);
          return next;
        });
      } else {
        setSelectedContact(null);
      }
      if (msgList && msgList.length > 0) {
        setSelectedMessageId((prev) => (prev && msgList.some((m: any) => m.id === prev) ? prev : msgList[0].id));
      }
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
        return;
      }
      setStatusMessage({ type: "error", text: e?.message || "Failed to load contacts." });
    } finally {
      setIsLoadingContacts(false);
    }
  }, [router, user?.preferred_language]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadContacts();
    }
  }, [user, authLoading, router, loadContacts]);

  useEffect(() => {
    if (!callActive || isOnHold) return;
    const interval = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(interval);
  }, [callActive, isOnHold]);

  useEffect(() => {
    if (!callActive || isOnHold) return;
    const interval = setInterval(() => {
      setWaveHeights((prev) => prev.map(() => Math.floor(Math.random() * 75) + 20));
    }, 180);
    return () => clearInterval(interval);
  }, [callActive, isOnHold]);

  const formatCallTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    const hrs = Math.floor(mins / 60);
    return `${hrs.toString().padStart(2, "0")}:${(mins % 60).toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  };

  const playTone = (freq = 440) => {
    if (typeof window === "undefined" || !("AudioContext" in window || "webkitAudioContext" in window)) return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => undefined);
      }
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.15);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.16);
    } catch {
      // Ignore browser WebAudio autoplay/policy restrictions
    }
  };

  const handleKeypadPress = (key: string) => {
    playTone(600 + key.charCodeAt(0) * 10);
    setEnteredDigits((prev) => prev + key);
  };

  const handleStartNewCall = (contact?: Contact) => {
    const target = contact || selectedContact;
    if (!target) {
      setStatusMessage({ type: "error", text: "Please add or select a contact before starting a call." });
      return;
    }
    if (isSelfPhone(target.phone)) {
      setStatusMessage({
        type: "error",
        text: "Call Manager cannot call your own phone number. Select another contact to place a call.",
      });
      return;
    }
    setSelectedContact(target);
    setStatusMessage(null);
    setCallSeconds(0);
    setCallActive(true);
    setIsOnHold(false);
    setIsMuted(false);
    setCallCompletedData(null);
    setEnteredDigits("");
    setTranscriptLines([
      {
        sender: "ai",
        text: `Connected call session with ${target.name} (${target.phone}).`,
        time: "00:00:00"
      }
    ]);
  };

  const handleAddTranscriptNote = (e: React.FormEvent) => {
    e.preventDefault();
    if (!transcriptInput.trim()) return;
    setTranscriptLines((prev) => [
      ...prev,
      {
        sender: "caller",
        text: transcriptInput.trim(),
        time: formatCallTime(callSeconds)
      }
    ]);
    setTranscriptInput("");
  };

  const handleEndCall = async () => {
    if (!selectedContact) return;
    playTone(300);
    setCallActive(false);
    setIsSavingCall(true);
    setStatusMessage(null);

    const fullTranscript = transcriptLines
      .map((l) => `${l.sender === "caller" ? selectedContact.name : "CallMate AI"}: ${l.text}`)
      .join("\n");

    try {
      const savedLog = await api.completeLiveCall({
        contact_id: selectedContact.id,
        recipient_phone: selectedContact.phone,
        duration_seconds: Math.max(1, callSeconds),
        transcript: fullTranscript || `Call completed with ${selectedContact.name}.`,
        summary: `Call with ${selectedContact.name} completed (${Math.max(1, callSeconds)}s).`,
        language: selectedLanguage,
        status: "COMPLETED"
      });
      setCallCompletedData(savedLog);
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to save call record." });
    } finally {
      setIsSavingCall(false);
    }
  };

  const handleDialOutboundNow = async () => {
    if (!selectedContact) {
      setStatusMessage({ type: "error", text: "Please select a contact before placing an outbound call." });
      return;
    }
    if (isSelfPhone(selectedContact.phone)) {
      setStatusMessage({
        type: "error",
        text: "Cannot dial your own linked phone number. Please pick another contact from the list.",
      });
      return;
    }
    if (!explicitConsentConfirmed) {
      setStatusMessage({
        type: "error",
        text: "Please confirm outbound recipient consent authorization before placing an AI call.",
      });
      return;
    }
    setIsDialingOutbound(true);
    setStatusMessage(null);
    try {
      const res = await api.dialCallNow({
        contact_id: selectedContact.id,
        message_id: selectedMessageId ? Number(selectedMessageId) : null,
        timezone: user?.timezone || "Asia/Kolkata",
        language: selectedLanguage,
        voice_identifier: user?.preferred_voice || "alloy",
        call_purpose: callPurpose.trim() || undefined,
        ai_instructions: aiInstructions.trim() || undefined,
        consent_confirmed: true,
        consent_channel: "EXPLICIT_UI_CONSENT",
      });
      setStatusMessage({
        type: "success",
        text: `Outbound call dispatched to ${selectedContact.name} (${res.telephony_session_id || "queued"}) — status: ${res.status}.`,
      });
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to dispatch outbound call." });
    } finally {
      setIsDialingOutbound(false);
    }
  };

  const timeSlots = [
    "9:00 AM", "10:00 AM", "11:00 AM",
    "1:00 PM", "2:00 PM", "3:00 PM",
    "4:00 PM", "5:00 PM", "6:00 PM"
  ];

  const slotTo24Hour = (slot: string) => {
    const [timePart, meridiem] = slot.split(" ");
    let [hours, minutes] = timePart.split(":").map(Number);
    if (meridiem === "PM" && hours !== 12) hours += 12;
    if (meridiem === "AM" && hours === 12) hours = 0;
    return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  };

  const handleSelectSlot = async (slot: string) => {
    if (!selectedContact) {
      setStatusMessage({ type: "error", text: "Please select or add a contact before scheduling a follow-up call." });
      return;
    }
    setIsBookingAppointment(true);
    setStatusMessage(null);
    try {
      const userTz = user?.timezone || "Asia/Kolkata";
      const targetDay = upcomingDays[selectedDayIndex];
      const dateStr = formatDateInputInTz(targetDay.isoDate, userTz);
      const utcIso = zonedDateTimeToUtcIso(dateStr, slotTo24Hour(slot), userTz);

      await api.scheduleCall({
        contact_id: selectedContact.id,
        scheduled_time: utcIso,
        timezone: userTz,
        call_purpose: callPurpose.trim() || undefined,
        ai_instructions: aiInstructions.trim() || undefined,
        language: selectedLanguage,
        voice_identifier: user?.preferred_voice || "alloy",
        consent_confirmed: explicitConsentConfirmed,
        consent_channel: explicitConsentConfirmed ? "EXPLICIT_UI_CONSENT" : "WEB_PORTAL",
      });

      setBookedSlot(slot);
      setStatusMessage({
        type: "success",
        text: `Follow-up call scheduled with ${selectedContact.name} for ${targetDay.label} at ${slot}.`
      });
      if (callActive) {
        setTranscriptLines((prev) => [
          ...prev,
          {
            sender: "ai",
            text: `Scheduled follow-up call for ${slot} on ${targetDay.label}.`,
            time: formatCallTime(callSeconds)
          }
        ]);
      }
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to schedule follow-up call." });
    } finally {
      setIsBookingAppointment(false);
    }
  };

  const getContactInitials = (name: string) => {
    const parts = name.trim().split(" ");
    if (parts.length >= 2) {
      return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  };

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <DashboardSidebar onQuickAddContact={() => setIsAddContactModalOpen(true)} />

      <div className="flex-1 min-w-0 space-y-6">
        {/* Top Control Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl glass-card border border-slate-200/90 dark:border-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-brand-500/10 text-brand-600 flex items-center justify-center">
              <PhoneCall className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm font-bold text-slate-900 dark:text-white">Call Manager</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Manage calls, incoming handling, and follow-up schedules for your contacts
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {contacts.length > 0 ? (
              <select
                aria-label="Select contact"
                value={selectedContact?.id ?? ""}
                onChange={(e) => {
                  const found = contacts.find((c) => c.id === Number(e.target.value));
                  if (found) {
                    setSelectedContact(found);
                    const pref = (found.preferred_language || user?.preferred_language || "en").toLowerCase();
                    if (pref === "en" || pref === "hi" || pref === "kn") {
                      setSelectedLanguage(pref);
                    }
                  }
                }}
                className="text-xs font-semibold px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
              >
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} • {c.phone}{isSelfPhone(c.phone) ? " (Your Phone)" : ""}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="Select call language"
              value={selectedLanguage}
              onChange={(e) => setSelectedLanguage(e.target.value as SupportedLanguageCode)}
              className="text-xs font-semibold px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.code.toUpperCase()} — {l.name}
                </option>
              ))}
            </select>

            {messages.length > 0 && (
              <select
                aria-label="Select outbound message template"
                value={selectedMessageId}
                onChange={(e) => setSelectedMessageId(e.target.value ? Number(e.target.value) : "")}
                className="text-xs font-semibold px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none max-w-[180px]"
              >
                <option value="">Default Greeting</option>
                {messages.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.title}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setIsAddContactModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Contact</span>
            </button>

            {!callActive && selectedContact && (
              <>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300 px-2 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={explicitConsentConfirmed}
                    onChange={(e) => setExplicitConsentConfirmed(e.target.checked)}
                    className="rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Consent Authorized</span>
                </label>
                <button
                  type="button"
                  disabled={isDialingOutbound || !explicitConsentConfirmed || isSelfPhone(selectedContact.phone)}
                  onClick={handleDialOutboundNow}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-xs disabled:opacity-50"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>{isDialingOutbound ? "Dialing..." : "Place AI Call"}</span>
                </button>
                <button
                  type="button"
                  disabled={isSelfPhone(selectedContact.phone)}
                  onClick={() => handleStartNewCall()}
                  className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 shadow-xs disabled:opacity-50"
                >
                  <PhoneCall className="w-3.5 h-3.5" />
                  <span>Start Call</span>
                </button>
              </>
            )}
          </div>
        </div>

        {statusMessage && (
          <div
            className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 ${
              statusMessage.type === "success"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
            }`}
          >
            {statusMessage.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {!isLoadingContacts && selectedContact && (
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                Call Purpose (spoken opening & dashboard label)
              </label>
              <input
                type="text"
                value={callPurpose}
                onChange={(e) => setCallPurpose(e.target.value)}
                placeholder="e.g. Confirm appointment slot or payment follow-up"
                className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-600 dark:text-slate-300 mb-1">
                AI Instructions (multi-provider voice guardrails)
              </label>
              <input
                type="text"
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="e.g. Ask for preferred callback time if unavailable"
                className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}

        {isLoadingContacts ? (
          <div className="py-20 text-center text-xs text-slate-500">Loading your contacts...</div>
        ) : !selectedContact ? (
          <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 flex items-center justify-center mx-auto">
              <User className="w-6 h-6" />
            </div>
            <div className="space-y-1">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">No contacts available yet</h2>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Add a contact to start a live call session or schedule a call.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsAddContactModalOpen(true)}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700"
            >
              <Plus className="w-4 h-4" />
              <span>Add Your First Contact</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* LEFT: CALL SCREEN */}
            <div className="lg:col-span-7 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 sm:p-8 space-y-6 shadow-xs">
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-2">
                  <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-200 dark:border-indigo-800 text-[11px] font-bold text-indigo-700 dark:text-indigo-300">
                    <span
                      className={`w-2 h-2 rounded-full ${
                        callActive && !isOnHold
                          ? "bg-emerald-500 animate-pulse"
                          : isOnHold
                          ? "bg-amber-500"
                          : "bg-slate-400"
                      }`}
                    />
                    <span>{callActive ? (isOnHold ? "ON HOLD" : "LIVE CALL") : "READY"}</span>
                  </div>

                  <div>
                    <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                      {selectedContact.name}
                    </h2>
                    <p className="text-sm font-semibold text-slate-500 dark:text-slate-400">
                      {selectedContact.phone}
                    </p>
                  </div>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <div className="w-14 h-14 rounded-full bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-bold text-lg border border-indigo-200 dark:border-indigo-800">
                    {getContactInitials(selectedContact.name)}
                  </div>
                  <span className="text-xs font-mono font-bold text-slate-700 dark:text-slate-300">
                    {formatCallTime(callSeconds)}
                  </span>
                </div>
              </div>

              {/* Waveform */}
              <div className="py-4 flex items-center justify-center">
                <div className="h-24 w-full flex items-center justify-center gap-1.5 px-2">
                  {waveHeights.map((h, i) => (
                    <div
                      key={i}
                      style={{ height: `${callActive && !isOnHold ? h : 10}%` }}
                      className={`w-1.5 rounded-full transition-all duration-150 ${
                        callActive ? "bg-indigo-600 dark:bg-indigo-400" : "bg-slate-200 dark:bg-slate-800"
                      }`}
                    />
                  ))}
                </div>
              </div>

              {/* Session Transcript */}
              <div className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="flex items-center gap-2 text-xs font-bold text-indigo-700 dark:text-indigo-300">
                  <Sparkles className="w-4 h-4" />
                  <span>Call Notes & Transcript</span>
                </div>

                <div className="space-y-2 max-h-36 overflow-y-auto pr-1 text-xs">
                  {transcriptLines.length === 0 ? (
                    <p className="text-slate-400 italic">Click &ldquo;Start Call&rdquo; to begin logging session notes and call duration.</p>
                  ) : (
                    transcriptLines.map((line, idx) => (
                      <div key={idx} className="flex items-baseline justify-between gap-4 text-slate-800 dark:text-slate-200">
                        <p className="leading-relaxed">
                          <span className="font-bold mr-1.5">{line.sender === "ai" ? "CallMate:" : `${selectedContact.name}:`}</span>
                          {line.text}
                        </p>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">{line.time}</span>
                      </div>
                    ))
                  )}
                </div>

                {callActive && (
                  <form onSubmit={handleAddTranscriptNote} className="flex items-center gap-2 pt-1">
                    <input
                      type="text"
                      value={transcriptInput}
                      onChange={(e) => setTranscriptInput(e.target.value)}
                      placeholder="Add live call note to transcript..."
                      className="flex-1 px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs outline-none"
                    />
                    <button
                      type="submit"
                      className="p-2 rounded-xl bg-indigo-600 text-white hover:bg-indigo-700"
                      title="Add note"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                )}
              </div>

              {showKeypad && (
                <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-3">
                  <div className="flex items-center justify-between text-xs text-slate-500">
                    <span className="font-bold">Keypad Input:</span>
                    <span className="font-mono font-bold text-indigo-600">{enteredDigits || "—"}</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 max-w-xs mx-auto">
                    {["1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "0", "#"].map((digit) => (
                      <button
                        key={digit}
                        type="button"
                        onClick={() => handleKeypadPress(digit)}
                        className="py-2.5 rounded-xl bg-white dark:bg-slate-700 border border-slate-200 dark:border-slate-600 font-bold text-sm hover:bg-indigo-50"
                      >
                        {digit}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Call Controls */}
              <div className="pt-2 flex items-center justify-center gap-6 sm:gap-10">
                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => { playTone(450); setIsMuted(!isMuted); }}
                    disabled={!callActive}
                    className={`w-12 h-12 rounded-full flex items-center justify-center border transition-all disabled:opacity-40 ${
                      isMuted ? "bg-rose-100 border-rose-300 text-rose-600" : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    {isMuted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  </button>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isMuted ? "Muted" : "Mute"}</span>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => { playTone(550); setShowKeypad(!showKeypad); }}
                    disabled={!callActive}
                    className="w-12 h-12 rounded-full flex items-center justify-center border bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 disabled:opacity-40"
                  >
                    <Grid className="w-5 h-5" />
                  </button>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">Keypad</span>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => { playTone(400); setIsOnHold(!isOnHold); }}
                    disabled={!callActive}
                    className={`w-12 h-12 rounded-full flex items-center justify-center border disabled:opacity-40 ${
                      isOnHold ? "bg-amber-100 border-amber-300 text-amber-700" : "bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700"
                    }`}
                  >
                    <Pause className="w-5 h-5" />
                  </button>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">{isOnHold ? "Resume" : "Hold"}</span>
                </div>

                <div className="flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    disabled={isSavingCall || (!callActive && isSelfPhone(selectedContact.phone))}
                    onClick={callActive ? handleEndCall : () => handleStartNewCall()}
                    className={`w-12 h-12 rounded-full flex items-center justify-center text-white shadow-md disabled:opacity-45 ${
                      callActive ? "bg-rose-600 hover:bg-rose-700" : "bg-emerald-600 hover:bg-emerald-700"
                    }`}
                  >
                    {callActive ? <PhoneOff className="w-5 h-5" /> : <PhoneCall className="w-5 h-5" />}
                  </button>
                  <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                    {isSavingCall ? "Saving..." : callActive ? "End Call" : "Start Call"}
                  </span>
                </div>
              </div>
            </div>

            {/* RIGHT: FOLLOW-UP SCHEDULER + CONTACT DETAILS */}
            <div className="lg:col-span-5 space-y-6">
              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4 shadow-xs">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center">
                      <Calendar className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Quick Follow-up Call</h3>
                      <p className="text-xs text-slate-500">Pick a date and time to schedule</p>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 overflow-x-auto pt-1">
                  {upcomingDays.map((item, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => {
                        setSelectedDayIndex(idx);
                        setBookedSlot(null);
                      }}
                      className={`flex flex-col items-center py-2 px-3 rounded-xl transition-all ${
                        selectedDayIndex === idx
                          ? "bg-indigo-600 text-white shadow-sm"
                          : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      }`}
                    >
                      <span className="text-[10px] font-bold">{item.day}</span>
                      <span className="text-sm font-extrabold">{item.dateNum}</span>
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {timeSlots.map((slot) => {
                    const isBooked = bookedSlot === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => handleSelectSlot(slot)}
                        disabled={isBookingAppointment}
                        className={`py-2 px-2 rounded-xl text-xs font-bold transition-all flex flex-col items-center justify-center min-h-[44px] ${
                          isBooked
                            ? "bg-indigo-600 text-white shadow-sm"
                            : "bg-slate-50 dark:bg-slate-800/80 hover:bg-indigo-50 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700"
                        }`}
                      >
                        <span>{slot}</span>
                        {isBooked && (
                          <span className="text-[10px] flex items-center gap-0.5 text-indigo-100">
                            <Check className="w-3 h-3" /> Scheduled
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-6 space-y-4 shadow-xs">
                <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">Selected Contact</h3>
                <div className="flex items-start gap-3.5">
                  <div className="w-11 h-11 rounded-full bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300 flex items-center justify-center font-extrabold text-sm shrink-0">
                    {getContactInitials(selectedContact.name)}
                  </div>
                  <div className="space-y-1 min-w-0 flex-1 text-xs">
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white truncate">{selectedContact.name}</h4>
                    <p className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-slate-400" />
                      <span>{selectedContact.phone}</span>
                    </p>
                    {selectedContact.email && (
                      <p className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5 truncate">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <span>{selectedContact.email}</span>
                      </p>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {callCompletedData && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
            <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 max-w-lg w-full p-6 space-y-4 shadow-2xl">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 dark:text-white">Call Saved to History</h3>
                  <p className="text-xs text-slate-500">Logged with duration and summary</p>
                </div>
              </div>
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Contact:</span>
                  <span className="font-bold">{selectedContact?.name} ({selectedContact?.phone})</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">Duration:</span>
                  <span className="font-bold">{callCompletedData.duration_seconds}s</span>
                </div>
                <div className="pt-2 border-t border-slate-200 dark:border-slate-700">
                  <span className="font-bold block mb-1">Summary:</span>
                  <p className="text-slate-600 dark:text-slate-300">{callCompletedData.summary}</p>
                </div>
              </div>
              <div className="flex justify-end gap-3">
                <Link href="/history" className="px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700">
                  View History
                </Link>
                <button
                  type="button"
                  onClick={() => setCallCompletedData(null)}
                  className="px-5 py-2 rounded-xl text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700"
                >
                  Done
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {isAddContactModalOpen && (
        <ContactFormModal
          isOpen={isAddContactModalOpen}
          onClose={() => setIsAddContactModalOpen(false)}
          onSaveSuccess={(newContact) => {
            setIsAddContactModalOpen(false);
            loadContacts();
            setSelectedContact(newContact);
          }}
        />
      )}
    </div>
  );
}
