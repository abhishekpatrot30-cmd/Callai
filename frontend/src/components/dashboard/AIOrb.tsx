"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import { Bot, Mic, Loader2, Volume2, AlertTriangle, WifiOff } from "lucide-react";
import type { AIAssistantState } from "./AIStatusIndicator";

export default function AIOrb({ state }: { state: AIAssistantState }) {
  const reduceMotion = useReducedMotion();

  const isListening = state === "listening";
  const isSpeaking = state === "speaking";
  const isThinking = state === "thinking" || state === "processing";
  const isError = state === "error";
  const isOffline = state === "offline";

  const ringColor = isError
    ? "border-rose-400/50 bg-rose-500/10"
    : isOffline
    ? "border-[#A0A69D]/25 bg-[#191D19]/40"
    : isThinking
    ? "border-amber-400/45 bg-amber-400/10"
    : "border-[#B7F34A]/45 bg-[#B7F34A]/10";

  const coreStyle = isError
    ? "from-rose-500 to-rose-700 text-white"
    : isOffline
    ? "from-zinc-600 to-zinc-800 text-zinc-200"
    : isThinking
    ? "from-amber-400 to-lime-400 text-[#090B0A]"
    : "from-[#B7F34A] via-[#9BE032] to-[#74B816] text-[#090B0A]";

  const scaleAnim = reduceMotion
    ? {}
    : isSpeaking
    ? { scale: [1, 1.09, 0.98, 1.07, 1] }
    : isListening
    ? { scale: [1, 1.07, 1] }
    : isThinking
    ? { rotate: [0, 360] }
    : state === "ready"
    ? { scale: [1, 1.025, 1] }
    : {};

  const transition = reduceMotion
    ? undefined
    : isSpeaking
    ? { duration: 1.4, repeat: Infinity, ease: "easeInOut" as const }
    : isListening
    ? { duration: 1.6, repeat: Infinity, ease: "easeInOut" as const }
    : isThinking
    ? { duration: 3.2, repeat: Infinity, ease: "linear" as const }
    : { duration: 4, repeat: Infinity, ease: "easeInOut" as const };

  return (
    <div className="relative flex items-center justify-center w-24 h-24 sm:w-28 sm:h-28 shrink-0">
      {/* Outer soft ring */}
      <motion.div
        animate={
          reduceMotion
            ? undefined
            : isListening || isSpeaking
            ? { scale: [1, 1.24, 1], opacity: [0.55, 0.15, 0.55] }
            : state === "ready"
            ? { scale: [1, 1.08, 1], opacity: [0.35, 0.18, 0.35] }
            : undefined
        }
        transition={{ duration: isListening || isSpeaking ? 1.8 : 4.2, repeat: Infinity, ease: "easeInOut" }}
        className={`absolute inset-1 rounded-full border ${ringColor}`}
      />

      {/* Core Orb */}
      <motion.div
        animate={scaleAnim}
        transition={transition}
        className={`relative w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-br ${coreStyle} shadow-[0_0_28px_-6px_rgba(183,243,74,0.45)] flex items-center justify-center`}
      >
        {isListening ? (
          <Mic className="w-7 h-7" />
        ) : isSpeaking ? (
          <Volume2 className="w-7 h-7" />
        ) : isThinking ? (
          <Loader2 className="w-7 h-7 animate-spin" />
        ) : isError ? (
          <AlertTriangle className="w-7 h-7" />
        ) : isOffline ? (
          <WifiOff className="w-6 h-6" />
        ) : (
          <Bot className="w-7 h-7" />
        )}
      </motion.div>
    </div>
  );
}
