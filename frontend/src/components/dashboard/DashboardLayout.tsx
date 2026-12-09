"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import { LayoutGrid, Bot, PhoneCall, PhoneIncoming, History, Users, X, Eye } from "lucide-react";
import Sidebar from "./Sidebar";
import TopNavigation from "./TopNavigation";
import NotificationPanel from "./NotificationPanel";
import type { AIAssistantState } from "./AIStatusIndicator";
import type { NotificationItem } from "@/types/assistant";

interface DashboardLayoutProps {
  pageTitle: string;
  aiState: AIAssistantState;
  aiStatusDetail?: string;
  notifications: NotificationItem[];
  unreadCount: number;
  onMarkNotificationRead: (id: string) => Promise<void>;
  onMarkAllNotificationsRead: () => Promise<void>;
  onSelectCallDetail: (callId: number) => void;
  incomingCallAlert?: {
    id: number;
    callerName: string;
    callerPhone: string;
    status: string;
    summary?: string;
  } | null;
  onDismissIncomingAlert?: (callId: number) => void;
  user: {
    full_name?: string;
    email?: string;
  } | null;
  onLogout: () => void;
  children: React.ReactNode;
}

function resolveActiveSidebarId(pathname: string, manualSection: string | null): string {
  if (pathname === "/dashboard" && manualSection) return manualSection;
  if (pathname === "/dashboard") return "overview";
  if (pathname.startsWith("/call-manager")) {
    if (
      manualSection &&
      [
        "ai-call-manager",
        "call-rules",
        "everyday-calls",
        "business-assistant",
        "ai-training",
      ].includes(manualSection)
    ) {
      return manualSection;
    }
    return "ai-call-manager";
  }
  if (pathname.startsWith("/assistant") || pathname.startsWith("/conversations")) return "assistant";
  if (pathname.startsWith("/incoming-calls")) return "incoming-calls";
  if (pathname.startsWith("/voicemail")) return "voicemail";
  if (pathname.startsWith("/schedules")) return "schedules";
  if (pathname.startsWith("/automations")) return "automations";
  if (pathname.startsWith("/calls") || pathname.startsWith("/outgoing-calls") || pathname.startsWith("/upcoming-calls")) {
    return "calls-dialer";
  }
  if (pathname.startsWith("/contacts")) return "contacts";
  if (pathname.startsWith("/history")) return "history";
  if (pathname.startsWith("/voices")) return "voices";
  if (pathname.startsWith("/voice-settings")) return "settings";
  if (pathname.startsWith("/notifications")) return "notifications";
  if (pathname.startsWith("/billing") || pathname.startsWith("/usage")) return "billing";
  if (pathname.startsWith("/settings") || pathname.startsWith("/profile")) return "settings";
  return "overview";
}

export default function DashboardLayout({
  pageTitle,
  aiState,
  aiStatusDetail,
  notifications,
  unreadCount,
  onMarkNotificationRead,
  onMarkAllNotificationsRead,
  onSelectCallDetail,
  incomingCallAlert,
  onDismissIncomingAlert,
  user,
  onLogout,
  children,
}: DashboardLayoutProps) {
  const pathname = usePathname() || "/dashboard";
  const reduceMotion = useReducedMotion();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [manualSection, setManualSection] = useState<string | null>(null);

  const activeId = useMemo(
    () => resolveActiveSidebarId(pathname, manualSection),
    [pathname, manualSection]
  );

  const mobileTabs = [
    { label: "Overview", href: "/dashboard", icon: LayoutGrid, active: pathname === "/dashboard" },
    { label: "Assistant", href: "/assistant", icon: Bot, active: pathname.startsWith("/assistant") },
    {
      label: "AI Calls",
      href: "/call-manager",
      icon: PhoneCall,
      active:
        pathname.startsWith("/call-manager") ||
        pathname.startsWith("/calls") ||
        pathname.startsWith("/incoming-calls") ||
        pathname.startsWith("/outgoing-calls"),
    },
    { label: "Contacts", href: "/contacts", icon: Users, active: pathname.startsWith("/contacts") },
    { label: "History", href: "/history", icon: History, active: pathname.startsWith("/history") },
  ];

  return (
    <div className="callmate-workspace min-h-screen flex bg-[#F6F8F4] dark:bg-[#090B0A] text-[#172017] dark:text-[#F5F7F2] transition-colors duration-200">
      <Sidebar
        activeId={activeId}
        onSelectSection={(sec) => setManualSection(sec)}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        unreadCount={unreadCount}
        user={user}
        onLogout={onLogout}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <TopNavigation
          pageTitle={pageTitle}
          aiState={aiState}
          aiStatusDetail={aiStatusDetail}
          unreadCount={unreadCount}
          onOpenNotifications={() => setNotifOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          onSelectCallDetail={onSelectCallDetail}
          user={user}
          onLogout={onLogout}
        />

        <main className="flex-1 w-full max-w-[1400px] mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 md:pb-8">
          <AnimatePresence>
            {incomingCallAlert && (
              <motion.div
                key={`inc-${incomingCallAlert.id}`}
                initial={{ opacity: 0, y: -12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -10, scale: 0.98 }}
                className="mb-5 p-4 rounded-2xl bg-[#172017] dark:bg-[#191D19] text-white border-2 border-[#B7F34A] shadow-lg flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative flex items-center justify-center">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-xl bg-[#B7F34A] opacity-60" />
                    <div className="relative w-10 h-10 rounded-xl bg-[#B7F34A] text-[#090B0A] flex items-center justify-center">
                      <PhoneIncoming className="w-5 h-5" />
                    </div>
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold uppercase tracking-wider text-[#B7F34A]">
                      Incoming Call Detected ({incomingCallAlert.status})
                    </p>
                    <p className="text-sm font-bold truncate">
                      {incomingCallAlert.callerName} ({incomingCallAlert.callerPhone})
                    </p>
                    {incomingCallAlert.summary && (
                      <p className="text-[11px] text-slate-300 truncate">{incomingCallAlert.summary}</p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectCallDetail(incomingCallAlert.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Open Call</span>
                  </button>
                  {onDismissIncomingAlert && (
                    <button
                      type="button"
                      onClick={() => onDismissIncomingAlert(incomingCallAlert.id)}
                      aria-label="Dismiss incoming call banner"
                      className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <motion.div
            key={pathname}
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="space-y-6"
          >
            {children}
          </motion.div>
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Quick Navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-30 h-16 bg-white/95 dark:bg-[#111411]/95 backdrop-blur-md border-t border-[#DCE4D5] dark:border-[#1E241E] grid grid-cols-5 items-center px-2"
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          return (
            <Link
              key={item.label}
              href={item.href}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-semibold ${
                item.active
                  ? "text-[#2E4606] dark:text-[#B7F34A]"
                  : "text-[#566156] dark:text-[#A0A69D]"
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>

      <NotificationPanel
        isOpen={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        unreadCount={unreadCount}
        onMarkRead={onMarkNotificationRead}
        onMarkAllRead={onMarkAllNotificationsRead}
      />
    </div>
  );
}
