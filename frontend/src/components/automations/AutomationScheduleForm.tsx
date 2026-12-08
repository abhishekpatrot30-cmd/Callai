"use client";

import React from "react";
import { Calendar, Clock, Globe, Repeat } from "lucide-react";
import type { AutomationFrequency } from "@/types/automation";
import { zonedDateTimeToUtcIso } from "@/lib/timezone";

const COMMON_TIMEZONES = [
  { value: "Asia/Kolkata", label: "Asia/Kolkata — India Standard Time (IST, UTC+05:30)" },
  { value: "Asia/Dubai", label: "Asia/Dubai (GST, UTC+04:00)" },
  { value: "Asia/Singapore", label: "Asia/Singapore (SGT, UTC+08:00)" },
  { value: "Europe/London", label: "Europe/London (GMT/BST)" },
  { value: "America/New_York", label: "America/New_York (ET)" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (PT)" },
  { value: "UTC", label: "UTC (Coordinated Universal Time)" },
];

const WEEKDAYS = [
  { id: 0, label: "Mon" },
  { id: 1, label: "Tue" },
  { id: 2, label: "Wed" },
  { id: 3, label: "Thu" },
  { id: 4, label: "Fri" },
  { id: 5, label: "Sat" },
  { id: 6, label: "Sun" },
];

interface AutomationScheduleFormProps {
  frequency: AutomationFrequency;
  onChangeFrequency: (freq: AutomationFrequency) => void;
  timezone: string;
  onChangeTimezone: (tz: string) => void;
  startDate: string;
  onChangeStartDate: (val: string) => void;
  runTime: string;
  onChangeRunTime: (val: string) => void;
  endDate: string;
  onChangeEndDate: (val: string) => void;
  daysOfWeek: number[];
  onChangeDaysOfWeek: (days: number[]) => void;
  dayOfMonth: number;
  onChangeDayOfMonth: (day: number) => void;
  maxOccurrences: string;
  onChangeMaxOccurrences: (val: string) => void;
}

export default function AutomationScheduleForm({
  frequency,
  onChangeFrequency,
  timezone,
  onChangeTimezone,
  startDate,
  onChangeStartDate,
  runTime,
  onChangeRunTime,
  endDate,
  onChangeEndDate,
  daysOfWeek,
  onChangeDaysOfWeek,
  dayOfMonth,
  onChangeDayOfMonth,
  maxOccurrences,
  onChangeMaxOccurrences,
}: AutomationScheduleFormProps) {
  const toggleWeekday = (dayId: number) => {
    if (daysOfWeek.includes(dayId)) {
      if (daysOfWeek.length === 1) return; // keep at least one day selected
      onChangeDaysOfWeek(daysOfWeek.filter((d) => d !== dayId));
    } else {
      onChangeDaysOfWeek([...daysOfWeek, dayId].sort((a, b) => a - b));
    }
  };

  const utcPreview =
    startDate && runTime
      ? zonedDateTimeToUtcIso(startDate, runTime, timezone)
      : "";

  const timezoneOptions = COMMON_TIMEZONES.some((t) => t.value === timezone)
    ? COMMON_TIMEZONES
    : [{ value: timezone, label: `${timezone} (User Profile)` }, ...COMMON_TIMEZONES];

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/80 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/80 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
          <Repeat className="w-3.5 h-3.5 text-brand-500" />
          <span>Schedule & Timezone Configuration</span>
        </h3>
        <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 flex items-center gap-1">
          <Globe className="w-3 h-3" />
          <span>{timezone === "Asia/Kolkata" ? "Asia/Kolkata (IST)" : timezone}</span>
        </span>
      </div>

      {/* Frequency Pills */}
      <div className="space-y-1.5">
        <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
          Cadence *
        </label>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {(["ONCE", "DAILY", "WEEKLY", "MONTHLY"] as AutomationFrequency[]).map((freq) => (
            <button
              key={freq}
              type="button"
              onClick={() => onChangeFrequency(freq)}
              className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all ${
                frequency === freq
                  ? "border-brand-500 bg-brand-600 text-white shadow-sm"
                  : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              {freq === "ONCE"
                ? "One-Time"
                : freq.charAt(0) + freq.slice(1).toLowerCase()}
            </button>
          ))}
        </div>
      </div>

      {/* Date, Local Time & IANA Timezone */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
            <Calendar className="w-3 h-3" />
            <span>Start Date *</span>
          </label>
          <input
            type="date"
            required
            value={startDate}
            onChange={(e) => onChangeStartDate(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
            <Clock className="w-3 h-3" />
            <span>Call Time ({timezone.split("/").pop()}) *</span>
          </label>
          <input
            type="time"
            required
            value={runTime}
            onChange={(e) => onChangeRunTime(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>

        <div>
          <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 flex items-center gap-1 mb-1">
            <Globe className="w-3 h-3" />
            <span>IANA Timezone *</span>
          </label>
          <select
            aria-label="Automation timezone"
            value={timezone}
            onChange={(e) => onChangeTimezone(e.target.value)}
            className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          >
            {timezoneOptions.map((tz) => (
              <option key={tz.value} value={tz.value}>
                {tz.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Weekly Day Selection */}
      {frequency === "WEEKLY" && (
        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block">
            Days of Week *
          </label>
          <div className="flex flex-wrap gap-2">
            {WEEKDAYS.map((day) => {
              const active = daysOfWeek.includes(day.id);
              return (
                <button
                  key={day.id}
                  type="button"
                  onClick={() => toggleWeekday(day.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                    active
                      ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                      : "bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700"
                  }`}
                >
                  {day.label}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Monthly Day Selection */}
      {frequency === "MONTHLY" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-bold text-slate-600 dark:text-slate-300 block mb-1">
              Day of Month (1–31) *
            </label>
            <input
              type="number"
              min={1}
              max={31}
              required
              value={dayOfMonth}
              onChange={(e) => onChangeDayOfMonth(Math.min(31, Math.max(1, Number(e.target.value) || 1)))}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>
      )}

      {/* Optional End Date & Max Occurrences for Recurring */}
      {frequency !== "ONCE" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
              End Date (Optional)
            </label>
            <input
              type="date"
              value={endDate}
              onChange={(e) => onChangeEndDate(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 block mb-1">
              Max Occurrences (Optional)
            </label>
            <input
              type="number"
              min={1}
              placeholder="Unlimited until paused/ended"
              value={maxOccurrences}
              onChange={(e) => onChangeMaxOccurrences(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
        </div>
      )}

      {utcPreview && (
        <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
          UTC Start Timestamp: <span className="text-slate-700 dark:text-slate-200 font-semibold">{utcPreview}</span>
        </p>
      )}
    </div>
  );
}
