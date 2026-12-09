"use client";

import React from "react";
import Link from "next/link";
import { Bell, CheckCheck, AlertTriangle, Check, ArrowUpRight } from "lucide-react";
import type { NotificationItem } from "@/types/assistant";

interface CallNotificationPanelProps {
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
}

export default function CallNotificationPanel({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
}: CallNotificationPanelProps) {
  return (
    <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
            <Bell className="w-4 h-4" />
          </div>
          <div>
            <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
              Call Alerts & Notifications
            </h3>
            <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
              {unreadCount > 0 ? `${unreadCount} unread alert${unreadCount > 1 ? "s" : ""}` : "All caught up"}
            </p>
          </div>
        </div>

        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-[11px] font-bold bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60 cursor-pointer"
          >
            <CheckCheck className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      {notifications.length === 0 ? (
        <div className="py-8 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
          No recent notifications. Urgent calls, collected messages, and route alerts will show here.
        </div>
      ) : (
        <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
          {notifications.slice(0, 6).map((item) => {
            const isUrgent =
              item.type.toLowerCase().includes("urgent") ||
              item.title.toLowerCase().includes("urgent");
            return (
              <div
                key={item.id}
                className={`p-3 rounded-2xl border transition-colors ${
                  item.is_read
                    ? "bg-[#F6F8F4]/60 dark:bg-[#111411]/60 border-[#DCE4D5] dark:border-[#262C26]"
                    : "bg-[#F6F8F4] dark:bg-[#111411] border-[#B7F34A]/60"
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      {isUrgent && <AlertTriangle className="w-3.5 h-3.5 text-rose-500 shrink-0" />}
                      <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
                        {item.title}
                      </p>
                    </div>
                    <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] line-clamp-2">
                      {item.message}
                    </p>
                  </div>

                  {!item.is_read && (
                    <button
                      type="button"
                      onClick={() => onMarkRead(item.id)}
                      title="Mark read"
                      className="p-1.5 rounded-lg bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#65a30d] dark:text-[#B7F34A] hover:border-[#B7F34A] cursor-pointer shrink-0"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="pt-2 border-t border-[#DCE4D5] dark:border-[#262C26]">
        <Link
          href="/notifications"
          className="inline-flex items-center gap-1 text-xs font-extrabold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
        >
          <span>View All Notifications</span>
          <ArrowUpRight className="w-3.5 h-3.5" />
        </Link>
      </div>
    </div>
  );
}
