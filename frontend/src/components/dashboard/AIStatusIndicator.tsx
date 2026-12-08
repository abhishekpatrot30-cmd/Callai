"use client";

import React from "react";

export type AIAssistantState =
  | "idle"
  | "ready"
  | "listening"
  | "thinking"
  | "speaking"
  | "processing"
  | "error"
  | "offline";

const STATE_CONFIG: Record<
  AIAssistantState,
  {
    label: string;
    dotClass: string;
    pillClass: string;
  }
> = {
  idle: {
    label: "Idle",
    dotClass: "bg-[#A0A69D]",
    pillClass:
      "bg-[#EEF2EA] text-[#566156] border-[#DCE4D5] dark:bg-[#191D19] dark:text-[#A0A69D] dark:border-[#262C26]",
  },
  ready: {
    label: "Ready",
    dotClass: "bg-[#65a30d] dark:bg-[#B7F34A]",
    pillClass:
      "bg-[#B7F34A]/20 text-[#2E4606] border-[#9BD62F] dark:bg-[#B7F34A]/15 dark:text-[#B7F34A] dark:border-[#B7F34A]/35",
  },
  listening: {
    label: "Listening",
    dotClass: "bg-[#B7F34A] animate-ping",
    pillClass:
      "bg-[#B7F34A]/25 text-[#172017] border-[#8CCB25] dark:bg-[#B7F34A]/20 dark:text-[#B7F34A] dark:border-[#B7F34A]/50",
  },
  thinking: {
    label: "Thinking",
    dotClass: "bg-amber-400 animate-pulse",
    pillClass:
      "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-500/10 dark:text-amber-300 dark:border-amber-500/30",
  },
  speaking: {
    label: "Speaking",
    dotClass: "bg-emerald-500 dark:bg-[#B7F34A] animate-pulse",
    pillClass:
      "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-[#B7F34A]/20 dark:text-[#B7F34A] dark:border-[#B7F34A]/45",
  },
  processing: {
    label: "Processing",
    dotClass: "bg-sky-500 animate-pulse",
    pillClass:
      "bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-500/10 dark:text-sky-300 dark:border-sky-500/30",
  },
  error: {
    label: "Error",
    dotClass: "bg-rose-500",
    pillClass:
      "bg-rose-50 text-rose-800 border-rose-200 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/35",
  },
  offline: {
    label: "Offline",
    dotClass: "bg-slate-400 dark:bg-zinc-600",
    pillClass:
      "bg-slate-100 text-slate-600 border-slate-200 dark:bg-[#111411] dark:text-[#A0A69D] dark:border-[#262C26]",
  },
};

export default function AIStatusIndicator({
  state,
  detail,
}: {
  state: AIAssistantState;
  detail?: string;
}) {
  const cfg = STATE_CONFIG[state] || STATE_CONFIG.idle;
  return (
    <span
      className={`inline-flex items-center gap-2 px-2.5 py-1 rounded-full text-[11px] font-semibold border transition-colors ${cfg.pillClass}`}
    >
      <span className="relative flex h-2 w-2 shrink-0">
        <span className={`inline-flex h-2 w-2 rounded-full ${cfg.dotClass}`} />
      </span>
      <span>{detail || cfg.label}</span>
    </span>
  );
}
