"use client";

import React, { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Bot, MessageSquare, Send, Sparkles, User, RotateCcw } from "lucide-react";
import type { AvailabilityMode, CallRuleConfig } from "@/types/call-manager";
import type { AssistantLanguageOption } from "@/lib/languages";

interface AIResponsePreviewProps {
  selectedRule: CallRuleConfig;
  ownerStatus: AvailabilityMode;
  language: AssistantLanguageOption;
}

const MODE_LABELS: Record<AvailabilityMode, string> = {
  available: "Available",
  busy: "Busy",
  driving: "Driving",
  dnd: "Do Not Disturb",
  custom: "Custom Schedule",
};

function interpolateGreeting(rule: CallRuleConfig): string {
  const bName = (rule.businessName || "CallMate Studio").trim();
  return (rule.aiGreeting || "").replace(/\{\{businessName\}\}/g, bName);
}

function buildSimulatedReply(
  callerText: string,
  rule: CallRuleConfig,
  ownerStatus: AvailabilityMode,
  language: AssistantLanguageOption
): string {
  const lower = callerText.toLowerCase();
  const langNote = language === "auto" ? "" : ` [${language.toUpperCase()}]`;

  if (rule.slug === "reject-sales" || lower.includes("credit card") || lower.includes("loan offer")) {
    return `Thank you, however the owner has asked me to decline promotional and sales offers right now. Goodbye.${langNote}`;
  }
  if (rule.slug === "hangup-recorded") {
    return `Automated pre-recorded voice detected. Disconnecting call per your call screening rule.${langNote}`;
  }
  if (rule.slug === "delivery" || lower.includes("parcel") || lower.includes("delivery")) {
    return `Got it! Please leave the parcel at the main gate/security desk. I've notified the owner immediately.${langNote}`;
  }
  if (rule.slug === "whatsapp-me") {
    return `Sure — could you please send those details on WhatsApp as well? I've saved a quick note for the owner.${langNote}`;
  }
  if (rule.slug === "business-orders" || lower.includes("order")) {
    return `Certainly! Please tell me the items, quantity, and your delivery address so I can confirm your order.${langNote}`;
  }
  if (rule.slug === "vip-passthrough") {
    return `Transferring you directly to the owner right now — please stay on the line.${langNote}`;
  }
  if (lower.includes("project") || rule.slug === "business-enquiries") {
    return `Certainly. May I have your name and a brief description of the project?${langNote}`;
  }

  return `Noted, thank you! The owner is currently ${MODE_LABELS[ownerStatus]}. I've logged your details and will make sure they call you back shortly.${langNote}`;
}

export default function AIResponsePreview({
  selectedRule,
  ownerStatus,
  language,
}: AIResponsePreviewProps) {
  const [customCallerMsg, setCustomCallerMsg] = useState("");
  const [extraTurns, setExtraTurns] = useState<Array<{ sender: "caller" | "ai"; text: string }>>([]);

  const baseTranscript = useMemo(() => {
    const greeting = interpolateGreeting(selectedRule);
    const secondPrompt =
      selectedRule.slug === "reject-sales"
        ? "We have a pre-approved lifetime free credit card offer for you."
        : selectedRule.slug === "delivery"
        ? "I'm outside your gate with an Amazon parcel."
        : selectedRule.slug === "business-orders"
        ? "I want to place an order for 2 units."
        : "I want to discuss a project.";

    const secondAi = buildSimulatedReply(secondPrompt, selectedRule, ownerStatus, language);

    return [
      { sender: "caller" as const, text: "Hello, can I speak to the owner?" },
      { sender: "ai" as const, text: greeting },
      { sender: "caller" as const, text: secondPrompt },
      { sender: "ai" as const, text: secondAi },
    ];
  }, [selectedRule, ownerStatus, language]);

  const handleTestCallerTurn = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customCallerMsg.trim();
    if (!clean) return;
    const aiReply = buildSimulatedReply(clean, selectedRule, ownerStatus, language);
    setExtraTurns((prev) => [
      ...prev,
      { sender: "caller", text: clean },
      { sender: "ai", text: aiReply },
    ]);
    setCustomCallerMsg("");
  };

  const allTurns = [...baseTranscript, ...extraTurns];

  return (
    <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              AI Response Preview
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              Active rule: <span className="font-bold">{selectedRule.ruleName}</span> • Owner status:{" "}
              <span className="font-bold">{MODE_LABELS[ownerStatus]}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase tracking-wider bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30">
            Simulation Preview — Not a Real Call
          </span>
          {extraTurns.length > 0 && (
            <button
              type="button"
              onClick={() => setExtraTurns([])}
              className="p-1.5 rounded-lg border border-[#DCE4D5] dark:border-[#262C26] text-[#566156] dark:text-[#A0A69D] hover:text-[#172017] dark:hover:text-[#F5F7F2]"
              title="Reset simulation"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Rule Summary Strip */}
      <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[11px] text-[#566156] dark:text-[#A0A69D] flex flex-wrap gap-x-4 gap-y-1">
        <span>
          <strong className="text-[#172017] dark:text-[#F5F7F2]">Trigger:</strong>{" "}
          {selectedRule.triggerCondition}
        </span>
        <span>
          <strong className="text-[#172017] dark:text-[#F5F7F2]">AI Instruction:</strong>{" "}
          {selectedRule.aiInstructions}
        </span>
      </div>

      {/* Simulated Transcript */}
      <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
        {allTurns.map((turn, idx) => {
          const isAi = turn.sender === "ai";
          return (
            <motion.div
              key={`${idx}-${turn.sender}`}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.18, delay: Math.min(idx * 0.04, 0.2) }}
              className={`flex items-start gap-2.5 ${isAi ? "justify-start" : "justify-end"}`}
            >
              {isAi && (
                <div className="w-7 h-7 rounded-lg bg-[#B7F34A] text-[#090B0A] flex items-center justify-center shrink-0 mt-0.5">
                  <Bot className="w-3.5 h-3.5" />
                </div>
              )}

              <div
                className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed border ${
                  isAi
                    ? "bg-[#F6F8F4] dark:bg-[#111411] border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]"
                    : "bg-[#172017] dark:bg-[#232923] border-[#262C26] text-white"
                }`}
              >
                <p className="text-[10px] font-bold uppercase tracking-wider opacity-65 mb-0.5">
                  {isAi ? "CallMate AI" : "Caller"}
                </p>
                <p>{turn.text}</p>
              </div>

              {!isAi && (
                <div className="w-7 h-7 rounded-lg bg-[#EEF2EA] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#566156] dark:text-[#A0A69D] flex items-center justify-center shrink-0 mt-0.5">
                  <User className="w-3.5 h-3.5" />
                </div>
              )}
            </motion.div>
          );
        })}
      </div>

      {/* Interactive Caller Tester */}
      <form onSubmit={handleTestCallerTurn} className="flex items-center gap-2 pt-1">
        <div className="relative flex-1">
          <MessageSquare className="w-3.5 h-3.5 text-[#A0A69D] absolute left-3 top-2.5" />
          <input
            type="text"
            value={customCallerMsg}
            onChange={(e) => setCustomCallerMsg(e.target.value)}
            placeholder="Type a test caller sentence to preview how AI replies under this rule..."
            className="w-full pl-8 pr-3 py-2 rounded-xl text-xs bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] placeholder-[#A0A69D] outline-none focus:border-[#B7F34A]"
          />
        </div>
        <button
          type="submit"
          disabled={!customCallerMsg.trim()}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 disabled:opacity-50"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Test</span>
        </button>
      </form>
    </div>
  );
}
