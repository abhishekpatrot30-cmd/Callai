"use client";

import React, { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Languages,
  Mic,
  Calendar,
  Users,
  FileText,
  ArrowRight,
  Check,
  CheckCircle2,
  Volume2,
  PhoneCall,
  Play,
  Pause
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";

export default function OnboardingPage() {
  const router = useRouter();
  const { user, updateUser, isLoading: authLoading } = useAuth();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [preferredLanguage, setPreferredLanguage] = useState<"en" | "kn" | "hi">("en");
  const [preferredVoice, setPreferredVoice] = useState("alloy");
  const [voiceType, setVoiceType] = useState<"ai" | "custom">("ai");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPlayingSample, setIsPlayingSample] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user?.preferred_language) {
      setPreferredLanguage(user.preferred_language as any);
    }
    if (user?.preferred_voice) {
      setPreferredVoice(user.preferred_voice);
    }
  }, [user, authLoading, router]);

  const voiceSamples: Record<string, { lang: string; text: string; code: string }> = {
    alloy: {
      lang: "en-IN",
      text: "Hello! This is CallMate AI speaking in natural Indian English cadence.",
      code: "en-IN"
    },
    kavya: {
      lang: "kn-IN",
      text: "ನಮಸ್ಕಾರ, ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ. ನಾನು ಕನ್ನಡದಲ್ಲಿ ಸ್ಪಷ್ಟವಾಗಿ ಮಾತನಾಡಬಲ್ಲೆ.",
      code: "kn-IN"
    },
    aarav: {
      lang: "hi-IN",
      text: "नमस्ते, मैं कॉलमेट एआई हूँ। मैं हिंदी में सहजता से बात कर सकता हूँ।",
      code: "hi-IN"
    }
  };

  const handlePlayVoiceSample = (voiceId: string) => {
    if (typeof window === "undefined") return;

    if (isPlayingSample) {
      if ("speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      setIsPlayingSample(false);
      return;
    }

    const sample = voiceSamples[voiceId] || voiceSamples.alloy;
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(sample.text);
      utterance.lang = sample.code;
      utterance.onend = () => setIsPlayingSample(false);
      utterance.onerror = () => setIsPlayingSample(false);
      window.speechSynthesis.speak(utterance);
      setIsPlayingSample(true);
    }
  };

  const handleCompleteOnboarding = async () => {
    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const selectedVoiceFinal = voiceType === "custom" ? "custom" : preferredVoice;
      const res = await api.completeOnboarding({
        preferred_language: preferredLanguage,
        preferred_voice: selectedVoiceFinal
      });

      updateUser({
        preferred_language: preferredLanguage,
        preferred_voice: selectedVoiceFinal,
        onboarding_completed: true
      });

      router.push("/dashboard");
    } catch (err: any) {
      setErrorMessage(err.message || "Failed to save onboarding preferences.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="py-20 text-center space-y-3">
        <div className="w-10 h-10 border-4 border-brand-500 border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-slate-500 font-semibold tracking-wide">Loading workspace...</p>
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-10 px-4">
      <div className="glass-card max-w-xl w-full p-6 sm:p-10 border-2 border-brand-200/90 dark:border-brand-800/80 shadow-glow-lg relative overflow-hidden">
        {/* Progress dots */}
        <div className="flex items-center justify-center gap-2 mb-8">
          <div className={`h-1.5 rounded-full transition-all ${step >= 1 ? "w-8 bg-brand-600" : "w-3 bg-slate-200 dark:bg-slate-700"}`} />
          <div className={`h-1.5 rounded-full transition-all ${step >= 2 ? "w-8 bg-brand-600" : "w-3 bg-slate-200 dark:bg-slate-700"}`} />
          <div className={`h-1.5 rounded-full transition-all ${step >= 3 ? "w-8 bg-brand-600" : "w-3 bg-slate-200 dark:bg-slate-700"}`} />
        </div>

        {errorMessage && (
          <div className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        {/* STEP 1: WELCOME & LANGUAGE */}
        {step === 1 && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-brand-50 dark:bg-brand-950 text-brand-600 dark:text-brand-300 flex items-center justify-center mx-auto shadow-sm">
                <Sparkles className="w-6 h-6" />
              </div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Welcome to CallMate AI{user?.full_name ? `, ${user.full_name.split(" ")[0]}` : ""}!
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Let&apos;s personalize your calling experience. What is your primary language for drafting calls and reminders?
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5 pt-2">
              {[
                { id: "en", label: "English", sub: "Clear Indian Accent", icon: "🇬🇧" },
                { id: "kn", label: "ಕನ್ನಡ (Kannada)", sub: "Native Bengaluru Honorifics", icon: "🇮🇳" },
                { id: "hi", label: "हिंदी (Hindi)", sub: "Natural Vernacular Phrasing", icon: "🇮🇳" },
              ].map((lang) => {
                const isSelected = preferredLanguage === lang.id;
                return (
                  <button
                    key={lang.id}
                    type="button"
                    onClick={() => {
                      setPreferredLanguage(lang.id as any);
                      if (lang.id === "kn") setPreferredVoice("kavya");
                      else if (lang.id === "hi") setPreferredVoice("aarav");
                      else setPreferredVoice("alloy");
                    }}
                    className={`p-4 rounded-2xl border text-left transition-all duration-200 focus-visible:ring-2 focus-visible:ring-brand-500 outline-none ${
                      isSelected
                        ? "border-brand-500 bg-brand-50/80 dark:bg-brand-950/60 shadow-glow"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700 bg-white/60 dark:bg-slate-900/40"
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-lg">{lang.icon}</span>
                      {isSelected && <CheckCircle2 className="w-4 h-4 text-brand-600 dark:text-brand-400" />}
                    </div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">{lang.label}</p>
                    <p className="text-[11px] text-slate-500 mt-0.5">{lang.sub}</p>
                  </button>
                );
              })}
            </div>

            <div className="pt-4 flex justify-end">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 shadow-glow transition-all flex items-center gap-2"
              >
                <span>Continue to Voice Setup</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: PREFERRED VOICE */}
        {step === 2 && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-indigo-50 dark:bg-indigo-950 text-indigo-600 dark:text-indigo-300 flex items-center justify-center mx-auto shadow-sm">
                <Volume2 className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Choose Your Spoken Voice
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Select an authentic AI speech model or choose to record your personal voice in the Voice Studio.
              </p>
            </div>

            {/* AI vs Custom Voice Toggle */}
            <div className="flex rounded-xl bg-slate-100 dark:bg-slate-800 p-1 max-w-xs mx-auto text-xs font-semibold">
              <button
                type="button"
                onClick={() => setVoiceType("ai")}
                className={`flex-1 py-1.5 rounded-lg transition-colors ${voiceType === "ai" ? "bg-white dark:bg-slate-900 text-brand-600 shadow-sm font-bold" : "text-slate-500"}`}
              >
                AI Speech Models
              </button>
              <button
                type="button"
                onClick={() => setVoiceType("custom")}
                className={`flex-1 py-1.5 rounded-lg transition-colors ${voiceType === "custom" ? "bg-white dark:bg-slate-900 text-brand-600 shadow-sm font-bold" : "text-slate-500"}`}
              >
                My Recorded Voice
              </button>
            </div>

            {voiceType === "ai" ? (
              <div className="space-y-3 pt-1">
                {[
                  { id: "kavya", name: "Kavya", desc: "Kannada Native • Warm & Polite", lang: "kn" },
                  { id: "aarav", name: "Aarav", desc: "Hindi Native • Clear & Professional", lang: "hi" },
                  { id: "alloy", name: "Alloy", desc: "English • Balanced Indian Accent", lang: "en" },
                ].map((voice) => {
                  const isSelected = preferredVoice === voice.id;
                  return (
                    <div
                      key={voice.id}
                      onClick={() => setPreferredVoice(voice.id)}
                      className={`p-3.5 rounded-xl border flex items-center justify-between cursor-pointer transition-all ${
                        isSelected
                          ? "border-brand-500 bg-brand-50/60 dark:bg-brand-950/60 shadow-sm"
                          : "border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white/50 dark:bg-slate-900/30"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${isSelected ? "bg-brand-600 text-white" : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300"}`}>
                          {voice.name.charAt(0)}
                        </div>
                        <div>
                          <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                            <span>{voice.name}</span>
                            {isSelected && <span className="text-[10px] px-2 py-0.5 rounded bg-brand-100 text-brand-700 dark:bg-brand-900 dark:text-brand-300 font-bold">Selected</span>}
                          </p>
                          <p className="text-[11px] text-slate-500">{voice.desc}</p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayVoiceSample(voice.id);
                        }}
                        className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 text-slate-700 dark:text-slate-300"
                        title="Preview audio sample"
                      >
                        {isPlayingSample && preferredVoice === voice.id ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 fill-current" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-blue-50/60 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900/40 space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-blue-800 dark:text-blue-300">
                  <Mic className="w-4 h-4" /> Personal Voice Note Studio
                </div>
                <p className="text-slate-600 dark:text-slate-400 leading-relaxed">
                  You can record personal voice notes directly in the browser Voice Studio using your microphone. Calls will be dispatched with your authentic audio!
                </p>
              </div>
            )}

            <div className="pt-4 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-6 py-2.5 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500 shadow-glow transition-all flex items-center gap-2"
              >
                <span>Continue to Features</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: BRIEF FEATURE TOUR & COMPLETE */}
        {step === 3 && (
          <div className="space-y-6 animate-in fade-in duration-300">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-300 flex items-center justify-center mx-auto shadow-sm">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                You&apos;re Ready to Go!
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Here are the core tools configured and waiting in your workspace:
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-brand-500" /> AI Call Answering
                </p>
                <p className="text-[11px] text-slate-500">Screen callers, answer questions naturally, and collect voicemails.</p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-amber-500" /> Smart Scheduler
                </p>
                <p className="text-[11px] text-slate-500">Durable background worker loops and duplicate prevention.</p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-emerald-500" /> Private Contacts
                </p>
                <p className="text-[11px] text-slate-500">Strict row-level tenant isolation protects your recipients.</p>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 space-y-1">
                <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-cyan-500" /> History & Transcripts
                </p>
                <p className="text-[11px] text-slate-500">Verified call status records with auto-generated action summaries.</p>
              </div>
            </div>

            <div className="pt-4 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCompleteOnboarding}
                className="px-6 py-3 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
              >
                {isSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                    <span>Completing Setup...</span>
                  </>
                ) : (
                  <>
                    <span>Complete Setup & Enter Dashboard</span>
                    <ArrowRight className="w-4 h-4" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

