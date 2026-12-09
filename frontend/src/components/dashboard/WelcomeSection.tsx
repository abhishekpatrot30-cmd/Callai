"use client";

import React, { useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { CheckCircle2, Clock, RefreshCw, Shield, UserPlus, Loader2 } from "lucide-react";
import type { InboundRoute } from "@/types/assistant";

interface WelcomeSectionProps {
  userName?: string;
  userPhone?: string | null;
  phoneVerified?: boolean;
  primaryRoute: InboundRoute | null;
  aiOnline: boolean;
  isUpdatingAvailability: boolean;
  isLinkingLine?: boolean;
  onQuickLinkLine?: () => Promise<void>;
  onOpenPhoneSetup?: () => void;
  onChangeAvailability: (mode: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY" | "PAUSED") => Promise<void>;
  onRefresh: () => void;
  isRefreshing: boolean;
  onQuickAddContact: () => void;
}

export default function WelcomeSection({
  userName,
  userPhone,
  phoneVerified = false,
  primaryRoute,
  aiOnline,
  isUpdatingAvailability,
  isLinkingLine = false,
  onQuickLinkLine,
  onOpenPhoneSetup,
  onChangeAvailability,
  onRefresh,
  isRefreshing,
  onQuickAddContact,
}: WelcomeSectionProps) {
  const reduceMotion = useReducedMotion();
  const [greeting, setGreeting] = useState("Good morning!");

  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(
      hour < 12 ? "Good morning!" : hour < 17 ? "Good afternoon!" : "Good evening!"
    );
  }, []);

  const currentMode: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY" | "PAUSED" =
    !primaryRoute || !primaryRoute.is_active
      ? "PAUSED"
      : (primaryRoute.answer_mode as any) || "AI_AFTER_RING";

  const availabilityLabel = !primaryRoute
    ? "Setup Needed: Link Line"
    : !primaryRoute.is_active
    ? "Auto-answer paused"
    : currentMode === "ALWAYS_AI"
    ? "Always AI Answering"
    : currentMode === "VOICEMAIL_ONLY"
    ? "Voicemail Mode"
    : `AI After ${primaryRoute.ring_timeout_seconds ?? 15}s Ring`;

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.28 }}
      className="relative overflow-hidden rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
    >
      {!reduceMotion && (
        <motion.div
          aria-hidden="true"
          animate={{ opacity: [0.35, 0.7, 0.35], scale: [1, 1.06, 1] }}
          transition={{ duration: 4.5, repeat: Infinity, ease: "easeInOut" }}
          className="pointer-events-none absolute -top-12 -right-12 w-40 h-40 rounded-full bg-[#B7F34A]/15 blur-2xl"
        />
      )}
      <div className="relative z-10 space-y-1.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
            {greeting} {userName ? userName.split(" ")[0] : ""}
          </h2>
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
              primaryRoute?.is_active && aiOnline
                ? "bg-[#B7F34A]/20 text-[#2E4606] border-[#9BD62F] dark:bg-[#B7F34A]/15 dark:text-[#B7F34A] dark:border-[#B7F34A]/35"
                : "bg-[#EEF2EA] text-[#566156] border-[#DCE4D5] dark:bg-[#111411] dark:text-[#A0A69D] dark:border-[#262C26]"
            }`}
          >
            {primaryRoute?.is_active ? (
              <span className="relative flex h-2 w-2" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500" />
              </span>
            ) : (
              <Clock className="w-3.5 h-3.5" />
            )}
            <span>{availabilityLabel}</span>
          </span>
        </div>

        <p className="text-xs sm:text-sm text-[#566156] dark:text-[#A0A69D]">
          {aiOnline
            ? "Your AI assistant is ready to handle your calls."
            : "AI provider is checking connectivity or running on local fallback."}
        </p>
      </div>

      {/* Quick Availability Switch + Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <div
          className="inline-flex items-center p-1 rounded-xl bg-[#EEF2EA] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]"
          role="group"
          aria-label="Quick availability switch"
        >
          {(
            [
              { id: "AI_AFTER_RING", label: "After Ring" },
              { id: "ALWAYS_AI", label: "Always AI" },
              { id: "VOICEMAIL_ONLY", label: "Voicemail" },
              { id: "PAUSED", label: "Off" },
            ] as const
          ).map((opt) => {
            const active = currentMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                disabled={!primaryRoute || isUpdatingAvailability}
                onClick={() => onChangeAvailability(opt.id)}
                title={!primaryRoute ? "Connect a phone number first" : `Switch mode to ${opt.label}`}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all disabled:opacity-50 ${
                  active
                    ? "bg-[#B7F34A] text-[#090B0A] shadow-xs"
                    : "text-[#566156] dark:text-[#A0A69D] hover:text-[#172017] dark:hover:text-[#F5F7F2]"
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          {isUpdatingAvailability && (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B7F34A] mx-1.5" />
          )}
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={isRefreshing}
          aria-label="Refresh dashboard data"
          className="p-2.5 rounded-xl border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] hover:border-[#B7F34A] transition-colors active:scale-95"
        >
          <RefreshCw className={`w-4 h-4 ${isRefreshing ? "animate-spin text-[#B7F34A]" : ""}`} />
        </button>

        <button
          type="button"
          onClick={onQuickAddContact}
          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-bold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all active:scale-95"
        >
          <UserPlus className="w-3.5 h-3.5" />
          <span>Add Contact</span>
        </button>

        {!primaryRoute && (
          <button
            type="button"
            disabled={isLinkingLine}
            onClick={() => {
              if (phoneVerified && userPhone && onQuickLinkLine) {
                onQuickLinkLine();
              } else if (onOpenPhoneSetup) {
                onOpenPhoneSetup();
              } else if (onQuickLinkLine) {
                onQuickLinkLine();
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-[11px] font-bold border border-[#9BD62F] bg-[#B7F34A]/20 text-[#2E4606] dark:bg-[#B7F34A]/15 dark:text-[#B7F34A] hover:bg-[#B7F34A]/30 transition-colors disabled:opacity-50"
          >
            {isLinkingLine ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Shield className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            )}
            <span>
              {isLinkingLine
                ? "Linking..."
                : phoneVerified && userPhone
                ? "Link My Line"
                : "Connect Line"}
            </span>
          </button>
        )}
      </div>
    </motion.section>
  );
}
