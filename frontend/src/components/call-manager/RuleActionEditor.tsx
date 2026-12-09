"use client";

import React from "react";
import type { RuleActionType } from "@/types/call-manager";

const ACTION_OPTIONS: { value: RuleActionType; label: string; hint: string }[] = [
  { value: "take_message", label: "Take caller message & summary", hint: "Saves caller details + transcript" },
  { value: "custom_announcement", label: "Speak custom message", hint: "Delivers your configured note" },
  { value: "forward_owner", label: "Transfer directly to me", hint: "Forwards urgent/VIP callers" },
  { value: "screen_and_hangup", label: "Politely decline & hang up", hint: "Blocks spam & recorded calls" },
  { value: "send_whatsapp_note", label: "Ask caller to WhatsApp", hint: "Redirects routine enquiries" },
  { value: "capture_enquiry", label: "Collect lead / enquiry details", hint: "Captures project & callback time" },
  { value: "capture_order", label: "Capture customer order", hint: "Notes items, quantity & address" },
];

interface RuleActionEditorProps {
  actions: RuleActionType[];
  notifyInApp: boolean;
  notifyEmail: boolean;
  notifyUrgent: boolean;
  priority: number;
  onChange: (patch: {
    actions?: RuleActionType[];
    notifyInApp?: boolean;
    notifyEmail?: boolean;
    notifyUrgent?: boolean;
    priority?: number;
  }) => void;
}

export default function RuleActionEditor({
  actions,
  notifyInApp,
  notifyEmail,
  notifyUrgent,
  priority,
  onChange,
}: RuleActionEditorProps) {
  const toggleAction = (val: RuleActionType) => {
    const exists = actions.includes(val);
    const next = exists ? actions.filter((a) => a !== val) : [...actions, val];
    onChange({ actions: next.length > 0 ? next : [val] });
  };

  return (
    <div className="space-y-4 p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
          Actions, Notifications & Priority
        </h4>

        <div className="flex items-center gap-2">
          <label className="text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2]">
            Priority:
          </label>
          <select
            value={priority}
            onChange={(e) => onChange({ priority: Number(e.target.value) })}
            className="px-2.5 py-1 rounded-lg text-xs font-bold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
          >
            <option value={1}>P1 — Critical</option>
            <option value={2}>P2 — High</option>
            <option value={3}>P3 — Normal</option>
            <option value={4}>P4 — Standard</option>
            <option value={5}>P5 — Low</option>
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {ACTION_OPTIONS.map((opt) => {
          const checked = actions.includes(opt.value);
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => toggleAction(opt.value)}
              className={`p-2.5 rounded-xl border text-left transition-colors ${
                checked
                  ? "bg-[#B7F34A]/18 border-[#9BD62F] text-[#172017] dark:bg-[#B7F34A]/12 dark:border-[#B7F34A] dark:text-[#F5F7F2]"
                  : "bg-white dark:bg-[#191D19] border-[#DCE4D5] dark:border-[#262C26] text-[#566156] dark:text-[#A0A69D]"
              }`}
            >
              <p className="text-xs font-bold">{opt.label}</p>
              <p className="text-[10px] opacity-80 mt-0.5">{opt.hint}</p>
            </button>
          );
        })}
      </div>

      <div>
        <p className="text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-2">
          Notify Me When This Rule Runs
        </p>
        <div className="flex flex-wrap gap-2">
          {[
            { key: "notifyInApp" as const, label: "Dashboard Alert", val: notifyInApp },
            { key: "notifyEmail" as const, label: "Email Summary", val: notifyEmail },
            { key: "notifyUrgent" as const, label: "Urgent Escalation", val: notifyUrgent },
          ].map((item) => (
            <button
              key={item.key}
              type="button"
              onClick={() => onChange({ [item.key]: !item.val })}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors ${
                item.val
                  ? "bg-[#172017] dark:bg-[#B7F34A] text-white dark:text-[#090B0A] border-transparent"
                  : "bg-white dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
              }`}
            >
              {item.val ? "✓ " : ""}
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
