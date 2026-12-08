"use client";

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  History,
  Phone,
  Search,
  Filter,
  FileText,
  Clock,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Play,
  Pause,
  LayoutGrid,
  List,
  Sparkles
} from "lucide-react";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { getSpeechLangTag } from "@/lib/timezone";
import EmptyState from "@/components/EmptyState";
import CallDetailModal from "@/components/CallDetailModal";

// Soft pastel themes directly recreating Image 1 (Calldash History)
const PASTEL_THEMES = [
  {
    bg: "bg-[#FFF8F1] dark:bg-amber-950/20",
    border: "border-[#FFE6D3] dark:border-amber-900/40",
    textPrimary: "text-amber-950 dark:text-amber-100",
    textSecondary: "text-amber-800/80 dark:text-amber-300/80",
    playBtn: "bg-white/90 text-amber-900 hover:bg-white dark:bg-amber-900/40 dark:text-amber-200 shadow-sm",
    defaultBadge: { label: "Average", bg: "bg-[#FFEDD5] text-[#C2410C]" }
  },
  {
    bg: "bg-[#F0FDF4] dark:bg-emerald-950/20",
    border: "border-[#DCFCE7] dark:border-emerald-900/40",
    textPrimary: "text-emerald-950 dark:text-emerald-100",
    textSecondary: "text-emerald-800/80 dark:text-emerald-300/80",
    playBtn: "bg-white/90 text-emerald-900 hover:bg-white dark:bg-emerald-900/40 dark:text-emerald-200 shadow-sm",
    defaultBadge: { label: "Excellent", bg: "bg-[#DCFCE7] text-[#15803D]" }
  },
  {
    bg: "bg-[#F0F9FF] dark:bg-blue-950/20",
    border: "border-[#E0F2FE] dark:border-blue-900/40",
    textPrimary: "text-blue-950 dark:text-blue-100",
    textSecondary: "text-blue-800/80 dark:text-blue-300/80",
    playBtn: "bg-white/90 text-blue-900 hover:bg-white dark:bg-blue-900/40 dark:text-blue-200 shadow-sm",
    defaultBadge: { label: "Well", bg: "bg-[#DBEAFE] text-[#1D4ED8]" }
  },
  {
    bg: "bg-[#FAF5FF] dark:bg-purple-950/20",
    border: "border-[#F3E8FF] dark:border-purple-900/40",
    textPrimary: "text-purple-950 dark:text-purple-100",
    textSecondary: "text-purple-800/80 dark:text-purple-300/80",
    playBtn: "bg-white/90 text-purple-900 hover:bg-white dark:bg-purple-900/40 dark:text-purple-200 shadow-sm",
    defaultBadge: { label: "Well", bg: "bg-[#F3E8FF] text-[#7E22CE]" }
  }
];

