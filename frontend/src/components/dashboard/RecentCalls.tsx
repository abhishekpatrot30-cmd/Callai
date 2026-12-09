"use client";

import React from "react";
import Link from "next/link";
import { motion, useReducedMotion } from "framer-motion";
import {
  PhoneIncoming,
  PhoneOutgoing,
  Clock,
  Eye,
  Voicemail,
  Bot,
  PhoneMissed,
  ArrowRight,
} from "lucide-react";

interface RecentCallsProps {
  calls: any[];
  timezone?: string;
  isLoading?: boolean;
  onViewDetails: (callId: number) => void;
}

export default function RecentCalls({
  calls,
  timezone = "Asia/Kolkata",
  isLoading = false,
  onViewDetails,
}: RecentCallsProps) {
  const reduceMotion = useReducedMotion();
  const formatDuration = (sec?: number) => {
    const s = Math.max(0, Math.round(sec || 0));
    if (s < 60) return `${s}s`;
    return `${Math.floor(s / 60)}m ${s % 60}s`;
  };

  const getStatusBadge = (call: any) => {
    const outcome = String(call.call_outcome || call.status || "").toUpperCase();
    if (outcome === "VOICEMAIL" || call.voicemail_saved) {
      return {
        label: "Voicemail Saved",
        cls: "bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30",
        icon: Voicemail,
      };
    }
    if (outcome === "AI_AUTO_ANSWERED" || outcome === "COMPLETED") {
      return {
        label: outcome === "AI_AUTO_ANSWERED" ? "AI Answered" : "Completed",
        cls: "bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] border-[#9BD62F]/50",
        icon: Bot,
      };
    }
    if (outcome === "MISSED" || outcome === "FAILED") {
      return {
        label: outcome === "MISSED" ? "Missed" : "Failed",
        cls: "bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30",
        icon: PhoneMissed,
      };
    }
    return {
      label: outcome || "Handled",
      cls: "bg-[#EEF2EA] text-[#566156] dark:bg-[#111411] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26]",
      icon: Bot,
    };
  };

  return (
    <motion.section
      initial={reduceMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3, delay: reduceMotion ? 0 : 0.16 }}
      className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
            Recent Calls
          </h3>
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            Real inbound & outbound activity with AI summaries
          </p>
        </div>
        <Link
          href="/history"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
        >
          <span>All History</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {isLoading ? (
        <div className="space-y-2.5">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-16 rounded-2xl bg-[#EEF2EA] dark:bg-[#111411] animate-pulse" />
          ))}
        </div>
      ) : calls.length === 0 ? (
        <div className="py-10 text-center space-y-2 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-dashed border-[#DCE4D5] dark:border-[#262C26]">
          <PhoneIncoming className="w-7 h-7 text-[#A0A69D] mx-auto opacity-70" />
          <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
            No calls handled yet
          </p>
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            Incoming AI calls, voicemails, and scheduled calls will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {calls.map((call, idx) => {
            const badge = getStatusBadge(call);
            const BadgeIcon = badge.icon;
            const isInbound =
              String(call.direction || "").toUpperCase() === "INBOUND" ||
              call.telephony_provider === "twilio_inbound";
            const callerName = call.contact?.name || call.recipient_phone || "Unknown Caller";
            const callerPhone = call.contact?.phone || call.recipient_phone || "";

            return (
              <motion.div
                key={call.id}
                initial={reduceMotion ? false : { opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ duration: 0.2, delay: reduceMotion ? 0 : idx * 0.04 }}
                whileHover={reduceMotion ? undefined : { x: 3 }}
                className="p-3.5 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-center shrink-0 mt-0.5">
                    {isInbound ? (
                      <PhoneIncoming className="w-4 h-4 text-[#65a30d] dark:text-[#B7F34A]" />
                    ) : (
                      <PhoneOutgoing className="w-4 h-4 text-sky-500" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs sm:text-sm font-bold text-[#172017] dark:text-[#F5F7F2] truncate">
                        {callerName}
                      </span>
                      {callerPhone && callerPhone !== callerName && (
                        <span className="text-[11px] font-mono text-[#566156] dark:text-[#A0A69D]">
                          {callerPhone}
                        </span>
                      )}
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${badge.cls}`}
                      >
                        <BadgeIcon className="w-3 h-3" />
                        <span>{badge.label}</span>
                      </span>
                    </div>

                    <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] line-clamp-1">
                      {call.summary || call.call_purpose || "Call record saved"}
                    </p>

                    <div className="flex flex-wrap items-center gap-3 text-[10px] text-[#A0A69D]">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {new Date(call.created_at).toLocaleString("en-IN", {
                          timeZone: timezone || "Asia/Kolkata",
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </span>
                      <span>Duration: {formatDuration(call.duration_seconds)}</span>
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onViewDetails(call.id)}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold border border-[#DCE4D5] dark:border-[#262C26] bg-white dark:bg-[#191D19] text-[#172017] dark:text-[#F5F7F2] hover:border-[#B7F34A] transition-colors shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>View Details</span>
                </button>
              </motion.div>
            );
          })}
        </div>
      )}
    </motion.section>
  );
}
