"use client";

import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Clock,
  Globe2,
  Loader2,
  Moon,
  Save,
  ShieldCheck,
  Users,
} from "lucide-react";
import type { AvailabilityMode, AvailabilitySettings } from "@/types/call-manager";

interface AvailabilityStatusProps {
  settings: AvailabilitySettings;
  contacts: any[];
  onSave: (next: AvailabilitySettings) => Promise<void>;
}

const MODES: {
  id: AvailabilityMode;
  label: string;
  desc: string;
  badgeCls: string;
}[] = [
  {
    id: "available",
    label: "Available",
    desc: "Normal ringing; AI steps in after timeout",
    badgeCls: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30",
  },
  {
    id: "busy",
    label: "Busy",
    desc: "AI answers immediately and collects messages",
    badgeCls: "bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30",
  },
  {
    id: "driving",
    label: "Driving",
    desc: "Safe driving announcement + urgent escalation",
    badgeCls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
  },
  {
    id: "dnd",
    label: "Do Not Disturb",
    desc: "Silence calls; emergencies & VIP exceptions only",
    badgeCls: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
  },
  {
    id: "custom",
    label: "Custom Schedule",
    desc: "Active for your chosen date & hour window",
    badgeCls: "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/50",
  },
];

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Dubai",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
  "UTC",
];