export default function HistoryPage() {
  const { user, isLoading: authLoading } = useAuth();
  const router = useRouter();

  const [logs, setLogs] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [dateFilter, setDateFilter] = useState("ALL");
  const [viewMode, setViewMode] = useState<"cards" | "table">("cards");
  const [isLoading, setIsLoading] = useState(true);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [isExporting, setIsExporting] = useState(false);
  const [playingLogId, setPlayingLogId] = useState<number | null>(null);
  const pageSize = 9;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);

  const [statusMessage, setStatusMessage] = useState<{ type: "success" | "error"; text: string } | null>(null);

  const stopPlayback = () => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (blobUrlRef.current) {
      window.URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setPlayingLogId(null);
  };

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user) {
      loadHistory();
    }
  }, [user, authLoading, statusFilter, router]);

  useEffect(() => {
    return () => {
      stopPlayback();
    };
  }, []);

  const loadHistory = async () => {
    if (!user) return;
    setIsLoading(true);
    setStatusMessage(null);
    try {
      if (statusFilter === "SCHEDULED") {
        const schedules = await api.listSchedules("SCHEDULED");
        const mapped = (schedules || []).map((s: any) => ({
          id: s.id,
          is_schedule_only: true,
          contact: s.contact,
          recipient_phone: s.contact?.phone || "Scheduled Contact",
          message: s.message,
          status: "SCHEDULED",
          duration_seconds: 0,
          created_at: s.scheduled_time || s.created_at,
          telephony_provider: "scheduler",
        }));
        const q = search.trim().toLowerCase();
        setLogs(
          q
            ? mapped.filter(
                (item: any) =>
                  item.contact?.name?.toLowerCase().includes(q) ||
                  item.recipient_phone?.toLowerCase().includes(q)
              )
            : mapped
        );
      } else {
        const data = await api.listCallHistory({
          status: statusFilter === "ALL" ? undefined : statusFilter,
          search: search.trim() || undefined,
          limit: 100
        });
        setLogs(data || []);
      }
      setCurrentPage(1);
    } catch (e: any) {
      if (e?.status === 401) {
        router.push("/login");
        return;
      }
      setStatusMessage({ type: "error", text: e?.message || "Failed to load call history records." });
    } finally {
      setIsLoading(false);
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (user) {
      loadHistory();
    }
  };

  const handleExportCsv = async () => {
    setIsExporting(true);
    setStatusMessage(null);
    try {
      await api.downloadCallHistoryCsv();
      setStatusMessage({ type: "success", text: "Call history exported to CSV successfully!" });
    } catch (e: any) {
      setStatusMessage({ type: "error", text: e.message || "Failed to export call history CSV" });
    } finally {
      setIsExporting(false);
    }
  };

  const toggleAudioPlayback = async (e: React.MouseEvent, log: any) => {
    e.stopPropagation();

    if (playingLogId === log.id) {
      stopPlayback();
      return;
    }

    stopPlayback();

    const audioAssetId = log.audio_asset_id || log.schedule?.audio_asset_id;
    if (audioAssetId) {
      try {
        const url = await api.fetchAudioBlobUrl(audioAssetId);
        blobUrlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        setPlayingLogId(log.id);
        audio.onended = () => stopPlayback();
        audio.onerror = () => stopPlayback();
        await audio.play();
        return;
      } catch {
        stopPlayback();
      }
    }

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      const text =
        log.transcript ||
        log.message?.content ||
        log.summary ||
        `Call record with ${log.contact?.name || log.recipient_phone}. Duration: ${Math.round(log.duration_seconds || 0)} seconds. Status: ${log.status}.`;

      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = getSpeechLangTag(log.language || log.message?.language || log.schedule?.language);
      utterance.rate = 1.0;
      utterance.onend = () => setPlayingLogId(null);
      utterance.onerror = () => setPlayingLogId(null);

      setPlayingLogId(log.id);
      window.speechSynthesis.speak(utterance);
    } else {
      setStatusMessage({
        type: "error",
        text: "In-browser speech playback is not supported on this device.",
      });
    }
  };

  const userTimezone = user?.timezone || "Asia/Kolkata";

  const formatTime = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        timeZone: userTimezone,
      });
    } catch {
      return "—";
    }
  };

  const formatDate = (dateStr: string) => {
    try {
      const d = new Date(dateStr);
      if (Number.isNaN(d.getTime())) return "—";
      return d.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: userTimezone,
      });
    } catch {
      return "—";
    }
  };

  const formatDuration = (seconds?: number) => {
    if (!seconds || seconds <= 0) return "00:00:00";
    const hrs = Math.floor(seconds / 3600);
    const mins = Math.floor((seconds % 3600) / 60);
    const secs = Math.round(seconds % 60);
    return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  };

  const getOutcomeBadge = (log: any) => {
    if (log.status === "FAILED") {
      return { label: "Failed", bg: "bg-[#FFE4E6] text-[#BE123C] dark:bg-rose-950/60 dark:text-rose-300" };
    }
    if (log.status === "IN_PROGRESS") {
      return { label: "In Progress", bg: "bg-[#FEF3C7] text-[#B45309] dark:bg-amber-950/60 dark:text-amber-300" };
    }
    if (log.status === "SCHEDULED") {
      return { label: "Scheduled", bg: "bg-[#DBEAFE] text-[#1D4ED8] dark:bg-blue-950/60 dark:text-blue-300" };
    }
    if (log.status === "CANCELLED") {
      return { label: "Cancelled", bg: "bg-[#F1F5F9] text-[#475569] dark:bg-slate-800 dark:text-slate-300" };
    }
    return { label: "Completed", bg: "bg-[#DCFCE7] text-[#15803D] dark:bg-emerald-950/60 dark:text-emerald-300" };
  };

  // Client-side date filter
  const filteredLogs = logs.filter((log) => {
    if (dateFilter === "7D") {
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
      return new Date(log.created_at) >= sevenDaysAgo;
    }
    if (dateFilter === "30D") {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      return new Date(log.created_at) >= thirtyDaysAgo;
    }
    return true;
  });

  const totalPages = Math.ceil(filteredLogs.length / pageSize) || 1;
  const paginatedLogs = filteredLogs.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  if (authLoading) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center space-y-3">
        <div className="w-8 h-8 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin" />
        <p className="text-xs text-slate-500 font-medium">Checking authentication...</p>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-10">
      {/* Top Header matching Image 1 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white tracking-tight flex items-center gap-2.5">
            <History className="w-7 h-7 text-indigo-600 dark:text-indigo-400" />
            History
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 dark:text-slate-400 mt-1">
            Showing your all histories with a clear view.
          </p>
        </div>

        <div className="flex items-center gap-2.5 self-start sm:self-center">
          {/* View Mode Switcher */}
          <div className="flex items-center bg-slate-100 dark:bg-slate-800 p-1 rounded-xl border border-slate-200 dark:border-slate-700">
            <button
              onClick={() => setViewMode("cards")}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                viewMode === "cards"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
              title="Cards Grid View (Image 1 Style)"
            >
              <LayoutGrid className="w-4 h-4" />
              <span className="hidden sm:inline">Cards</span>
            </button>
            <button
              onClick={() => setViewMode("table")}
              className={`p-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1 ${
                viewMode === "table"
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-sm"
                  : "text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              }`}
              title="Detailed Table View"
            >
              <List className="w-4 h-4" />
              <span className="hidden sm:inline">Table</span>
            </button>
          </div>

          {/* Export CSV Button */}
          <button
            onClick={handleExportCsv}
            disabled={isExporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 transition-all shadow-sm disabled:opacity-50"
            title="Download full CSV history report"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{isExporting ? "Exporting..." : "Export CSV"}</span>
          </button>

          {/* Schedule New Call */}
          <Link
            href="/schedules"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-indigo-600 to-purple-600 hover:from-indigo-700 hover:to-purple-700 shadow-md transition-all"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>Schedule Call</span>
          </Link>
        </div>
      </div>

      {statusMessage && (
        <div
          className={`p-3.5 rounded-xl text-xs flex items-center gap-2.5 transition-all ${
            statusMessage.type === "success"
              ? "bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-rose-50 text-rose-800 border border-rose-200 dark:bg-rose-950/40 dark:text-rose-300"
          }`}
        >
          {statusMessage.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
          ) : (
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Filter and Search Bar matching Screen 7 (All | Completed | Failed | Scheduled) */}
      <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md p-4 rounded-2xl border border-slate-200/80 dark:border-slate-800/80 shadow-sm flex flex-col md:flex-row items-center justify-between gap-3">
        {/* Status Pill Tabs and Date Filter */}
        <div className="flex flex-wrap items-center gap-3 w-full md:w-auto">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs font-bold">
            {[
              { value: "ALL", label: "All" },
              { value: "COMPLETED", label: "Completed" },
              { value: "MISSED", label: "Missed" },
              { value: "FAILED", label: "Failed" },
              { value: "SCHEDULED", label: "Scheduled" },
            ].map((tab) => (
              <button
                key={tab.value}
                type="button"
                onClick={() => setStatusFilter(tab.value)}
                className={`px-3 py-1 rounded-lg transition-all ${
                  statusFilter === tab.value
                    ? "bg-indigo-600 text-white shadow-xs"
                    : "text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 focus:ring-2 focus:ring-indigo-500 outline-none"
            >
              <option value="ALL">All Dates</option>
              <option value="7D">Last 7 Days</option>
              <option value="30D">Last 30 Days</option>
            </select>
          </div>
        </div>

        {/* Search Input */}
        <form onSubmit={handleSearchSubmit} className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by contact name or phone..."
            className="w-full pl-9 pr-8 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white placeholder:text-slate-400 focus:ring-2 focus:ring-indigo-500 outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                if (user) {
                  loadHistory();
                }
              }}
              className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 text-xs"
            >
              ×
            </button>
          )}
        </form>
      </div>

      {/* Main Content Area */}
      {isLoading ? (
        <div className="py-24 text-center space-y-3">
          <div className="w-9 h-9 border-3 border-indigo-600 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-xs text-slate-500 font-medium">Loading call history...</p>
        </div>
      ) : filteredLogs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-8">
          <EmptyState
            icon={History}
            title="No call records found"
            description={
              search || statusFilter !== "ALL" || dateFilter !== "ALL"
                ? "No call logs match your active filter criteria. Try resetting filters."
                : "Calls scheduled and dispatched by CallMate AI will automatically record here with live duration, status, and transcripts."
            }
            actionText="Schedule Your First Call"
            actionHref="/schedules"
          />
        </div>
      ) : viewMode === "cards" ? (
        /* Image 1: Pastel Cards Grid */
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {paginatedLogs.map((log, index) => {
            const theme = PASTEL_THEMES[index % PASTEL_THEMES.length];
            const outcome = getOutcomeBadge(log);
            const contactName = log.contact?.name || log.recipient_phone || "Unknown Contact";
            const isPlayingThis = playingLogId === log.id;

            return (
              <div
                key={`${log.is_schedule_only ? "sched" : "log"}-${log.id}`}
                onClick={() => {
                  if (log.is_schedule_only) {
                    router.push("/schedules");
                  } else {
                    setSelectedCallId(log.id);
                  }
                }}
                className={`${theme.bg} ${theme.border} border rounded-2xl p-5 shadow-sm hover:shadow-md transition-all duration-200 cursor-pointer flex flex-col justify-between space-y-4 group relative`}
              >
                {/* Top Row: Contact Name + Audio Play Button */}
                <div className="flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className={`text-base font-extrabold ${theme.textPrimary} truncate group-hover:text-indigo-600 transition-colors`}>
                      {contactName}
                    </h3>
                    <p className={`text-[11px] ${theme.textSecondary} font-mono mt-0.5 truncate`}>
                      {log.recipient_phone}
                    </p>
                  </div>

                  <button
                    onClick={(e) => toggleAudioPlayback(e, log)}
                    className={`w-9 h-9 rounded-full ${theme.playBtn} flex items-center justify-center transition-transform active:scale-95 flex-shrink-0`}
                    title={isPlayingThis ? "Pause audio speech" : "Play call audio summary"}
                  >
                    {isPlayingThis ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                </div>

                {/* Middle Row: Time & Duration */}
                <div className="flex items-center justify-between text-xs pt-1">
                  <div className={`flex items-center gap-1.5 ${theme.textSecondary} font-mono font-medium`}>
                    <Clock className="w-3.5 h-3.5 opacity-70" />
                    <span>{formatTime(log.created_at)}</span>
                  </div>

                  <div className={`flex items-center gap-1 ${theme.textSecondary} font-mono font-semibold`}>
                    <span>{formatDuration(log.duration_seconds)}</span>
                  </div>
                </div>

                {/* Date Row: Calendar Icon + Date */}
                <div className={`flex items-center gap-1.5 text-xs ${theme.textSecondary}`}>
                  <Calendar className="w-3.5 h-3.5 opacity-70" />
                  <span>{formatDate(log.created_at)}</span>
                </div>

                {/* Bottom Row: Outcome Badge */}
                <div className="pt-2 flex items-center justify-between border-t border-black/5 dark:border-white/5">
                  <span className={`text-xs font-bold px-3 py-1 rounded-full ${outcome.bg} shadow-xs`}>
                    {outcome.label}
                  </span>

                  <span className={`text-[11px] ${theme.textSecondary} font-medium underline opacity-0 group-hover:opacity-100 transition-opacity`}>
                    View Details →
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Detailed Table View */
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500 font-bold uppercase tracking-wider text-[10px]">
                <tr>
                  <th className="py-3.5 px-6">Contact</th>
                  <th className="py-3.5 px-4">Date & Time</th>
                  <th className="py-3.5 px-4">Status</th>
                  <th className="py-3.5 px-4">Duration</th>
                  <th className="py-3.5 px-6 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {paginatedLogs.map((log) => {
                  const outcome = getOutcomeBadge(log);
                  const isPlayingThis = playingLogId === log.id;

                  return (
                    <tr
                      key={`${log.is_schedule_only ? "sched" : "log"}-${log.id}`}
                      onClick={() => {
                        if (log.is_schedule_only) {
                          router.push("/schedules");
                        } else {
                          setSelectedCallId(log.id);
                        }
                      }}
                      className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
                    >
                      <td className="py-4 px-6">
                        <p className="font-bold text-slate-900 dark:text-white">
                          {log.contact?.name || "Direct Dial"}
                        </p>
                        <p className="text-[11px] text-slate-500 font-mono">
                          {log.recipient_phone}
                        </p>
                      </td>
                      <td className="py-4 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDate(log.created_at)} {formatTime(log.created_at)}
                      </td>
                      <td className="py-4 px-4 whitespace-nowrap">
                        <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${outcome.bg}`}>
                          {outcome.label}
                        </span>
                      </td>
                      <td className="py-4 px-4 font-mono text-slate-600 dark:text-slate-300 whitespace-nowrap">
                        {formatDuration(log.duration_seconds)}
                      </td>
                      <td className="py-4 px-6 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={(e) => toggleAudioPlayback(e, log)}
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
                            title={isPlayingThis ? "Pause Audio" : "Play Audio"}
                          >
                            {isPlayingThis ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => {
                              if (log.is_schedule_only) {
                                router.push("/schedules");
                              } else {
                                setSelectedCallId(log.id);
                              }
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-50 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300 hover:bg-indigo-100 border border-indigo-200 dark:border-indigo-800"
                          >
                            Details
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pagination Footer */}
      {filteredLogs.length > 0 && (
        <div className="bg-white/80 dark:bg-slate-900/80 backdrop-blur-md p-4 rounded-2xl border border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 shadow-sm">
          <div>
            Showing{" "}
            <span className="font-bold text-slate-900 dark:text-white">
              {(currentPage - 1) * pageSize + 1}
            </span>{" "}
            to{" "}
            <span className="font-bold text-slate-900 dark:text-white">
              {Math.min(currentPage * pageSize, filteredLogs.length)}
            </span>{" "}
            of{" "}
            <span className="font-bold text-slate-900 dark:text-white">
              {filteredLogs.length}
            </span>{" "}
            records
          </div>

          <div className="flex items-center gap-1.5">
            <button
              disabled={currentPage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
              <button
                key={pageNum}
                onClick={() => setCurrentPage(pageNum)}
                className={`w-7 h-7 rounded-xl text-xs font-bold transition-colors ${
                  currentPage === pageNum
                    ? "bg-indigo-600 text-white shadow-sm"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                }`}
              >
                {pageNum}
              </button>
            ))}

            <button
              disabled={currentPage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="p-1.5 rounded-xl border border-slate-200 dark:border-slate-800 disabled:opacity-30 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Comprehensive Call Details Modal */}
      <CallDetailModal
        callLogId={selectedCallId}
        onClose={() => setSelectedCallId(null)}
        onRetrySuccess={() => loadHistory()}
      />
    </div>
  );
}
