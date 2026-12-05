"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, AlertCircle, CheckCircle2, RefreshCw } from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import DashboardSidebar from "@/components/DashboardSidebar";
import AutomationDetails from "@/components/automations/AutomationDetails";
import AutomationActivity from "@/components/automations/AutomationActivity";
import type { Automation, AutomationJob } from "@/types/automation";

export default function AutomationDetailPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const automationId = params?.id;

  const [automation, setAutomation] = useState<Automation | null>(null);
  const [jobs, setJobs] = useState<AutomationJob[]>([]);
  const [jobsTotal, setJobsTotal] = useState(0);
  const [jobsSkip, setJobsSkip] = useState(0);
  const jobsLimit = 10;
  const [jobStatusFilter, setJobStatusFilter] = useState("ALL");

  const [isLoading, setIsLoading] = useState(true);
  const [isJobsLoading, setIsJobsLoading] = useState(true);
  const [isActionBusy, setIsActionBusy] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const loadAutomation = useCallback(async () => {
    if (!user || !automationId) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await api.getAutomation(automationId);
      setAutomation(data);
    } catch (err: any) {
      if (err?.status === 401) {
        router.push("/login");
        return;
      }
      setLoadError(err?.message || "Unable to load Smart Automation.");
    } finally {
      setIsLoading(false);
    }
  }, [user, automationId, router]);

  const loadJobs = useCallback(async () => {
    if (!user || !automationId) return;
    setIsJobsLoading(true);
    try {
      const res = await api.listAutomationJobs(automationId, {
        skip: jobsSkip,
        limit: jobsLimit,
        status_filter: jobStatusFilter,
      });
      setJobs(res.items || []);
      setJobsTotal(res.total || 0);
    } catch {
      // Handled by main automation load error if missing
    } finally {
      setIsJobsLoading(false);
    }
  }, [user, automationId, jobsSkip, jobsLimit, jobStatusFilter]);

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user && automationId) {
      loadAutomation();
      loadJobs();
    }
  }, [user, authLoading, automationId, router, loadAutomation, loadJobs]);

  const handleApprove = async (notes: string) => {
    if (!automation) return;
    setIsActionBusy(true);
    setStatusMessage(null);
    try {
      const updated = await api.approveAutomation(automation.id, {
        confirmed: true,
        approval_notes: notes || undefined,
      });
      setAutomation(updated);
      setStatusMessage({ type: "success", text: "Automation approved and scheduled." });
      await loadJobs();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to approve automation." });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handlePause = async () => {
    if (!automation) return;
    setIsActionBusy(true);
    setStatusMessage(null);
    try {
      const updated = await api.pauseAutomation(automation.id);
      setAutomation(updated);
      setStatusMessage({ type: "success", text: "Automation paused." });
      await loadJobs();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to pause automation." });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleResume = async () => {
    if (!automation) return;
    setIsActionBusy(true);
    setStatusMessage(null);
    try {
      const updated = await api.resumeAutomation(automation.id);
      setAutomation(updated);
      setStatusMessage({ type: "success", text: "Automation resumed." });
      await loadJobs();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to resume automation." });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!automation) return;
    if (!confirm(`Cancel automation "${automation.name}" and halt pending jobs?`)) return;
    setIsActionBusy(true);
    setStatusMessage(null);
    try {
      await api.cancelAutomation(automation.id);
      setStatusMessage({ type: "success", text: "Automation cancelled." });
      await Promise.all([loadAutomation(), loadJobs()]);
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to cancel automation." });
    } finally {
      setIsActionBusy(false);
    }
  };

  const handleRetryJob = async (job: AutomationJob) => {
    if (!automation) return;
    setRetryingJobId(job.id);
    setStatusMessage(null);
    try {
      await api.retryAutomationJob(automation.id, job.id, {
        reason: "User retried failed job from Automation Details",
      });
      setStatusMessage({ type: "success", text: "Job queued for retry." });
      await loadJobs();
    } catch (err: any) {
      setStatusMessage({ type: "error", text: err?.message || "Failed to retry job." });
    } finally {
      setRetryingJobId(null);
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

      <div className="flex-1 min-w-0 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/automations"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Smart Automations</span>
          </Link>

          <button
            type="button"
            onClick={() => {
              loadAutomation();
              loadJobs();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        </div>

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

        {isLoading ? (
          <div className="py-20 text-center space-y-3 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800">
            <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs text-slate-500">Loading automation configuration...</p>
          </div>
        ) : loadError || !automation ? (
          <div className="p-6 rounded-3xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-300 space-y-3">
            <div className="flex items-center gap-2 font-bold">
              <AlertCircle className="w-4 h-4" />
              <span>{loadError || "Automation not found."}</span>
            </div>
            <Link href="/automations" className="inline-block font-bold underline">
              Return to Automations
            </Link>
          </div>
        ) : (
          <>
            <AutomationDetails
              automation={automation}
              isActionBusy={isActionBusy}
              onApprove={handleApprove}
              onPause={handlePause}
              onResume={handleResume}
              onCancel={handleCancel}
            />

            <AutomationActivity
              jobs={jobs}
              total={jobsTotal}
              skip={jobsSkip}
              limit={jobsLimit}
              timezone={automation.timezone}
              statusFilter={jobStatusFilter}
              isLoading={isJobsLoading}
              retryingJobId={retryingJobId}
              automationIsApproved={automation.is_approved}
              automationStatus={automation.status}
              onChangeStatusFilter={(val) => {
                setJobsSkip(0);
                setJobStatusFilter(val);
              }}
              onPageChange={(nextSkip) => setJobsSkip(nextSkip)}
              onRetryJob={handleRetryJob}
            />
          </>
        )}
      </div>
    </div>
  );
}
