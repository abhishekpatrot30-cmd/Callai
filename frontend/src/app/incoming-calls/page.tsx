"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  PhoneIncoming,
  RefreshCw,
  AlertCircle,
  Clock,
  ShieldCheck,
  Voicemail,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import InboundRouteCard from "@/components/assistant/InboundRouteCard";
import CallDetailModal from "@/components/CallDetailModal";

function formatDateSafe(value: string, timeZone?: string): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "Unknown time";
  try {
    return d.toLocaleString("en-IN", timeZone ? { timeZone } : undefined);
  } catch {
    return d.toLocaleString("en-IN");
  }
}

export default function IncomingCallsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const [inboundLogs, setInboundLogs] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);

  const loadInboundLogs = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    setError(null);
    try {
      const data = await api.listCallHistory({ direction: "INBOUND", limit: 50 });
      setInboundLogs(data || []);
    } catch (err: any) {
      if (err?.status === 401) {
        router.push("/login");
        return;
      }
      setError(err?.message || "Failed to load incoming calls.");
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
      loadInboundLogs();
    }
  }, [user, authLoading, router, loadInboundLogs]);

  // Live background sync every 4s while page is visible so unanswered calls & AI replies appear automatically
  useEffect(() => {
    if (!user) return;
    const timer = setInterval(async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const latest = await api.listCallHistory({ direction: "INBOUND", limit: 50 });
        if (Array.isArray(latest)) {
          setInboundLogs((prev) => {
            if (
              prev.length === latest.length &&
              prev[0]?.id === latest[0]?.id &&
              prev[0]?.status === latest[0]?.status &&
              prev[0]?.call_outcome === latest[0]?.call_outcome &&
              prev[0]?.transcript === latest[0]?.transcript
            ) {
              return prev;
            }
            return latest;
          });
        }
      } catch {
        // Non-blocking background sync
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [user]);

  if (authLoading || !user) return null;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <PhoneIncoming className="w-6 h-6 text-indigo-600" />
            <span>Incoming Calls</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
            Configure how CallMate AI answers incoming calls, handles human transfer, and logs inbound activity.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/voicemail"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
          >
            <Voicemail className="w-3.5 h-3.5 text-brand-600" />
            <span>Open Voicemail</span>
          </Link>
          <button
            type="button"
            onClick={loadInboundLogs}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      <InboundRouteCard onRoutesChanged={loadInboundLogs} />

      <div className="glass-card p-6 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            Recent Incoming Call Activity ({inboundLogs.length})
          </h2>
          <span className="inline-flex items-center gap-1 text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" /> Webhook Signature Protected
          </span>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {isLoading ? (
          <p className="text-xs text-slate-500 py-8 text-center">Loading incoming calls...</p>
        ) : inboundLogs.length === 0 ? (
          <p className="text-xs text-slate-500 py-8 text-center">
            No incoming calls recorded yet.
          </p>
        ) : (
          <div className="space-y-3">
            {inboundLogs.map((log) => (
              <button
                key={log.id}
                type="button"
                onClick={() => setSelectedCallId(log.id)}
                className="w-full text-left p-4 rounded-2xl border border-slate-200 dark:border-slate-800 hover:border-brand-400 bg-white/60 dark:bg-slate-900/40 transition-colors space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">
                      {log.contact?.name || log.recipient_phone}
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{log.recipient_phone}</span>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {log.call_outcome || log.status}
                  </span>
                </div>
                {log.summary && (
                  <p className="text-xs text-slate-600 dark:text-slate-300 line-clamp-2">{log.summary}</p>
                )}
                <div className="flex items-center gap-3 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {formatDateSafe(log.created_at, user.timezone || "Asia/Kolkata")}
                  </span>
                  <span>Lang: {(log.language || "en").toUpperCase()}</span>
                  <span>Duration: {Math.round(log.duration_seconds || 0)}s</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <CallDetailModal
        callLogId={selectedCallId}
        onClose={() => setSelectedCallId(null)}
        onRetrySuccess={loadInboundLogs}
      />
    </div>
  );
}
