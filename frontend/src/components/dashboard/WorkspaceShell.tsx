"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname } from "next/navigation";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { selectIncomingCallAlert } from "@/lib/incoming-alert";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import CallDetailModal from "@/components/CallDetailModal";
import type { AIAssistantState } from "@/components/dashboard/AIStatusIndicator";
import type { NotificationItem } from "@/types/assistant";

function getWorkspaceTitle(pathname: string): string {
  if (pathname.startsWith("/assistant")) return "AI Assistant";
  if (pathname.startsWith("/incoming-calls")) return "Incoming Calls";
  if (pathname.startsWith("/voicemail")) return "Voicemail";
  if (pathname.startsWith("/outgoing-calls")) return "Outgoing Calls";
  if (pathname.startsWith("/upcoming-calls")) return "Upcoming & Missed Calls";
  if (pathname.startsWith("/call-manager")) return "AI Call Manager";
  if (pathname.startsWith("/calls")) return "Call Dialer";
  if (pathname.startsWith("/contacts")) return "Contacts";
  if (pathname.startsWith("/history")) return "Call History";
  if (pathname.startsWith("/schedules")) return "Schedule Call";
  if (pathname.startsWith("/automations")) return "Smart Automations";
  if (pathname.startsWith("/conversations")) return "Conversations";
  if (pathname.startsWith("/voices")) return "Voice Studio";
  if (pathname.startsWith("/voice-settings")) return "Voice Settings";
  if (pathname.startsWith("/notifications")) return "Notifications";
  if (pathname.startsWith("/usage")) return "Usage Metrics";
  if (pathname.startsWith("/billing")) return "Plan & Billing";
  if (pathname.startsWith("/profile")) return "Profile & Account";
  if (pathname.startsWith("/settings")) return "Settings";
  return "CallMate AI";
}

let _shellCache: {
  userId: number;
  ts: number;
  notifications: NotificationItem[];
  unreadCount: number;
  aiState: AIAssistantState;
} | null = null;

export default function WorkspaceShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || "/dashboard";
  const { user, logout } = useAuth();

  const cachedShell = user && _shellCache && _shellCache.userId === user.id ? _shellCache : null;
  const [aiState, setAiState] = useState<AIAssistantState>(cachedShell?.aiState || "ready");
  const [notifications, setNotifications] = useState<NotificationItem[]>(cachedShell?.notifications || []);
  const [unreadCount, setUnreadCount] = useState(cachedShell?.unreadCount || 0);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const [recentCalls, setRecentCalls] = useState<any[]>([]);
  const [dismissedIncomingIds, setDismissedIncomingIds] = useState<number[]>([]);

  const loadShellData = useCallback(async () => {
    if (!user) return;
    try {
      const [notifRes, aiCapRes] = await Promise.all([
        api.listNotifications({ limit: 15 }).catch(() => ({ items: [], unread_count: 0 })),
        api.getAiCapabilities().catch(() => null),
      ]);
      setNotifications(notifRes?.items || []);
      setUnreadCount(notifRes?.unread_count || 0);
      const providers = aiCapRes?.providers || [];
      const healthy = providers.some((p: any) => p.configured && p.healthy);
      const nextState: AIAssistantState = healthy ? "ready" : "offline";
      setAiState(nextState);
      _shellCache = {
        userId: user.id,
        ts: Date.now(),
        notifications: notifRes?.items || [],
        unreadCount: notifRes?.unread_count || 0,
        aiState: nextState,
      };
    } catch {
      // Keep non-blocking workspace shell resilient
    }
  }, [user]);

  useEffect(() => {
    loadShellData();
    const interval = setInterval(() => {
      loadShellData();
    }, 60_000);
    return () => clearInterval(interval);
  }, [loadShellData]);

  useEffect(() => {
    if (!user) return;
    const pollIncoming = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const latest = await api.listCallHistory({ limit: 5 });
        if (Array.isArray(latest)) {
          setRecentCalls((prev) => {
            if (
              prev.length === latest.length &&
              prev[0]?.id === latest[0]?.id &&
              prev[0]?.status === latest[0]?.status &&
              prev[0]?.call_outcome === latest[0]?.call_outcome &&
              prev[0]?.transcript === latest[0]?.transcript
            ) {
              return prev;
            }
            return latest;
          });
        }
      } catch {
        // Non-blocking polling fallback
      }
    };
    pollIncoming();
    const timer = setInterval(pollIncoming, 4000);
    return () => clearInterval(timer);
  }, [user]);

  const incomingCallAlert = useMemo(
    () => selectIncomingCallAlert(recentCalls, dismissedIncomingIds),
    [recentCalls, dismissedIncomingIds]
  );

  const handleMarkRead = async (id: string) => {
    await api.markNotificationRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    setUnreadCount((c) => Math.max(0, c - 1));
  };

  const handleMarkAllRead = async () => {
    await api.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadCount(0);
  };

  return (
    <DashboardLayout
      pageTitle={getWorkspaceTitle(pathname)}
      aiState={aiState}
      notifications={notifications}
      unreadCount={unreadCount}
      onMarkNotificationRead={handleMarkRead}
      onMarkAllNotificationsRead={handleMarkAllRead}
      onSelectCallDetail={(id) => setSelectedCallId(id)}
      incomingCallAlert={incomingCallAlert}
      onDismissIncomingAlert={(id) =>
        setDismissedIncomingIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      }
      user={user}
      onLogout={logout}
    >
      {children}
      <CallDetailModal callLogId={selectedCallId} onClose={() => setSelectedCallId(null)} />
    </DashboardLayout>
  );
}
