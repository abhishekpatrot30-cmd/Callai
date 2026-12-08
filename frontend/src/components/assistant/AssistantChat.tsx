"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import {
  Bot,
  Send,
  CheckCircle2,
  XCircle,
  AlertCircle,
  Globe,
  PhoneCall,
  PhoneOff,
  Volume2,
  VolumeX,
  Plus,
  Trash2,
  MessageSquare,
  Mic,
  MicOff,
  Bell,
  Brain,
  Mail,
  MessageCircle,
  CheckCheck,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import {
  ASSISTANT_LANGUAGE_OPTIONS,
  detectClientLanguage,
  getSpeechLocale,
  normalizeLanguageCode,
  type AssistantLanguageOption,
} from "@/lib/languages";
import {
  acquireMicrophoneStream,
  useMicrophonePermission,
} from "@/lib/use-microphone-permission";
import AIOrb from "@/components/dashboard/AIOrb";
import VoiceWaveform from "@/components/dashboard/VoiceWaveform";
import AIStatusIndicator, { type AIAssistantState } from "@/components/dashboard/AIStatusIndicator";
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

export default function AssistantChat({ preference }: AssistantChatProps) {
  const [language, setLanguage] = useState<AssistantLanguageOption>("auto");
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
  const [savedContacts, setSavedContacts] = useState<Array<{ id: number; name: string; phone: string }>>([]);
  const [overrideContactMap, setOverrideContactMap] = useState<Record<string, number>>({});
  const [overrideMessageMap, setOverrideMessageMap] = useState<Record<string, string>>({});
  const [retryContactMap, setRetryContactMap] = useState<Record<string, number>>({});
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);
  const [isInVoiceCall, setIsInVoiceCall] = useState(false);
  const [voiceCallPhase, setVoiceCallPhase] = useState<"idle" | "listening" | "thinking" | "speaking">("idle");
  const [isCallMuted, setIsCallMuted] = useState(false);
  const [isSpeakerMuted, setIsSpeakerMuted] = useState(false);
  const [callSeconds, setCallSeconds] = useState(0);

  const recognitionRef = useRef<any>(null);
  const audioUploadRef = useRef<HTMLInputElement | null>(null);
  const callRecorderRef = useRef<MediaRecorder | null>(null);
  const callActiveRef = useRef(false);
  const callMutedRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const activeConvIdRef = useRef<string | null>(null);
  const languageRef = useRef<AssistantLanguageOption>(language);
  const autoCallTriggeredRef = useRef(false);
  const {
    micPermission,
    micError,
    isCheckingMic,
    requestMicrophoneAccess,
    clearMicError,
  } = useMicrophonePermission();

  const handleAudioFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setErrorBanner(null);
    setSuccessBanner(null);
    setIsSending(true);
    try {
      const fd = new FormData();
      fd.append("file", file, file.name || "voice.webm");
      fd.append("language", language);
      if (activeConvId) fd.append("conversation_id", activeConvId);
      const res = await api.sendAssistantVoice(fd);
      setActiveConvId(res.command_result.conversation_id);
      setMessages((prev) => [
        ...prev,
        res.command_result.user_message,
        res.command_result.assistant_message,
      ]);
      await loadWorkspaceData();
    } catch (err: any) {
      setErrorBanner(err?.message || "Could not process uploaded audio.");
    } finally {
      setIsSending(false);
    }
  };

  useEffect(() => {
    if (preference?.preferred_language && language === "auto") {
      // Keep auto-detect active so user can converse in any of the 7 languages; preference acts as fallback.
      return;
    }
  }, [preference, language]);

  useEffect(() => {
    activeConvIdRef.current = activeConvId;
  }, [activeConvId]);

  useEffect(() => {
    languageRef.current = language;
  }, [language]);

  useEffect(() => {
    callMutedRef.current = isCallMuted;
  }, [isCallMuted]);

  useEffect(() => {
    speakerMutedRef.current = isSpeakerMuted;
  }, [isSpeakerMuted]);

  useEffect(() => {
    if (!isInVoiceCall) {
      setCallSeconds(0);
      return;
    }
    const timer = setInterval(() => {
      setCallSeconds((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isInVoiceCall]);

  const formatCallDuration = (totalSecs: number) => {
    const mins = Math.floor(totalSecs / 60);
    const secs = totalSecs % 60;
    return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const stopSpeechOutput = useCallback(() => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore synthesis cancel errors
      }
    }
  }, []);

  const speakText = useCallback(
    (text: string, langCode: string): Promise<void> => {
      return new Promise((resolve) => {
        if (
          speakerMutedRef.current ||
          !text.trim() ||
          typeof window === "undefined" ||
          !("speechSynthesis" in window)
        ) {
          resolve();
          return;
        }

        stopSpeechOutput();
        const utterance = new SpeechSynthesisUtterance(text);
        const resolvedCode =
          langCode === "auto"
            ? detectClientLanguage(text, normalizeLanguageCode(preference?.preferred_language))
            : normalizeLanguageCode(langCode, normalizeLanguageCode(preference?.preferred_language));
        const locale = getSpeechLocale(resolvedCode);
        utterance.lang = locale;
        utterance.rate = 1.0;

        try {
          const voices = window.speechSynthesis.getVoices();
          const matched =
            voices.find((v) => v.lang.toLowerCase() === locale.toLowerCase()) ||
            voices.find((v) => v.lang.toLowerCase().startsWith(resolvedCode));
          if (matched) utterance.voice = matched;
        } catch {
          // Use browser default voice
        }

        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(fallbackTimer);
          resolve();
        };

        const fallbackTimer = setTimeout(
          finish,
          Math.min(25000, Math.max(3000, text.length * 85))
        );
        utterance.onend = finish;
        utterance.onerror = finish;
        window.speechSynthesis.speak(utterance);
      });
    },
    [stopSpeechOutput]
  );

  const endVoiceCall = useCallback(() => {
    callActiveRef.current = false;
    setIsInVoiceCall(false);
    setVoiceCallPhase("idle");
    setIsCallMuted(false);
    setIsListening(false);
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
    if (callRecorderRef.current && callRecorderRef.current.state === "recording") {
      try {
        callRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    stopSpeechOutput();
  }, [stopSpeechOutput]);

  useEffect(() => {
    return () => {
      callActiveRef.current = false;
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
        } catch {
          // Ignore
        }
      }
    };
  }, []);

  const loadWorkspaceData = useCallback(async () => {
    setIsLoadingSide(true);
    try {
      const [convList, memList, notifRes, dispList, contactList] = await Promise.all([
        api.listConversations().catch(() => []),
        api.listAssistantMemories(false).catch(() => []),
        api.listNotifications({ limit: 15 }).catch(() => ({ items: [], total: 0, unread_count: 0 })),
        api.listMessageDispatches().catch(() => []),
        api.listContacts("", 0, 50).catch(() => []),
      ]);
      setConversations(convList);
      setMemories(memList);
      setNotifications(notifRes.items);
      setUnreadCount(notifRes.unread_count);
      setDispatches(dispList);
      setSavedContacts(
        Array.isArray(contactList)
          ? contactList.map((c: any) => ({ id: c.id, name: c.name, phone: c.phone }))
          : []
      );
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
    clearMicError();
    if (isListening && recognitionRef.current) {
      recognitionRef.current.stop();
      setIsListening(false);
      return;
    }

    const granted = await requestMicrophoneAccess();
    if (!granted) {
      return;
    }

    const SpeechRecognition =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognition) {
      if (typeof MediaRecorder === "undefined") {
        audioUploadRef.current?.click();
        return;
      }
      setErrorBanner(null);
      setSuccessBanner(null);
      try {
        const stream = await acquireMicrophoneStream();
        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(stream);
        setIsListening(true);
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          setIsListening(false);
          const blob = new Blob(chunks, { type: "audio/webm" });
          if (blob.size === 0) return;
          setIsSending(true);
          try {
            const fd = new FormData();
            fd.append("file", blob, "voice.webm");
            fd.append("language", language);
            if (activeConvId) fd.append("conversation_id", activeConvId);
            const res = await api.sendAssistantVoice(fd);
            setActiveConvId(res.command_result.conversation_id);
            setMessages((prev) => [
              ...prev,
              res.command_result.user_message,
              res.command_result.assistant_message,
            ]);
            await loadWorkspaceData();
          } catch (err: any) {
            setErrorBanner(err.message || "Voice command failed.");
          } finally {
            setIsSending(false);
          }
        };
        recorder.start();
        setTimeout(() => {
          if (recorder.state === "recording") recorder.stop();
        }, 4500);
      } catch {
        setIsListening(false);
        setErrorBanner("Could not record audio from microphone.");
      }
      return;
    }

    setErrorBanner(null);
    setSuccessBanner(null);
    const rec = new SpeechRecognition();
    rec.lang =
      language === "auto"
        ? getSpeechLocale(preference?.preferred_language || "en")
        : getSpeechLocale(language);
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

  const runVoiceCallTurn = useCallback(async () => {
    if (!callActiveRef.current) return;
    if (callMutedRef.current) {
      setVoiceCallPhase("idle");
      return;
    }

    const currentLang = languageRef.current;
    const SpeechRecognition =
      typeof window !== "undefined"
        ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
        : null;

    if (!SpeechRecognition) {
      if (typeof MediaRecorder === "undefined") {
        setErrorBanner("Live call requires SpeechRecognition or MediaRecorder in Chrome/Edge on localhost.");
        endVoiceCall();
        return;
      }
      try {
        const stream = await acquireMicrophoneStream();
        const chunks: BlobPart[] = [];
        const recorder = new MediaRecorder(stream);
        callRecorderRef.current = recorder;
        setVoiceCallPhase("listening");
        setIsListening(true);
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) chunks.push(e.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          setIsListening(false);
          if (!callActiveRef.current) return;
          const blob = new Blob(chunks, { type: "audio/webm" });
          if (blob.size === 0) {
            setTimeout(() => runVoiceCallTurn(), 300);
            return;
          }
          setVoiceCallPhase("thinking");
          try {
            const fd = new FormData();
            fd.append("file", blob, "call-turn.webm");
            fd.append("language", currentLang);
            if (activeConvIdRef.current) fd.append("conversation_id", activeConvIdRef.current);
            const res = await api.sendAssistantVoice(fd);
            activeConvIdRef.current = res.command_result.conversation_id;
            setActiveConvId(res.command_result.conversation_id);
            setMessages((prev) => [
              ...prev,
              res.command_result.user_message,
              res.command_result.assistant_message,
            ]);
            await loadWorkspaceData();
            if (!callActiveRef.current) return;
            setVoiceCallPhase("speaking");
            await speakText(
              res.command_result.assistant_message.content,
              res.command_result.assistant_message.language || currentLang
            );
            if (callActiveRef.current) runVoiceCallTurn();
          } catch (err: any) {
            setErrorBanner(err.message || "Voice turn could not be completed.");
            if (callActiveRef.current) {
              setTimeout(() => runVoiceCallTurn(), 700);
            }
          }
        };
        recorder.start();
        setTimeout(() => {
          if (recorder.state === "recording") recorder.stop();
        }, 4500);
      } catch {
        setErrorBanner("Could not access microphone during AI call.");
        endVoiceCall();
      }
      return;
    }

    const rec = new SpeechRecognition();
    rec.lang =
      currentLang === "auto"
        ? getSpeechLocale(preference?.preferred_language || "en")
        : getSpeechLocale(currentLang);
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let gotSpeech = false;

    setVoiceCallPhase("listening");
    setIsListening(true);

    rec.onresult = async (event: any) => {
      const spoken = event?.results?.[0]?.[0]?.transcript?.trim();
      setIsListening(false);
      if (!spoken || !callActiveRef.current) return;
      gotSpeech = true;

      const lowerSpoken = spoken.toLowerCase();
      const wantsEnd =
        /\b(end call|hang up|goodbye|bye bye|stop call)\b/.test(lowerSpoken);

      setVoiceCallPhase("thinking");
      try {
        const res = await api.sendAssistantCommand({
          message: spoken,
          conversation_id: activeConvIdRef.current || undefined,
          language: currentLang,
          timezone: preference?.timezone || "Asia/Kolkata",
        });
        activeConvIdRef.current = res.conversation_id;
        setActiveConvId(res.conversation_id);
        setMessages((prev) => [...prev, res.user_message, res.assistant_message]);
        await loadWorkspaceData();
        if (!callActiveRef.current) return;
        setVoiceCallPhase("speaking");
        await speakText(res.assistant_message.content, res.assistant_message.language || currentLang);
        if (wantsEnd) {
          endVoiceCall();
        } else if (callActiveRef.current) {
          runVoiceCallTurn();
        }
      } catch (err: any) {
        setErrorBanner(err.message || "Could not process voice reply.");
        if (callActiveRef.current) {
          setTimeout(() => runVoiceCallTurn(), 700);
        }
      }
    };

    rec.onerror = (evt: any) => {
      setIsListening(false);
      if (!callActiveRef.current) return;
      const errType = evt?.error;
      if (errType === "not-allowed" || errType === "service-not-allowed") {
        setErrorBanner("Microphone permission was denied.");
        endVoiceCall();
        return;
      }
      if (errType === "no-speech" || errType === "aborted") {
        setTimeout(() => runVoiceCallTurn(), 350);
        return;
      }
      setTimeout(() => runVoiceCallTurn(), 600);
    };

    rec.onend = () => {
      setIsListening(false);
      if (callActiveRef.current && !gotSpeech && !callMutedRef.current) {
        setTimeout(() => {
          if (callActiveRef.current && voiceCallPhase !== "thinking" && voiceCallPhase !== "speaking") {
            runVoiceCallTurn();
          }
        }, 350);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
    } catch {
      setIsListening(false);
    }
  }, [endVoiceCall, loadWorkspaceData, preference?.timezone, speakText, voiceCallPhase]);

  const startVoiceCall = useCallback(async () => {
    clearMicError();
    setErrorBanner(null);
    setSuccessBanner(null);

    const granted = await requestMicrophoneAccess();
    if (!granted) return;

    const currentLang = languageRef.current;
    const assistantLabel = preference?.assistant_name || "CallMate";
    callActiveRef.current = true;
    setIsInVoiceCall(true);
    setIsCallMuted(false);
    setVoiceCallPhase("speaking");

    const activeSpeakLang =
      currentLang === "auto"
        ? normalizeLanguageCode(preference?.preferred_language || "en")
        : currentLang;
    const greetingMap: Record<string, string> = {
      hi: `नमस्ते! मैं ${assistantLabel} हूँ। बोलिए, मैं आपकी क्या मदद कर सकता हूँ?`,
      kn: `ನಮಸ್ಕಾರ! ನಾನು ${assistantLabel}. ಹೇಳಿ, ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?`,
      ta: `வணக்கம்! நான் ${assistantLabel}. சொல்லுங்கள், இன்று நான் எவ்வாறு உதவ முடியும்?`,
      te: `నమస్కారం! నేను ${assistantLabel}. చెప్పండి, ఈరోజు నేను ఎలా సహాయం చేయగలను?`,
      ml: `നമസ്കാരം! ഞാൻ ${assistantLabel} ആണ്. പറയൂ, ഇന്ന് ഞാൻ എങ്ങനെ സഹായിക്കാം?`,
      mr: `नमस्कार! मी ${assistantLabel} आहे. बोला, आज मी तुमची कशी मदत करू शकतो?`,
      en: `Hi there! I'm ${assistantLabel}. I'm listening — how can I help you today?`,
    };
    const greeting = greetingMap[activeSpeakLang] || greetingMap.en;

    await speakText(greeting, activeSpeakLang);
    if (callActiveRef.current) {
      runVoiceCallTurn();
    }
  }, [clearMicError, preference?.assistant_name, requestMicrophoneAccess, runVoiceCallTurn, speakText]);

  const toggleCallMute = () => {
    const nextMuted = !isCallMuted;
    setIsCallMuted(nextMuted);
    callMutedRef.current = nextMuted;
    if (nextMuted) {
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore
        }
      }
      setIsListening(false);
      setVoiceCallPhase("idle");
    } else if (callActiveRef.current) {
      runVoiceCallTurn();
    }
  };

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      !autoCallTriggeredRef.current &&
      new URLSearchParams(window.location.search).get("call") === "1"
    ) {
      autoCallTriggeredRef.current = true;
      startVoiceCall();
    }
  }, [startVoiceCall]);

  const handleConfirm = async (msgId: string, confirmed: boolean) => {
    setConfirmingMsgId(msgId);
    setErrorBanner(null);
    setSuccessBanner(null);
    try {
      const overrideContact = overrideContactMap[msgId];
      const overrideText = overrideMessageMap[msgId];
      const res = await api.confirmAssistantAction({
        message_id: msgId,
        confirmed,
        ...(confirmed && overrideContact ? { override_contact_id: overrideContact } : {}),
        ...(confirmed && overrideText !== undefined ? { override_message_text: overrideText } : {}),
      });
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

  const renderPreviewCard = (msg: ConversationMessage) => {
    const preview: AssistantActionPreview | null | undefined = msg.action_preview;
    if (!preview) return null;

    const interactiveActions = [
      "DIAL_NOW",
      "SCHEDULE_CALL",
      "CREATE_AUTOMATION",
      "SEND_EMAIL",
      "SEND_SMS",
      "SAVE_MEMORY",
      "UPDATE_PREFERENCE",
      "ADD_CONTACT",
    ];
    if (!interactiveActions.includes(preview.action_type)) {
      return null;
    }

    const isPending = msg.action_status === "PENDING_CONFIRMATION" && preview.can_execute;
    const isEmail = preview.action_type === "SEND_EMAIL";
    const isSms = preview.action_type === "SEND_SMS";
    const isMemory = preview.action_type === "SAVE_MEMORY";
    const isPref = preview.action_type === "UPDATE_PREFERENCE";
    const isAddContact = preview.action_type === "ADD_CONTACT";
    const needsContactRow = !isMemory && !isPref;
    const HeaderIcon = isEmail ? Mail : isSms ? MessageCircle : isMemory ? Brain : isPref ? Globe : PhoneCall;
    const candidates: Array<{ id: number; name: string; phone: string }> =
      Array.isArray(preview.data?.candidate_contacts) && preview.data.candidate_contacts.length > 0
        ? preview.data.candidate_contacts
        : savedContacts;
    const selectedContactId = overrideContactMap[msg.id] ?? preview.contact_id ?? "";
    const editedContent =
      overrideMessageMap[msg.id] ?? preview.suggested_message_content ?? "";
    const retryContactId =
      retryContactMap[msg.id] ?? (candidates[0]?.id || "");

    const handleRetryWithContact = async () => {
      const chosen = candidates.find((c) => c.id === Number(retryContactId));
      if (!chosen) return;
      const actionVerb =
        preview.action_type === "SEND_EMAIL"
          ? `Send email to ${chosen.name}`
          : preview.action_type === "SEND_SMS"
          ? `Send SMS to ${chosen.name}`
          : preview.action_type === "CREATE_AUTOMATION"
          ? `Create a ${preview.frequency || "WEEKLY"} reminder for ${chosen.name}`
          : `Call ${chosen.name}`;
      const langName =
        preview.language === "hi"
          ? "Hindi"
          : preview.language === "kn"
          ? "Kannada"
          : preview.language === "ta"
          ? "Tamil"
          : preview.language === "te"
          ? "Telugu"
          : preview.language === "ml"
          ? "Malayalam"
          : preview.language === "mr"
          ? "Marathi"
          : "English";
      await handleSend(`${actionVerb} in ${langName}`);
    };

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
                : isMemory
                ? "Approved Memory Proposal"
                : isPref
                ? "Preference Update Proposal"
                : isAddContact
                ? "New Contact Proposal"
                : preview.action_type === "DIAL_NOW"
                ? "AI Outbound Call"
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
            {msg.action_status === "PENDING_CONFIRMATION"
              ? "Ready to Confirm"
              : msg.action_status === "EXECUTED"
              ? preview.action_type === "DIAL_NOW"
                ? "AI Calling / Sent"
                : "Confirmed"
              : msg.action_status === "CANCELLED"
              ? "Cancelled"
              : msg.action_status === "BLOCKED"
              ? "Needs Details"
              : msg.action_status}
          </span>
        </div>

        {needsContactRow ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs text-slate-600 dark:text-slate-300">
            <div>
              <span className="text-slate-400">Contact:</span>{" "}
              {isPending && !isAddContact && candidates.length > 0 ? (
                <select
                  value={selectedContactId}
                  onChange={(e) =>
                    setOverrideContactMap((prev) => ({
                      ...prev,
                      [msg.id]: Number(e.target.value),
                    }))
                  }
                  aria-label="Override contact"
                  className="mt-1 w-full px-2.5 py-1 rounded-xl text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
                >
                  {candidates.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>
              ) : (
                <>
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
                </>
              )}
            </div>
            <div>
              <span className="text-slate-400">Language / TZ:</span>{" "}
              <strong className="uppercase">{preview.language}</strong> · {preview.timezone}
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-600 dark:text-slate-300">
            <span className="text-slate-400">Target:</span>{" "}
            <strong className="text-slate-900 dark:text-white">
              {preview.suggested_message_title || preview.action_type}
            </strong>{" "}
            · <span className="uppercase">{preview.language}</span>
          </div>
        )}

        {preview.suggested_message_content && (
          <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/70 text-xs text-slate-700 dark:text-slate-200 border border-slate-200/70 dark:border-slate-700">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
              {isEmail ? "Draft Email Body" : isSms ? "Draft SMS" : "Draft Script"}
            </p>
            {isPending ? (
              <textarea
                rows={2}
                value={editedContent}
                onChange={(e) =>
                  setOverrideMessageMap((prev) => ({
                    ...prev,
                    [msg.id]: e.target.value,
                  }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
              />
            ) : (
              <p>{preview.suggested_message_content}</p>
            )}
          </div>
        )}

        {preview.blocking_reason && (
          <div className="space-y-2 text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2.5 rounded-xl">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{preview.blocking_reason}</span>
            </div>
            {!preview.contact_id && preview.consent_status !== "REVOKED" && (
              candidates.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <select
                    value={retryContactId}
                    onChange={(e) =>
                      setRetryContactMap((prev) => ({
                        ...prev,
                        [msg.id]: Number(e.target.value),
                      }))
                    }
                    className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-xl text-xs bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-slate-800 dark:text-slate-100"
                  >
                    {candidates.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.phone})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleRetryWithContact}
                    className="px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500"
                  >
                    Use Selected Contact
                  </button>
                </div>
              ) : (
                <Link
                  href="/contacts"
                  className="inline-block text-xs font-bold text-brand-600 dark:text-brand-300 underline"
                >
                  Open Contacts to add a recipient first →
                </Link>
              )
            )}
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
                  : isMemory
                  ? "Confirm & Save Memory"
                  : isPref
                  ? "Confirm & Save Preference"
                  : isAddContact
                  ? "Confirm & Save Contact"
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
                No conversations yet.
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
      <motion.div
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25 }}
        className="xl:col-span-8 glass-card p-5 rounded-3xl border border-slate-200 dark:border-slate-800 flex flex-col min-h-[560px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200/80 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <AIOrb
              state={
                (isListening || voiceCallPhase === "listening"
                  ? "listening"
                  : isSending || voiceCallPhase === "thinking"
                  ? "thinking"
                  : voiceCallPhase === "speaking"
                  ? "speaking"
                  : "ready") as AIAssistantState
              }
            />
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  {assistantName}
                </h2>
                <AIStatusIndicator
                  state={
                    (isListening || voiceCallPhase === "listening"
                      ? "listening"
                      : isSending || voiceCallPhase === "thinking"
                      ? "thinking"
                      : voiceCallPhase === "speaking"
                      ? "speaking"
                      : "ready") as AIAssistantState
                  }
                />
              </div>
              <VoiceWaveform
                state={
                  (isListening || voiceCallPhase === "listening"
                    ? "listening"
                    : isSending || voiceCallPhase === "thinking"
                    ? "thinking"
                    : voiceCallPhase === "speaking"
                    ? "speaking"
                    : "ready") as AIAssistantState
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isInVoiceCall ? (
              <button
                type="button"
                onClick={endVoiceCall}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-500 transition-colors"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End Call</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={startVoiceCall}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-500 transition-colors"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>Call AI</span>
              </button>
            )}
            <button
              type="button"
              disabled={isCheckingMic}
              onClick={requestMicrophoneAccess}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors ${
                micPermission === "granted"
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800"
                  : micPermission === "denied"
                  ? "bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800"
                  : "bg-brand-50 text-brand-700 border-brand-200 dark:bg-brand-950/50 dark:text-brand-300 dark:border-brand-800 hover:bg-brand-100"
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>
                {isCheckingMic
                  ? "Checking..."
                  : micPermission === "granted"
                  ? "Mic Ready"
                  : micPermission === "denied"
                  ? "Mic Blocked"
                  : "Allow Mic"}
              </span>
            </button>
            <Globe className="w-4 h-4 text-slate-400" />
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as AssistantLanguageOption)}
              aria-label="Assistant language"
              className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100"
            >
              {ASSISTANT_LANGUAGE_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isInVoiceCall && (
          <div className="mt-3 p-3.5 rounded-2xl bg-emerald-50/90 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
              <div className="text-xs">
                <p className="font-bold text-emerald-900 dark:text-emerald-200">
                  Live Call with {assistantName} · {formatCallDuration(callSeconds)}
                </p>
                <p className="text-[11px] text-emerald-700 dark:text-emerald-300">
                  {isCallMuted
                    ? "Microphone muted"
                    : voiceCallPhase === "listening"
                    ? "Listening to you..."
                    : voiceCallPhase === "thinking"
                    ? "Thinking..."
                    : voiceCallPhase === "speaking"
                    ? "Speaking..."
                    : "Connected"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={toggleCallMute}
                className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-semibold border transition-colors ${
                  isCallMuted
                    ? "bg-amber-100 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300"
                    : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700"
                }`}
              >
                {isCallMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                <span>{isCallMuted ? "Unmute" : "Mute"}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const next = !isSpeakerMuted;
                  setIsSpeakerMuted(next);
                  speakerMutedRef.current = next;
                  if (next) stopSpeechOutput();
                }}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700"
              >
                {isSpeakerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span>{isSpeakerMuted ? "Speaker Off" : "Speaker On"}</span>
              </button>
              <button
                type="button"
                onClick={endVoiceCall}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-500"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                <span>End</span>
              </button>
            </div>
          </div>
        )}

        {(errorBanner || micError) && (
          <div className="mt-3 p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorBanner || micError}</span>
            </div>
            <button
              type="button"
              onClick={() => audioUploadRef.current?.click()}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-700 text-slate-800 dark:text-slate-100 font-semibold shrink-0"
            >
              <Upload className="w-3 h-3" />
              <span>Upload Audio</span>
            </button>
          </div>
        )}
        <input
          ref={audioUploadRef}
          type="file"
          accept="audio/*"
          capture="user"
          onChange={handleAudioFileUpload}
          className="hidden"
        />

        {successBanner && (
          <div className="mt-3 p-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successBanner}</span>
          </div>
        )}

        <div className="flex-1 py-4 space-y-3 overflow-y-auto max-h-[430px]">
          {messages.map((msg) => {
            const isUser = msg.role === "user";
            return (
              <motion.div
                key={msg.id}
                initial={{ opacity: 0, y: 8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.18 }}
                className={`flex ${isUser ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-3 text-xs leading-relaxed ${
                    isUser
                      ? "bg-gradient-to-r from-brand-600 to-indigo-600 text-white shadow-xs"
                      : "bg-slate-100/90 dark:bg-slate-800/80 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700"
                  }`}
                >
                  <div className="flex items-start gap-2">
                    <p className="whitespace-pre-wrap flex-1">{msg.content}</p>
                    {!isUser && (
                      <button
                        type="button"
                        onClick={() => speakText(msg.content, (msg.language as "en" | "hi" | "kn") || language)}
                        aria-label="Listen to response"
                        className="p-1 rounded-lg text-slate-400 hover:text-brand-600 shrink-0"
                        title="Listen"
                      >
                        <Volume2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {!isUser && renderPreviewCard(msg)}
                </div>
              </motion.div>
            );
          })}
          {isSending && (
            <motion.div
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex justify-start"
            >
              <div className="px-4 py-2.5 rounded-2xl bg-slate-100/90 dark:bg-slate-800/80 border border-slate-200/80 dark:border-slate-700 flex items-center gap-1.5">
                {[0, 1, 2].map((dot) => (
                  <motion.span
                    key={dot}
                    animate={{ y: [0, -4, 0], opacity: [0.45, 1, 0.45] }}
                    transition={{ duration: 0.65, repeat: Infinity, delay: dot * 0.14 }}
                    className="w-1.5 h-1.5 rounded-full bg-brand-600 dark:bg-[#B7F34A]"
                  />
                ))}
                <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-300 ml-1">
                  {assistantName} is responding...
                </span>
              </div>
            </motion.div>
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
            placeholder="Message or speak to CallMate AI about your calls, contacts, or schedules..."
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
      </motion.div>
    </div>
  );
}
