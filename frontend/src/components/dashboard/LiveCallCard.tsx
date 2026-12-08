"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  PhoneCall,
  PhoneForwarded,
  PhoneIncoming,
  PhoneOff,
  Mic,
  MicOff,
  Radio,
  Bot,
} from "lucide-react";
import type { InboundRoute } from "@/types/assistant";

interface LiveCallCardProps {
  activeBackendCall: any | null;
  liveSessionActive: boolean;
  liveSessionMuted: boolean;
  liveSessionStartedAt: number | null;
  lastTranscript: string;
  primaryRoute: InboundRoute | null;
  assistantName: string;
  onToggleMute: () => void;
  onEndLiveSession: () => Promise<void>;
  onStartQuickVoiceCall: () => void;
}

export default function LiveCallCard({
  activeBackendCall,
  liveSessionActive,
  liveSessionMuted,
  liveSessionStartedAt,
  lastTranscript,
  primaryRoute,
  assistantName,
  onToggleMute,
  onEndLiveSession,
  onStartQuickVoiceCall,
}: LiveCallCardProps) {
  const reduceMotion = useReducedMotion();
  const [elapsedSec, setElapsedSec] = useState(0);

  const isActive = liveSessionActive || Boolean(activeBackendCall);

  useEffect(() => {
    if (!isActive) {
      setElapsedSec(0);
      return;
    }
    const baseMs = liveSessionActive
      ? liveSessionStartedAt || Date.now()
      : activeBackendCall?.started_at
      ? new Date(activeBackendCall.started_at).getTime()
      : Date.now();

    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [isActive, liveSessionActive, liveSessionStartedAt, activeBackendCall]);

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60)
      .toString()
      .padStart(2, "0");
    const s = (sec % 60).toString().padStart(2, "0");
    return `${m}:${s}`;
  };

  const callerName = liveSessionActive
    ? "Live Assistant Voice Session"
    : activeBackendCall?.contact?.name || activeBackendCall?.recipient_phone || "No Active Call";

  const callerSub = liveSessionActive
    ? `Interactive conversation with ${assistantName}`
    : activeBackendCall
    ? `${activeBackendCall.direction || "INBOUND"} • ${activeBackendCall.recipient_phone}`
    : primaryRoute?.is_active
    ? `Listening on ${primaryRoute.phone_number} for incoming calls`
    : "Connect a line or start a voice conversation";

  const canTransfer = Boolean(
    activeBackendCall && primaryRoute?.handoff_phone_number
  );

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: 0.12 }}
      className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div className="relative flex items-center justify-center">
            {isActive && !reduceMotion && (
              <motion.span
                aria-hidden="true"
                initial={{ scale: 0.9, opacity: 0.6 }}
                animate={{ scale: [1, 1.55, 1.8], opacity: [0.55, 0.15, 0] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: "easeOut" }}
                className="absolute inset-0 rounded-xl bg-[#B7F34A]/60"
              />
            )}
            <div
              className={`relative w-8 h-8 rounded-xl flex items-center justify-center ${
                isActive
                  ? "bg-[#B7F34A] text-[#090B0A]"
                  : "bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D]"
              }`}
            >
              <Radio className={`w-4 h-4 ${isActive ? "animate-pulse" : ""}`} />
            </div>
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              Call Manager & Live Monitor
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              Auto-displays incoming callers & active AI call status
            </p>
          </div>
        </div>

        <span
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border ${
            isActive
              ? "bg-[#B7F34A]/20 text-[#2E4606] border-[#9BD62F] dark:bg-[#B7F34A]/15 dark:text-[#B7F34A] dark:border-[#B7F34A]/40"
              : "bg-[#EEF2EA] text-[#566156] border-[#DCE4D5] dark:bg-[#111411] dark:text-[#A0A69D] dark:border-[#262C26]"
          }`}
        >
          {isActive && !reduceMotion && (
            <span className="flex items-end gap-0.5 h-3" aria-hidden="true">
              {[0, 1, 2].map((bar) => (
                <motion.span
                  key={bar}
                  animate={{ scaleY: [0.35, 1, 0.4] }}
                  transition={{
                    duration: 0.75,
                    repeat: Infinity,
                    delay: bar * 0.14,
                    ease: "easeInOut",
                  }}
                  className="w-0.5 h-3 origin-bottom rounded-full bg-current"
                />
              ))}
            </span>
          )}
          <span>{isActive ? `Active • ${formatTimer(elapsedSec)}` : "Standby"}</span>
        </span>
      </div>

      {/* Caller & AI Status Box */}
      <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-sm font-bold text-[#172017] dark:text-[#F5F7F2] truncate">
              {callerName}
            </p>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] truncate">
              {callerSub}
            </p>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2E4606] dark:text-[#B7F34A] shrink-0">
            <Bot className="w-3.5 h-3.5" />
            <span>
              {activeBackendCall
                ? activeBackendCall.call_outcome || "AI Answering"
                : liveSessionActive
                ? liveSessionMuted
                  ? "Muted"
                  : "AI Active"
                : primaryRoute?.is_active
                ? "Auto-Pickup Armed"
                : "Idle"}
            </span>
          </span>
        </div>

        {lastTranscript && isActive && (
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] pt-2 border-t border-[#DCE4D5] dark:border-[#262C26] line-clamp-2 whitespace-pre-wrap">
            {lastTranscript}
          </p>
        )}
      </div>

      {/* Real Supported Controls Only */}
      <div className="flex flex-wrap items-center gap-2">
        {liveSessionActive ? (
          <>
            <button
              type="button"
              onClick={onToggleMute}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                liveSessionMuted
                  ? "bg-amber-500/15 border-amber-500/40 text-amber-600 dark:text-amber-300"
                  : "bg-[#F6F8F4] dark:bg-[#111411] border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
              }`}
            >
              {liveSessionMuted ? <MicOff className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              <span>{liveSessionMuted ? "Unmute" : "Mute"}</span>
            </button>

            <button
              type="button"
              onClick={onEndLiveSession}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-rose-500 text-white hover:bg-rose-600 transition-colors"
            >
              <PhoneOff className="w-3.5 h-3.5" />
              <span>End & Save Call</span>
            </button>
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/calls"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all active:scale-95"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>Manage Calls</span>
            </Link>
            <Link
              href="/incoming-calls"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
            >
              <PhoneIncoming className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>Incoming Log</span>
            </Link>
          </div>
        )}

        {canTransfer && primaryRoute?.handoff_phone_number && (
          <a
            href={`tel:${primaryRoute.handoff_phone_number}`}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A]"
          >
            <PhoneForwarded className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            <span>Transfer ({primaryRoute.handoff_phone_number})</span>
          </a>
        )}
      </div>
    </motion.section>
  );
}
