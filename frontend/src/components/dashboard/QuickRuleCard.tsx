"use client";

import React, { useState } from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  Clock,
  Car,
  Moon,
  ShieldBan,
  Package,
  Smile,
  Briefcase,
  SlidersHorizontal,
  X,
  Loader2,
  Check,
} from "lucide-react";
import type { AssistantMemory } from "@/types/assistant";

export interface RulePreset {
  slug: string;
  memoryKey: string;
  title: string;
  description: string;
  defaultInstruction: string;
  category: "instruction" | "schedule_rule";
  icon: React.ComponentType<{ className?: string }>;
}

export const QUICK_RULE_PRESETS: RulePreset[] = [
  {
    slug: "busy",
    memoryKey: "rule:busy",
    title: "I'm busy",
    description: "Politely tell callers you are unavailable and offer to take a message.",
    defaultInstruction: "Inform callers politely that I am currently in a meeting or busy, and record their callback message.",
    category: "instruction",
    icon: Clock,
  },
  {
    slug: "driving",
    memoryKey: "rule:driving",
    title: "I'm driving",
    description: "Answer automatically while on the road and log urgent notes.",
    defaultInstruction: "Tell callers I am driving safely right now, note urgent details, and promise a prompt callback.",
    category: "instruction",
    icon: Car,
  },
  {
    slug: "dnd",
    memoryKey: "rule:dnd",
    title: "Do not disturb",
    description: "Hold routine calls quietly and collect voicemails only.",
    defaultInstruction: "Keep interruptions paused under Do Not Disturb, greet politely, and save a voicemail unless it is an emergency.",
    category: "schedule_rule",
    icon: Moon,
  },
  {
    slug: "reject-sales",
    memoryKey: "rule:reject-sales",
    title: "Reject sales calls",
    description: "Screen out telemarketing, loan offers, and unsolicited promotions.",
    defaultInstruction: "Politely decline telemarketing, credit card, loan, and unsolicited promotional sales calls and end the call.",
    category: "instruction",
    icon: ShieldBan,
  },
  {
    slug: "delivery",
    memoryKey: "rule:delivery",
    title: "Delivery instructions",
    description: "Give couriers clear drop-off or gate instructions automatically.",
    defaultInstruction: "For courier or food deliveries, ask the rider to leave the parcel at the main gate/security desk and notify me.",
    category: "instruction",
    icon: Package,
  },
  {
    slug: "greet",
    memoryKey: "rule:greet",
    title: "Greet my callers",
    description: "Welcome callers warmly in their preferred language.",
    defaultInstruction: "Greet every caller warmly by name when known, match their language (English, Kannada, Hindi, Tamil, Telugu, Malayalam, Marathi, or Bengali), and assist helpfully.",
    category: "instruction",
    icon: Smile,
  },
  {
    slug: "business",
    memoryKey: "rule:business",
    title: "Take business enquiries",
    description: "Capture caller name, requirement, and preferred callback slot.",
    defaultInstruction: "For business enquiries, collect the caller's full name, company, requirement summary, and preferred callback time.",
    category: "instruction",
    icon: Briefcase,
  },
];

interface QuickRuleCardProps {
  memories: AssistantMemory[];
  onToggleRule: (preset: RulePreset, currentlyActive: boolean, existing?: AssistantMemory) => Promise<void>;
  onSaveRuleInstruction: (preset: RulePreset, instructionText: string, existing?: AssistantMemory) => Promise<void>;
}

function extractRuleDisplayText(rawContent?: string | null): string {
  if (!rawContent) return "";
  const trimmed = rawContent.trim();
  if (!trimmed.startsWith("{")) return rawContent;
  try {
    const parsed = JSON.parse(trimmed);
    return String(parsed?.aiInstructions || parsed?.aiGreeting || parsed?.triggerCondition || rawContent);
  } catch {
    return rawContent;
  }
}

function mergeRuleInstruction(existingContent: string | undefined, nextInstruction: string): string {
  const trimmed = (existingContent || "").trim();
  if (!trimmed.startsWith("{")) return nextInstruction;
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object") {
      return JSON.stringify({ ...parsed, aiInstructions: nextInstruction }).slice(0, 1980);
    }
  } catch {
    // fallback to plain instruction
  }
  return nextInstruction;
}

