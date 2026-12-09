"use client";

import React from "react";
import type { CallerCategoryOption, DayCode } from "@/types/call-manager";

const CALLER_CATEGORIES: { value: CallerCategoryOption; label: string }[] = [
  { value: "all", label: "All Callers" },
  { value: "unknown", label: "Unknown / Unsaved Numbers" },
  { value: "saved_contacts", label: "Saved Contacts" },
  { value: "vip", label: "Trusted / VIP Contacts" },
  { value: "delivery", label: "Delivery & Couriers" },
  { value: "sales_spam", label: "Sales & Telemarketing" },
  { value: "loan_recovery", label: "Loan & Bank Recovery" },
  { value: "business_clients", label: "Business & Customers" },
];

const ALL_DAYS: DayCode[] = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

interface RuleConditionEditorProps {
  triggerCondition: string;
  callerCategory: CallerCategoryOption;
  activeHoursStart: string;
  activeHoursEnd: string;
  days: DayCode[];
  onChange: (patch: {
    triggerCondition?: string;
    callerCategory?: CallerCategoryOption;
    activeHoursStart?: string;
    activeHoursEnd?: string;
    days?: DayCode[];
  }) => void;
}

export default function RuleConditionEditor({
  triggerCondition,
  callerCategory,
  activeHoursStart,
  activeHoursEnd,
  days,
  onChange,
}: RuleConditionEditorProps) {
  const toggleDay = (day: DayCode) => {
    const exists = days.includes(day);
    const next = exists ? days.filter((d) => d !== day) : [...days, day];
    onChange({ days: next.length > 0 ? next : [day] });
  };

  return (
    <div className="space-y-4 p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
        When Should This Rule Activate?
      </h4>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
            Trigger Condition
          </label>
          <input
            type="text"
            value={triggerCondition}
            onChange={(e) => onChange({ triggerCondition: e.target.value })}
            placeholder="e.g. Owner status is Busy or call declined"
            className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
          />
        </div>

        <div>
          <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
            Caller Category
          </label>
          <select
            value={callerCategory}
            onChange={(e) =>
              onChange({ callerCategory: e.target.value as CallerCategoryOption })
            }
            className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
          >
            {CALLER_CATEGORIES.map((cat) => (
              <option key={cat.value} value={cat.value}>
                {cat.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
            Active From
          </label>
          <input
            type="time"
            value={activeHoursStart}
            onChange={(e) => onChange({ activeHoursStart: e.target.value })}
            className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
          />
        </div>
        <div>
          <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1">
            Active Until
          </label>
          <input
            type="time"
            value={activeHoursEnd}
            onChange={(e) => onChange({ activeHoursEnd: e.target.value })}
            className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
          />
        </div>
      </div>

      <div>
        <label className="block text-[11px] font-bold text-[#172017] dark:text-[#F5F7F2] mb-1.5">
          Active Days
        </label>
        <div className="flex flex-wrap gap-1.5">
          {ALL_DAYS.map((day) => {
            const active = days.includes(day);
            return (
              <button
                key={day}
                type="button"
                onClick={() => toggleDay(day)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                  active
                    ? "bg-[#B7F34A] text-[#090B0A] border-[#8CCB25]"
                    : "bg-white dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
                }`}
              >
                {day}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
