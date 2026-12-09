"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  X,
  Phone,
  Clock,
  Calendar,
  Sparkles,
  FileText,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
  Play,
  Pause,
  Volume2,
  CheckSquare,
  Shield,
  Radio,
  ExternalLink,
  User,
  Building2,
  Mail,
  Hash
} from "lucide-react";
import { api } from "@/lib/api";
import { getSpeechLangTag } from "@/lib/timezone";

interface CallDetailModalProps {
  callLogId: number | null;
  onClose: () => void;
  onRetrySuccess?: () => void;
}

function parseActionItems(raw?: string | null): string[] {
  if (!raw || !raw.trim()) return [];
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed.map((item) => String(item).trim()).filter(Boolean);
    }
  } catch {
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
      try {
        const normalized = trimmed.replace(/'/g, '"');
        const parsed = JSON.parse(normalized);
        if (Array.isArray(parsed)) {
          return parsed.map((item) => String(item).trim()).filter(Boolean);
        }
      } catch {
        // Fall through to plain text display
      }
    }
  }
  return [trimmed];
}

export default function CallDetailModal({ callLogId, onClose, onRetrySuccess }: CallDetailModalProps) {
  const [detail, setDetail] = useState<any | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [retryFeedback, setRetryFeedback] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Audio Playback state
  const [isPlaying, setIsPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (callLogId) {
      setRetryFeedback(null);
      loadDetail(callLogId);
    } else {
      setDetail(null);
      setRetryFeedback(null);
      stopAudio();
    }
    return () => {
      stopAudio();
    };
  }, [callLogId]);

  // Live refresh while call is active so user can watch AI conversation in real time
  useEffect(() => {
    if (!callLogId) return;
    const st = String(detail?.status || "").toUpperCase();
    if (st !== "IN_PROGRESS" && st !== "RINGING" && st !== "INITIATING") return;
    const timer = setInterval(async () => {
      try {
        const fresh = await api.getCallDetail(callLogId);
        setDetail(fresh);
      } catch {
        // ignore transient polling failure
      }
    }, 3000);
    return () => clearInterval(timer);
  }, [callLogId, detail?.status]);

  const stopAudio = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (blobUrlRef.current) {
      window.URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setIsPlaying(false);
    setPlayProgress(0);
  };

  const loadDetail = async (id: number) => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getCallDetail(id);
      setDetail(data);
    } catch (err: any) {
      console.error("Failed to load call detail:", err);
      setError(err.message || "Failed to load comprehensive call record.");
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = async () => {
    if (!detail) return;
    setRetrying(true);
    setRetryFeedback(null);
    try {
      await api.retryCall(detail.id);
      setRetryFeedback({ type: "success", text: "Call successfully requeued for dispatch!" });
      if (onRetrySuccess) onRetrySuccess();
      setTimeout(() => {
        loadDetail(detail.id);
      }, 1000);
    } catch (e: any) {
      setRetryFeedback({ type: "error", text: e.message || "Failed to requeue call." });
    } finally {
      setRetrying(false);
    }
  };

  const handleSummarize = async () => {
    if (!detail) return;
    setSummarizing(true);
    setRetryFeedback(null);
    try {
      await api.summarizeCallLog(detail.id);
      setRetryFeedback({ type: "success", text: "AI summary and action items generated." });
      await loadDetail(detail.id);
      if (onRetrySuccess) onRetrySuccess();
    } catch (e: any) {
      setRetryFeedback({ type: "error", text: e.message || "Failed to summarize call." });
    } finally {
      setSummarizing(false);
    }
  };

  const toggleAudioPlayback = async () => {
    if (isPlaying) {
      stopAudio();
      return;
    }

    const audioAssetId = detail?.audio_asset_id || detail?.schedule?.audio_asset_id;
    if (audioAssetId) {
      try {
        const url = await api.fetchAudioBlobUrl(audioAssetId);
        blobUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        setIsPlaying(true);
        setPlayProgress(5);
        audio.ontimeupdate = () => {
          if (audio.duration > 0) {
            setPlayProgress(Math.min(100, (audio.currentTime / audio.duration) * 100));
          }
        };
        audio.onended = () => stopAudio();
        audio.onerror = () => stopAudio();
        await audio.play();
        return;
      } catch {
        stopAudio();
      }
    }

    if (detail?.voicemail_url && String(detail.voicemail_url).startsWith("http")) {
      try {
        const audio = new Audio(detail.voicemail_url);
        audioRef.current = audio;
        setIsPlaying(true);
        setPlayProgress(5);
        audio.ontimeupdate = () => {
          if (audio.duration > 0) {
            setPlayProgress(Math.min(100, (audio.currentTime / audio.duration) * 100));
          }
        };
        audio.onended = () => stopAudio();
        audio.onerror = () => stopAudio();
        await audio.play();
        return;
      } catch {
        stopAudio();
      }
    }

    const textToSpeak =
      detail?.transcript ||
      detail?.message?.content ||
      detail?.summary ||
      `Call with ${detail?.contact?.name || detail?.recipient_phone}. Status: ${detail?.status}. Duration: ${Math.round(detail?.duration_seconds || 0)} seconds.`;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(textToSpeak);
      utterance.lang = getSpeechLangTag(detail?.language || detail?.message?.language || detail?.schedule?.language);
      utterance.rate = 1.0;
      utterance.pitch = 1.0;

      setIsPlaying(true);
      setPlayProgress(10);

      const estimatedDuration = Math.max(4, Math.min(30, textToSpeak.length / 15));
      const interval = 100;
      const step = (interval / (estimatedDuration * 1000)) * 100;

      timerRef.current = setInterval(() => {
        setPlayProgress((prev) => {
          if (prev >= 98) {
            return 98;
          }
          return prev + step;
        });
      }, interval);

      utterance.onend = () => {
        stopAudio();
      };

      utterance.onerror = () => {
        stopAudio();
      };

      window.speechSynthesis.speak(utterance);
    } else {
      setRetryFeedback({
        type: "error",
        text: "Speech playback is not supported in this browser.",
      });
    }
  };

  if (!callLogId) return null;

  const formatDateTime = (dateStr?: string) => {
    if (!dateStr) return "N/A";
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString("en-IN", {
        weekday: "short",
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: true
      });
    } catch {
      return dateStr;
    }
  };

  const formatDuration = (seconds?: number) => {
    if (seconds === undefined || seconds === null) return "0s";
    const mins = Math.floor(seconds / 60);
    const secs = Math.round(seconds % 60);
    if (mins === 0) return `${secs}s`;
    return `${mins}m ${secs}s`;
  };

  // Timeline progression state calculation
  const getTimelineSteps = (status: string) => {
    const isCompleted = status === "COMPLETED";
    const isFailed = status === "FAILED";
    const isInProgress = status === "IN_PROGRESS";
    const isCancelled = status === "CANCELLED";
    const isLiveDirect = detail?.telephony_provider === "live_console";

    return [
      { key: "SCHEDULED", label: isLiveDirect ? "Console Ready" : "Scheduled", done: true, current: false },
      { key: "QUEUED", label: "Queued", done: !isCancelled, current: status === "QUEUED" },
      { key: "INITIATING", label: "Initiating", done: !isCancelled, current: status === "INITIATING" },
      {
        key: "IN_PROGRESS",
        label: "In Progress",
        done: isCompleted || isFailed,
        current: isInProgress
      },
      {
        key: "OUTCOME",
        label: isFailed ? "Failed" : isCancelled ? "Cancelled" : "Completed",
        done: isCompleted || isFailed || isCancelled,
        current: isCompleted || isFailed,
        failed: isFailed,
        cancelled: isCancelled
      }
    ];
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/70 backdrop-blur-sm animate-in fade-in">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto shadow-2xl relative flex flex-col">
        {/* Header */}
        <div className="sticky top-0 z-10 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-brand-600 to-indigo-600 text-white flex items-center justify-center shadow-md">
              <Phone className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white">
                  Call Record #{callLogId}
                </h3>
                {detail?.status && (
                  <span
                    className={`text-[10px] uppercase font-extrabold px-2.5 py-0.5 rounded-full border ${
                      detail.status === "COMPLETED"
                        ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : detail.status === "FAILED"
                        ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300"
                        : detail.status === "IN_PROGRESS"
                        ? "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 animate-pulse"
                        : "bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    {detail.status}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Verified provider telemetry, duration audit, and AI conversation details
              </p>
            </div>
          </div>

          <button
            onClick={() => {
              stopAudio();
              onClose();
            }}
            className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 space-y-6 flex-1">
          {loading ? (
            <div className="py-20 text-center space-y-3">
              <div className="w-8 h-8 border-3 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto" />
              <p className="text-xs text-slate-500 font-medium">Fetching verified call metadata...</p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-xl bg-rose-50 text-rose-800 border border-rose-200 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          ) : detail ? (
            <>
              {retryFeedback && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                    retryFeedback.type === "success"
                      ? "bg-brand-50 border-brand-200 text-brand-800 dark:bg-brand-950/40 dark:text-brand-300"
                      : "bg-rose-50 border-rose-200 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                  }`}
                >
                  {retryFeedback.type === "success" ? (
                    <CheckCircle2 className="w-4 h-4 text-brand-600" />
                  ) : (
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                  )}
                  <span>{retryFeedback.text}</span>
                </div>
              )}

              {/* Status Progression Timeline (Phase 8 Requirement) */}
              <div className="bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-3 flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-brand-500" />
                  Telephony Status Progression
                </p>
                <div className="flex items-center justify-between gap-1 relative">
                  <div className="absolute top-1/2 left-4 right-4 h-0.5 bg-slate-200 dark:bg-slate-700 -translate-y-1/2 -z-0" />
                  {getTimelineSteps(detail.status).map((step, idx) => (
                    <div key={idx} className="relative z-10 flex flex-col items-center text-center">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-all shadow-sm ${
                          step.failed
                            ? "bg-rose-500 text-white"
                            : step.cancelled
                            ? "bg-slate-400 text-white"
                            : step.done
                            ? "bg-emerald-500 text-white"
                            : step.current
                            ? "bg-amber-500 text-white animate-bounce"
                            : "bg-slate-200 dark:bg-slate-700 text-slate-500"
                        }`}
                      >
                        {step.failed ? "✕" : step.done ? "✓" : idx + 1}
                      </div>
                      <span className="text-[10px] font-bold text-slate-600 dark:text-slate-300 mt-1.5 whitespace-nowrap">
                        {step.label}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Contact & Carrier Information Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Contact Card */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <User className="w-4 h-4 text-brand-500" />
                    Target Contact
                  </div>
                  <div>
                    <h4 className="text-sm font-extrabold text-slate-900 dark:text-white">
                      {detail.contact?.name || "Direct Dial"}
                    </h4>
                    <p className="text-xs text-slate-600 dark:text-slate-300 font-mono flex items-center gap-1.5 mt-0.5">
                      <Phone className="w-3 h-3 text-slate-400" />
                      {detail.recipient_phone}
                    </p>
                    {detail.contact?.organization && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-1">
                        <Building2 className="w-3 h-3 text-slate-400" />
                        {detail.contact.organization}
                      </p>
                    )}
                    {detail.contact?.email && (
                      <p className="text-xs text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mt-0.5">
                        <Mail className="w-3 h-3 text-slate-400" />
                        {detail.contact.email}
                      </p>
                    )}
                  </div>
                </div>

                {/* Telephony Session Details */}
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
                    <Shield className="w-4 h-4 text-indigo-500" />
                    Carrier Telephony Session
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between items-center py-0.5 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Provider:</span>
                      <span className="font-bold text-slate-800 dark:text-slate-200 uppercase">
                        {detail.telephony_provider || "TWILIO"}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-0.5 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Carrier SID:</span>
                      <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 truncate max-w-[170px]">
                        {detail.telephony_call_sid || "N/A"}
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-0.5 border-b border-slate-100 dark:border-slate-800">
                      <span className="text-slate-500">Recorded Duration:</span>
                      <span className="font-bold text-slate-900 dark:text-white">
                        {formatDuration(detail.duration_seconds)} ({detail.duration_seconds?.toFixed(1) || 0}s)
                      </span>
                    </div>
                    <div className="flex justify-between items-center py-0.5">
                      <span className="text-slate-500">Dispatched At:</span>
                      <span className="text-slate-700 dark:text-slate-300 text-[11px]">
                        {formatDateTime(detail.created_at)}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Provider Failure Reason if Failed */}
              {detail.status === "FAILED" && (
                <div className="p-4 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/50 space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-rose-500" />
                    Telephony Diagnostic & Failure Reason
                  </h4>
                  <p className="text-xs text-rose-900 dark:text-rose-200 font-mono">
                    {detail.failure_reason || "The telephony carrier reported a connection failure, busy line, or unanswered call."}
                  </p>
                </div>
              )}

              {/* Audio Playback Player */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-gradient-to-r from-brand-50/50 to-indigo-50/50 dark:from-slate-800/40 dark:to-slate-800/40 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-800 dark:text-slate-200">
                    <Volume2 className="w-4 h-4 text-brand-600" />
                    <span>Audio Playback & Synthesis</span>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {formatDuration(detail.duration_seconds)}
                  </span>
                </div>

                {/* Player Controls & Waveform Simulation */}
                <div className="flex items-center gap-3">
                  <button
                    onClick={toggleAudioPlayback}
                    className="w-10 h-10 rounded-full bg-brand-600 hover:bg-brand-700 text-white flex items-center justify-center transition-transform active:scale-95 shadow-md flex-shrink-0"
                    title={isPlaying ? "Pause audio playback" : "Play call audio playback"}
                  >
                    {isPlaying ? <Pause className="w-4 h-4 fill-white" /> : <Play className="w-4 h-4 fill-white ml-0.5" />}
                  </button>

                  <div className="flex-1 space-y-1">
                    <div className="w-full bg-slate-200 dark:bg-slate-700 h-2 rounded-full overflow-hidden">
                      <div
                        className="bg-brand-600 h-full rounded-full transition-all duration-100"
                        style={{ width: `${playProgress}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>{isPlaying ? "Playing synthesis..." : "Ready to play"}</span>
                      <span>Web Speech & Telephony Audio</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Message Details */}
              {detail.message && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                      Associated Message Template
                    </h4>
                    <span className="text-[11px] font-bold uppercase text-brand-600 dark:text-brand-400">
                      {detail.message.language || detail.language || "en"}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    {detail.message.title}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 whitespace-pre-wrap leading-relaxed">
                    {detail.message.content}
                  </p>
                </div>
              )}

              {/* AI Executive Summary */}
              {detail.summary && (
                <div className="p-4 rounded-xl bg-brand-50/70 dark:bg-brand-950/40 border border-brand-100 dark:border-brand-900/50 space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-brand-700 dark:text-brand-300 flex items-center gap-1.5">
                    <Sparkles className="w-4 h-4 text-brand-500" />
                    AI Executive Summary
                  </h4>
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 leading-relaxed">
                    {detail.summary}
                  </p>
                </div>
              )}

              {/* AI Full Dialogue Transcript */}
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5 mb-2">
                  <FileText className="w-3.5 h-3.5 text-slate-400" />
                  Full Conversation Dialogue
                </h4>
                <div className="p-4 rounded-xl bg-slate-100/70 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-800 dark:text-slate-200 font-mono leading-relaxed whitespace-pre-wrap max-h-48 overflow-y-auto">
                  {detail.transcript || "No transcription captured for this call."}
                </div>
              </div>

              {/* Action Items */}
              {parseActionItems(detail.action_items).length > 0 && (
                <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/70 dark:bg-slate-900/70 space-y-1.5">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5">
                    <CheckSquare className="w-4 h-4 text-emerald-500" />
                    Follow-up Action Items
                  </h4>
                  <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc list-inside">
                    {parseActionItems(detail.action_items).map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : null}
        </div>

        {/* Modal Footer Actions */}
        <div className="sticky bottom-0 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {detail && (
              <button
                onClick={handleSummarize}
                disabled={summarizing}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 transition-all shadow-sm disabled:opacity-50"
              >
                <Sparkles className={`w-3.5 h-3.5 ${summarizing ? "animate-spin" : ""}`} />
                {summarizing ? "Analyzing..." : "Generate AI Summary"}
              </button>
            )}
            {detail?.status === "FAILED" && (
              <button
                onClick={handleRetry}
                disabled={retrying}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 transition-all shadow-sm disabled:opacity-50"
              >
                <RotateCcw className={`w-3.5 h-3.5 ${retrying ? "animate-spin" : ""}`} />
                {retrying ? "Requeuing Call..." : "Retry Failed Call"}
              </button>
            )}
            {detail && (
              <Link
                href={detail.contact_id ? `/automations/create?contactId=${detail.contact_id}` : "/automations/create"}
                onClick={() => {
                  stopAudio();
                  onClose();
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100 transition-all"
              >
                <Calendar className="w-3.5 h-3.5" />
                Schedule Follow-Up
              </Link>
            )}
          </div>

          <button
            onClick={() => {
              stopAudio();
              onClose();
            }}
            className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

