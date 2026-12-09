"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useAuth } from "@/lib/auth-context";
import {
  PhoneCall,
  PhoneIncoming,
  Bot,
  Calendar,
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Sparkles,
  Globe,
  Volume2,
  MessageSquareText,
} from "lucide-react";

interface CallFlowScenario {
  id: string;
  label: string;
  modeTag: string;
  callerLabel: string;
  callerLine: string;
  aiLine: string;
  outcomeLabel: string;
  languageBadge: string;
}

const SCENARIOS: CallFlowScenario[] = [
  {
    id: "busy",
    label: "Busy Mode",
    modeTag: "Busy • Auto-Answer",
    callerLabel: "Incoming Call",
    callerLine: "\"Hi, can I speak with the owner for two minutes?\"",
    aiLine:
      "\"Hello! I'm CallMate AI. They are in a meeting right now — share your name and purpose and I'll send an instant summary.\"",
    outcomeLabel: "Message & callback note saved",
    languageBadge: "English • Auto-Matched",
  },
  {
    id: "spam",
    label: "Spam Shield",
    modeTag: "Everyday • Screening",
    callerLabel: "Promotional Caller",
    callerLine: "\"Congratulations! You are pre-approved for a credit card offer...\"",
    aiLine:
      "\"Thank you, however the owner has asked CallMate AI to politely decline promotional and telemarketing calls. Goodbye.\"",
    outcomeLabel: "Blocked politely without ringing you",
    languageBadge: "Hindi / English",
  },
  {
    id: "delivery",
    label: "Parcel Guide",
    modeTag: "Delivery Rule Active",
    callerLabel: "Delivery Partner",
    callerLine: "\"Sir, I am outside the gate with your package delivery.\"",
    aiLine:
      "\"Please leave the parcel with the security desk at the main gate. I have notified the owner right away.\"",
    outcomeLabel: "Instant app alert delivered",
    languageBadge: "Kannada / Tamil / Telugu",
  },
  {
    id: "business",
    label: "Business Desk",
    modeTag: "Business Assistant",
    callerLabel: "New Client Enquiry",
    callerLine: "\"Hello, I want to enquire about booking a consultation slot.\"",
    aiLine:
      "\"Welcome! I can note your name, requirement, and preferred callback slot in IST for our team right now.\"",
    outcomeLabel: "Lead captured in Call History",
    languageBadge: "8 Languages + Auto-Detect",
  },
];

const SUPPORTED_BADGES = [
  "Auto-Detect",
  "English",
  "हिंदी",
  "ಕನ್ನಡ",
  "தமிழ்",
  "తెలుగు",
  "മലയാളം",
  "मराठी",
  "বাংলা",
];

const WAVE_BARS = [10, 20, 30, 18, 28, 34, 22, 30, 16, 24, 14];

