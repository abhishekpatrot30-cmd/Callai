"use client";

import React from "react";
import { ShieldCheck } from "lucide-react";
import type { CallRuleRecord } from "@/types/call-manager";
import CallRuleCard from "./CallRuleCard";

interface EverydayCallsSectionProps {
  rules: CallRuleRecord[];
  onToggle: (record: CallRuleRecord) => Promise<void>;
  onApply: (record: CallRuleRecord) => void;
  onEdit: (record: CallRuleRecord) => void;
}

export default function EverydayCallsSection({
  rules,
  onToggle,
  onApply,
  onEdit,
}: EverydayCallsSectionProps) {
  const everydayRules = rules.filter((r) => r.config.section === "everyday");
  const activeCount = everydayRules.filter((r) => r.enabled).length;

  return (
    <section id="section-everyday" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-extrabold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#EEF2EA] dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border border-[#DCE4D5] dark:border-[#262C26]">
                Section B
              </span>
              <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                Everyday Calls & Screening
              </h2>
            </div>
            <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
              Block telemarketers, guide courier deliveries, handle loan calls, and greet callers warmly
            </p>
          </div>
        </div>

        <span className="text-xs font-bold px-3 py-1 rounded-full bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]">
          {activeCount} / {everydayRules.length} Active
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {everydayRules.map((record, idx) => (
          <CallRuleCard
            key={record.config.slug}
            record={record}
            index={idx}
            onToggle={onToggle}
            onApply={onApply}
            onEdit={onEdit}
          />
        ))}
      </div>
    </section>
  );
}
