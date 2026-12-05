"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Bot,
  Send,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Globe,
  Clock,
  PhoneCall,
  Sparkles,
  Plus,
  Trash2,
  MessageSquare,
  ShieldCheck,
  Mic,
  MicOff,
  Bell,
  Brain,
  Mail,
  MessageCircle,
  CheckCheck,
} from "lucide-react";
import { api } from "@/lib/api";
import type {
  AssistantActionPreview,
  AssistantMemory,
  ConversationMessage,
  ConversationSummary,
  MessageDispatch,
  NotificationItem,
  UserPreference,
} from "@/types/assistant";

interface AssistantChatProps {
  preference: UserPreference | null;
}

const EXAMPLE_PROMPTS = [
  "Show my upcoming calls",
  "Why did my last call fail?",
  "Call Rahul tomorrow at 10 AM in Kannada",
  "Create a weekly customer reminder",
  "Send an email to Meera regarding invoice confirmation",
  "Send SMS to Meera about appointment at 5 PM",
  "Prepare a follow-up message in Hindi",
];

const SPEECH_LOCALE_MAP: Record<"en" | "hi" | "kn", string> = {
  en: "en-IN",
  hi: "hi-IN",
  kn: "kn-IN",
};

export default function AssistantChat({ preference }: AssistantChatProps) {
  const [language, setLanguage] = useState<"en" | "hi" | "kn">(
    (preference?.preferred_language as "en" | "hi" | "kn") || "en"
  );
  const [sidebarTab, setSidebarTab] = useState<"sessions" | "memory" | "alerts">("sessions");

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string | null>(null);
  const [messages, setMessages] = useState<ConversationMessage[]>([]);
  const [memories, setMemories] = useState<AssistantMemory[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [dispatches, setDispatches] = useState<MessageDispatch[]>([]);

  const [newMemoryKey, setNewMemoryKey] = useState("");
  const [newMemoryContent, setNewMemoryContent] = useState("");
  const [newMemoryCategory, setNewMemoryCategory] = useState<"instruction" | "contact_note" | "schedule_rule">("instruction");

  const [input, setInput] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isLoadingSide, setIsLoadingSide] = useState(true);
  const [confirmingMsgId, setConfirmingMsgId] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);

  useEffect(() => {
    if (preference?.preferred_language) {
      setLanguage(preference.preferred_language);
    }
  }, [preference]);

  const loadWorkspaceData = useCallback(async () => {
    setIsLoadingSide(true);
    try {
      const [convList, memList, notifRes, dispList] = await Promise.all([
        api.listConversations().catch(() => []),
        api.listAssistantMemories(false).catch(() => []),
        api.listNotifications({ limit: 15 }).catch(() => ({ items: [], total: 0, unread_count: 0 })),
        api.listMessageDispatches().catch(() => []),
      ]);
      setConversations(convList);
      setMemories(memList);
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unread_count);
      setDispatches(dispList);
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to load assistant workspace.");
    } finally {
      setIsLoadingSide(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();
  }, [loadWorkspaceData]);

  const selectConversation = async (convId: string) => {
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const detail = await api.getConversation(convId);
      setActiveConvId(detail.id);
      setMessages(detail.messages || []);
    } catch (err: any) {
      setErrorBanner(err.message || "Could not load conversation.");
    }
  };

  const handleNewConversation = () => {
    setActiveConvId(null);
    setMessages([]);
    setErrorBanner(null);
    setSuccessBanner(null);
  };

  const handleDeleteConversation = async (convId: string) => {
    try {
      await api.deleteConversation(convId);
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      if (activeConvId === convId) {
        handleNewConversation();
      }
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to delete conversation.");
    }
  };

  const handleSend = async (promptText?: string) => {
    const text = (promptText ?? input).trim();
    if (!text || isSending) return;
    setIsSending(true);
    setErrorBanner(null);
    setSuccessBanner(null);

    try {
      const res = await api.sendAssistantCommand({
        message: text,
        conversation_id: activeConvId || undefined,
        language,
        timezone: preference?.timezone || "Asia/Kolkata",
      });
      setActiveConvId(res.conversation_id);
      setMessages((prev) => [...prev, res.user_message, res.assistant_message]);
      if (!promptText) setInput("");
      await loadWorkspaceData();
    } catch (err: any) {
      setErrorBanner(err.message || "Assistant could not process that request.");
    } finally {
      setIsSending(false);
    }
  };

  const handleVoiceToggle = async () => {
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const SpeechRecognition =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognition) {
      setErrorBanner("Browser Speech Recognition is unavailable here. Type your command or upload audio in Voice Studio.");
      return;
    }

    setErrorBanner(null);
    setSuccessBanner(null);
    const rec = new SpeechRecognition();
    rec.lang = SPEECH_LOCALE_MAP[language];
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onresult = async (event: any) => {
      const spoken = event?.results?.[0]?.[0]?.transcript?.trim();
      setIsListening(false);
      if (!spoken) return;
      setInput(spoken);
      setIsSending(true);
      try {
        const fd = new FormData();
        fd.append("transcript_hint", spoken);
        fd.append("language", language);
        if (activeConvId) fd.append("conversation_id", activeConvId);
        const res = await api.sendAssistantVoice(fd);
        setActiveConvId(res.command_result.conversation_id);
        setMessages((prev) => [
          ...prev,
          res.command_result.user_message,
          res.command_result.assistant_message,
        ]);
        setInput("");
        await loadWorkspaceData();
      } catch (err: any) {
        setErrorBanner(err.message || "Voice command failed.");
      } finally {
        setIsSending(false);
      }
    };
    rec.onerror = () => {
      setIsListening(false);
      setErrorBanner("Could not capture microphone speech. Please check browser microphone permission.");
    };
    rec.onend = () => setIsListening(false);

    recognitionRef.current = rec;
    setIsListening(true);
    rec.start();
  };

  const handleConfirm = async (msgId: string, confirmed: boolean) => {
    setConfirmingMsgId(msgId);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const res = await api.confirmAssistantAction({ message_id: msgId, confirmed });
      setMessages((prev) =>
        prev.map((m) => (m.id === msgId ? { ...m, action_status: res.action_status } : m))
      );
      setSuccessBanner(res.summary);
      await loadWorkspaceData();
    } catch (err: any) {
      setErrorBanner(err.message || "Could not complete action confirmation.");
    } finally {
      setConfirmingMsgId(null);
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemoryKey.trim() || !newMemoryContent.trim()) return;
    try {
      await api.createAssistantMemory({
        category: newMemoryCategory,
        memory_key: newMemoryKey.trim(),
        content: newMemoryContent.trim(),
        approved_by_user: true,
      });
      setNewMemoryKey("");
      setNewMemoryContent("");
      setSuccessBanner("Approved memory saved.");
      await loadWorkspaceData();
    } catch (err: any) {
      setErrorBanner(err.message || "Could not save memory.");
    }
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await api.deleteAssistantMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to delete memory.");
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
      setUnreadCount(0);
    } catch (err: any) {
      setErrorBanner(err.message || "Failed to update notifications.");
    }
  };

  const assistantName = preference?.assistant_name || "CallMate";
  const effectiveTimezone = preference?.timezone || "Asia/Kolkata";

  const renderPreviewCard = (msg: ConversationMessage) => {
    const preview: AssistantActionPreview | null | undefined = msg.action_preview;
    if (!preview) return null;
    if (
      !["SCHEDULE_CALL", "CREATE_AUTOMATION", "SEND_EMAIL", "SEND_SMS"].includes(
        preview.action_type
      )
    ) {
      return null;
    }

    const isPending = msg.action_status === "PENDING_CONFIRMATION" && preview.can_execute;
    const isEmail = preview.action_type === "SEND_EMAIL";
    const isSms = preview.action_type === "SEND_SMS";
    const HeaderIcon = isEmail ? Mail : isSms ? MessageCircle : PhoneCall;

    return (
      <div className="mt-3 p-3.5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 space-y-2.5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-900 dark:text-white">
            <HeaderIcon className="w-4 h-4 text-brand-500" />
            <span>
              {preview.action_type === "CREATE_AUTOMATION"
                ? `Automation Proposal (${preview.frequency || "WEEKLY"})`
                : isEmail
                ? "Email Proposal"
                : isSms
                ? "SMS Proposal"
                : "Call Schedule Proposal"}
            </span>
          </div>
          <span
            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
              msg.action_status === "EXECUTED"
                ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                : msg.action_status === "CANCELLED" || msg.action_status === "BLOCKED"
                ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
            }`}
          >
            {msg.action_status}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
          <div>
            <span className="text-slate-400">Contact:</span>{" "}
            <strong className="text-slate-900 dark:text-white">
              {preview.contact_name || "Unmatched"}
            </strong>{" "}
            {isEmail
              ? preview.data?.recipient_email
                ? `(${preview.data.recipient_email})`
                : ""
              : preview.contact_phone
              ? `(${preview.contact_phone})`
              : ""}
          </div>
          <div>
            <span className="text-slate-400">Language / TZ:</span>{" "}
            <strong className="uppercase">{preview.language}</strong> · {preview.timezone}
          </div>
        </div>

        {preview.suggested_message_content && (
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              {isEmail ? "Draft Email Body" : isSms ? "Draft SMS" : "Draft Script"}
            </p>
            <p>{preview.suggested_message_content}</p>
          </div>
        )}

        {preview.blocking_reason && (
          <div className="flex items-start gap-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{preview.blocking_reason}</span>
          </div>
        )}

        {isPending && (
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              disabled={confirmingMsgId === msg.id}
              onClick={() => handleConfirm(msg.id, true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 disabled:opacity-50 transition-all"
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>
                {confirmingMsgId === msg.id
                  ? "Processing..."
                  : isEmail
                  ? "Confirm & Send Email"
                  : isSms
                  ? "Confirm & Send SMS"
                  : "Confirm & Schedule"}
              </span>
            </button>
            <button
              type="button"
              disabled={confirmingMsgId === msg.id}
              onClick={() => handleConfirm(msg.id, false)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 transition-all"
            >
              <XCircle className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Unified Context Panel: Sessions / Approved Memory / Notifications & Dispatches */}
      <div className="xl:col-span-4 glass-card p-4 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-3 h-fit">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-2xl bg-slate-100 dark:bg-slate-900/70">
          <button
            type="button"
            onClick={() => setSidebarTab("sessions")}
            className={`flex items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-bold transition-colors ${
              sidebarTab === "sessions"
                ? "bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-300 shadow-xs"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Chats</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab("memory")}
            className={`flex items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-bold transition-colors ${
              sidebarTab === "memory"
                ? "bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-300 shadow-xs"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Memory</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarTab("alerts")}
            className={`flex items-center justify-center gap-1 py-2 rounded-xl text-[11px] font-bold transition-colors ${
              sidebarTab === "alerts"
                ? "bg-white dark:bg-slate-800 text-brand-600 dark:text-brand-300 shadow-xs"
                : "text-slate-500 hover:text-slate-800"
            }`}
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Alerts</span>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full bg-rose-500 text-white text-[9px] leading-none">
                {unreadCount}
              </span>
            )}
          </button>
        </div>

        {sidebarTab === "sessions" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-bold text-slate-700 dark:text-slate-200 uppercase tracking-wider">
                Conversation History
              </h2>
              <button
                type="button"
                onClick={handleNewConversation}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-semibold bg-brand-50 dark:bg-brand-950/50 text-brand-600 dark:text-brand-300"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New</span>
              </button>
            </div>
            {isLoadingSide ? (
              <p className="text-xs text-slate-500 py-4 text-center">Loading sessions...</p>
            ) : conversations.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No saved sessions yet. Send a command to start.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-96 overflow-y-auto pr-1">
                {conversations.map((conv) => (
                  <div
                    key={conv.id}
                    className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-2xl border transition-all ${
                      conv.id === activeConvId
                        ? "bg-brand-50/80 dark:bg-brand-950/40 border-brand-300 dark:border-brand-700"
                        : "bg-white/60 dark:bg-slate-900/40 border-slate-200/70 dark:border-slate-800"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => selectConversation(conv.id)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {conv.title}
                      </p>
                      <p className="text-[10px] text-slate-500 uppercase mt-0.5">
                        {conv.language} · {new Date(conv.updated_at).toLocaleDateString()}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteConversation(conv.id)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                      aria-label="Delete session"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {sidebarTab === "memory" && (
          <div className="space-y-3">
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Only instructions you explicitly save here are remembered. Call transcripts are never auto-saved.
            </p>
            <form onSubmit={handleAddMemory} className="space-y-2">
              <select
                value={newMemoryCategory}
                onChange={(e) => setNewMemoryCategory(e.target.value as any)}
                className="w-full px-3 py-1.5 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              >
                <option value="instruction">Calling Instruction</option>
                <option value="contact_note">Contact Note</option>
                <option value="schedule_rule">Schedule Preference</option>
              </select>
              <input
                type="text"
                placeholder="Label (e.g. greeting_style)"
                value={newMemoryKey}
                onChange={(e) => setNewMemoryKey(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              />
              <textarea
                rows={2}
                placeholder="Instruction content..."
                value={newMemoryContent}
                onChange={(e) => setNewMemoryContent(e.target.value)}
                className="w-full px-3 py-1.5 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
              />
              <button
                type="submit"
                className="w-full py-1.5 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500"
              >
                Approve & Save Memory
              </button>
            </form>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {memories.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4">No approved memories yet.</p>
              ) : (
                memories.map((m) => (
                  <div
                    key={m.id}
                    className="p-2.5 rounded-2xl bg-white/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 flex items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] font-bold text-slate-900 dark:text-white truncate">
                        {m.memory_key}
                      </p>
                      <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">
                        {m.content}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleDeleteMemory(m.id)}
                      className="p-1 text-slate-400 hover:text-rose-600"
                      aria-label="Delete memory"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {sidebarTab === "alerts" && (
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200">
                Notifications & Results
              </span>
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-600 dark:text-brand-300"
                >
                  <CheckCheck className="w-3.5 h-3.5" /> Mark all read
                </button>
              )}
            </div>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {notifications.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-4">No notifications yet.</p>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.id}
                    className={`p-2.5 rounded-2xl border text-xs ${
                      n.is_read
                        ? "bg-white/50 dark:bg-slate-900/30 border-slate-200/70 dark:border-slate-800"
                        : "bg-brand-50/70 dark:bg-brand-950/40 border-brand-200 dark:border-brand-800"
                    }`}
                  >
                    <p className="font-bold text-slate-900 dark:text-white">{n.title}</p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5">{n.message}</p>
                  </div>
                ))
              )}
            </div>
            {dispatches.length > 0 && (
              <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1.5">
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  Recent Email / SMS Dispatches
                </p>
                {dispatches.slice(0, 4).map((d) => (
                  <div key={d.id} className="text-[11px] flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span className="truncate">
                      [{d.channel}] {d.recipient}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">{d.status}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Unified Chat + Voice Command Console */}
      <div className="xl:col-span-8 glass-card p-5 rounded-3xl border border-slate-200 dark:border-slate-800 flex flex-col min-h-[560px]">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center shadow-glow">
              <Bot className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                {assistantName} Unified Assistant
              </h2>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {effectiveTimezone}
                </span>
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3 text-emerald-500" /> Consent & Confirmation Gated
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Globe className="w-4 h-4 text-slate-400" />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as "en" | "hi" | "kn")}
              aria-label="Assistant language"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
            >
              <option value="en">English (EN)</option>
              <option value="hi">Hindi (HI)</option>
              <option value="kn">Kannada (KN)</option>
            </select>
            <Link
              href="/settings"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold text-brand-600 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 hover:bg-brand-100 transition-colors"
            >
              Settings & Inbound
            </Link>
          </div>
        </div>

        {errorBanner && (
          <div className="mt-3 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorBanner}</span>
          </div>
        )}

        {successBanner && (
          <div className="mt-3 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner}</span>
          </div>
        )}

        <div className="flex-1 py-4 space-y-3 overflow-y-auto max-h-[430px]">
          {messages.length === 0 ? (
            <div className="py-8 text-center space-y-4">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-brand-50 dark:bg-brand-950/50 text-brand-600 dark:text-brand-300 text-xs font-semibold">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Ask by chat or microphone in EN / HI / KN</span>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                {EXAMPLE_PROMPTS.map((example) => (
                  <button
                    key={example}
                    type="button"
                    onClick={() => handleSend(example)}
                    className="px-3 py-2 rounded-2xl text-xs font-medium bg-slate-100 dark:bg-slate-800/80 hover:bg-brand-50 dark:hover:bg-brand-950/50 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 transition-colors"
                  >
                    {example}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => {
              const isUser = msg.role === "user";
              return (
                <div key={msg.id} className={`flex ${isUser ? "justify-end" : "justify-start"}`}>
                  <div
                    className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                      isUser
                        ? "bg-gradient-to-r from-brand-600 to-indigo-600 text-white"
                        : "bg-slate-100/90 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700"
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.content}</p>
                    {!isUser && renderPreviewCard(msg)}
                  </div>
                </div>
              );
            })
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="pt-3 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-2"
        >
          <button
            type="button"
            onClick={handleVoiceToggle}
            aria-label={isListening ? "Stop listening" : "Voice command"}
            className={`p-2.5 rounded-2xl border transition-all ${
              isListening
                ? "bg-rose-500 text-white border-rose-500 animate-pulse"
                : "bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:text-brand-600"
            }`}
          >
            {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Call Rahul tomorrow at 10 AM in Kannada, email Meera, or ask about failed calls..."
            className="flex-1 px-4 py-2.5 rounded-2xl text-xs sm:text-sm bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-brand-500"
          />
          <button
            type="submit"
            disabled={isSending || !input.trim()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-2xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 disabled:opacity-50 transition-all"
          >
            <Send className="w-4 h-4" />
            <span>{isSending ? "Working..." : "Send"}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