export default function AvailabilityStatus({
  settings,
  contacts,
  onSave,
}: AvailabilityStatusProps) {
  const [draft, setDraft] = useState<AvailabilitySettings>(settings);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const toggleTrustedContact = (id: number) => {
    const exists = draft.trustedContactIds.includes(id);
    const next = exists
      ? draft.trustedContactIds.filter((c) => c !== id)
      : [...draft.trustedContactIds, id];
    setDraft({ ...draft, trustedContactIds: next });
  };

  const handleSave = async () => {
    if (draft.mode === "custom" && draft.customStartDate && draft.customEndDate) {
      if (draft.customEndDate < draft.customStartDate) {
        setStatusMsg({ type: "err", text: "End date must be on or after start date." });
        return;
      }
    }
    setSaving(true);
    setStatusMsg(null);
    try {
      await onSave(draft);
      setStatusMsg({ type: "ok", text: "Availability settings saved to your account." });
    } catch (err: any) {
      setStatusMsg({
        type: "err",
        text: err?.response?.data?.detail || err?.message || "Failed to save availability settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const timezoneOptions = COMMON_TIMEZONES.includes(draft.timezone)
    ? COMMON_TIMEZONES
    : [draft.timezone, ...COMMON_TIMEZONES];

  return (
    <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 sm:p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              Availability & Schedule Settings
            </h2>
            <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
              Choose how CallMate AI handles calls based on your current status, hours, and trusted exceptions
            </p>
          </div>
        </div>

        {/* Auto-answering toggle */}
        <button
          type="button"
          role="switch"
          aria-checked={draft.autoAnswerEnabled}
          onClick={() => setDraft({ ...draft, autoAnswerEnabled: !draft.autoAnswerEnabled })}
          className={`inline-flex items-center gap-2.5 px-3.5 py-2 rounded-2xl text-xs font-extrabold border transition-all cursor-pointer ${
            draft.autoAnswerEnabled
              ? "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/50"
              : "bg-[#F6F8F4] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
          }`}
        >
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              draft.autoAnswerEnabled ? "bg-[#65a30d] dark:bg-[#B7F34A] animate-pulse" : "bg-[#9AA396]"
            }`}
          />
          <span>Automatic Answering: {draft.autoAnswerEnabled ? "ON" : "PAUSED"}</span>
        </button>
      </div>

      {/* Mode Selector */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
        {MODES.map((m) => {
          const selected = draft.mode === m.id;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => setDraft({ ...draft, mode: m.id })}
              className={`text-left p-3.5 rounded-2xl border transition-all cursor-pointer ${
                selected
                  ? "bg-[#090B0A] text-[#F5F7F2] border-[#B7F34A] dark:bg-[#B7F34A] dark:text-[#090B0A] dark:border-[#B7F34A] shadow-sm"
                  : "bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-xs font-extrabold">{m.label}</span>
                {selected && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
              </div>
              <p
                className={`text-[11px] leading-snug ${
                  selected ? "opacity-85" : "text-[#566156] dark:text-[#A0A69D]"
                }`}
              >
                {m.desc}
              </p>
            </button>
          );
        })}
      </div>

      {/* Hours, Night Quiet Hours, Timezone, Custom Date Range */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
            <Clock className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            <span>Working Hours & Night Quiet Hours</span>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                Work Starts
              </label>
              <input
                type="time"
                value={draft.workingHoursStart}
                onChange={(e) => setDraft({ ...draft, workingHoursStart: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                Work Ends
              </label>
              <input
                type="time"
                value={draft.workingHoursEnd}
                onChange={(e) => setDraft({ ...draft, workingHoursEnd: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                <Moon className="w-3 h-3" />
                <span>Night Starts</span>
              </label>
              <input
                type="time"
                value={draft.nightHoursStart}
                onChange={(e) => setDraft({ ...draft, nightHoursStart: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                <Moon className="w-3 h-3" />
                <span>Night Ends</span>
              </label>
              <input
                type="time"
                value={draft.nightHoursEnd}
                onChange={(e) => setDraft({ ...draft, nightHoursEnd: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-3">
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
            <CalendarClock className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            <span>Timezone & Schedule Window</span>
          </div>

          <div>
            <label className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
              <Globe2 className="w-3 h-3" />
              <span>Timezone</span>
            </label>
            <select
              value={draft.timezone}
              onChange={(e) => setDraft({ ...draft, timezone: e.target.value })}
              className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
            >
              {timezoneOptions.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                Start Date
              </label>
              <input
                type="date"
                value={draft.customStartDate}
                onChange={(e) => setDraft({ ...draft, customStartDate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
            <div>
              <label className="block text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
                End Date
              </label>
              <input
                type="date"
                value={draft.customEndDate}
                onChange={(e) => setDraft({ ...draft, customEndDate: e.target.value })}
                className="w-full px-3 py-2 rounded-xl text-xs font-semibold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Trusted Contact Exceptions & Emergency Escalation */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              <Users className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>Trusted Contact Exceptions</span>
            </div>
            <span className="text-[11px] font-bold text-[#566156] dark:text-[#A0A69D]">
              {draft.trustedContactIds.length} selected
            </span>
          </div>

          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            Selected contacts can break through Busy or Night modes.
          </p>

          {contacts.length === 0 ? (
            <p className="text-[11px] italic text-[#566156] dark:text-[#A0A69D]">
              No contacts saved yet. Add family or VIP contacts in the Contacts tab.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
              {contacts.slice(0, 18).map((c) => {
                const selected = draft.trustedContactIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleTrustedContact(c.id)}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer ${
                      selected
                        ? "bg-[#B7F34A] text-[#090B0A] border-[#B7F34A]"
                        : "bg-white dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]"
                    }`}
                  >
                    {c.name || c.phone}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-4 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              <ShieldCheck className="w-3.5 h-3.5 text-rose-500" />
              <span>Emergency Escalation</span>
            </div>
            <label className="inline-flex items-center gap-1.5 text-xs font-bold text-[#172017] dark:text-[#F5F7F2] cursor-pointer">
              <input
                type="checkbox"
                checked={draft.emergencyEscalationEnabled}
                onChange={(e) =>
                  setDraft({ ...draft, emergencyEscalationEnabled: e.target.checked })
                }
                className="accent-[#84cc16] w-3.5 h-3.5"
              />
              <span>Enabled</span>
            </label>
          </div>

          <div>
            <label className="block text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D] mb-1">
              Trigger Keywords (comma-separated)
            </label>
            <input
              type="text"
              value={draft.emergencyKeywords}
              onChange={(e) => setDraft({ ...draft, emergencyKeywords: e.target.value })}
              placeholder="emergency, hospital, urgent, accident"
              className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
            />
          </div>
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            If a caller repeats these urgent phrases, CallMate AI flags the alert as Urgent immediately.
          </p>
        </div>
      </div>

      {statusMsg && (
        <div
          className={`flex items-center gap-2 px-3.5 py-2.5 rounded-2xl text-xs font-semibold border ${
            statusMsg.type === "ok"
              ? "bg-[#B7F34A]/15 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/50"
              : "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30"
          }`}
        >
          {statusMsg.type === "ok" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0" />
          )}
          <span>{statusMsg.text}</span>
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all cursor-pointer disabled:opacity-60"
        >
          {saving ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              <span>Saving Availability...</span>
            </>
          ) : (
            <>
              <Save className="w-3.5 h-3.5" />
              <span>Save Availability Settings</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
