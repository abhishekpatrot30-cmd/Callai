"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { AIAssistantState } from "./AIStatusIndicator";

const BAR_HEIGHTS = [10, 18, 28, 22, 34, 24, 30, 16, 26, 18, 12];

export default function VoiceWaveform({ state }: { state: AIAssistantState }) {
  const reduceMotion = useReducedMotion();
  const active = state === "speaking" || state === "listening";
  const thinking = state === "thinking" || state === "processing";
  const ready = state === "ready";

  return (
    <div
      className="flex items-center justify-center gap-1 h-9 px-2"
      aria-label={`Voice waveform (${state})`}
    >
      {BAR_HEIGHTS.map((baseH, idx) => {
        const targetH = active
          ? [8, baseH + 4, 12, baseH, 8]
          : thinking
          ? [8, 16 + (idx % 3) * 4, 8]
          : ready
          ? [6, 9 + (idx % 3) * 2, 6]
          : 6;
        return (
          <motion.span
            key={idx}
            animate={
              reduceMotion
                ? { height: active ? baseH : ready ? 8 : 6 }
                : { height: targetH }
            }
            transition={
              reduceMotion
                ? { duration: 0.1 }
                : {
                    duration: active ? 0.65 + (idx % 3) * 0.14 : thinking ? 0.95 : 2.2,
                    repeat: active || thinking || ready ? Infinity : 0,
                    ease: "easeInOut",
                    delay: idx * 0.05,
                  }
            }
            className={`w-1 rounded-full transition-colors ${
              state === "error"
                ? "bg-rose-400"
                : state === "offline"
                ? "bg-zinc-500/40"
                : active
                ? "bg-[#65a30d] dark:bg-[#B7F34A] shadow-[0_0_8px_rgba(183,243,74,0.45)]"
                : thinking
                ? "bg-amber-400/85"
                : ready
                ? "bg-[#65a30d]/60 dark:bg-[#B7F34A]/55"
                : "bg-[#A0A69D]/45"
            }`}
            style={{ height: 6 }}
          />
        );
      })}
    </div>
  );
}
