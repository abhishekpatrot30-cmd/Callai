"use client";

import React from "react";
import Link from "next/link";
import {
  Search,
  Filter,
  Pause,
  Play,
  Trash2,
  Eye,
  ShieldCheck,
  Clock,
  Globe,
  ChevronLeft,
  ChevronRight,
  Zap,
} from "lucide-react";
import type { Automation } from "@/types/automation";
import EmptyState from "@/components/EmptyState";
import AutomationStatusBadge from "./AutomationStatusBadge";

interface AutomationListProps {
  automations: Automation[];
  total: number;
  skip: number;
  limit: number;
  isLoading: boolean;
  statusFilter: string;
  frequencyFilter: string;
  searchQuery: string;
  busyAutomationId: string | null;
  onChangeStatusFilter: (val: string) => void;
  onChangeFrequencyFilter: (val: string) => void;
  onChangeSearchQuery: (val: string) => void;
  onPageChange: (nextSkip: number) => void;
  onPause: (automation: Automation) => void;
  onResume: (automation: Automation) => void;
  onApproveClick: (automation: Automation) => void;
  onCancel: (automation: Automation) => void;
}

export default function AutomationList({
  automations,
  total,
  skip,
  limit,
  isLoading,
  statusFilter,
  frequencyFilter,
  searchQuery,
  busyAutomationId,
  onChangeStatusFilter,
  onChangeFrequencyFilter,
  onChangeSearchQuery,
  onPageChange,
  onPause,
  onResume,
  onApproveClick,
  onCancel,
}: AutomationListProps) {
  const formatInTz = (iso?: string | null, tz: string = "Asia/Kolkata") => {
    if (!iso) return "—";
    try {
      return new Date(iso).toLocaleString("en-IN", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: tz,
      });
    } catch {
      return iso;
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const currentPage = Math.floor(skip / limit) + 1;

  return (
    <div className="space-y-4">
      {/* Filter Controls */}
      <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="w-4 h-4 text-slate-400" />
          <select
            aria-label="Filter automations by status"
            value={statusFilter}
            onChange={(e) => onChangeStatusFilter(e.target.value)}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
          >
            <option value="ALL">All Statuses</option>
            <option value="ACTIVE">Active</option>
            <option value="PAUSED">Paused</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>

          <select
            aria-label="Filter automations by frequency"
            value={frequencyFilter}
            onChange={(e) => onChangeFrequencyFilter(e.target.value)}
            className="text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 outline-none"
          >
            <option value="ALL">All Cadences</option>
            <option value="ONCE">One-Time</option>
            <option value="DAILY">Daily</option>
            <option value="WEEKLY">Weekly</option>
            <option value="MONTHLY">Monthly</option>
          </select>
        </div>

        <div className="relative w-full md:w-72">
          <Search className="w-3.5 h-3.5 absolute left-3 top-3 text-slate-400" />
          <input
            type="text"
            placeholder="Search automations by name..."
            value={searchQuery}
            onChange={(e) => onChangeSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white outline-none focus:ring-2 focus:ring-brand-500"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="py-16 text-center space-y-3 bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800">
          <div className="w-8 h-8 border-3 border-brand-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500 font-medium">Loading your Smart Automations...</p>
        </div>
      ) : automations.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-3xl border border-slate-200 dark:border-slate-800 p-6">
          <EmptyState
            icon={Zap}
            title="No Smart Automations found"
            description="Create a one-time or recurring AI calling rule with explicit consent confirmation, timezone windows, and retry safeguards."
            actionText="Create Smart Automation"
            actionHref="/automations/create"
          />
        </div>
      ) : (
        <div className="space-y-3">
          {automations.map((item) => {
            const busy = busyAutomationId === item.id;
            const canApprove =
              !item.is_approved && item.status !== "CANCELLED" && item.status !== "COMPLETED";
            const canPause = item.status === "ACTIVE";
            const canResume = item.is_approved && item.status === "PAUSED";
            const canCancel = item.status !== "CANCELLED" && item.status !== "COMPLETED";

            return (
              <div
                key={item.id}
                className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200/90 dark:border-slate-800 p-4 sm:p-5 shadow-xs hover:shadow-md transition-all flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/automations/${item.id}`}
                      className="text-sm sm:text-base font-extrabold text-slate-900 dark:text-white hover:text-brand-600 dark:hover:text-brand-400 truncate"
                    >
                      {item.name}
                    </Link>
                    <AutomationStatusBadge status={item.status} isApproved={item.is_approved} />
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300">
                      {item.frequency}
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-purple-50 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300">
                      {item.language}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
                    <span>
                      Recipient:{" "}
                      <strong className="text-slate-900 dark:text-slate-200">
                        {item.contact?.name || `Contact #${item.contact_id}`}
                      </strong>{" "}
                      {item.contact?.phone ? (
                        <span className="font-mono text-[11px]">({item.contact.phone})</span>
                      ) : null}
                    </span>

                    <span className="flex items-center gap-1">
                      <Clock className="w-3.5 h-3.5 text-slate-400" />
                      Next run:{" "}
                      <strong className="text-slate-800 dark:text-slate-200">
                        {formatInTz(item.next_run_at, item.timezone)}
                      </strong>
                    </span>

                    <span className="flex items-center gap-1 font-mono text-[11px]">
                      <Globe className="w-3 h-3 text-slate-400" />
                      {item.timezone}
                    </span>

                    <span>
                      Runs: <strong>{item.occurrence_count}</strong>
                      {item.max_occurrences ? ` / ${item.max_occurrences}` : ""}
                    </span>
                  </div>
                </div>

                {/* Action Controls */}
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {canApprove && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onApproveClick(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>Approve</span>
                    </button>
                  )}

                  {canPause && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onPause(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-amber-700 bg-amber-50 hover:bg-amber-100 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800 disabled:opacity-50"
                    >
                      <Pause className="w-3.5 h-3.5" />
                      <span>Pause</span>
                    </button>
                  )}

                  {canResume && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onResume(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800 disabled:opacity-50"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>Resume</span>
                    </button>
                  )}

                  {canCancel && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onCancel(item)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800 disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Cancel</span>
                    </button>
                  )}

                  <Link
                    href={`/automations/${item.id}`}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-bold text-brand-700 dark:text-brand-300 bg-brand-50 dark:bg-brand-950/50 border border-brand-200 dark:border-brand-800 hover:bg-brand-100"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Details</span>
                  </Link>
                </div>
              </div>
            );
          })}

          {/* Pagination Footer */}
          {total > limit && (
            <div className="bg-white dark:bg-slate-900 px-4 py-3 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
              <span>
                Page <strong className="text-slate-900 dark:text-white">{currentPage}</strong> of{" "}
                <strong className="text-slate-900 dark:text-white">{totalPages}</strong> ({total} total)
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={skip <= 0}
                  onClick={() => onPageChange(Math.max(0, skip - limit))}
                  className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={skip + limit >= total}
                  onClick={() => onPageChange(skip + limit)}
                  className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-700 disabled:opacity-40 hover:bg-slate-100 dark:hover:bg-slate-800"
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
