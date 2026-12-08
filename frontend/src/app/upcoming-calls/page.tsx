"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Calendar, Clock, PhoneOff, RefreshCw, RotateCcw, AlertCircle, CheckCircle2, PhoneMissed } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import {
  formatDateInputInTz,
  formatTimeInputInTz,
  zonedDateTimeToUtcIso,
} from "@/lib/timezone";
import DashboardSidebar from "@/components/DashboardSidebar";
import CallDetailModal from "@/components/CallDetailModal";

function formatDateTimeSafe(value: string, timeZone?: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Invalid date";
  try {
    return date.toLocaleString("en-IN", timeZone ? { timeZone } : undefined);
  } catch {
    return date.toLocaleString("en-IN");
  }
}

export default function UpcomingCallsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [schedules, setSchedules] = useState<any[]>([]);
  const [missedCalls, setMissedCalls] = useState<any[]>([]);
  const [recentHistory, setRecentHistory] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);
  const [rescheduleTarget, setRescheduleTarget] = useState<any | null>(null);
  const [rescheduleIso, setRescheduleIso] = useState("");
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      const [scheds, missed, history] = await Promise.all([
        api.listSchedules(),
        api.listCallHistory({ status: "MISSED", limit: 20 }),
        api.listCallHistory({ limit: 10 }),
      ]);
      const pending = (scheds || []).filter((s: any) =>
        ["SCHEDULED", "QUEUED", "INITIATING"].includes(String(s.status || "").toUpperCase())
      );
      setSchedules(pending);
      setMissedCalls(missed || []);
      setRecentHistory(history || []);
    } catch (err: any) {
      if (err?.status === 401) {
        router.push("/login");
        return;
      }
      setStatusMsg({
        type: "error",
        text: err?.message || "Failed to load upcoming and missed calls.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [user, router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadData();
    }
  }, [user, authLoading, router, loadData]);

  const handleCancel = async (id: number) => {
    setStatusMsg(null);
    try {
      await api.cancelSchedule(id);
      setStatusMsg({ type: "success", text: `Cancelled scheduled call #${id}.` });
      await loadData();
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err?.message || "Failed to cancel call." });
    }
  };

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget || !rescheduleIso) return;
    setStatusMsg(null);
    try {
      const tz = user?.timezone || "Asia/Kolkata";
      const [datePart, timePart] = rescheduleIso.split("T");
      const utcIso =
        datePart && timePart
          ? zonedDateTimeToUtcIso(datePart, timePart, tz)
          : new Date(rescheduleIso).toISOString();
      await api.rescheduleCall(rescheduleTarget.id, {
        scheduled_time: utcIso,
        timezone: tz,
      });
      setStatusMsg({ type: "success", text: `Rescheduled call #${rescheduleTarget.id}.` });
      setRescheduleTarget(null);
      setRescheduleIso("");
      await loadData();
    } catch (err: any) {
      setStatusMsg({ type: "error", text: err?.message || "Could not reschedule call." });
    }
  };

  if (authLoading || !user) return null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <DashboardSidebar />
        <main className="flex-1 min-w-0 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
                <Calendar className="w-6 h-6 text-brand-600" />
                Upcoming & Missed Calls
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Review scheduled calls, reschedule or cancel with one click, and inspect missed call follow-ups.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={loadData}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Refresh</span>
              </button>
              <Link
                href="/outgoing-calls"
                className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600 hover:bg-brand-500"
              >
                New Outgoing Call
              </Link>
            </div>
          </div>

          {statusMsg && (
            <div
              className={`p-3 rounded-2xl text-xs flex items-center gap-2 border ${statusMsg.type === "success"
                ? "bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 text-emerald-700"
                : "bg-rose-50 dark:bg-rose-950/40 border-rose-200 text-rose-700"
                }`}
            >
              {statusMsg.type === "success" ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* Upcoming Calls */}
          <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Upcoming Calls ({schedules.length})
            </h2>
            {isLoading ? (
              <p className="text-xs text-slate-500 py-6 text-center">Loading upcoming calls...</p>
            ) : schedules.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">No upcoming calls scheduled.</p>
            ) : (
              <div className="space-y-3">
                {schedules.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/60 dark:bg-slate-900/40 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold text-slate-900 dark:text-white">
                          {s.contact?.name || `Contact #${s.contact_id}`}
                        </span>
                        <span className="text-xs font-mono text-slate-500">
                          {s.contact?.phone || "Unknown"}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300">
                          {s.status}
                        </span>
                      </div>
                      <p className="text-xs text-slate-600 dark:text-slate-300">
                        Purpose: {s.call_purpose || s.message?.title || "Scheduled voice call"}
                      </p>
                      <div className="flex items-center gap-3 text-[11px] text-slate-400">
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3 h-3 text-brand-500" />
                          {formatDateTimeSafe(s.scheduled_time, s.timezone || user.timezone || "Asia/Kolkata")}
                        </span>
                        <span>Lang: {(s.language || "en").toUpperCase()}</span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRescheduleTarget(s);
                          const tz = user?.timezone || "Asia/Kolkata";
                          const defaultTime = new Date(Date.now() + 3600_000);
                          const d = formatDateInputInTz(defaultTime, tz);
                          const t = formatTimeInputInTz(defaultTime, tz);
                          setRescheduleIso(`${d}T${t}`);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-brand-50 text-slate-700 dark:text-slate-200"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reschedule</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCancel(s.id)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold text-rose-600 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>Cancel</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Reschedule inline form */}
          {rescheduleTarget && (
            <form
              onSubmit={handleConfirmReschedule}
              className="glass-card p-5 rounded-3xl border border-brand-300 dark:border-brand-700 space-y-3"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Reschedule Call for {rescheduleTarget.contact?.name || `#${rescheduleTarget.id}`}
              </h3>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  type="datetime-local"
                  value={rescheduleIso}
                  onChange={(e) => setRescheduleIso(e.target.value)}
                  required
                  className="px-3.5 py-2 rounded-xl text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700"
                />
                <button type="submit" className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-brand-600">
                  Save New Time
                </button>
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500"
                >
                  Dismiss
                </button>
              </div>
            </form>
          )}

          {/* Missed Calls & Recent History */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-3">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <PhoneMissed className="w-4 h-4 text-rose-500" />
                <span>Missed Calls ({missedCalls.length})</span>
              </h2>
              {missedCalls.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No missed calls recorded.</p>
              ) : (
                <div className="space-y-2">
                  {missedCalls.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedCallId(m.id)}
                      className="w-full text-left p-3 rounded-2xl border border-rose-200/70 dark:border-rose-900/50 bg-rose-50/40 dark:bg-rose-950/20 text-xs"
                    >
                      <p className="font-bold text-slate-900 dark:text-white">
                        {m.contact?.name || m.recipient_phone}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {m.call_purpose || m.summary || "Missed call"} · {formatDateTimeSafe(m.created_at, user.timezone || "Asia/Kolkata")}
                      </p>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">Recent Call History</h2>
                <Link href="/history" className="text-xs font-semibold text-brand-600 hover:underline">
                  Full History →
                </Link>
              </div>
              {recentHistory.length === 0 ? (
                <p className="text-xs text-slate-500 py-4">No call history yet.</p>
              ) : (
                <div className="space-y-2">
                  {recentHistory.slice(0, 5).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setSelectedCallId(h.id)}
                      className="w-full text-left p-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white/50 dark:bg-slate-900/40 text-xs flex items-center justify-between"
                    >
                      <div className="min-w-0">
                        <p className="font-bold text-slate-900 dark:text-white truncate">
                          {h.contact?.name || h.recipient_phone}
                        </p>
                        <p className="text-[11px] text-slate-500 truncate">{h.call_purpose || h.summary || h.status}</p>
                      </div>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">
                        {h.call_outcome || h.status}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </main>
      </div>
      <CallDetailModal callLogId={selectedCallId} onClose={() => setSelectedCallId(null)} onRetrySuccess={loadData} />
    </div>
  );
}
