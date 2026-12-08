"use client";

import React from "react";
import Link from "next/link";
import { useAuth } from "@/lib/auth-context";
import {
  PhoneCall,
  PhoneIncoming,
  Bot,
  Calendar,
  ArrowRight,
  CheckCircle2,
} from "lucide-react";

export default function LandingPage() {
  const { user } = useAuth();

  const coreFeatures = [
    {
      title: "AI Assistant & Live Voice Calls",
      desc: "Talk naturally or chat in English, Hindi, and Kannada to manage contacts, reminders, and calls.",
      icon: Bot,
      href: "/assistant",
    },
    {
      title: "Incoming Call Auto-Pickup & Voicemail",
      desc: "Automatically answer missed incoming calls after ring timeout, converse politely, and save caller voicemails.",
      icon: PhoneIncoming,
      href: "/incoming-calls",
    },
    {
      title: "Scheduled Calls in Asia/Kolkata (IST)",
      desc: "Schedule permitted personal or business calls with full call history, transcripts, and summaries.",
      icon: Calendar,
      href: "/schedules",
    },
  ];

  return (
    <div id="top" className="space-y-12 py-6">
      {/* Clean Hero */}
      <section className="max-w-5xl mx-auto">
        <div className="rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#1E1B4B] to-[#312E81] text-white p-8 sm:p-12 shadow-xl border border-indigo-500/20 space-y-6">
          <div className="space-y-3 max-w-2xl">
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.15]">
              Ai-personalcallassistant
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Answer missed incoming calls automatically, record caller voicemails, schedule permitted calls in India Standard Time (Asia/Kolkata), and manage everything through your AI assistant.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {user ? (
              <Link
                href="/dashboard"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-slate-900 bg-white hover:bg-indigo-50 shadow-md transition-all"
              >
                <PhoneCall className="w-4 h-4" />
                <span>Go to Dashboard</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            ) : (
              <>
                <Link
                  href="/register"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-bold text-slate-900 bg-white hover:bg-indigo-50 shadow-md transition-all"
                >
                  <span>Get Started</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
                <Link
                  href="/login"
                  className="inline-flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold text-white bg-white/10 hover:bg-white/20 border border-white/20 transition-all"
                >
                  <span>Login</span>
                </Link>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-5 text-xs text-indigo-200">
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              English • Hindi • Kannada
            </span>
            <span className="flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
              Asia/Kolkata (IST) Timezone
            </span>
          </div>
        </div>
      </section>

      {/* Core Capabilities */}
      <section id="features" className="max-w-5xl mx-auto space-y-5 scroll-mt-24">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
            Core Capabilities
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {coreFeatures.map((feat) => {
            const Icon = feat.icon;
            return (
              <Link
                key={feat.title}
                href={user ? feat.href : "/login"}
                className="glass-card p-5 border border-slate-200/90 dark:border-slate-800 hover:border-indigo-400 transition-all space-y-3 group"
              >
                <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-600 dark:bg-indigo-950/80 dark:text-indigo-400 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white group-hover:text-indigo-600 transition-colors">
                  {feat.title}
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                  {feat.desc}
                </p>
              </Link>
            );
          })}
        </div>
      </section>
    </div>
  );
}
