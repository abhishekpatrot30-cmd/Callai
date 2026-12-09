"use client";

import React, { useState } from "react";
import { motion } from "framer-motion";
import {
  Briefcase,
  Car,
  Clock,
  Edit3,
  Loader2,
  Megaphone,
  MessageCircle,
  Moon,
  Package,
  PhoneForwarded,
  PhoneOff,
  ShieldBan,
  ShoppingBag,
  Smile,
  Sparkles,
  UserCheck,
  Wallet,
} from "lucide-react";
import type { CallRuleRecord } from "@/types/call-manager";

interface CallRuleCardProps {
  record: CallRuleRecord;
  index?: number;
  onToggle: (record: CallRuleRecord) => Promise<void>;
  onApply: (record: CallRuleRecord) => void;
  onEdit: (record: CallRuleRecord) => void;
}

function resolveRuleIcon(slug: string) {
  switch (slug) {
    case "busy":
      return Clock;
    case "driving":
      return Car;
    case "dnd":
      return Moon;
    case "tell-everyone-today":
      return Megaphone;
    case "vip-passthrough":
      return PhoneForwarded;
    case "give-someone-message":
      return UserCheck;
    case "reject-sales":
      return ShieldBan;
    case "hangup-recorded":
      return PhoneOff;
    case "loan-recovery":
      return Wallet;
    case "delivery":
      return Package;
    case "whatsapp-me":
      return MessageCircle;
    case "greet":
      return Smile;
    case "business-name":
      return Briefcase;
    case "business-enquiries":
      return Sparkles;
    case "business-orders":
      return ShoppingBag;
    default:
      return Clock;
  }
}

export default function CallRuleCard({
  record,
  index = 0,
  onToggle,
  onApply,
  onEdit,
}: CallRuleCardProps) {
  const [isToggling, setIsToggling] = useState(false);
  const Icon = resolveRuleIcon(record.config.slug);
  const cfg = record.config;

  const handleToggle = async () => {
    if (isToggling) return;
    setIsToggling(true);
    try {
      await onToggle(record);
    } finally {
      setIsToggling(false);
    }
  };

  const priorityLabel =
    cfg.priority === 1
      ? "P1 Critical"
      : cfg.priority === 2
      ? "P2 High"
      : cfg.priority === 3
      ? "P3 Normal"
      : cfg.priority === 4
      ? "P4 Standard"
      : "P5 Low";

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, delay: Math.min(index * 0.04, 0.24) }}
      whileHover={{ y: -2 }}
      className={`rounded-3xl p-5 border transition-all flex flex-col justify-between gap-4 ${
        record.enabled
          ? "bg-white dark:bg-[#191D19] border-[#9BD62F] dark:border-[#B7F34A]/70 shadow-sm"
          : "bg-white dark:bg-[#191D19] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/50"
      }`}
    >
      <div className="space-y-3">
        {/* Top Row: Icon + Status Pill + Priority + Switch */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-2xl flex items-center justify-center shrink-0 transition-colors ${
                record.enabled
                  ? "bg-[#B7F34A] text-[#090B0A]"
                  : "bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D]"
              }`}
            >
              <Icon className="w-4.5 h-4.5" />
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                  record.enabled
                    ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/60"
                    : "bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
                }`}
              >
                {record.enabled ? "Enabled" : "Disabled"}
              </span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border border-[#DCE4D5] dark:border-[#262C26]">
                {priorityLabel}
              </span>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={record.enabled}
            aria-label={`Toggle ${cfg.ruleName}`}
            disabled={isToggling}
            onClick={handleToggle}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border transition-colors ${
              record.enabled
                ? "bg-[#B7F34A] border-[#8CCB25]"
                : "bg-[#DCE4D5] dark:bg-[#111411] border-[#CBD5C2] dark:border-[#262C26]"
            }`}
          >
            {isToggling ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin m-auto text-[#090B0A]" />
            ) : (
              <span
                className={`inline-block h-4 w-4 transform rounded-full bg-white dark:bg-[#090B0A] shadow transition-transform mt-0.5 ${
                  record.enabled ? "translate-x-5" : "translate-x-1"
                }`}
              />
            )}
          </button>
        </div>

        {/* Rule Title */}
        <div>
          <h4 className="text-sm sm:text-base font-extrabold text-[#172017] dark:text-[#F5F7F2] leading-snug">
            {cfg.ruleName}
          </h4>
        </div>

        {/* When Activated + What AI Does */}
        <div className="space-y-1.5 text-xs">
          <div className="p-2.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5]/70 dark:border-[#262C26]">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#A0A69D]">
              When This Rule Activates
            </p>
            <p className="text-[11px] text-[#172017] dark:text-[#E7ECE4] mt-0.5">
              {cfg.triggerCondition || cfg.whenActivates}
            </p>
          </div>
          <div className="p-2.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5]/70 dark:border-[#262C26]">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#A0A69D]">
              What AI Should Do
            </p>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] line-clamp-2 mt-0.5">
              {cfg.whatAiDoes}
            </p>
          </div>
        </div>

        {/* Configuration Summary Chips */}
        <div className="flex flex-wrap gap-1.5 text-[10px] text-[#566156] dark:text-[#A0A69D]">
          <span className="px-2 py-0.5 rounded-md bg-[#EEF2EA] dark:bg-[#111411] font-semibold">
            {cfg.activeHoursStart}–{cfg.activeHoursEnd}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[#EEF2EA] dark:bg-[#111411] font-semibold">
            {cfg.days.length === 7 ? "Every day" : cfg.days.join(", ")}
          </span>
          <span className="px-2 py-0.5 rounded-md bg-[#EEF2EA] dark:bg-[#111411] font-semibold capitalize">
            {cfg.callerCategory.replace(/_/g, " ")}
          </span>
        </div>
      </div>

      {/* Footer: Apply & Edit */}
      <div className="flex items-center gap-2 pt-1">
        <button
          type="button"
          onClick={() => onApply(record)}
          className="flex-1 py-2 px-3 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all active:scale-95"
        >
          {record.enabled ? "Applied • Configure" : "Apply"}
        </button>
        <button
          type="button"
          onClick={() => onEdit(record)}
          className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-bold border border-[#DCE4D5] dark:border-[#262C26] bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors"
        >
          <Edit3 className="w-3.5 h-3.5" />
          <span>Edit</span>
        </button>
      </div>
    </motion.div>
  );
}
