"use client";

import React, { useState, useEffect, useRef } from "react";
import { CheckCircle2, PhoneCall, X, AlertTriangle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api, getStoredToken } from "@/lib/api";

interface ToastNotification {
  id: number;
  contactName: string;
  phone: string;
  durationText: string;
  timeAgo: string;
  status: "COMPLETED" | "FAILED";
}

export default function NotificationToast() {
  const { user } = useAuth();
  const [notification, setNotification] = useState<ToastNotification | null>(null);
  const seenIdsRef = useRef<Set<number>>(new Set());
  const initialLoadRef = useRef<boolean>(true);

  useEffect(() => {
    seenIdsRef.current.clear();
    initialLoadRef.current = true;

    if (!user || !getStoredToken()) {
      setNotification(null);
      return;
    }

    let intervalId: any;

    const pollRecentCalls = async () => {
      if (!getStoredToken()) return;
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const history = await api.listCallHistory({ limit: 3 });
        if (!history || history.length === 0) return;

        if (initialLoadRef.current) {
          // On first load, record existing IDs so we only alert for NEW events
          history.forEach((h: any) => seenIdsRef.current.add(h.id));
          initialLoadRef.current = false;
          return;
        }

        // Find any new log that was not seen before
        for (const log of history) {
          if (!seenIdsRef.current.has(log.id)) {
            seenIdsRef.current.add(log.id);
            const mins = Math.floor((log.duration_seconds || 0) / 60);
            const secs = Math.round((log.duration_seconds || 0) % 60);
            const durationStr = mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;

            setNotification({
              id: log.id,
              contactName: log.contact?.name || log.recipient_phone,
              phone: log.recipient_phone,
              durationText: durationStr,
              timeAgo: "Just now",
              status: log.status === "FAILED" ? "FAILED" : "COMPLETED"
            });
            break;
          }
        }
      } catch (err) {
        // Silently swallow polling errors
      }
    };

    pollRecentCalls();
    intervalId = setInterval(pollRecentCalls, 15000);

    return () => clearInterval(intervalId);
  }, [user]);

  // Auto-dismiss notification after 8 seconds
  useEffect(() => {
    if (notification) {
      const timer = setTimeout(() => {
        setNotification(null);
      }, 8000);
      return () => clearTimeout(timer);
    }
  }, [notification]);

  if (!notification) return null;

  return (
    <div className="fixed bottom-6 right-6 z-50 animate-in fade-in slide-in-from-bottom-5 duration-300 max-w-sm w-full">
      <div className="glass-card p-4 rounded-2xl shadow-xl border border-emerald-500/30 dark:border-emerald-500/20 bg-white/95 dark:bg-slate-900/95 flex items-start gap-3.5 backdrop-blur-md">
        <div
          className={`w-9 h-9 rounded-full flex items-center justify-center flex-shrink-0 shadow-sm ${
            notification.status === "COMPLETED"
              ? "bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400"
              : "bg-rose-100 text-rose-600 dark:bg-rose-950 dark:text-rose-400"
          }`}
        >
          {notification.status === "COMPLETED" ? (
            <PhoneCall className="w-4 h-4" />
          ) : (
            <AlertTriangle className="w-4 h-4" />
          )}
        </div>

        <div className="flex-1 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <span>CallMate AI</span>
              <span className="text-[10px] text-slate-400 font-normal">• {notification.timeAgo}</span>
            </p>
            <button
              onClick={() => setNotification(null)}
              className="text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
            {notification.status === "COMPLETED"
              ? `Your call to ${notification.contactName} has been completed.`
              : `Call attempt to ${notification.contactName} failed.`}
          </p>

          {notification.status === "COMPLETED" && (
            <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 mt-1">
              Duration: {notification.durationText}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
