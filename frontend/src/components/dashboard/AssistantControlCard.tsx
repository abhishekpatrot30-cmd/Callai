"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  Mic,
  MicOff,
  Send,
  PhoneCall,
  PhoneOff,
  MessageSquare,
  Upload,
  Globe,
  Loader2,
  AlertCircle,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  ASSISTANT_LANGUAGE_OPTIONS,
  detectClientLanguage,
  getSpeechLocale,
  normalizeLanguageCode,
  type AssistantLanguageOption,
} from "@/lib/languages";
import { acquireMicrophoneStream, useMicrophonePermission } from "@/lib/use-microphone-permission";
import AIOrb from "./AIOrb";
import AIStatusIndicator, { type AIAssistantState } from "./AIStatusIndicator";
import VoiceWaveform from "./VoiceWaveform";

export type SupportedLangOption = AssistantLanguageOption;

const LANGUAGE_OPTIONS = ASSISTANT_LANGUAGE_OPTIONS.map((l) => ({
  code: l.code,
  label: l.label,
  speechLang: l.speechLocale,
}));

interface AssistantControlCardProps {
  assistantName: string;
  aiOnline: boolean;
  activeProviderLabel?: string;
  aiState: AIAssistantState;
  onStateChange: (next: AIAssistantState) => void;
  defaultLanguage?: string;
  timezone?: string;
  onVoiceSessionStateChange?: (session: {
    active: boolean;
    muted: boolean;
    startedAt: number | null;
    lastTranscript: string;
  }) => void;
  liveSessionActive: boolean;
  liveSessionMuted: boolean;
  onToggleEndLiveCall: () => void;
}