export default function LandingPage() {
  const { user } = useAuth();
  const reduceMotion = useReducedMotion();
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [autoCycle, setAutoCycle] = useState(true);

  useEffect(() => {
    if (reduceMotion || !autoCycle) return;
    const timer = setInterval(() => {
      setScenarioIdx((prev) => (prev + 1) % SCENARIOS.length);
    }, 4500);
    return () => clearInterval(timer);
  }, [reduceMotion, autoCycle]);

  const activeScenario = SCENARIOS[scenarioIdx] || SCENARIOS[0];

  const coreFeatures = [
    {
      title: "Smart AI Call Manager",
      desc: "15 ready-to-use call handling rules across Busy, Everyday Calls, and Business Assistant with interactive preview.",
      icon: SlidersHorizontal,
      href: "/call-manager",
    },
    {
      title: "Live Multilingual AI Assistant",
      desc: "Speak or chat naturally in 8 languages plus auto-detection to dial contacts, summarize calls, and check schedules.",
      icon: Bot,
      href: "/assistant",
    },
    {
      title: "Incoming Call Auto-Pickup",
      desc: "Screen unknown callers, forward existing SIM calls, capture clean voicemails, and escalate emergencies automatically.",
      icon: PhoneIncoming,
      href: "/incoming-calls",
    },
    {
      title: "Email-Linked Contacts & Import",
      desc: "Organize contacts under one email, toggle per-contact AI answering, or bulk-import via vCard, CSV, and device picker.",
      icon: Users,
      href: "/contacts",
    },
    {
      title: "Spam & Sales Call Screening",
      desc: "Stop telemarketers, recorded robocalls, and loan recovery pitches before they interrupt your focus or sleep.",
      icon: ShieldCheck,
      href: "/call-manager?tab=everyday",
    },
    {
      title: "Scheduled Calls in IST",
      desc: "Plan one-time or recurring outbound AI calls in Asia/Kolkata (IST) with full consent controls and call transcripts.",
      icon: Calendar,
      href: "/schedules",
    },
  ];

  return (
    <div id="top" className="space-y-12 py-4 sm:py-8">
      {/* Hero Section with Project-Based Animated AI Call Engine */}
      <section className="max-w-6xl mx-auto">
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 14 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.35 }}
          className="relative overflow-hidden rounded-3xl bg-[#090B0A] text-[#F5F7F2] p-6 sm:p-10 lg:p-12 shadow-2xl border border-[#262C26]"
        >
          {/* Ambient radial lime aura */}
          {!reduceMotion && (
            <motion.div
              aria-hidden="true"
              animate={{ opacity: [0.22, 0.42, 0.22], scale: [1, 1.08, 1] }}
              transition={{ duration: 5.5, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none -top-24 -right-20 absolute w-80 h-80 rounded-full bg-[#B7F34A]/20 blur-3xl"
            />
          )}

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
            {/* Left Copy & CTAs */}
            <div className="lg:col-span-6 space-y-6">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#B7F34A]/15 border border-[#B7F34A]/35 text-[#B7F34A] text-xs font-extrabold">
                <Sparkles className="w-3.5 h-3.5" />
                <span>CallMate AI • Personal & Business Receptionist</span>
              </div>

              <div className="space-y-3">
                <h1 className="text-3xl sm:text-5xl font-black tracking-tight leading-[1.12] text-[#F5F7F2]">
                  Your AI Answers Every Call{" "}
                  <span className="text-[#B7F34A]">Just Like You.</span>
                </h1>
                <p className="text-sm sm:text-base text-[#A0A69D] leading-relaxed">
                  Handle incoming calls when you are busy or driving, filter out sales spam, collect caller messages, and place smart outbound calls in 8 languages + auto-detect.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {user ? (
                  <>
                    <Link
                      href="/dashboard"
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-extrabold text-[#090B0A] bg-[#B7F34A] hover:brightness-95 shadow-md transition-all active:scale-95"
                    >
                      <PhoneCall className="w-4 h-4" />
                      <span>Go to Dashboard</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                    <Link
                      href="/call-manager"
                      className="inline-flex items-center gap-2 px-5 py-3 rounded-xl text-sm font-bold text-[#F5F7F2] bg-[#191D19] hover:border-[#B7F34A]/60 border border-[#262C26] transition-all"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-[#B7F34A]" />
                      <span>AI Call Manager</span>
                    </Link>
                  </>
                ) : (
                  <>
                    <Link
                      href="/register"
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-extrabold text-[#090B0A] bg-[#B7F34A] hover:brightness-95 shadow-md transition-all active:scale-95"
                    >
                      <span>Get Started</span>
                      <ArrowRight className="w-4 h-4" />
                    </Link>
                    <Link
                      href="/login"
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-[#F5F7F2] bg-[#191D19] hover:border-[#B7F34A]/60 border border-[#262C26] transition-all"
                    >
                      <span>Sign In</span>
                    </Link>
                  </>
                )}
              </div>

              {/* Supported Languages Pill Strip */}
              <div className="space-y-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#A0A69D]">
                  <Globe className="w-3.5 h-3.5 text-[#B7F34A]" />
                  <span>Speaks & Understands 8 Languages + Auto-Detect</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {SUPPORTED_BADGES.map((lang) => (
                    <span
                      key={lang}
                      className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-[#111411] text-[#F5F7F2] border border-[#262C26]"
                    >
                      {lang}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Right Column: Unique Animated CallMate AI Flow Showcase */}
            <div className="lg:col-span-6">
              <div className="rounded-3xl bg-[#111411] border border-[#262C26] p-5 sm:p-6 space-y-5 shadow-xl">
                {/* Orb + Waveform + Scenario Header */}
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3.5">
                    <div className="relative w-14 h-14 flex items-center justify-center shrink-0">
                      {!reduceMotion && (
                        <motion.span
                          aria-hidden="true"
                          animate={{ scale: [0.95, 1.38, 0.95], opacity: [0.45, 0, 0.45] }}
                          transition={{ duration: 2.1, repeat: Infinity, ease: "easeOut" }}
                          className="absolute inset-0 rounded-full bg-[#B7F34A]/30"
                        />
                      )}
                      <motion.div
                        animate={
                          reduceMotion ? undefined : { rotate: [0, 360] }
                        }
                        transition={{ duration: 14, repeat: Infinity, ease: "linear" }}
                        className="absolute inset-0 rounded-full border border-dashed border-[#B7F34A]/60"
                      />
                      <div className="relative w-11 h-11 rounded-full bg-gradient-to-br from-[#B7F34A] to-[#74B816] text-[#090B0A] flex items-center justify-center shadow-md">
                        <Volume2 className="w-5 h-5" />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-extrabold text-[#F5F7F2]">
                          CallMate AI Live Flow
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#B7F34A]/20 text-[#B7F34A] border border-[#B7F34A]/30">
                          Preview
                        </span>
                      </div>
                      <p className="text-[11px] text-[#A0A69D] mt-0.5">
                        {activeScenario.modeTag}
                      </p>
                    </div>
                  </div>

                  {/* Animated Voice Waveform */}
                  <div className="hidden sm:flex items-center gap-1 h-8 px-2" aria-hidden="true">
                    {WAVE_BARS.map((h, i) => (
                      <motion.span
                        key={i}
                        animate={
                          reduceMotion
                            ? { height: Math.round(h * 0.65) }
                            : { height: [6, h, 10, Math.round(h * 0.8), 6] }
                        }
                        transition={
                          reduceMotion
                            ? undefined
                            : {
                                duration: 0.9 + (i % 3) * 0.16,
                                repeat: Infinity,
                                delay: i * 0.06,
                                ease: "easeInOut",
                              }
                        }
                        className="w-1 rounded-full bg-[#B7F34A]"
                        style={{ height: 8 }}
                      />
                    ))}
                  </div>
                </div>

                {/* Interactive Mode Selector */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {SCENARIOS.map((sc, idx) => {
                    const active = idx === scenarioIdx;
                    return (
                      <button
                        key={sc.id}
                        type="button"
                        onClick={() => {
                          setAutoCycle(false);
                          setScenarioIdx(idx);
                        }}
                        className={`px-2.5 py-2 rounded-xl text-[11px] font-bold transition-all cursor-pointer ${
                          active
                            ? "bg-[#B7F34A] text-[#090B0A]"
                            : "bg-[#191D19] text-[#A0A69D] border border-[#262C26] hover:text-[#F5F7F2]"
                        }`}
                      >
                        {sc.label}
                      </button>
                    );
                  })}
                </div>

                {/* Animated Conversation Flow */}
                <AnimatePresence mode="wait">
                  <motion.div
                    key={activeScenario.id}
                    initial={reduceMotion ? false : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduceMotion ? undefined : { opacity: 0, y: -6 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-3"
                  >
                    <div className="p-3.5 rounded-2xl bg-[#191D19] border border-[#262C26] space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#A0A69D]">
                        <span className="inline-flex items-center gap-1">
                          <PhoneIncoming className="w-3 h-3 text-sky-400" />
                          <span>{activeScenario.callerLabel}</span>
                        </span>
                        <span>{activeScenario.languageBadge}</span>
                      </div>
                      <p className="text-xs text-[#F5F7F2] leading-relaxed">
                        {activeScenario.callerLine}
                      </p>
                    </div>

                    <div className="p-3.5 rounded-2xl bg-[#B7F34A]/10 border border-[#B7F34A]/35 space-y-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-[#B7F34A]">
                        <Bot className="w-3 h-3" />
                        <span>CallMate AI Response</span>
                      </div>
                      <p className="text-xs text-[#F5F7F2] leading-relaxed">
                        {activeScenario.aiLine}
                      </p>
                    </div>

                    <div className="flex items-center justify-between px-3 py-2 rounded-xl bg-[#191D19] border border-[#262C26] text-[11px] font-semibold text-[#A0A69D]">
                      <span className="inline-flex items-center gap-1.5 text-[#B7F34A]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>{activeScenario.outcomeLabel}</span>
                      </span>
                      <span className="inline-flex items-center gap-1 text-[10px]">
                        <MessageSquareText className="w-3 h-3" />
                        <span>Interactive Simulation</span>
                      </span>
                    </div>
                  </motion.div>
                </AnimatePresence>
              </div>
            </div>
          </div>
        </motion.div>
      </section>

      {/* Core Capabilities */}
      <section id="features" className="max-w-6xl mx-auto space-y-5 scroll-mt-24">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
              Built for Real Everyday Calling
            </h2>
            <p className="text-xs sm:text-sm text-[#566156] dark:text-[#A0A69D]">
              Connect your phone, turn on your preferred rules, and let CallMate AI handle callers automatically
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {coreFeatures.map((feat, idx) => {
            const Icon = feat.icon;
            return (
              <motion.div
                key={feat.title}
                initial={reduceMotion ? false : { opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.24, delay: reduceMotion ? 0 : idx * 0.04 }}
                whileHover={reduceMotion ? undefined : { y: -3 }}
              >
                <Link
                  href={user ? feat.href : "/login"}
                  className="block h-full rounded-3xl p-5 bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/70 hover:shadow-md transition-all space-y-3 group"
                >
                  <div className="w-10 h-10 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center group-hover:scale-105 transition-transform">
                    <Icon className="w-5 h-5" />
                  </div>
                  <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2] group-hover:text-[#65a30d] dark:group-hover:text-[#B7F34A] transition-colors">
                    {feat.title}
                  </h3>
                  <p className="text-xs text-[#566156] dark:text-[#A0A69D] leading-relaxed">
                    {feat.desc}
                  </p>
                </Link>
              </motion.div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
