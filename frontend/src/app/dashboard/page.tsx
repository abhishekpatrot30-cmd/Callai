"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import WelcomeSection from "@/components/dashboard/WelcomeSection";
import AssistantControlCard from "@/components/dashboard/AssistantControlCard";
import StatisticsCard from "@/components/dashboard/StatisticsCard";
import LiveCallCard from "@/components/dashboard/LiveCallCard";
import QuickRuleCard, { type RulePreset } from "@/components/dashboard/QuickRuleCard";
import RecentCalls from "@/components/dashboard/RecentCalls";
import PhoneConnectionCard from "@/components/dashboard/PhoneConnectionCard";
import QuickAddContactModal from "@/components/QuickAddContactModal";
import CallDetailModal from "@/components/CallDetailModal";
import type { AIAssistantState } from "@/components/dashboard/AIStatusIndicator";
import type {
  AssistantMemory,
  InboundRoute,
  NotificationItem,
  UserPreference,
} from "@/types/assistant";

export default function DashboardPage() {
  const { user, isLoading: authLoading, logout } = useAuth();
  const router = useRouter();

  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Real Backend State
  const [callHistory, setCallHistory] = useState<any[]>([]);
  const [voicemails, setVoicemails] = useState<any[]>([]);
  const [analyticsTrend, setAnalyticsTrend] = useState<any[]>([]);
  const [preferences, setPreferences] = useState<UserPreference | null>(null);
  const [inboundRoutes, setInboundRoutes] = useState<InboundRoute[]>([]);
  const [memories, setMemories] = useState<AssistantMemory[]>([]);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [aiOnline, setAiOnline] = useState(false);
  const [activeProviderLabel, setActiveProviderLabel] = useState<string | undefined>(undefined);
  const [telephonyProvider, setTelephonyProvider] = useState("mock");

  // Interactive UI States
  const [aiState, setAiState] = useState<AIAssistantState>("idle");
  const [isUpdatingAvailability, setIsUpdatingAvailability] = useState(false);
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);

  const [liveSession, setLiveSession] = useState<{
    active: boolean;
    muted: boolean;
    startedAt: number | null;
    lastTranscript: string;
  }>({
    active: false,
    muted: false,
    startedAt: null,
    lastTranscript: "",
  });

  const loadDashboardData = useCallback(
    async (showRefreshing = false) => {
      if (showRefreshing) setIsRefreshing(true);
      setLoadError(null);

      try {
        const [
          historyRes,
          vmRes,
          analyticsRes,
          prefRes,
          routesRes,
          memRes,
          notifRes,
          aiCapRes,
          healthRes,
        ] = await Promise.all([
          api.listCallHistory({ limit: 30 }).catch(() => []),
          api.listVoicemails().catch(() => []),
          api.getAnalyticsSummary().catch(() => null),
          api.getAssistantPreferences().catch(() => null),
          api.listInboundRoutes().catch(() => []),
          api.listAssistantMemories().catch(() => []),
          api.listNotifications({ limit: 15 }).catch(() => ({ items: [], unread_count: 0, total: 0 })),
          api.getAiCapabilities().catch(() => null),
          fetch("/api/v1/health").then((r) => (r.ok ? r.json() : null)).catch(() => null),
        ]);

        setCallHistory(Array.isArray(historyRes) ? historyRes : []);
        setVoicemails(Array.isArray(vmRes) ? vmRes : []);
        setAnalyticsTrend(analyticsRes?.activity_trend || []);
        setPreferences(prefRes);
        setInboundRoutes(Array.isArray(routesRes) ? routesRes : []);
        setMemories(Array.isArray(memRes) ? memRes : []);
        setNotifications(notifRes?.items || []);
        setUnreadNotifications(notifRes?.unread_count || 0);

        if (healthRes?.telephony_provider) {
          setTelephonyProvider(healthRes.telephony_provider);
        }

        const providers = aiCapRes?.providers || [];
        const healthyProviders = providers.filter((p: any) => p.configured && p.healthy);
        const online = healthyProviders.length > 0 || providers.length > 0;
        setAiOnline(online);
        if (healthyProviders[0]) {
          setActiveProviderLabel(healthyProviders[0].display_name || healthyProviders[0].provider);
        }
        setAiState((prev) =>
          prev === "listening" || prev === "speaking" || prev === "thinking" || prev === "processing"
            ? prev
            : online
            ? "ready"
            : "offline"
        );
      } catch (err: any) {
        if (err?.status === 401) {
          router.push("/login");
          return;
        }
        setLoadError("Unable to refresh dashboard data. Check your connection and retry.");
        setAiState("error");
      } finally {
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [router]
  );

  useEffect(() => {
    if (!authLoading && !user) {
      router.push("/login");
      return;
    }
    if (user && !user.onboarding_completed) {
      router.push("/onboarding");
      return;
    }
    if (user) {
      loadDashboardData();
    }
  }, [user, authLoading, router, loadDashboardData]);

  const primaryRoute = useMemo(() => {
    return inboundRoutes.find((r) => r.is_active) || inboundRoutes[0] || null;
  }, [inboundRoutes]);

  // Genuine statistics derived directly from database records (never fabricated)
  const callStats = useMemo(() => {
    const inboundCalls = callHistory.filter(
      (c) =>
        String(c.direction || "").toUpperCase() === "INBOUND" ||
        c.telephony_provider === "twilio_inbound"
    );
    const aiAnswered = callHistory.filter((c) => {
      const outcome = String(c.call_outcome || "").toUpperCase();
      return (
        outcome === "AI_AUTO_ANSWERED" ||
        (String(c.direction || "").toUpperCase() === "INBOUND" &&
          String(c.status || "").toUpperCase() === "COMPLETED")
      );
    }).length;
    const messagesCollected = voicemails.filter(
      (v) => v.voicemail_saved || String(v.call_outcome || "").toUpperCase() === "VOICEMAIL"
    ).length;
    const missedOrEscalated = callHistory.filter((c) => {
      const outcome = String(c.call_outcome || "").toUpperCase();
      const status = String(c.status || "").toUpperCase();
      return outcome === "MISSED" || outcome === "HANDOFF" || status === "FAILED";
    }).length;

    return {
      totalIncoming: inboundCalls.length,
      aiAnswered,
      messagesCollected,
      missedOrEscalated,
    };
  }, [callHistory, voicemails]);

  const activeBackendCall = useMemo(() => {
    return (
      callHistory.find((c) => String(c.status || "").toUpperCase() === "IN_PROGRESS") || null
    );
  }, [callHistory]);

  const handleChangeAvailability = async (
    mode: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY" | "PAUSED"
  ) => {
    if (!primaryRoute) return;
    setIsUpdatingAvailability(true);
    setLoadError(null);
    try {
      const updated =
        mode === "PAUSED"
          ? await api.updateInboundRoute(primaryRoute.id, { is_active: false })
          : await api.updateInboundRoute(primaryRoute.id, {
              is_active: true,
              answer_mode: mode,
            });
      setInboundRoutes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } catch (err: any) {
      setLoadError(err?.message || "Could not update call availability mode.");
    } finally {
      setIsUpdatingAvailability(false);
    }
  };

  const handleToggleRule = async (
    preset: RulePreset,
    currentlyActive: boolean,
    existing?: AssistantMemory
  ) => {
    if (existing) {
      const updated = await api.updateAssistantMemory(existing.id, {
        is_active: !currentlyActive,
      });
      setMemories((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } else {
      const created = await api.createAssistantMemory({
        category: preset.category,
        memory_key: preset.memoryKey,
        content: preset.defaultInstruction,
        approved_by_user: true,
      });
      setMemories((prev) => [created, ...prev]);
    }
  };

  const handleSaveRuleInstruction = async (
    preset: RulePreset,
    instructionText: string,
    existing?: AssistantMemory
  ) => {
    if (existing) {
      const updated = await api.updateAssistantMemory(existing.id, {
        content: instructionText,
        is_active: true,
      });
      setMemories((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
    } else {
      const created = await api.createAssistantMemory({
        category: preset.category,
        memory_key: preset.memoryKey,
        content: instructionText,
        approved_by_user: true,
      });
      setMemories((prev) => [created, ...prev]);
    }
  };

  const handleSaveRoute = async (payload: {
    routeId?: string;
    phoneNumber: string;
    handoffPhoneNumber: string;
    answerMode: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
    ringTimeoutSeconds: number;
    voicemailEnabled: boolean;
  }) => {
    if (payload.routeId) {
      const updated = await api.updateInboundRoute(payload.routeId, {
        handoff_phone_number: payload.handoffPhoneNumber || null,
        answer_mode: payload.answerMode,
        ring_timeout_seconds: payload.ringTimeoutSeconds,
        voicemail_enabled: payload.voicemailEnabled,
        is_active: true,
      });
      setInboundRoutes((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
    } else {
      const created = await api.createInboundRoute({
        phone_number: payload.phoneNumber,
        language: (user?.preferred_language as "en" | "hi" | "kn") || "en",
        handoff_phone_number: payload.handoffPhoneNumber || undefined,
        answer_mode: payload.answerMode,
        ring_timeout_seconds: payload.ringTimeoutSeconds,
        voicemail_enabled: payload.voicemailEnabled,
        ai_disclosure_enabled: true,
      });
      setInboundRoutes((prev) => [created, ...prev]);
    }
  };

  const handleEndLiveSession = async () => {
    const durationSec = liveSession.startedAt
      ? Math.max(1, Math.round((Date.now() - liveSession.startedAt) / 1000))
      : 5;

    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    if (liveSession.lastTranscript.trim()) {
      try {
        await api.completeLiveCall({
          recipient_phone: user?.phone || "+918000000000",
          language: (user?.preferred_language as "en" | "hi" | "kn") || "en",
          status: "COMPLETED",
          duration_seconds: durationSec,
          transcript: liveSession.lastTranscript,
        });
        await loadDashboardData(false);
      } catch {
        // Non-fatal if user ended an empty session
      }
    }

    setLiveSession({ active: false, muted: false, startedAt: null, lastTranscript: "" });
    setAiState(aiOnline ? "ready" : "offline");
  };

  const handleMarkNotificationRead = async (id: string) => {
    await api.markNotificationRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
    setUnreadNotifications((c) => Math.max(0, c - 1));
  };

  const handleMarkAllNotificationsRead = async () => {
    await api.markAllNotificationsRead();
    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    setUnreadNotifications(0);
  };

  if (authLoading || (isLoading && !user)) {
    return (
      <div className="min-h-screen bg-[#F6F8F4] dark:bg-[#090B0A] flex items-center justify-center p-6">
        <div className="space-y-4 w-full max-w-4xl">
          <div className="h-24 rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] animate-pulse" />
          <div className="h-48 rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] animate-pulse" />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="h-28 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] animate-pulse"
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <DashboardLayout
      pageTitle="Overview"
      aiState={aiState}
      notifications={notifications}
      unreadCount={unreadNotifications}
      onMarkNotificationRead={handleMarkNotificationRead}
      onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
      onSelectCallDetail={(id) => setSelectedCallId(id)}
      user={user}
      onLogout={logout}
    >
      {loadError && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-600 dark:text-rose-300 text-xs flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadDashboardData(true)}
            className="px-3 py-1.5 rounded-lg bg-rose-500 text-white font-bold"
          >
            Retry
          </button>
        </div>
      )}

      {/* A. Welcome Section */}
      <WelcomeSection
        userName={user?.full_name}
        primaryRoute={primaryRoute}
        aiOnline={aiOnline}
        isUpdatingAvailability={isUpdatingAvailability}
        onChangeAvailability={handleChangeAvailability}
        onRefresh={() => loadDashboardData(true)}
        isRefreshing={isRefreshing}
        onQuickAddContact={() => setIsAddContactOpen(true)}
      />

      {/* B. Featured AI Assistant Card */}
      <AssistantControlCard
        assistantName={preferences?.assistant_name || "CallMate"}
        aiOnline={aiOnline}
        activeProviderLabel={activeProviderLabel}
        aiState={aiState}
        onStateChange={setAiState}
        defaultLanguage={preferences?.preferred_language || user?.preferred_language || "en"}
        timezone={preferences?.timezone || user?.timezone || "Asia/Kolkata"}
        liveSessionActive={liveSession.active}
        liveSessionMuted={liveSession.muted}
        onVoiceSessionStateChange={setLiveSession}
        onToggleEndLiveCall={() => {
          if (liveSession.active) {
            handleEndLiveSession();
          } else {
            setLiveSession({
              active: true,
              muted: false,
              startedAt: Date.now(),
              lastTranscript: "",
            });
          }
        }}
      />

      {/* C. Call Statistics (4 Metric Cards + Live Chart) */}
      <StatisticsCard
        totalIncoming={callStats.totalIncoming}
        aiAnswered={callStats.aiAnswered}
        messagesCollected={callStats.messagesCollected}
        missedOrEscalated={callStats.missedOrEscalated}
        trend={analyticsTrend}
        isLoading={isLoading}
      />

      {/* D & G. Live Call Panel + Phone Number Connection */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <LiveCallCard
          activeBackendCall={activeBackendCall}
          liveSessionActive={liveSession.active}
          liveSessionMuted={liveSession.muted}
          liveSessionStartedAt={liveSession.startedAt}
          lastTranscript={liveSession.lastTranscript}
          primaryRoute={primaryRoute}
          assistantName={preferences?.assistant_name || "CallMate"}
          onToggleMute={() =>
            setLiveSession((prev) => ({ ...prev, muted: !prev.muted }))
          }
          onEndLiveSession={handleEndLiveSession}
          onStartQuickVoiceCall={() => {
            setLiveSession({
              active: true,
              muted: false,
              startedAt: Date.now(),
              lastTranscript: "",
            });
            setAiState("listening");
          }}
        />

        <PhoneConnectionCard
          userPhone={user?.phone}
          phoneVerified={Boolean(user?.phone_verified)}
          primaryRoute={primaryRoute}
          telephonyProvider={telephonyProvider}
          onSaveRoute={handleSaveRoute}
        />
      </div>

      {/* E. Quick Call Rules */}
      <QuickRuleCard
        memories={memories}
        onToggleRule={handleToggleRule}
        onSaveRuleInstruction={handleSaveRuleInstruction}
      />

      {/* F. Recent Calls */}
      <RecentCalls
        calls={callHistory.slice(0, 8)}
        timezone={preferences?.timezone || user?.timezone || "Asia/Kolkata"}
        isLoading={isLoading}
        onViewDetails={(id) => setSelectedCallId(id)}
      />

      <QuickAddContactModal
        isOpen={isAddContactOpen}
        onClose={() => setIsAddContactOpen(false)}
        onContactAdded={() => loadDashboardData(false)}
      />

      <CallDetailModal
        callLogId={selectedCallId}
        onClose={() => setSelectedCallId(null)}
        onRetrySuccess={() => loadDashboardData(false)}
      />
    </DashboardLayout>
  );
}
