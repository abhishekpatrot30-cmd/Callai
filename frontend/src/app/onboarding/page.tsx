"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Sparkles,
  Mic,
  Users,
  ArrowRight,
  CheckCircle2,
  Volume2,
  PhoneIncoming,
  Play,
  Pause,
  ShieldCheck,
  UserCheck,
  Smartphone,
  Upload,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { SUPPORTED_LANGUAGES, type SupportedLanguageCode } from "@/lib/languages";
import DeviceContactImportModal from "@/components/DeviceContactImportModal";
import { getContactPermissionAckKey } from "@/components/ContactPermissionModal";

export default function OnboardingPage() {
  const router = useRouter();
  const { user, updateUser, isLoading: authLoading } = useAuth();

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [preferredLanguage, setPreferredLanguage] = useState<SupportedLanguageCode>("en");
  const [preferredVoice, setPreferredVoice] = useState("alloy");
  const [voiceType, setVoiceType] = useState<"ai" | "custom">("ai");
  const [phone, setPhone] = useState("");
  const [allowProfileSharing, setAllowProfileSharing] = useState(true);
  const [allowContactsAccess, setAllowContactsAccess] = useState(true);
  const [allowAiCallAnswering, setAllowAiCallAnswering] = useState(true);
  const [aiInstructions, setAiInstructions] = useState("");
  const [importedCount, setImportedCount] = useState(0);
  const [isImportOpen, setIsImportOpen] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isPlayingSample, setIsPlayingSample] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user?.preferred_language) {
      setPreferredLanguage(user.preferred_language as SupportedLanguageCode);
    }
    if (user?.preferred_voice) {
      setPreferredVoice(user.preferred_voice);
    }
    if (user?.phone) {
      setPhone(user.phone);
    }
    if (typeof user?.allow_profile_sharing === "boolean") {
      setAllowProfileSharing(user.allow_profile_sharing);
    }
  }, [user, authLoading, router]);

  const voiceSamples: Record<string, { text: string; code: string }> = {
    alloy: {
      text: "Hello! This is CallMate AI. I can answer your unanswered calls and talk politely with callers.",
      code: "en-IN",
    },
    kavya: {
      text: "ನಮಸ್ಕಾರ, ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ. ನೀವು ಕರೆ ಸ್ವೀಕರಿಸದಿದ್ದರೆ ನಾನು ಮಾತನಾಡಿ ಸಂದೇಶವನ್ನು ಉಳಿಸುತ್ತೇನೆ.",
      code: "kn-IN",
    },
    aarav: {
      text: "नमस्ते, मैं कॉलमेट एआई हूँ। जब आप कॉल न उठा सकें, मैं आपकी तरफ से बात करूँगा।",
      code: "hi-IN",
    },
  };

  const handlePlayVoiceSample = (voiceId: string) => {
    if (typeof window === "undefined") return;
    if (isPlayingSample) {
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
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
        preferred_voice: selectedVoiceFinal,
        phone: phone.trim() || undefined,
        timezone: user?.timezone || "Asia/Kolkata",
        allow_profile_sharing: allowProfileSharing,
        allow_contacts_access: allowContactsAccess,
        allow_ai_call_answering: allowAiCallAnswering,
        ai_instructions: aiInstructions.trim() || undefined,
      });

      if (typeof window !== "undefined") {
        if (allowContactsAccess && allowProfileSharing) {
          localStorage.setItem(getContactPermissionAckKey(res?.user?.id || user?.id), "granted");
        }
        if (allowAiCallAnswering && "Notification" in window && Notification.permission === "default") {
          try {
            await Notification.requestPermission();
          } catch {
            // Ignore notification prompt restriction in embedded webviews
          }
        }
      }

      updateUser({
        ...(res?.user || {}),
        preferred_language: preferredLanguage,
        preferred_voice: selectedVoiceFinal,
        phone: res?.user?.phone || phone.trim() || user?.phone,
        allow_profile_sharing: allowProfileSharing,
        onboarding_completed: true,
      });

      router.push("/dashboard");
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to save onboarding preferences and permissions.");
    } finally {
      setIsSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="py-20 text-center space-y-3">
        <div className="w-10 h-10 border-4 border-[#B7F34A] border-t-transparent rounded-full animate-spin mx-auto" />
        <p className="text-xs text-[#566156] dark:text-[#A0A69D] font-semibold tracking-wide">
          Loading workspace...
        </p>
      </div>
    );
  }

  return (
    <div className="min-h-[85vh] flex items-center justify-center py-8 px-4">
      <div className="max-w-2xl w-full rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-6 sm:p-10 shadow-2xl space-y-6">
        {/* Progress indicator */}
        <div className="flex items-center justify-center gap-2">
          {[1, 2, 3].map((s) => (
            <div
              key={s}
              className={`h-1.5 rounded-full transition-all ${
                step >= s
                  ? "w-10 bg-[#B7F34A]"
                  : "w-4 bg-[#DCE4D5] dark:bg-[#262C26]"
              }`}
            />
          ))}
        </div>

        {errorMessage && (
          <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-700 dark:text-rose-300">
            {errorMessage}
          </div>
        )}

        {/* STEP 1: PERMISSIONS, PHONE & LANGUAGE */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center mx-auto">
                <ShieldCheck className="w-6 h-6" />
              </div>
              <h1 className="text-2xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
                Welcome{user?.full_name ? `, ${user.full_name.split(" ")[0]}` : ""}! Set Permissions
              </h1>
              <p className="text-xs text-[#566156] dark:text-[#A0A69D] max-w-lg mx-auto">
                Before CallMate AI handles calls on your behalf, please review and grant permission for your personal details, contacts, and unanswered call answering.
              </p>
            </div>

            {/* Permission Consent Cards */}
            <div className="space-y-2.5">
              <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] cursor-pointer hover:border-[#B7F34A]/60 transition-colors">
                <input
                  type="checkbox"
                  checked={allowProfileSharing}
                  onChange={(e) => setAllowProfileSharing(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                    <span>Permission to Store & Share Personal Details</span>
                  </p>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] mt-0.5">
                    Allow CallMate AI to save your name, email, timezone, and share basic availability details with your authorized contacts and callers.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] cursor-pointer hover:border-[#B7F34A]/60 transition-colors">
                <input
                  type="checkbox"
                  checked={allowContactsAccess}
                  onChange={(e) => setAllowContactsAccess(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                    <span>Permission to Access & Import Contacts</span>
                  </p>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] mt-0.5">
                    Allow saving and reading your contacts so CallMate AI recognizes who is calling and speaks using contact notes.
                  </p>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] cursor-pointer hover:border-[#B7F34A]/60 transition-colors">
                <input
                  type="checkbox"
                  checked={allowAiCallAnswering}
                  onChange={(e) => setAllowAiCallAnswering(e.target.checked)}
                  className="mt-0.5 w-4 h-4 accent-[#84cc16] shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] flex items-center gap-1.5">
                    <PhoneIncoming className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                    <span>Auto-Answer Unanswered Incoming Calls</span>
                  </p>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] mt-0.5">
                    When an incoming call rings and you don&apos;t pick up, let CallMate AI automatically answer, interact with the caller, and save a summary.
                  </p>
                </div>
              </label>
            </div>

            {/* Personal Phone Number */}
            <div>
              <label className="flex items-center gap-1.5 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] mb-1.5">
                <Smartphone className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                <span>Your Mobile Number (for incoming call forwarding & AI pickup)</span>
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 98XXXXXXXX"
                className="w-full px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>

            {/* Language Selection (All 8 supported languages) */}
            <div className="space-y-2">
              <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Primary Language
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {SUPPORTED_LANGUAGES.map((lang) => {
                  const isSelected = preferredLanguage === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => {
                        setPreferredLanguage(lang.code);
                        if (lang.code === "kn") setPreferredVoice("kavya");
                        else if (lang.code === "hi") setPreferredVoice("aarav");
                        else setPreferredVoice("alloy");
                      }}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        isSelected
                          ? "bg-[#B7F34A] text-[#090B0A] border-[#B7F34A] font-extrabold"
                          : "bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60"
                      }`}
                    >
                      <p className="text-xs font-bold truncate">{lang.nativeLabel}</p>
                      <p className={`text-[10px] truncate ${isSelected ? "opacity-80" : "text-[#566156] dark:text-[#A0A69D]"}`}>
                        {lang.name}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="px-6 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all inline-flex items-center gap-2 cursor-pointer"
              >
                <span>Continue to Voice & Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 2: VOICE & USER INFORMATION FOR AI */}
        {step === 2 && (
          <div className="space-y-5">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center mx-auto">
                <Volume2 className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
                Voice & Personal Details for AI
              </h2>
              <p className="text-xs text-[#566156] dark:text-[#A0A69D] max-w-md mx-auto">
                Store your instructions or details so when someone calls and you don&apos;t pick up, CallMate AI answers accurately with your context.
              </p>
            </div>

            <div className="flex rounded-xl bg-[#EEF2EA] dark:bg-[#111411] p-1 max-w-xs mx-auto text-xs font-semibold">
              <button
                type="button"
                onClick={() => setVoiceType("ai")}
                className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  voiceType === "ai"
                    ? "bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#B7F34A] shadow-sm font-bold"
                    : "text-[#566156] dark:text-[#A0A69D]"
                }`}
              >
                AI Speech Models
              </button>
              <button
                type="button"
                onClick={() => setVoiceType("custom")}
                className={`flex-1 py-1.5 rounded-lg transition-colors cursor-pointer ${
                  voiceType === "custom"
                    ? "bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#B7F34A] shadow-sm font-bold"
                    : "text-[#566156] dark:text-[#A0A69D]"
                }`}
              >
                My Recorded Voice
              </button>
            </div>

            {voiceType === "ai" ? (
              <div className="space-y-2.5">
                {[
                  { id: "alloy", name: "Alloy", desc: "Multilingual & Clear Indian English Accent" },
                  { id: "kavya", name: "Kavya", desc: "Kannada Native • Warm & Polite" },
                  { id: "aarav", name: "Aarav", desc: "Hindi Native • Clear & Professional" },
                ].map((voice) => {
                  const isSelected = preferredVoice === voice.id;
                  return (
                    <div
                      key={voice.id}
                      onClick={() => setPreferredVoice(voice.id)}
                      className={`p-3.5 rounded-2xl border flex items-center justify-between cursor-pointer transition-all ${
                        isSelected
                          ? "border-[#B7F34A] bg-[#B7F34A]/15"
                          : "border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] hover:border-[#B7F34A]/50"
                      }`}
                    >
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-extrabold ${
                            isSelected
                              ? "bg-[#B7F34A] text-[#090B0A]"
                              : "bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2]"
                          }`}
                        >
                          {voice.name.charAt(0)}
                        </div>
                        <div>
                          <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                            {voice.name}
                          </p>
                          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                            {voice.desc}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handlePlayVoiceSample(voice.id);
                        }}
                        className="p-2 rounded-xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
                        title="Preview audio sample"
                      >
                        {isPlayingSample && preferredVoice === voice.id ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-2 text-xs">
                <div className="flex items-center gap-2 font-bold text-[#172017] dark:text-[#F5F7F2]">
                  <Mic className="w-4 h-4 text-[#65a30d] dark:text-[#B7F34A]" /> Personal Voice Studio
                </div>
                <p className="text-[#566156] dark:text-[#A0A69D] leading-relaxed">
                  You can record personal voice greetings in the Voice Studio after entering your dashboard.
                </p>
              </div>
            )}

            {/* Personal Details & Instructions for AI Calls */}
            <div>
              <label className="block text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] mb-1.5">
                Personal / Business Information for AI Callers (Optional)
              </label>
              <textarea
                rows={3}
                value={aiInstructions}
                onChange={(e) => setAiInstructions(e.target.value)}
                placeholder="e.g. I work 9 AM - 6 PM in Bengaluru. If I miss a call, take the caller's name, purpose, and tell deliveries to leave parcels at the front gate."
                className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>

            <div className="pt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-xs font-bold text-[#566156] dark:text-[#A0A69D] hover:underline cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                onClick={() => setStep(3)}
                className="px-6 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all inline-flex items-center gap-2 cursor-pointer"
              >
                <span>Continue to Final Step</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* STEP 3: IMPORT CONTACTS & LAUNCH */}
        {step === 3 && (
          <div className="space-y-6">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h2 className="text-2xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
                Ready to Protect Your Calls
              </h2>
              <p className="text-xs text-[#566156] dark:text-[#A0A69D] max-w-md mx-auto">
                Your permissions and stored details are ready. Import your contacts now if you like, then launch your dashboard.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1">
                <p className="font-extrabold text-[#172017] dark:text-[#F5F7F2] flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" /> Auto-Answer Status
                </p>
                <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                  {allowAiCallAnswering
                    ? "Enabled — AI picks up unanswered incoming calls and talks naturally."
                    : "Paused — You can turn AI answering on anytime in Call Manager."}
                </p>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1">
                <p className="font-extrabold text-[#172017] dark:text-[#F5F7F2] flex items-center gap-1.5">
                  <UserCheck className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" /> Personal Details & Contacts
                </p>
                <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                  Profile sharing: {allowProfileSharing ? "Allowed" : "Private"} • Contacts:{" "}
                  {allowContactsAccess ? "Enabled" : "Off"}
                </p>
              </div>
            </div>

            {allowContactsAccess && (
              <div className="p-4 rounded-2xl bg-[#B7F34A]/10 border border-[#B7F34A]/40 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                    Sync Phone / File Contacts
                  </p>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                    {importedCount > 0
                      ? `${importedCount} contact(s) imported cleanly.`
                      : "Import via mobile Contact Picker, .vcf vCard, or .csv file."}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsImportOpen(true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#090B0A] text-[#F5F7F2] dark:bg-[#F5F7F2] dark:text-[#090B0A] hover:opacity-90 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{importedCount > 0 ? "Import More" : "Import Contacts"}</span>
                </button>
              </div>
            )}

            <div className="pt-2 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setStep(2)}
                className="text-xs font-bold text-[#566156] dark:text-[#A0A69D] hover:underline cursor-pointer"
              >
                ← Back
              </button>
              <button
                type="button"
                disabled={isSubmitting}
                onClick={handleCompleteOnboarding}
                className="px-6 py-3 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all disabled:opacity-50 inline-flex items-center gap-2 cursor-pointer"
              >
                {isSubmitting ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-[#090B0A] border-t-transparent rounded-full animate-spin" />
                    <span>Saving Setup...</span>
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

      <DeviceContactImportModal
        isOpen={isImportOpen}
        onClose={() => setIsImportOpen(false)}
        onImportComplete={(added) => setImportedCount((c) => c + added)}
      />
    </div>
  );
}