export default function AssistantControlCard({
  assistantName,
  aiOnline,
  activeProviderLabel,
  aiState,
  onStateChange,
  defaultLanguage = "en",
  timezone = "Asia/Kolkata",
  onVoiceSessionStateChange,
  liveSessionActive,
  liveSessionMuted,
  onToggleEndLiveCall,
}: AssistantControlCardProps) {
  const reduceMotion = useReducedMotion();
  const [selectedLang, setSelectedLang] = useState<SupportedLangOption>("auto");
  const [hasCustomLang, setHasCustomLang] = useState(false);

  useEffect(() => {
    if (!hasCustomLang) {
      setSelectedLang("auto");
    }
  }, [defaultLanguage, hasCustomLang]);
  const [prompt, setPrompt] = useState("");
  const [replyText, setReplyText] = useState<string | null>(null);
  const [replyLangCode, setReplyLangCode] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [conversationId, setConversationId] = useState<string | undefined>(undefined);
  const [isSending, setIsSending] = useState(false);

  const recognitionRef = useRef<any>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const {
    micPermission,
    micError,
    isCheckingMic,
    requestMicrophoneAccess,
    clearMicError,
  } = useMicrophonePermission();

  const resolveBackendLanguage = (lang: SupportedLangOption): AssistantLanguageOption => {
    return lang;
  };

  const speakReply = (text: string, lang: string) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window) || liveSessionMuted) {
      onStateChange(aiOnline ? "ready" : "offline");
      return;
    }
    window.speechSynthesis.cancel();
    const utt = new SpeechSynthesisUtterance(text);
    const resolved = lang === "auto" ? detectClientLanguage(text, normalizeLanguageCode(defaultLanguage)) : lang;
    utt.lang = getSpeechLocale(resolved);
    onStateChange("speaking");
    utt.onend = () => onStateChange(aiOnline ? "ready" : "offline");
    utt.onerror = () => onStateChange(aiOnline ? "ready" : "offline");
    window.speechSynthesis.speak(utt);
  };

  const sendTextCommand = async (rawMessage?: string, speakOut: boolean = false) => {
    const clean = (rawMessage ?? prompt).trim();
    if (!clean || isSending) return;
    setErrorText(null);
    setIsSending(true);
    onStateChange("thinking");

    try {
      const res = await api.sendAssistantCommand({
        message: clean,
        conversation_id: conversationId,
        language: resolveBackendLanguage(selectedLang),
        timezone,
      });
      setConversationId(res.conversation_id);
      const reply = res.assistant_message?.content || "";
      const replyLang = res.assistant_message?.language || resolveBackendLanguage(selectedLang);
      setReplyText(reply);
      setReplyLangCode(String(replyLang).toUpperCase());
      if (!rawMessage) setPrompt("");
      if (onVoiceSessionStateChange && liveSessionActive) {
        onVoiceSessionStateChange({
          active: true,
          muted: liveSessionMuted,
          startedAt: Date.now(),
          lastTranscript: `You: ${clean}\n${assistantName}: ${reply}`,
        });
      }
      if (speakOut && reply) {
        speakReply(reply, replyLang);
      } else {
        onStateChange(aiOnline ? "ready" : "offline");
      }
    } catch (err: any) {
      setErrorText(err?.message || "Unable to get a response from AI Assistant.");
      onStateChange("error");
    } finally {
      setIsSending(false);
    }
  };

  const handleVoiceInput = async () => {
    clearMicError();
    setErrorText(null);

    if (aiState === "listening" && recognitionRef.current) {
      recognitionRef.current.stop();
      onStateChange(aiOnline ? "ready" : "offline");
      return;
    }

    const granted = await requestMicrophoneAccess();
    if (!granted) {
      onStateChange("error");
      return;
    }

    const SpeechRecognition =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognition) {
      if (typeof MediaRecorder === "undefined") {
        audioInputRef.current?.click();
        return;
      }
      try {
        const stream = await acquireMicrophoneStream();
        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(stream);
        onStateChange("listening");
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          const blob = new Blob(chunks, { type: "audio/webm" });
          if (blob.size === 0) {
            onStateChange(aiOnline ? "ready" : "offline");
            return;
          }
          onStateChange("processing");
          try {
            const fd = new FormData();
            fd.append("file", blob, "voice.webm");
            fd.append("language", resolveBackendLanguage(selectedLang));
            if (conversationId) fd.append("conversation_id", conversationId);
            const res = await api.sendAssistantVoice(fd);
            setConversationId(res.command_result?.conversation_id);
            const reply = res.command_result?.assistant_message?.content || "";
            setReplyText(reply);
            if (reply) speakReply(reply, selectedLang);
            else onStateChange(aiOnline ? "ready" : "offline");
          } catch (err: any) {
            setErrorText(err?.message || "Voice processing failed.");
            onStateChange("error");
          }
        };
        recorder.start();
        setTimeout(() => {
          if (recorder.state === "recording") recorder.stop();
        }, 4500);
      } catch {
        setErrorText("Could not record audio from microphone.");
        onStateChange("error");
      }
      return;
    }

    const langMeta = LANGUAGE_OPTIONS.find((l) => l.code === selectedLang);
    const rec = new SpeechRecognition();
    rec.lang = langMeta?.speechLang || "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = async (evt: any) => {
      const transcript = evt?.results?.[0]?.[0]?.transcript?.trim();
      if (transcript) {
        setPrompt(transcript);
        await sendTextCommand(transcript, true);
      } else {
        onStateChange(aiOnline ? "ready" : "offline");
      }
    };
    rec.onerror = () => {
      setErrorText("Could not capture speech clearly. Try again or upload audio.");
      onStateChange("error");
    };
    rec.onend = () => {
      if (aiState === "listening") {
        onStateChange(aiOnline ? "ready" : "offline");
      }
    };
    recognitionRef.current = rec;
    onStateChange("listening");
    rec.start();
  };

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorText(null);
    onStateChange("processing");
    try {
      const fd = new FormData();
      fd.append("file", file, file.name || "voice.webm");
      fd.append("language", resolveBackendLanguage(selectedLang));
      if (conversationId) fd.append("conversation_id", conversationId);
      const res = await api.sendAssistantVoice(fd);
      setConversationId(res.command_result?.conversation_id);
      const reply = res.command_result?.assistant_message?.content || "";
      setReplyText(reply);
      onStateChange(aiOnline ? "ready" : "offline");
    } catch (err: any) {
      setErrorText(err?.message || "Voice upload failed.");
      onStateChange("error");
    }
  };

  const handleStartConversation = async () => {
    onToggleEndLiveCall();
    if (!liveSessionActive) {
      await handleVoiceInput();
    } else if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      onStateChange(aiOnline ? "ready" : "offline");
    }
  };

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.32, delay: reduceMotion ? 0 : 0.05 }}
      className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 sm:p-7 shadow-sm hover:border-[#B7F34A]/60 transition-colors space-y-5"
    >
      {/* Top Row: Orb + Assistant Meta + Language Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="flex items-center gap-4 sm:gap-5">
          <AIOrb state={aiState} />

          <div className="space-y-1.5 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-lg sm:text-xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
                {assistantName}
              </h3>
              <AIStatusIndicator
                state={aiState}
                detail={aiOnline ? undefined : "Offline"}
              />
            </div>
            <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
              {aiOnline
                ? `Connected${activeProviderLabel ? ` via ${activeProviderLabel}` : ""} • Voice & text ready`
                : "Backend AI providers offline — local rules active"}
            </p>
            <VoiceWaveform state={aiState} />
          </div>
        </div>

        {/* Controls: Start Conversation, Language Selector, Open Chat */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex items-center">
            <Globe className="w-3.5 h-3.5 text-[#566156] dark:text-[#A0A69D] absolute left-3 pointer-events-none" />
            <select
              value={selectedLang}
              onChange={(e) => {
                setHasCustomLang(true);
                setSelectedLang(e.target.value as SupportedLangOption);
              }}
              aria-label="Assistant language"
              className="pl-8 pr-3 py-2 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] focus:outline-none focus:border-[#B7F34A]"
            >
              {LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            onClick={handleStartConversation}
            className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold transition-all active:scale-95 ${
              liveSessionActive
                ? "bg-rose-500 text-white hover:bg-rose-600"
                : "bg-[#B7F34A] text-[#090B0A] hover:brightness-95 shadow-sm"
            }`}
          >
            {liveSessionActive ? (
              <>
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End Conversation</span>
              </>
            ) : (
              <>
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Start Conversation</span>
              </>
            )}
          </button>

          <Link
            href="/assistant"
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>Text Chat</span>
          </Link>
        </div>
      </div>

      {/* Voice + Quick Text Command Bar */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          sendTextCommand();
        }}
        className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleVoiceInput}
            disabled={isCheckingMic}
            aria-label={aiState === "listening" ? "Stop voice input" : "Start voice input"}
            className={`p-3 rounded-xl border transition-all active:scale-95 ${
              aiState === "listening"
                ? "bg-[#B7F34A] text-[#090B0A] border-[#B7F34A]"
                : micPermission === "denied"
                ? "bg-rose-500/10 text-rose-500 border-rose-500/40"
                : "bg-[#F6F8F4] dark:bg-[#111411] border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A]"
            }`}
          >
            {aiState === "listening" ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            title="Upload voice note"
            aria-label="Upload audio clip"
            className="p-3 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] hover:text-[#172017] dark:hover:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
          >
            <Upload className="w-4 h-4" />
          </button>
          <input
            ref={audioInputRef}
            type="file"
            accept="audio/*"
            capture="user"
            onChange={handleAudioFileUpload}
            className="hidden"
          />
        </div>

        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder="Ask CallMate AI to check missed calls, answer rules, or schedule a call..."
          className="flex-1 px-4 py-2.5 rounded-xl text-xs sm:text-sm bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] placeholder:text-[#A0A69D] focus:outline-none focus:border-[#B7F34A]"
        />

        <button
          type="submit"
          disabled={isSending || !prompt.trim()}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] hover:opacity-90 disabled:opacity-45 transition-all active:scale-95"
        >
          {isSending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>{isSending ? "Thinking..." : "Send"}</span>
        </button>
      </form>

      {/* Quick Interactive Action Prompts */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { label: "Call my contact now", cmd: "Call from my contacts" },
          { label: "Upcoming calls", cmd: "Show my upcoming calls" },
          { label: "Recent calls", cmd: "Show my call history" },
          { label: "List contacts", cmd: "Show my contacts" },
        ].map((chip) => (
          <motion.button
            key={chip.label}
            type="button"
            whileHover={reduceMotion ? undefined : { y: -1 }}
            whileTap={reduceMotion ? undefined : { scale: 0.97 }}
            disabled={isSending}
            onClick={() => {
              setPrompt(chip.cmd);
              sendTextCommand(chip.cmd);
            }}
            className="px-3 py-1.5 rounded-full text-[11px] font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#566156] dark:text-[#A0A69D] hover:border-[#B7F34A] hover:text-[#172017] dark:hover:text-[#F5F7F2] transition-colors disabled:opacity-50"
          >
            {chip.label}
          </motion.button>
        ))}
      </div>

      {(micError || errorText) && (
        <div
          role="alert"
          className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{micError || errorText}</span>
        </div>
      )}

      {replyText && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-xs sm:text-sm text-[#172017] dark:text-[#F5F7F2] whitespace-pre-wrap leading-relaxed space-y-1.5"
        >
          {replyLangCode && (
            <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              <span>{assistantName} Reply</span>
              <span className="px-2 py-0.5 rounded-full bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A]">
                Language: {replyLangCode}
              </span>
            </div>
          )}
          <div>{replyText}</div>
        </motion.div>
      )}
    </motion.section>
  );
}
