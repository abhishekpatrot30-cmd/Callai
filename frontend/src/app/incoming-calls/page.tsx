"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  PhoneIncoming,
  RefreshCw,
  AlertCircle,
  Clock,
  ShieldCheck,
  Voicemail,
  Volume2,
  Square,
  Mic,
  MicOff,
  Send,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { getSpeechLangTag } from "@/lib/timezone";
import { acquireMicrophoneStream } from "@/lib/use-microphone-permission";
import DashboardSidebar from "@/components/DashboardSidebar";
import InboundRouteCard from "@/components/assistant/InboundRouteCard";
import CallDetailModal from "@/components/CallDetailModal";

export default function IncomingCallsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const [inboundLogs, setInboundLogs] = useState<any[]>([]);
  const [voicemails, setVoicemails] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);

  // Playback state for saved voicemails
  const [playingId, setPlayingId] = useState<number | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  // Record / test a voicemail or missed incoming call
  const [showRecordBox, setShowRecordBox] = useState(false);
  const [vmCallerName, setVmCallerName] = useState("");
  const [vmCallerPhone, setVmCallerPhone] = useState("");
  const [vmMessage, setVmMessage] = useState("");
  const [isRecordingVm, setIsRecordingVm] = useState(false);
  const [isSavingVm, setIsSavingVm] = useState(false);
  const [vmFeedback, setVmFeedback] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopPlayback = () => {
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
    setPlayingId(null);
  };

  useEffect(() => {
    return () => {
      stopPlayback();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }
    };
  }, []);

  const loadInboundLogs = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const [data, vmList] = await Promise.all([
        api.listCallHistory({ direction: "INBOUND", limit: 50 }),
        api.listVoicemails().catch(() => []),
      ]);
      setInboundLogs(data || []);
      setVoicemails(vmList || []);
    } catch (err: any) {
      setError(err?.message || "Failed to load incoming calls.");
    } finally {
      setIsLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadInboundLogs();
    }
  }, [user, authLoading, router, loadInboundLogs]);

  const handlePlayVoicemail = async (vm: any) => {
    if (playingId === vm.id) {
      stopPlayback();
      return;
    }
    stopPlayback();

    if (vm.audio_asset_id) {
      try {
        const url = await api.fetchAudioBlobUrl(vm.audio_asset_id);
        blobUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        setPlayingId(vm.id);
        audio.onended = () => stopPlayback();
        audio.onerror = () => stopPlayback();
        await audio.play();
        return;
      } catch {
        stopPlayback();
      }
    }

    if (vm.voicemail_url && String(vm.voicemail_url).startsWith("http")) {
      try {
        const audio = new Audio(vm.voicemail_url);
        audioRef.current = audio;
        setPlayingId(vm.id);
        audio.onended = () => stopPlayback();
        audio.onerror = () => stopPlayback();
        await audio.play();
        return;
      } catch {
        stopPlayback();
      }
    }

    const spokenText = vm.transcript || vm.summary || "";
    if (spokenText && typeof window !== "undefined" && "speechSynthesis" in window) {
      const utt = new SpeechSynthesisUtterance(spokenText);
      utt.lang = getSpeechLangTag(vm.language);
      setPlayingId(vm.id);
      utt.onend = () => stopPlayback();
      utt.onerror = () => stopPlayback();
      window.speechSynthesis.speak(utt);
    }
  };

  const handleRecordVoicemailAudio = async () => {
    setVmFeedback(null);
    if (isRecordingVm && recorderRef.current) {
      recorderRef.current.stop();
      setIsRecordingVm(false);
      return;
    }

    try {
      const stream = await acquireMicrophoneStream();
      streamRef.current = stream;
      const chunks: BlobPart[] = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;
      setIsRecordingVm(true);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        setIsRecordingVm(false);
        const blob = new Blob(chunks, { type: "audio/webm" });
        if (blob.size === 0) return;

        setIsSavingVm(true);
        try {
          const fd = new FormData();
          fd.append("file", blob, "voicemail.webm");
          fd.append("caller_phone", vmCallerPhone.trim() || "Unknown");
          fd.append("caller_name", vmCallerName.trim());
          fd.append("language", user?.preferred_language || "en");
          if (vmMessage.trim()) fd.append("transcript_hint", vmMessage.trim());
          await api.saveVoicemail(fd);
          setVmMessage("");
          setVmFeedback("Voicemail audio & AI response saved.");
          await loadInboundLogs();
        } catch (err: any) {
          setError(err?.message || "Failed to save voicemail recording.");
        } finally {
          setIsSavingVm(false);
        }
      };
      recorder.start();
    } catch (err: any) {
      setIsRecordingVm(false);
      setError(err?.message || "Microphone unavailable for voicemail recording.");
    }
  };

  const handleSaveTextVoicemail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vmMessage.trim() || isSavingVm) return;
    setIsSavingVm(true);
    setVmFeedback(null);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("caller_phone", vmCallerPhone.trim() || "Unknown");
      fd.append("caller_name", vmCallerName.trim());
      fd.append("language", user?.preferred_language || "en");
      fd.append("transcript_hint", vmMessage.trim());
      await api.saveVoicemail(fd);
      setVmMessage("");
      setVmCallerName("");
      setVmCallerPhone("");
      setShowRecordBox(false);
      setVmFeedback("Voicemail & AI auto-response saved.");
      await loadInboundLogs();
    } catch (err: any) {
      setError(err?.message || "Could not save voicemail.");
    } finally {
      setIsSavingVm(false);
    }
  };

  if (authLoading || !user) return null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <DashboardSidebar />
        <main className="flex-1 min-w-0 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
                <PhoneIncoming className="w-6 h-6 text-indigo-600" />
                Incoming Calls & Voicemail AI
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                When you cannot answer, CallMate AI picks up automatically, talks with callers warmly, and saves voice recordings & summaries here.
              </p>
            </div>
            <button
              type="button"
              onClick={loadInboundLogs}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>
          </div>

          <InboundRouteCard onRoutesChanged={loadInboundLogs} />

          {/* Voicemails & Unanswered Calls Auto-Handled by AI */}
          <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Voicemail className="w-4 h-4 text-brand-600" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Saved Voicemails & Auto-Answered Calls ({voicemails.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setShowRecordBox((prev) => !prev)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300 border border-brand-200 dark:border-brand-800"
              >
                {showRecordBox ? "Close Recorder" : "Record Voicemail"}
              </button>
            </div>

            {vmFeedback && (
              <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 text-xs text-emerald-700 dark:text-emerald-300">
                {vmFeedback}
              </div>
            )}

            {showRecordBox && (
              <form
                onSubmit={handleSaveTextVoicemail}
                className="p-4 rounded-2xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-3"
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={vmCallerName}
                    onChange={(e) => setVmCallerName(e.target.value)}
                    placeholder="Caller name (optional)"
                    className="px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  />
                  <input
                    type="text"
                    value={vmCallerPhone}
                    onChange={(e) => setVmCallerPhone(e.target.value)}
                    placeholder="Caller phone (+91...)"
                    className="px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                  />
                </div>
                <textarea
                  rows={2}
                  value={vmMessage}
                  onChange={(e) => setVmMessage(e.target.value)}
                  placeholder="Spoken voicemail note (or use Record Voice below)..."
                  className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isSavingVm}
                    onClick={handleRecordVoicemailAudio}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold ${
                      isRecordingVm
                        ? "bg-rose-600 text-white animate-pulse"
                        : "bg-slate-900 dark:bg-slate-800 text-white"
                    }`}
                  >
                    {isRecordingVm ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                    <span>{isRecordingVm ? "Stop & Save Recording" : "Record Voice Audio"}</span>
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingVm || !vmMessage.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{isSavingVm ? "Saving..." : "Save Voicemail"}</span>
                  </button>
                </div>
              </form>
            )}

            {voicemails.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No voicemails or unanswered AI-handled calls yet.
              </p>
            ) : (
              <div className="space-y-3">
                {voicemails.map((vm) => (
                  <div
                    key={vm.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {vm.contact?.name || vm.recipient_phone}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">{vm.recipient_phone}</span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                          {vm.call_outcome || "VOICEMAIL"}
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handlePlayVoicemail(vm)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300"
                        >
                          {playingId === vm.id ? <Square className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                          <span>{playingId === vm.id ? "Stop" : "Listen"}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setSelectedCallId(vm.id)}
                          className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 hover:underline"
                        >
                          Details
                        </button>
                      </div>
                    </div>
                    {vm.summary && (
                      <p className="text-xs text-slate-700 dark:text-slate-200">{vm.summary}</p>
                    )}
                    {vm.transcript && (
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-pre-wrap bg-slate-50 dark:bg-slate-900/60 p-2.5 rounded-xl">
                        {vm.transcript}
                      </p>
                    )}
                    <div className="flex items-center gap-3 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(vm.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                      </span>
                      <span>Duration: {Math.round(vm.voicemail_duration_seconds || vm.duration_seconds || 0)}s</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Incoming Call Activity
              </h2>
              <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" /> Webhook Signature Protected
              </span>
            </div>

            {error && (
              <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {isLoading ? (
              <p className="text-xs text-slate-500 py-8 text-center">Loading incoming calls...</p>
            ) : inboundLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-8 text-center">
                No incoming calls recorded yet.
              </p>
            ) : (
              <div className="space-y-3">
                {inboundLogs.map((log) => (
                  <button
                    key={log.id}
                    type="button"
                    onClick={() => setSelectedCallId(log.id)}
                    className="w-full text-left p-4 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-brand-400 bg-white/60 dark:bg-slate-900/40 transition-colors space-y-1.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-slate-900 dark:text-white">
                          {log.contact?.name || log.recipient_phone}
                        </span>
                        <span className="text-[11px] font-mono text-slate-500">{log.recipient_phone}</span>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                        {log.call_outcome || log.status}
                      </span>
                    </div>
                    {log.summary && (
                      <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{log.summary}</p>
                    )}
                    <div className="flex items-center gap-3 text-[11px] text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(log.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}
                      </span>
                      <span>Lang: {(log.language || "en").toUpperCase()}</span>
                      <span>Duration: {Math.round(log.duration_seconds || 0)}s</span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </main>
      </div>
      <CallDetailModal callLogId={selectedCallId} onClose={() => setSelectedCallId(null)} onRetrySuccess={loadInboundLogs} />
    </div>
  );
}
