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
  const isActive = isListening || isSpeaking;

  const ringColor = isError
    ? "border-rose-400/50 bg-rose-500/10"
    : isOffline
    ? "border-[#A0A69D]/25 bg-[#191D19]/40"
    : isThinking
    ? "border-amber-400/50 bg-amber-400/10"
    : "border-[#B7F34A]/50 bg-[#B7F34A]/10";

  const orbitStroke = isError
    ? "border-rose-400/40"
    : isOffline
    ? "border-zinc-500/25"
    : isThinking
    ? "border-amber-300/60"
    : "border-[#B7F34A]/55";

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
    ? { scale: [1, 1.1, 0.97, 1.08, 1] }
    : isListening
    ? { scale: [1, 1.08, 1] }
    : isThinking
    ? { rotate: [0, 360] }
    : state === "ready"
    ? { scale: [1, 1.03, 1] }
    : {};

  const transition = reduceMotion
    ? undefined
    : isSpeaking
    ? { duration: 1.35, repeat: Infinity, ease: "easeInOut" as const }
    : isListening
    ? { duration: 1.5, repeat: Infinity, ease: "easeInOut" as const }
    : isThinking
    ? { duration: 2.8, repeat: Infinity, ease: "linear" as const }
    : { duration: 3.8, repeat: Infinity, ease: "easeInOut" as const };

  return (
    <div className="relative flex items-center justify-center w-24 h-24 sm:w-28 sm:h-28 shrink-0">
      {/* Ambient sonar ripple when active or ready */}
      {!reduceMotion && !isOffline && (
        <motion.div
          animate={{
            scale: isActive ? [0.95, 1.42, 0.95] : [0.96, 1.2, 0.96],
            opacity: isActive ? [0.45, 0, 0.45] : [0.22, 0, 0.22],
          }}
          transition={{ duration: isActive ? 1.7 : 3.4, repeat: Infinity, ease: "easeOut" }}
          className={`absolute inset-1 rounded-full ${
            isError ? "bg-rose-500/20" : isThinking ? "bg-amber-400/20" : "bg-[#B7F34A]/20"
          }`}
        />
      )}

      {/* Counter-rotating dashed orbital ring */}
      <motion.div
        animate={
          reduceMotion
            ? undefined
            : { rotate: isThinking ? [0, -360] : [0, 360] }
        }
        transition={{ duration: isActive || isThinking ? 8 : 18, repeat: Infinity, ease: "linear" }}
        className={`absolute inset-0 rounded-full border border-dashed ${orbitStroke}`}
      />

      {/* Inner harmonic aura ring */}
      <motion.div
        animate={
          reduceMotion
            ? undefined
            : isActive
            ? { scale: [1, 1.2, 1], opacity: [0.65, 0.2, 0.65] }
            : state === "ready"
            ? { scale: [1, 1.08, 1], opacity: [0.4, 0.18, 0.4] }
            : undefined
        }
        transition={{ duration: isActive ? 1.5 : 3.8, repeat: Infinity, ease: "easeInOut" }}
        className={`absolute inset-1.5 rounded-full border ${ringColor}`}
      />

      {/* Core Orb */}
      <motion.div
        whileHover={reduceMotion ? undefined : { scale: 1.06 }}
        animate={scaleAnim}
        transition={transition}
        className={`relative w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-gradient-to-br ${coreStyle} shadow-[0_0_30px_-5px_rgba(183,243,74,0.5)] flex items-center justify-center ring-2 ring-white/25 dark:ring-black/20`}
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