export default function QuickRuleCard({
  memories,
  onToggleRule,
  onSaveRuleInstruction,
}: QuickRuleCardProps) {
  const reduceMotion = useReducedMotion();
  const [busySlug, setBusySlug] = useState<string | null>(null);
  const [editingPreset, setEditingPreset] = useState<RulePreset | null>(null);
  const [draftText, setDraftText] = useState("");
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [ruleError, setRuleError] = useState<string | null>(null);

  const findMemory = (preset: RulePreset) =>
    memories.find((m) => m.memory_key.toLowerCase() === preset.memoryKey);

  const openConfigure = (preset: RulePreset, existing?: AssistantMemory) => {
    setRuleError(null);
    setEditingPreset(preset);
    setDraftText(extractRuleDisplayText(existing?.content) || preset.defaultInstruction);
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPreset || !draftText.trim()) return;
    setRuleError(null);
    setIsSavingConfig(true);
    try {
      const existing = findMemory(editingPreset);
      const payloadText = mergeRuleInstruction(existing?.content, draftText.trim());
      await onSaveRuleInstruction(editingPreset, payloadText, existing);
      setEditingPreset(null);
    } catch (err: any) {
      setRuleError(err?.message || "Could not save rule instruction.");
    } finally {
      setIsSavingConfig(false);
    }
  };

  const activeCount = QUICK_RULE_PRESETS.filter((p) => findMemory(p)?.is_active).length;

  return (
    <section id="quick-call-rules" className="scroll-mt-20 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base sm:text-lg font-extrabold text-[#172017] dark:text-[#F5F7F2] tracking-tight">
            Quick Call Rules
          </h3>
          <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
            Control how CallMate AI handles callers in every situation ({activeCount} active)
          </p>
        </div>
        <Link
          href="/call-manager?tab=rules"
          className="text-xs font-extrabold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
        >
          Manage All 15 Rules →
        </Link>
      </div>

      {ruleError && (
        <div
          role="alert"
          className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-300"
        >
          {ruleError}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5">
        {QUICK_RULE_PRESETS.map((preset, idx) => {
          const Icon = preset.icon;
          const memory = findMemory(preset);
          const isActive = Boolean(memory?.is_active);
          const isBusy = busySlug === preset.slug;

          const displayDescription =
            extractRuleDisplayText(memory?.content) || preset.description;

          return (
            <motion.div
              key={preset.slug}
              initial={reduceMotion ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.24, delay: reduceMotion ? 0 : 0.04 * idx }}
              whileHover={reduceMotion ? undefined : { y: -3 }}
              whileTap={reduceMotion ? undefined : { scale: 0.99 }}
              className={`rounded-2xl p-4 border transition-all flex flex-col justify-between gap-4 ${
                isActive
                  ? "bg-white dark:bg-[#191D19] border-[#9BD62F] dark:border-[#B7F34A]/65 shadow-sm"
                  : "bg-white dark:bg-[#191D19] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/40"
              }`}
            >
              <div className="space-y-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="relative">
                    {isActive && !reduceMotion && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-[#B7F34A] animate-ping opacity-75"
                      />
                    )}
                    <div
                      className={`w-9 h-9 rounded-xl flex items-center justify-center transition-transform duration-200 ${
                        isActive
                          ? "bg-[#B7F34A] text-[#090B0A] scale-105"
                          : "bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D]"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                  </div>

                  {/* Enable / Disable Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    aria-label={`Toggle ${preset.title}`}
                    disabled={isBusy}
                    onClick={async () => {
                      setRuleError(null);
                      setBusySlug(preset.slug);
                      try {
                        await onToggleRule(preset, isActive, memory);
                      } catch (err: any) {
                        setRuleError(err?.message || `Could not update rule "${preset.title}".`);
                      } finally {
                        setBusySlug(null);
                      }
                    }}
                    className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${
                      isActive
                        ? "bg-[#B7F34A] border-[#8CCB25]"
                        : "bg-[#DCE4D5] dark:bg-[#111411] border-[#CBD5C2] dark:border-[#262C26]"
                    }`}
                  >
                    <span
                      className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-[#090B0A] shadow transition-transform mt-0.5 ${
                        isActive ? "translate-x-5" : "translate-x-1"
                      }`}
                    />
                  </button>
                </div>

                <div>
                  <h4 className="text-sm font-bold text-[#172017] dark:text-[#F5F7F2]">
                    {preset.title}
                  </h4>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] mt-0.5 leading-relaxed line-clamp-3">
                    {displayDescription}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => openConfigure(preset, memory)}
                className="inline-flex items-center justify-center gap-1.5 w-full py-2 rounded-xl text-[11px] font-bold border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>Configure</span>
              </button>
            </motion.div>
          );
        })}
      </div>

      {/* Configure Rule Modal */}
      {editingPreset && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Configure: {editingPreset.title}
              </h4>
              <button
                type="button"
                onClick={() => setEditingPreset(null)}
                aria-label="Close rule configuration"
                className="p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#111411]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveConfig} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#566156] dark:text-[#A0A69D] mb-1.5">
                  AI Caller Instruction
                </label>
                <textarea
                  rows={4}
                  required
                  value={draftText}
                  onChange={(e) => setDraftText(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] focus:outline-none focus:border-[#B7F34A]"
                />
              </div>
              <div className="flex items-center justify-between gap-2">
                <Link
                  href="/call-manager?tab=rules"
                  className="text-xs font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
                >
                  Open Full Rule Editor →
                </Link>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingPreset(null)}
                    className="px-4 py-2 rounded-xl text-xs font-semibold text-[#566156] dark:text-[#A0A69D]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSavingConfig}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold bg-[#B7F34A] text-[#090B0A] hover:brightness-95"
                  >
                    {isSavingConfig ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    <span>Save & Enable</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
