"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Zap,
  Plus,
  CheckCircle2,
  AlertCircle,
  ShieldAlert,
  Activity,
  Clock,
  RefreshCw,
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import DashboardSidebar from "@/components/DashboardSidebar";
import AutomationList from "@/components/automations/AutomationList";
import AutomationConfirmationModal from "@/components/automations/AutomationConfirmationModal";
import type {
  Automation,
  AutomationMetrics,
  AutomationWorkerMetrics,
} from "@/types/automation";

export default function AutomationsPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [automations, setAutomations] = useState<Automation[]>([]);
  const [total, setTotal] = useState(0);
  const [skip, setSkip] = useState(0);
  const limit = 10;

  const [statusFilter, setStatusFilter] = useState("ALL");
  const [frequencyFilter, setFrequencyFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  const [metrics, setMetrics] = useState<AutomationMetrics | null>(null);
  const [workerMetrics, setWorkerMetrics] = useState<AutomationWorkerMetrics | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [busyAutomationId, setBusyAutomationId] = useState<string | null>(null);
  const [approveTarget, setApproveTarget] = useState<Automation | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadData = useCallback(async () => {
    if (!user) return;
    setIsLoading(true);
    try {
      const [listRes, metricsRes, workerRes] = await Promise.all([
        api.listAutomations({
          skip,
          limit,
          status_filter: statusFilter,
          frequency_filter: frequencyFilter,
          search: searchQuery,
        }),
        api.getAutomationMetrics(),
        api.getAutomationWorkerMetrics().catch(() => null),
      ]);
      setAutomations(listRes.items || []);
      setTotal(listRes.total || 0);
      setMetrics(metricsRes);
      setWorkerMetrics(workerRes);
    } catch (err: any) {
      if (err?.status === 401) {
        router.push("/login");
        return;
      }
      setStatusMessage({
        type: "error",
        text: err?.message || "Failed to load Smart Automations.",
      });
    } finally {
      setIsLoading(false);
    }
  }, [user, skip, limit, statusFilter, frequencyFilter, searchQuery, router]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadData();
    }
  }, [user, authLoading, router, loadData]);

  const handlePause = async (item: Automation) => {
    setBusyAutomationId(item.id);
    setStatusMessage(null);
    try {
      await api.pauseAutomation(item.id);
      setStatusMessage({ type: "success", text: `Automation "${item.name}" paused.` });
      await loadData();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to pause automation." });
    } finally {
      setBusyAutomationId(null);
    }
  };

  const handleResume = async (item: Automation) => {
    setBusyAutomationId(item.id);
    setStatusMessage(null);
    try {
      await api.resumeAutomation(item.id);
      setStatusMessage({ type: "success", text: `Automation "${item.name}" resumed.` });
      await loadData();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to resume automation." });
    } finally {
      setBusyAutomationId(null);
    }
  };

  const handleCancel = async (item: Automation) => {
    if (!confirm(`Cancel automation "${item.name}" and stop all pending jobs?`)) return;
    setBusyAutomationId(item.id);
    setStatusMessage(null);
    try {
      await api.cancelAutomation(item.id);
      setStatusMessage({ type: "success", text: `Automation "${item.name}" cancelled.` });
      await loadData();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to cancel automation." });
    } finally {
      setBusyAutomationId(null);
    }
  };

  const handleConfirmApprove = async (notes: string) => {
    if (!approveTarget) return;
    setBusyAutomationId(approveTarget.id);
    setStatusMessage(null);
    try {
      await api.approveAutomation(approveTarget.id, {
        confirmed: true,
        approval_notes: notes || undefined,
      });
      setStatusMessage({
        type: "success",
        text: `Automation "${approveTarget.name}" approved and activated.`,
      });
      setApproveTarget(null);
      await loadData();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to approve automation." });
    } finally {
      setBusyAutomationId(null);
    }
  };

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <DashboardSidebar />

      <div className="flex-1 min-w-0 space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
              <Zap className="w-7 h-7 text-brand-600 dark:text-brand-400" />
              <span>Smart Automations</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
              Manage recurring and one-time outbound AI calling rules in your configured timezone (
              {user.timezone || "Asia/Kolkata"}).
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-center">
            <button
              type="button"
              onClick={loadData}
              disabled={isLoading}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>

            <Link
              href="/automations/create"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-brand-600 to-indigo-600 hover:from-brand-500 hover:to-indigo-500 shadow-glow"
            >
              <Plus className="w-4 h-4" />
              <span>New Automation</span>
            </Link>
          </div>
        </div>

        {/* Status Alert */}
        {statusMessage && (
          <div
            className={`p-3.5 rounded-2xl text-xs flex items-center gap-2.5 ${
              statusMessage.type === "success"
                ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
            }`}
          >
            {statusMessage.type === "success" ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Real DB Metrics Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-1 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-emerald-500" /> Active Rules
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {metrics ? metrics.active_automations : 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {metrics ? metrics.total_automations : 0} total automations
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-1 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-amber-500" /> Pending Approval
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {metrics ? metrics.pending_approval_automations : 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {metrics ? metrics.paused_automations : 0} paused rules
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-1 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Activity className="w-3.5 h-3.5 text-brand-500" /> Completed Jobs
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {metrics ? metrics.completed_jobs : 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {metrics ? `${metrics.success_rate_percent}%` : "0%"} success rate •{" "}
              {metrics ? metrics.failed_jobs : 0} failed
            </p>
          </div>

          <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 space-y-1 shadow-xs">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-indigo-500" /> Worker Queue
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {metrics ? metrics.pending_jobs : 0}
            </p>
            <p className="text-[11px] text-slate-500">
              {workerMetrics
                ? `${workerMetrics.leased_jobs} leased • ${metrics?.total_call_duration_minutes ?? 0}m total`
                : `${metrics?.total_call_duration_minutes ?? 0}m total duration`}
            </p>
          </div>
        </div>

        {/* Automations List */}
        <AutomationList
          automations={automations}
          total={total}
          skip={skip}
          limit={limit}
          isLoading={isLoading}
          statusFilter={statusFilter}
          frequencyFilter={frequencyFilter}
          searchQuery={searchQuery}
          busyAutomationId={busyAutomationId}
          onChangeStatusFilter={(val) => {
            setSkip(0);
            setStatusFilter(val);
          }}
          onChangeFrequencyFilter={(val) => {
            setSkip(0);
            setFrequencyFilter(val);
          }}
          onChangeSearchQuery={(val) => {
            setSkip(0);
            setSearchQuery(val);
          }}
          onPageChange={(nextSkip) => setSkip(nextSkip)}
          onPause={handlePause}
          onResume={handleResume}
          onApproveClick={(item) => setApproveTarget(item)}
          onCancel={handleCancel}
        />
      </div>

      {approveTarget && (
        <AutomationConfirmationModal
          isOpen={Boolean(approveTarget)}
          onClose={() => setApproveTarget(null)}
          title="Approve Smart Automation"
          automationName={approveTarget.name}
          recipientName={approveTarget.contact?.name || `Contact #${approveTarget.contact_id}`}
          recipientPhone={approveTarget.contact?.phone || "—"}
          frequencyLabel={approveTarget.frequency}
          scheduleSummary={`${String(approveTarget.run_time_hour).padStart(2, "0")}:${String(
            approveTarget.run_time_minute
          ).padStart(2, "0")}`}
          timezone={approveTarget.timezone}
          language={approveTarget.language}
          voiceIdentifier={approveTarget.voice_identifier}
          retrySummary={`${approveTarget.max_retries} retries • ${approveTarget.retry_delay_seconds}s`}
          scriptPreview={approveTarget.message?.content}
          isSubmitting={busyAutomationId === approveTarget.id}
          onConfirmActivate={handleConfirmApprove}
        />
      )}
    </div>
  );
}
