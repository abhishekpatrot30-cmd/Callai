"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Languages,
  CheckCircle2,
  Clock,
  ArrowRight,
  BookOpen,
  Send,
  Save,
  Check,
  AlertCircle,
  Copy,
  Mic,
  Users,
  Play,
  Pause
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import {
  SUPPORTED_LANGUAGES,
  getSpeechLocale,
  normalizeLanguageCode,
  type SupportedLanguageCode,
} from "@/lib/languages";

export default function ComposerPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [prompt, setPrompt] = useState("");
  const [targetLanguage, setTargetLanguage] = useState<SupportedLanguageCode>("en");
  const [tone, setTone] = useState<"polite" | "formal" | "friendly" | "urgent">("polite");
  const [recipientName, setRecipientName] = useState("");
  const [selectedContactId, setSelectedContactId] = useState<number | "">("");
  const [contacts, setContacts] = useState<any[]>([]);

  // Generated Result
  const [generatedTitle, setGeneratedTitle] = useState("");
  const [generatedContent, setGeneratedContent] = useState("");
  const [charCount, setCharCount] = useState(0);
  const [estDuration, setEstDuration] = useState(0);

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isApproved, setIsApproved] = useState(true);
  const [selectedVoice, setSelectedVoice] = useState<"male" | "female">("male");
  const [isPlayingPreview, setIsPlayingPreview] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  // Saved templates
  const [savedMessages, setSavedMessages] = useState<any[]>([]);

  useEffect(() => {
    return () => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadInitialData();
    }
  }, [user, authLoading, router]);

  const loadInitialData = async () => {
    if (!user) return;
    try {
      const [c, m] = await Promise.all([
        api.listContacts().catch(() => []),
        api.listMessages().catch(() => [])
      ]);
      setContacts(c);
      setSavedMessages(m);
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
      }
    }
  };

  const handleGenerateAI = async (
    overrideLanguage?: SupportedLanguageCode,
    overrideTone?: "polite" | "formal" | "friendly" | "urgent"
  ) => {
    const activeIntent = (prompt || generatedContent).trim();
    const activeLanguage = overrideLanguage || targetLanguage;
    const activeTone = overrideTone || tone;
    if (!activeIntent) {
      setStatusMessage({ type: "error", text: "Please enter your call message or intent first." });
      return;
    }

    setIsGenerating(true);
    setStatusMessage(null);

    try {
      const res = await api.aiSuggest({
        intent_description: activeIntent,
        target_language: activeLanguage,
        tone: activeTone,
        recipient_name: recipientName
      });

      setGeneratedTitle(res.suggested_title);
      setGeneratedContent(res.suggested_content);
      setCharCount(res.character_count);
      setEstDuration(res.estimated_audio_duration_seconds);
      setIsApproved(true);
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to generate AI suggestion." });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleToggleVoicePreview = () => {
    if (typeof window === "undefined") return;
    if (isPlayingPreview) {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
      setIsPlayingPreview(false);
      return;
    }
    const textToSpeak = (generatedContent || prompt || "Hello, this is CallMate AI speaking on your behalf.").trim();
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(textToSpeak);
      utt.lang = getSpeechLocale(targetLanguage);
      utt.pitch = selectedVoice === "female" ? 1.15 : 0.92;
      utt.rate = 1.0;
      utt.onend = () => setIsPlayingPreview(false);
      utt.onerror = () => setIsPlayingPreview(false);
      window.speechSynthesis.speak(utt);
      setIsPlayingPreview(true);
    } else {
      setIsPlayingPreview(true);
      setTimeout(() => setIsPlayingPreview(false), 2500);
    }
  };

  const handleSaveMessage = async () => {
    if (!generatedContent.trim()) {
      setStatusMessage({ type: "error", text: "Cannot save an empty message." });
      return;
    }

    if (!isApproved) {
      setStatusMessage({ type: "error", text: "Please check 'Confirm and approve message' before saving." });
      return;
    }

    setIsSaving(true);
    setStatusMessage(null);

    try {
      await api.createMessage({
        title: generatedTitle || `Message (${targetLanguage.toUpperCase()})`,
        content: generatedContent,
        language: targetLanguage,
        tone: tone,
        is_ai_generated: true,
        is_approved_by_user: isApproved,
        original_prompt: prompt
      });

      setStatusMessage({ type: "success", text: "Message saved to your template library!" });
      loadInitialData();
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to save message." });
    } finally {
      setIsSaving(false);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
          <Sparkles className="w-7 h-7 text-brand-500" />
          AI Message Assistant
        </h1>
        <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
          Compose polite, culturally nuanced voice call scripts across all 7 CallMate AI languages.
        </p>
      </div>

      {/* 3-Step Wizard Breadcrumb Stepper matching Reference Design */}
      <div className="flex items-center justify-center gap-2 sm:gap-4 py-2 text-xs font-semibold">
        <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-brand-600 text-white shadow-glow">
          <span className="w-4 h-4 rounded-full bg-white text-brand-700 flex items-center justify-center text-[10px] font-bold">1</span>
          <span>Compose</span>
        </div>
        <span className="text-slate-300 dark:text-slate-700">──</span>
        <Link href="/voices" className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors">
          <span className="w-4 h-4 rounded-full bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center text-[10px] font-bold">2</span>
          <span>Voice</span>
        </Link>
        <span className="text-slate-300 dark:text-slate-700">──</span>
        <Link href="/schedules" className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white transition-colors">
          <span className="w-4 h-4 rounded-full bg-slate-300 dark:bg-slate-700 text-slate-700 dark:text-slate-300 flex items-center justify-center text-[10px] font-bold">3</span>
          <span>Schedule</span>
        </Link>
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          {statusMessage.type === "success" ? <CheckCircle2 className="w-4 h-4 flex-shrink-0" /> : <AlertCircle className="w-4 h-4 flex-shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Editor Two-Column Layout (Card 4 in Reference Design) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left: Message Editor & Parameters (7 cols) */}
        <div className="lg:col-span-7 glass-card p-6 space-y-4">
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Message Content
            </h3>
            <span className={`text-xs font-semibold px-2 py-0.5 rounded-md ${
              charCount > 160 ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300" : "bg-slate-100 dark:bg-slate-800 text-slate-500"
            }`}>
              {charCount} / 160 chars
            </span>
          </div>

          {/* Contact Recipient Selection */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-brand-500" />
                <span>Contact Recipient (Optional)</span>
              </label>
              <Link
                href="/contacts"
                className="text-[11px] font-semibold text-brand-600 hover:underline"
              >
                + Manage Contacts
              </Link>
            </div>
            {contacts.length > 0 ? (
              <select
                value={selectedContactId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedContactId(val ? Number(val) : "");
                  if (val) {
                    const c = contacts.find((item) => item.id === Number(val));
                    if (c) {
                      setRecipientName(c.name);
                      if (c.preferred_language) {
                        setTargetLanguage(normalizeLanguageCode(c.preferred_language, "en"));
                      }
                    }
                  } else {
                    setRecipientName("");
                  }
                }}
                className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none font-medium mb-1.5"
              >
                <option value="">No contact selected (Manual)</option>
                {contacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone}) {c.company ? `• ${c.company}` : ""}
                  </option>
                ))}
              </select>
            ) : null}
            <input
              type="text"
              value={recipientName}
              onChange={(e) => {
                setRecipientName(e.target.value);
                setSelectedContactId("");
              }}
              placeholder="e.g. Ramesh Kumar, Priya Sharma, or Dr. Ananya..."
              className="w-full px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white placeholder-slate-400 focus:ring-2 focus:ring-brand-500 outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
              Spoken Phone Dialogue
            </label>
            <textarea
              rows={5}
              value={generatedContent || prompt}
              onChange={(e) => {
                const val = e.target.value;
                setGeneratedContent(val);
                setPrompt(val);
                setCharCount(val.length);
                setEstDuration(Math.round((val.length / 14) * 10) / 10);
              }}
              placeholder="Type your message or intent here (e.g., Hi Priya, reminding you about our tomorrow design review meeting at 11 AM IST)..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 text-xs text-slate-900 dark:text-white focus:ring-2 focus:ring-brand-500 outline-none leading-relaxed font-medium"
            />
          </div>

          {/* Language Selection Buttons from Reference Design */}
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
              Spoken Language
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SUPPORTED_LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => setTargetLanguage(lang.code)}
                  className={`py-2 px-3 rounded-xl text-xs font-bold transition-all border ${
                    targetLanguage === lang.code
                      ? "bg-brand-600 text-white border-brand-500 shadow-glow"
                      : "bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:border-brand-400"
                  }`}
                >
                  {lang.displayLabel}
                </button>
              ))}
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleGenerateAI()}
              disabled={isGenerating || (!prompt && !generatedContent)}
              className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all flex items-center gap-1.5 disabled:opacity-50"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {isGenerating ? "Processing..." : "Rewrite with AI"}
            </button>
            <button
              type="button"
              onClick={() => {
                const idx = SUPPORTED_LANGUAGES.findIndex((l) => l.code === targetLanguage);
                const nextLang = SUPPORTED_LANGUAGES[(idx + 1) % SUPPORTED_LANGUAGES.length].code;
                setTargetLanguage(nextLang);
                handleGenerateAI(nextLang);
              }}
              disabled={isGenerating || (!prompt && !generatedContent)}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 dark:text-slate-200 glass hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 disabled:opacity-50"
            >
              <Languages className="w-3.5 h-3.5 text-brand-500" />
              Translate
            </button>
          </div>

          {/* Voice Selector & Audio Waveform Preview matching Screen 5 */}
          <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-brand-100 dark:bg-brand-900/60 text-brand-600 flex items-center justify-center">
                  <Mic className="w-4 h-4" />
                </div>
                <div>
                  <p className="text-xs font-bold text-slate-900 dark:text-white">
                    AI Voice ({selectedVoice === "male" ? "Male" : "Female"})
                  </p>
                  <p className="text-[10px] text-slate-500">
                    Calibrated for {SUPPORTED_LANGUAGES.find((l) => l.code === targetLanguage)?.displayLabel || "English"}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1 bg-white dark:bg-slate-800 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700 text-[11px] font-semibold">
                <button
                  type="button"
                  onClick={() => setSelectedVoice("male")}
                  className={`px-2.5 py-1 rounded-md transition-colors ${selectedVoice === "male" ? "bg-brand-600 text-white" : "text-slate-500"}`}
                >
                  Male
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedVoice("female")}
                  className={`px-2.5 py-1 rounded-md transition-colors ${selectedVoice === "female" ? "bg-brand-600 text-white" : "text-slate-500"}`}
                >
                  Female
                </button>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 pt-1">
              <button
                type="button"
                onClick={handleToggleVoicePreview}
                className="w-8 h-8 rounded-full bg-brand-600 hover:bg-brand-500 text-white flex items-center justify-center shadow-sm shrink-0"
                aria-label={isPlayingPreview ? "Stop preview" : "Play preview"}
              >
                {isPlayingPreview ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-white ml-0.5" />}
              </button>
              <div className="flex-1 flex items-center gap-1 h-5">
                {[30, 55, 75, 45, 90, 60, 40, 80, 50, 70, 35, 65, 85, 45, 60, 40].map((h, i) => (
                  <span
                    key={i}
                    style={{ height: `${h}%` }}
                    className={`flex-1 rounded-full ${isPlayingPreview ? "bg-brand-500 animate-pulse" : "bg-brand-400/60"}`}
                  />
                ))}
              </div>
              <span className="text-[11px] font-mono text-slate-500 shrink-0">~{estDuration || 3.5}s</span>
            </div>
          </div>

          {/* User Confirmation & Next Step */}
          <div className="space-y-3 pt-2">
            <div className="p-3 rounded-xl bg-brand-50/60 dark:bg-brand-950/30 border border-brand-200 dark:border-brand-900/40 flex items-center gap-2.5">
              <input
                type="checkbox"
                id="confirmApprove"
                checked={isApproved}
                onChange={(e) => setIsApproved(e.target.checked)}
                className="rounded text-brand-600 focus:ring-brand-500"
              />
              <label htmlFor="confirmApprove" className="text-xs text-slate-700 dark:text-slate-300">
                I verify and approve this message script for phone delivery.
              </label>
            </div>

            <div className="flex items-center gap-3">
              <button
                onClick={handleSaveMessage}
                disabled={isSaving || !generatedContent}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                {isSaving ? "Saving..." : "Save Template"}
              </button>
              <Link
                href={selectedContactId ? `/schedules?contact_id=${selectedContactId}` : "/schedules"}
                className="flex-1 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow flex items-center justify-center gap-1.5"
              >
                Next: Schedule Call
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>

        {/* Right: AI Suggestions Panel (5 cols) matching Card 4 in Reference */}
        <div className="lg:col-span-5 space-y-3">
          <div className="flex items-center justify-between pb-1">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-brand-500" />
              AI Suggestions
            </h3>
            <span className="text-[10px] text-slate-500">Click to apply</span>
          </div>

          {/* Suggestion Card 1: Friendly */}
          <div className="glass-card p-4 space-y-2 border-l-4 border-l-blue-500 hover:border-brand-400 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-blue-600 dark:text-blue-400">Make it more friendly</span>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setTone("friendly");
                  handleGenerateAI(targetLanguage, "friendly");
                }}
                className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                Apply <Check className="w-3 h-3" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Rewrites your draft in a warm, conversational tone.
            </p>
          </div>

          {/* Suggestion Card 2: Professional */}
          <div className="glass-card p-4 space-y-2 border-l-4 border-l-purple-500 hover:border-brand-400 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-purple-600 dark:text-purple-400">Make it more formal</span>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setTone("formal");
                  handleGenerateAI(targetLanguage, "formal");
                }}
                className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                Apply <Check className="w-3 h-3" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Adapts your script for professional or business calls.
            </p>
          </div>

          {/* Suggestion Card 3: Kannada Native */}
          <div className="glass-card p-4 space-y-2 border-l-4 border-l-amber-500 hover:border-brand-400 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-600 dark:text-amber-400">Translate to Kannada (ಕನ್ನಡ)</span>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setTargetLanguage("kn");
                  handleGenerateAI("kn", tone);
                }}
                className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                Apply <Check className="w-3 h-3" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Generates your spoken script in polite Kannada phrasing.
            </p>
          </div>

          {/* Suggestion Card 4: Hindi Native */}
          <div className="glass-card p-4 space-y-2 border-l-4 border-l-emerald-500 hover:border-brand-400 transition-all">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">Translate to Hindi (हिंदी)</span>
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => {
                  setTargetLanguage("hi");
                  handleGenerateAI("hi", tone);
                }}
                className="text-[11px] font-bold text-brand-600 dark:text-brand-400 hover:underline flex items-center gap-1 disabled:opacity-50"
              >
                Apply <Check className="w-3 h-3" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Generates your spoken script in natural Hindi phrasing.
            </p>
          </div>
        </div>
      </div>

      {/* Saved Templates Section */}
      <div className="glass-card p-6 space-y-4">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-brand-500" />
          Saved Message Templates ({savedMessages.length})
        </h3>

        {savedMessages.length === 0 ? (
          <p className="text-xs text-slate-500 py-4 text-center">
            No saved templates yet. Generated and approved scripts will be stored here.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {savedMessages.map((msg) => (
              <div
                key={msg.id}
                className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 space-y-2"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-900 dark:text-white">
                    {msg.title}
                  </span>
                  <span className="text-[10px] uppercase font-bold px-1.5 py-0.5 rounded bg-brand-100 text-brand-700 dark:bg-brand-950 dark:text-brand-300">
                    {msg.language} • {msg.tone}
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">
                  {msg.content}
                </p>
                <div className="flex items-center justify-between pt-1 text-[11px]">
                  <button
                    onClick={() => {
                      setGeneratedTitle(msg.title);
                      setGeneratedContent(msg.content);
                      setPrompt(msg.content);
                      setTargetLanguage(msg.language);
                      setTone(msg.tone);
                      setCharCount(msg.content.length);
                      setEstDuration(Math.round((msg.content.length / 14) * 10) / 10);
                    }}
                    className="text-brand-600 font-semibold hover:underline"
                  >
                    Load into Editor
                  </button>
                  <span className="text-slate-400">
                    {new Date(msg.created_at).toLocaleDateString()}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
