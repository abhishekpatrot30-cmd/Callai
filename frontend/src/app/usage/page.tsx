"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BarChart3, AlertCircle, ArrowRight } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardSidebar from "@/components/DashboardSidebar";
import type { UsageSummary } from "@/types/assistant";

function UsageMeter({ label, used, limit, unit }: { label: string; used: number; limit: number; unit: string }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div className="p-4 rounded-2xl bg-white/70 dark:bg-slate-900/50 border border-slate-200 dark:border-slate-800 space-y-2">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-slate-800 dark:text-slate-200">{label}</span>
        <span className="text-slate-500 font-mono">
          {used} / {limit} {unit} ({pct}%)
        </span>
      </div>
      <div className="w-full h-2.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
        <div
          className={`h-full rounded-full transition-all ${pct >= 90 ? "bg-rose-500" : "bg-brand-600"}`}
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export default function UsagePage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      api
        .getUsageSummary()
        .then(setUsage)
        .catch((err: any) => setError(err.message || "Failed to load usage summary."))
        .finally(() => setIsLoading(false));
    }
  }, [user, authLoading, router]);

  if (authLoading || !user) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-brand-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
      <div className="flex flex-col lg:flex-row gap-6">
        <DashboardSidebar />
        <main className="flex-1 min-w-0 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold text-slate-900 dark:text-white tracking-tight">
                Usage & Quotas
              </h1>
              <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
                Real-time metered AI, speech, telephony, and storage usage against your plan limits.
              </p>
            </div>
            <Link
              href="/billing"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-2xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600"
            >
              <span>Manage Plan</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>

          {error && (
            <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 text-xs text-rose-700 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {isLoading ? (
            <div className="glass-card p-8 rounded-3xl text-center text-sm text-slate-500">
              Loading metered usage...
            </div>
          ) : usage ? (
            <div className="space-y-5">
              <div className="glass-card p-5 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-brand-500" />
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Active Plan: {usage.plan.name}
                  </h2>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <UsageMeter label="AI Tokens" used={usage.ai_tokens_used} limit={usage.plan.monthly_ai_tokens_limit} unit="tokens" />
                  <UsageMeter label="Call Duration" used={usage.call_minutes_used} limit={usage.plan.monthly_call_minutes_limit} unit="min" />
                  <UsageMeter label="TTS Characters" used={usage.tts_chars_used} limit={usage.plan.monthly_tts_chars_limit} unit="chars" />
                  <UsageMeter label="STT Audio" used={usage.stt_seconds_used} limit={usage.plan.monthly_stt_seconds_limit} unit="sec" />
                  <UsageMeter label="Audio Storage" used={usage.storage_mb_used} limit={usage.plan.storage_mb_limit} unit="MB" />
                </div>
              </div>

              <div className="glass-card p-5 rounded-3xl border border-slate-200 dark:border-slate-800 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Recent Usage Ledger</h3>
                {usage.recent_entries.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4">No metered usage entries recorded yet.</p>
                ) : (
                  <div className="space-y-2">
                    {usage.recent_entries.map((entry) => (
                      <div
                        key={entry.id}
                        className="flex items-center justify-between px-3.5 py-2.5 rounded-2xl bg-slate-50 dark:bg-slate-900/50 text-xs"
                      >
                        <span className="font-semibold text-slate-800 dark:text-slate-200">
                          {entry.metric_type} ({entry.reference_type || "SYSTEM"})
                        </span>
                        <span className="font-mono text-slate-500">
                          +{entry.quantity} · {new Date(entry.created_at).toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : null}
        </main>
      </div>
    </div>
  );
}
