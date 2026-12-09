"use client";

import React, { useState } from "react";
import Link from "next/link";
import {
  PhoneIncoming,
  PhoneOutgoing,
  MessageSquareText,
  ArrowUpRight,
  Bot,
  AlertCircle,
  Clock,
} from "lucide-react";

interface RecentCallListProps {
  calls: any[];
  voicemails: any[];
  usingDemoData?: boolean;
}

export default function RecentCallList({
  calls,
  voicemails,
  usingDemoData = false,
}: RecentCallListProps) {
  const [tab, setTab] = useState<"calls" | "messages">("calls");

  const displayCalls = calls.slice(0, 6);
  const displayMessages = voicemails.slice(0, 6);

  return (
    <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
            Recent Calls & Latest Messages
          </h3>
          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
            Live activity from your CallMate AI line
          </p>
        </div>

        <div className="inline-flex p-1 rounded-xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
          <button
            type="button"
            onClick={() => setTab("calls")}
            className={`px-3 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
              tab === "calls"
                ? "bg-[#B7F34A] text-[#090B0A]"
                : "text-[#566156] dark:text-[#A0A69D]"
            }`}
          >
            Recent Calls ({displayCalls.length})
          </button>
          <button
            type="button"
            onClick={() => setTab("messages")}
            className={`px-3 py-1 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer ${
              tab === "messages"
                ? "bg-[#B7F34A] text-[#090B0A]"
                : "text-[#566156] dark:text-[#A0A69D]"
            }`}
          >
            Messages ({displayMessages.length})
          </button>
        </div>
      </div>

      {usingDemoData && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] font-semibold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>Backend unreachable — showing preview placeholder state, not live call logs.</span>
        </div>
      )}

      {tab === "calls" ? (
        displayCalls.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
            No calls recorded yet. Once calls arrive or are placed, they will appear here automatically.
          </div>
        ) : (
          <div className="space-y-2.5">
            {displayCalls.map((c) => {
              const isIncoming = String(c.direction || "").toLowerCase() === "inbound";
              const outcome = String(c.call_outcome || c.status || "Handled");
              return (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-8 h-8 rounded-xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] flex items-center justify-center shrink-0">
                      {isIncoming ? (
                        <PhoneIncoming className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                      ) : (
                        <PhoneOutgoing className="w-3.5 h-3.5 text-sky-500" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
                        {c.caller_name || c.contact_name || c.recipient || c.phone_number || "Unknown Caller"}
                      </p>
                      <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] truncate">
                        {c.phone_number || c.recipient || ""} • {outcome}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#566156] dark:text-[#A0A69D]">
                      <Clock className="w-3 h-3" />
                      {c.duration ? `${Math.round(c.duration)}s` : "0s"}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : displayMessages.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
          No caller messages or voicemails collected yet.
        </div>
      ) : (
        <div className="space-y-2.5">
          {displayMessages.map((vm, idx) => (
            <div
              key={vm.id || idx}
              className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                  <MessageSquareText className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
                  {vm.caller_name || vm.caller_phone || vm.phone_number || "Caller Note"}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-[#566156] dark:text-[#A0A69D]">
                  <Bot className="w-3 h-3" />
                  AI Summary
                </span>
              </div>
              <p className="text-xs text-[#566156] dark:text-[#A0A69D] line-clamp-2">
                {vm.summary || vm.transcript || vm.message || "Caller left a voice message."}
              </p>
            </div>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between pt-2 border-t border-[#DCE4D5] dark:border-[#262C26]">
        <Link
          href="/history"
          className="inline-flex items-center gap-1 text-xs font-extrabold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
        >
          <span>Full Call History</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
        <Link
          href="/voicemail"
          className="inline-flex items-center gap-1 text-xs font-bold text-[#566156] dark:text-[#A0A69D] hover:underline"
        >
          <span>All Voicemails</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
