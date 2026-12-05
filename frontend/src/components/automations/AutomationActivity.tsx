"use client";

import React from "react";
import {
  Activity,
  RotateCcw,
  Phone,
  Clock,
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import type { AutomationJob } from "@/types/automation";
import AutomationStatusBadge from "./AutomationStatusBadge";

interface AutomationActivityProps {
  jobs: AutomationJob[];
  total: number;
  skip: number;
  limit: number;
  timezone: string;
  statusFilter: string;
  isLoading: boolean;
  retryingJobId: string | null;
  automationIsApproved: boolean;
  automationStatus: string;
  onChangeStatusFilter: (status: string) => void;
  onPageChange: (nextSkip: number) => void;
  onRetryJob: (job: AutomationJob) => void;
}

export default function AutomationActivity({
  jobs,
  total,
  skip,
  limit,
  timezone,
  statusFilter,
  isLoading,
  retryingJobId,
  automationIsApproved,
  automationStatus,
  onChangeStatusFilter,
  onPageChange,
  onRetryJob,
}: AutomationActivityProps) {
  const formatDateTime = (iso?: string | null) => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("en-IN", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZone: timezone || "Asia/Kolkata",
      });
    } catch {
      return iso;
    }
  };

  return (
    <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200/90 dark:border-slate-800 p-5 sm:p-6 space-y-4 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="flex items-center gap-2">
          <Activity className="w-4 h-4 text-brand-600 dark:text-brand-400" />
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
            Execution Jobs &amp; Call Results ({total})
          </h3>
        </div>

        <select
          aria-label="Filter job activity by status"
          value={statusFilter}
          onChange={(e) => onChangeStatusFilter(e.target.value)}
          className="text-xs font-bold px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
        >
          <option value="ALL">All Jobs</option>
          <option value="PENDING">Pending</option>
          <option value="LEASED">Leased</option>
          <option value="DISPATCHED">Dispatched</option>
          <option value="COMPLETED">Completed</option>
          <option value="FAILED">Failed</option>
          <option value="CANCELLED">Cancelled</option>
        </select>
      </div>

      {isLoading ? (
        <div className="py-10 text-center space-y-2">
          <div className="w-6 h-6 border-2 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500">Loading job execution history...</p>
        </div>
      ) : jobs.length === 0 ? (
        <div className="py-10 text-center text-xs text-slate-500">
          No execution jobs recorded yet for this automation.
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => {
            const canRetry =
              job.status === "FAILED" &&
              job.attempt_number < job.max_retries &&
              automationIsApproved &&
              automationStatus === "ACTIVE";

            return (
              <div
                key={job.id}
                className="p-4 rounded-2xl bg-slate-50/70 dark:bg-slate-800/40 border border-slate-200/80 dark:border-slate-800 space-y-2.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <AutomationStatusBadge status={job.status} />
                    <span className="text-xs font-mono text-slate-600 dark:text-slate-300 flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      {formatDateTime(job.scheduled_for)} ({timezone})
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[11px] font-semibold text-slate-500">
                      Attempts: <strong>{job.attempt_number}</strong> / {job.max_retries}
                    </span>

                    {canRetry && (
                      <button
                        type="button"
                        disabled={retryingJobId === job.id}
                        onClick={() => onRetryJob(job)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-50"
                      >
                        <RotateCcw
                          className={`w-3 h-3 ${retryingJobId === job.id ? "animate-spin" : ""}`}
                        />
                        <span>{retryingJobId === job.id ? "Retrying..." : "Retry Job"}</span>
                      </button>
                    )}
                  </div>
                </div>

                {job.call_log && (
                  <div className="p-3 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <Phone className="w-3.5 h-3.5 text-brand-500" />
                      <span className="font-bold text-slate-800 dark:text-slate-200">
                        Call #{job.call_log.id} ({job.call_log.status})
                      </span>
                      <span className="uppercase text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                        {job.call_log.telephony_provider}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
                      <span>Duration: {job.call_log.duration_seconds.toFixed(1)}s</span>
                      {job.call_log.telephony_call_sid && (
                        <span>SID: {job.call_log.telephony_call_sid}</span>
                      )}
                    </div>
                  </div>
                )}

                {job.last_error && (
                  <div className="p-2.5 rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/60 text-[11px] text-rose-700 dark:text-rose-300 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{job.last_error}</span>
                  </div>
                )}
              </div>
            );
          })}

          {total > limit && (
            <div className="flex items-center justify-between pt-2 text-xs text-slate-500">
              <span>
                Showing {skip + 1}–{Math.min(skip + jobs.length, total)} of {total} jobs
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={skip <= 0}
                  onClick={() => onPageChange(Math.max(0, skip - limit))}
                  className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={skip + limit >= total}
                  onClick={() => onPageChange(skip + limit)}
                  className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
