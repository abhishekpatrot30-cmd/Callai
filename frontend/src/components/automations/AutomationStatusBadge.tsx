"use client";

import React from "react";
import {
  CheckCircle2,
  Clock,
  PauseCircle,
  XCircle,
  AlertTriangle,
  Radio,
  ShieldAlert,
  Lock,
} from "lucide-react";

interface AutomationStatusBadgeProps {
  status: string;
  isApproved?: boolean;
}

export default function AutomationStatusBadge({
  status,
  isApproved,
}: AutomationStatusBadgeProps) {
  const normalized = (status || "").toUpperCase();

  if (isApproved === false && normalized !== "CANCELLED" && normalized !== "COMPLETED") {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
        <ShieldAlert className="w-3 h-3 text-amber-500" />
        <span>Pending Approval</span>
      </span>
    );
  }

  switch (normalized) {
    case "ACTIVE":
      return (
        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
          <span>Active</span>
        </span>
      );
    case "PAUSED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300 border border-amber-200 dark:border-amber-800">
          <PauseCircle className="w-3 h-3 text-amber-500" />
          <span>Paused</span>
        </span>
      );
    case "PENDING":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800">
          <Clock className="w-3 h-3 text-indigo-500" />
          <span>Pending</span>
        </span>
      );
    case "LEASED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800">
          <Lock className="w-3 h-3 text-blue-500" />
          <span>Leased</span>
        </span>
      );
    case "DISPATCHED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
          <Radio className="w-3 h-3 text-purple-500 animate-pulse" />
          <span>Dispatched</span>
        </span>
      );
    case "COMPLETED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
          <span>Completed</span>
        </span>
      );
    case "FAILED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300 border border-rose-200 dark:border-rose-800">
          <AlertTriangle className="w-3 h-3 text-rose-500" />
          <span>Failed</span>
        </span>
      );
    case "CANCELLED":
    case "SKIPPED":
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400 border border-slate-200 dark:border-slate-700">
          <XCircle className="w-3 h-3 text-slate-400" />
          <span>{normalized === "SKIPPED" ? "Skipped" : "Cancelled"}</span>
        </span>
      );
    default:
      return (
        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300">
          <span>{normalized || "Unknown"}</span>
        </span>
      );
  }
}
