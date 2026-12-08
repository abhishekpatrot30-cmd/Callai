"use client";

import React from "react";
import { motion, useReducedMotion } from "framer-motion";
import type { AIAssistantState } from "./AIStatusIndicator";

const BAR_HEIGHTS = [10, 18, 28, 16, 32, 22, 14, 26, 18, 12];

export default function VoiceWaveform({ state }: { state: AIAssistantState }) {
  const reduceMotion = useReducedMotion();
  const active = state === "speaking" || state === "listening";
  const thinking = state === "thinking" || state === "processing";

  return (
    <div
      className="flex items-center justify-center gap-1 h-9 px-2"
      aria-label={`Voice waveform (${state})`}
    >
      {BAR_HEIGHTS.map((baseH, idx) => {
        const targetH = active ? [8, baseH + 4, 10, baseH, 8] : thinking ? [8, 14, 8] : 6;
        return (
          <motion.span
            key={idx}
            animate={
              reduceMotion
                ? { height: active ? baseH : 6 }
                : { height: targetH }
            }
            transition={
              reduceMotion
                ? { duration: 0.1 }
                : {
                    duration: active ? 0.75 + (idx % 3) * 0.14 : 1.1,
                    repeat: active || thinking ? Infinity : 0,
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
                ? "bg-[#65a30d] dark:bg-[#B7F34A]"
                : thinking
                ? "bg-amber-400/80"
                : "bg-[#A0A69D]/45"
            }`}
            style={{ height: 6 }}
          />
        );
      })}
    </div>
  );
}
