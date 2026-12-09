"use client";

import React from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Bell, CheckCheck, X, PhoneIncoming, Sparkles } from "lucide-react";
import type { NotificationItem } from "@/types/assistant";

interface NotificationPanelProps {
  isOpen: boolean;
  onClose: () => void;
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
}

export default function NotificationPanel({
  isOpen,
  onClose,
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
}: NotificationPanelProps) {
  const reduceMotion = useReducedMotion();
  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
          />

          <motion.aside
            initial={reduceMotion ? false : { x: "100%" }}
            animate={{ x: 0 }}
            exit={reduceMotion ? undefined : { x: "100%" }}
            transition={{ type: "spring", stiffness: 320, damping: 32 }}
            className="relative z-10 w-full max-w-sm h-full bg-[#FFFFFF] dark:bg-[#111411] border-l border-[#DCE4D5] dark:border-[#262C26] shadow-2xl flex flex-col"
            aria-label="Notifications Drawer"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-[#DCE4D5] dark:border-[#262C26]">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center">
                  <Bell className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-[#172017] dark:text-[#F5F7F2]">
                    Notifications
                  </h2>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                    {unreadCount} unread updates
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={onMarkAllRead}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-[#172017] dark:text-[#B7F34A] bg-[#EEF2EA] dark:bg-[#191D19] hover:border-[#B7F34A] border border-transparent transition-colors"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                    <span>Mark all read</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close notifications"
                  className="p-1.5 rounded-lg text-[#566156] dark:text-[#A0A69D] hover:bg-[#EEF2EA] dark:hover:bg-[#191D19]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {notifications.length === 0 ? (
                <div className="py-16 text-center space-y-2">
                  <Bell className="w-8 h-8 text-[#A0A69D] mx-auto opacity-60" />
                  <p className="text-xs font-semibold text-[#172017] dark:text-[#F5F7F2]">
                    You are all caught up
                  </p>
                  <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                    AI calls, voicemails, and alerts appear here in real time.
                  </p>
                </div>
              ) : (
                notifications.map((n) => (
                  <motion.div
                    key={n.id}
                    layout
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, x: 24 }}
                    className={`p-3.5 rounded-2xl border transition-colors ${
                      n.is_read
                        ? "bg-[#F6F8F4]/70 dark:bg-[#191D19]/60 border-[#DCE4D5] dark:border-[#262C26]"
                        : "bg-[#FFFFFF] dark:bg-[#191D19] border-[#B7F34A]/60"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0 mt-0.5">
                          {n.type?.includes("INBOUND") || n.type?.includes("VOICEMAIL") ? (
                            <PhoneIncoming className="w-3.5 h-3.5" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-[#172017] dark:text-[#F5F7F2]">
                            {n.title}
                          </p>
                          <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] mt-0.5 leading-relaxed">
                            {n.message}
                          </p>
                          <p className="text-[10px] text-[#A0A69D] mt-1">
                            {new Date(n.created_at).toLocaleString("en-IN", {
                              timeZone: "Asia/Kolkata",
                              dateStyle: "short",
                              timeStyle: "short",
                            })}
                          </p>
                        </div>
                      </div>
                      {!n.is_read && (
                        <button
                          type="button"
                          onClick={() => onMarkRead(n.id)}
                          className="text-[10px] font-bold text-[#2E4606] dark:text-[#B7F34A] hover:underline shrink-0"
                        >
                          Dismiss
                        </button>
                      )}
                    </div>
                  </motion.div>
                ))
              )}
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}
