"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowUpRight,
  Bot,
  CheckCircle2,
  Globe,
  MessageSquareText,
  Phone,
  Radio,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import { selectIncomingCallAlert } from "@/lib/incoming-alert";
import dynamic from "next/dynamic";
import DashboardLayout from "@/components/dashboard/DashboardLayout";
import WelcomeSection from "@/components/dashboard/WelcomeSection";
import AssistantControlCard from "@/components/dashboard/AssistantControlCard";
import LiveCallCard from "@/components/dashboard/LiveCallCard";
import QuickRuleCard, { type RulePreset } from "@/components/dashboard/QuickRuleCard";
import RecentCalls from "@/components/dashboard/RecentCalls";
import PhoneConnectionCard from "@/components/dashboard/PhoneConnectionCard";
import QuickAddContactModal from "@/components/QuickAddContactModal";
import ContactPermissionModal, { getContactPermissionAckKey } from "@/components/ContactPermissionModal";
import type { ContactFormData } from "@/components/ContactFormModal";

const StatisticsCard = dynamic(() => import("@/components/dashboard/StatisticsCard"), {
  ssr: false,
  loading: () => (
    <div className="h-36 rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] animate-pulse" />
  ),
});

const CallDetailModal = dynamic(() => import("@/components/CallDetailModal"), {
  ssr: false,
});
import type { AIAssistantState } from "@/components/dashboard/AIStatusIndicator";
import type {
  AssistantMemory,
  InboundRoute,
  NotificationItem,
  UserPreference,
} from "@/types/assistant";

interface DashboardSnapshot {
  callHistory: any[];
  voicemails: any[];
  analyticsTrend: any[];
  preferences: UserPreference | null;
  inboundRoutes: InboundRoute[];
  memories: AssistantMemory[];
  notifications: NotificationItem[];
  unreadNotifications: number;
  aiOnline: boolean;
  activeProviderLabel?: string;
  telephonyProvider: string;
  telephonyFromNumber: string | null;
}

let _dashCache: { userId: number; ts: number; data: DashboardSnapshot } | null = null;

export default function DashboardPage() {
  const { user, isLoading: authLoading, logout } = useAuth();
  const router = useRouter();

  const cachedForUser: DashboardSnapshot | null =
    user && _dashCache && _dashCache.userId === user.id ? _dashCache.data : null;

  const [isLoading, setIsLoading] = useState(!cachedForUser);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Real Backend State
  const [callHistory, setCallHistory] = useState<any[]>(cachedForUser?.callHistory || []);
  const [voicemails, setVoicemails] = useState<any[]>(cachedForUser?.voicemails || []);
  const [analyticsTrend, setAnalyticsTrend] = useState<any[]>(cachedForUser?.analyticsTrend || []);
  const [preferences, setPreferences] = useState<UserPreference | null>(cachedForUser?.preferences || null);
  const [inboundRoutes, setInboundRoutes] = useState<InboundRoute[]>(cachedForUser?.inboundRoutes || []);
  const [memories, setMemories] = useState<AssistantMemory[]>(cachedForUser?.memories || []);
  const [notifications, setNotifications] = useState<NotificationItem[]>(cachedForUser?.notifications || []);
  const [unreadNotifications, setUnreadNotifications] = useState<number>(cachedForUser?.unreadNotifications ?? 0);
  const [aiOnline, setAiOnline] = useState(Boolean(cachedForUser?.aiOnline));
  const [activeProviderLabel, setActiveProviderLabel] = useState<string | undefined>(cachedForUser?.activeProviderLabel);
  const [telephonyProvider, setTelephonyProvider] = useState(cachedForUser?.telephonyProvider || "mock");
  const [telephonyFromNumber, setTelephonyFromNumber] = useState<string | null>(cachedForUser?.telephonyFromNumber || null);

  // Interactive UI States
  const [aiState, setAiState] = useState<AIAssistantState>("idle");
  const [isUpdatingAvailability, setIsUpdatingAvailability] = useState(false);
  const [isLinkingLine, setIsLinkingLine] = useState(false);
  const [phoneSetupSignal, setPhoneSetupSignal] = useState(0);
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [isPermissionModalOpen, setIsPermissionModalOpen] = useState(false);
  const [pendingOpenAddContact, setPendingOpenAddContact] = useState(false);
  const [permissionsGranted, setPermissionsGranted] = useState(false);
  const [contactPrefill, setContactPrefill] = useState<ContactFormData | null>(null);
  const [selectedCallId, setSelectedCallId] = useState<number | null>(null);
  const [dismissedIncomingIds, setDismissedIncomingIds] = useState<number[]>([]);
  const lastNotifiedIncomingIdRef = useRef<number | null>(null);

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
          api.getHealth().catch(() => null),
        ]);

        setCallHistory(Array.isArray(historyRes) ? historyRes : []);
        setVoicemails(Array.isArray(vmRes) ? vmRes : []);
        setAnalyticsTrend(analyticsRes?.activity_trend || []);
        setPreferences(prefRes);
        const resolvedRoutes = Array.isArray(routesRes) ? routesRes : [];
        setInboundRoutes(resolvedRoutes);
        if (resolvedRoutes.length === 0 && user?.phone && user?.phone_verified) {
          api.quickLinkInboundRoute().then((linked) => {
            if (linked?.id) {
              setInboundRoutes([linked]);
            }
          }).catch(() => undefined);
        }
        setMemories(Array.isArray(memRes) ? memRes : []);
        setNotifications(notifRes?.items || []);
        setUnreadNotifications(notifRes?.unread_count || 0);

        if (healthRes?.telephony_provider) {
          setTelephonyProvider(healthRes.telephony_provider);
        }
        if (healthRes?.telephony_from_number) {
          setTelephonyFromNumber(healthRes.telephony_from_number);
        }

        const providers = aiCapRes?.providers || [];
        const healthyProviders = providers.filter((p: any) => p.configured && p.healthy);
        const online = healthyProviders.length > 0;
        setAiOnline(online);
        if (healthyProviders[0]) {
          setActiveProviderLabel(healthyProviders[0].display_name || healthyProviders[0].provider);
        } else {
          setActiveProviderLabel(undefined);
        }
        setAiState((prev) =>
          prev === "listening" || prev === "speaking" || prev === "thinking" || prev === "processing"
            ? prev
            : online
            ? "ready"
            : "offline"
        );

        if (user?.id) {
          _dashCache = {
            userId: user.id,
            ts: Date.now(),
            data: {
              callHistory: Array.isArray(historyRes) ? historyRes : [],
              voicemails: Array.isArray(vmRes) ? vmRes : [],
              analyticsTrend: analyticsRes?.activity_trend || [],
              preferences: prefRes,
              inboundRoutes: resolvedRoutes,
              memories: Array.isArray(memRes) ? memRes : [],
              notifications: notifRes?.items || [],
              unreadNotifications: notifRes?.unread_count || 0,
              aiOnline: online,
              activeProviderLabel: healthyProviders[0]?.display_name || healthyProviders[0]?.provider,
              telephonyProvider: healthRes?.telephony_provider || "mock",
              telephonyFromNumber: healthRes?.telephony_from_number || null,
            },
          };
        }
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
    [router, user?.id, user?.phone, user?.phone_verified]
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
      if (typeof window !== "undefined") {
        const acked = localStorage.getItem(getContactPermissionAckKey(user.id)) === "granted";
        const granted = acked && Boolean(user.allow_profile_sharing);
        setPermissionsGranted(granted);
        const skippedSession = sessionStorage.getItem(`callmate_perm_skip_${user.id}`) === "1";
        if (!granted && !skippedSession) {
          setIsPermissionModalOpen(true);
        }
      }
    }
  }, [user, authLoading, router, loadDashboardData]);

  const handleOpenAddContact = () => {
    setContactPrefill(null);
    if (!permissionsGranted) {
      setPendingOpenAddContact(true);
      setIsPermissionModalOpen(true);
      return;
    }
    setIsAddContactOpen(true);
  };

  // Real-time automatic incoming call detection (polls every 12s while tab is visible, updates only on diff)
  useEffect(() => {
    if (!user || !user.onboarding_completed) return;
    const pollIncoming = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const latest = await api.listCallHistory({ limit: 5 });
        if (Array.isArray(latest) && latest.length > 0) {
          setCallHistory((prev) => {
            const top = latest[0];
            const prevTop = prev[0];
            if (
              prevTop &&
              prevTop.id === top.id &&
              prevTop.status === top.status &&
              prevTop.call_outcome === top.call_outcome &&
              prevTop.transcript === top.transcript
            ) {
              return prev;
            }
            const mergedIds = new Set(latest.map((x: any) => x.id));
            return [...latest, ...prev.filter((p: any) => !mergedIds.has(p.id))].slice(0, 30);
          });
        }
      } catch {
        // Non-fatal background sync
      }
    };
    const timer = setInterval(pollIncoming, 4000);
    return () => clearInterval(timer);
  }, [user]);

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
      callHistory.find((c) => {
        const st = String(c.status || "").toUpperCase();
        return st === "IN_PROGRESS" || st === "INITIATING" || st === "RINGING";
      }) || null
    );
  }, [callHistory]);

  const incomingCallAlert = useMemo(
    () => selectIncomingCallAlert(callHistory, dismissedIncomingIds),
    [callHistory, dismissedIncomingIds]
  );

  useEffect(() => {
    if (!incomingCallAlert || typeof window === "undefined") return;
    if (lastNotifiedIncomingIdRef.current === incomingCallAlert.id) return;
    lastNotifiedIncomingIdRef.current = incomingCallAlert.id;
    try {
      if ("vibrate" in navigator) {
        navigator.vibrate([180, 90, 180]);
      }
      if ("Notification" in window && Notification.permission === "granted") {
        new Notification(`Incoming Call — ${incomingCallAlert.callerName}`, {
          body: `${incomingCallAlert.callerPhone} (${incomingCallAlert.status})`,
          icon: "/icon.svg",
          tag: `callmate-incoming-${incomingCallAlert.id}`,
        });
      }
    } catch {
      // Ignore browser notification errors in restricted mobile webviews
    }
  }, [incomingCallAlert]);

  const callManagerSummary = useMemo(() => {
    const activeRulesCount = memories.filter(
      (m) => m.memory_key.startsWith("rule:") && m.is_active
    ).length;
    const availMem = memories.find((m) => m.memory_key === "call_manager:availability");
    let availabilityLabel = primaryRoute?.is_active ? "Available" : "Paused";
    if (availMem?.content) {
      try {
        const parsed = JSON.parse(availMem.content);
        if (parsed?.mode) {
          const map: Record<string, string> = {
            available: "Available",
            busy: "Busy",
            driving: "Driving",
            dnd: "Do Not Disturb",
            custom: "Custom Schedule",
          };
          availabilityLabel = map[String(parsed.mode)] || availabilityLabel;
        }
      } catch {
        // ignore invalid JSON
      }
    }
    const urgentCount = notifications.filter(
      (n) =>
        n.type.toLowerCase().includes("urgent") ||
        n.title.toLowerCase().includes("urgent")
    ).length;
    const activeSessionsCount =
      callHistory.filter((c) => {
        const st = String(c.status || "").toUpperCase();
        return st === "IN_PROGRESS" || st === "INITIATING" || st === "RINGING";
      }).length + (liveSession.active ? 1 : 0);
    const connectedNumbersCount = inboundRoutes.filter((r) => r.is_active).length;
    const langCode = String(
      preferences?.preferred_language || user?.preferred_language || "en"
    ).toUpperCase();
    return {
      activeRulesCount,
      availabilityLabel,
      urgentCount,
      activeSessionsCount,
      connectedNumbersCount,
      langCode,
    };
  }, [memories, notifications, callHistory, liveSession.active, inboundRoutes, primaryRoute, preferences?.preferred_language, user?.preferred_language]);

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

  const handleQuickLinkLine = async () => {
    setIsLinkingLine(true);
    setLoadError(null);
    try {
      const route = await api.quickLinkInboundRoute();
      setInboundRoutes((prev) => {
        const others = prev.filter((r) => r.id !== route.id);
        return [route, ...others];
      });
    } catch (err: any) {
      setLoadError(err?.message || "Could not link inbound line automatically. Please complete Phone Setup below.");
      setPhoneSetupSignal((n) => n + 1);
    } finally {
      setIsLinkingLine(false);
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
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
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
      incomingCallAlert={incomingCallAlert}
      onDismissIncomingAlert={(id) =>
        setDismissedIncomingIds((prev) => (prev.includes(id) ? prev : [...prev, id]))
      }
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

      {!permissionsGranted && user && (
        <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-amber-900 dark:text-amber-200 font-semibold">
            <ShieldCheck className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>
              Allow Phone, Contact &amp; AI Call Permissions so CallMate works seamlessly on your phone and loads email-linked numbers.
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setPendingOpenAddContact(false);
              setIsPermissionModalOpen(true);
            }}
            className="px-3.5 py-1.5 rounded-xl bg-[#B7F34A] text-[#090B0A] font-extrabold hover:brightness-95 transition-all shrink-0"
          >
            Allow Permissions
          </button>
        </div>
      )}

      {/* A. Welcome Section */}
      <WelcomeSection
        userName={user?.full_name}
        userPhone={user?.phone}
        phoneVerified={Boolean(user?.phone_verified)}
        primaryRoute={primaryRoute}
        aiOnline={aiOnline}
        isUpdatingAvailability={isUpdatingAvailability}
        isLinkingLine={isLinkingLine}
        onQuickLinkLine={handleQuickLinkLine}
        onOpenPhoneSetup={() => {
          setPhoneSetupSignal((n) => n + 1);
          document.getElementById("phone-connection")?.scrollIntoView({ behavior: "smooth", block: "center" });
        }}
        onChangeAvailability={handleChangeAvailability}
        onRefresh={() => loadDashboardData(true)}
        isRefreshing={isRefreshing}
        onQuickAddContact={handleOpenAddContact}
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

      {/* C2. AI Call Manager Status Strip */}
      <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                AI Call Manager Snapshot
              </h2>
              <p className="text-[11px] text-[#566156] dark:text-[#A0A69D]">
                Live status across rules, availability, active sessions, and verified phone lines
              </p>
            </div>
          </div>

          <Link
            href="/call-manager"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-extrabold bg-[#B7F34A] text-[#090B0A] hover:brightness-95 transition-all"
          >
            <span>Open AI Call Manager</span>
            <ArrowUpRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-2.5">
          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              Urgent Calls
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {callManagerSummary.urgentCount}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              Active Sessions
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {callManagerSummary.activeSessionsCount}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              AI Answering
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Bot className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A] shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {primaryRoute?.is_active ? "Active" : "Paused"}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              Availability
            </p>
            <p className="mt-1 text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
              {callManagerSummary.availabilityLabel}
            </p>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              Active Rules
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A] shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {callManagerSummary.activeRulesCount}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              Connected Lines
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Phone className="w-3.5 h-3.5 text-sky-500 shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {callManagerSummary.connectedNumbersCount}
              </span>
            </div>
          </div>

          <div className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#566156] dark:text-[#A0A69D]">
              AI Language
            </p>
            <div className="mt-1 flex items-center gap-1.5">
              <Globe className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A] shrink-0" />
              <span className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                {callManagerSummary.langCode}
              </span>
            </div>
          </div>
        </div>
      </div>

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
          telephonyFromNumber={telephonyFromNumber}
          openSignal={phoneSetupSignal}
          onQuickLinkLine={handleQuickLinkLine}
          onSaveRoute={handleSaveRoute}
        />
      </div>

      {/* F. Quick Call Rules */}
      <QuickRuleCard
        memories={memories}
        onToggleRule={handleToggleRule}
        onSaveRuleInstruction={handleSaveRuleInstruction}
      />

      {/* F. Recent Calls & Latest Messages */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2">
          <RecentCalls
            calls={callHistory.slice(0, 8)}
            timezone={preferences?.timezone || user?.timezone || "Asia/Kolkata"}
            isLoading={isLoading}
            onViewDetails={(id) => setSelectedCallId(id)}
          />
        </div>

        <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-xl bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] flex items-center justify-center shrink-0">
                  <MessageSquareText className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                  Latest Messages Collected
                </h3>
              </div>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#EEF2EA] dark:bg-[#111411] text-[#566156] dark:text-[#A0A69D]">
                {voicemails.length}
              </span>
            </div>

            {voicemails.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#566156] dark:text-[#A0A69D]">
                No caller messages collected yet. When CallMate AI takes a message or voicemail, it appears here.
              </div>
            ) : (
              <div className="space-y-2.5">
                {voicemails.slice(0, 4).map((vm, idx) => (
                  <div
                    key={vm.id || idx}
                    className="p-3 rounded-2xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] space-y-1"
                  >
                    <p className="text-xs font-extrabold text-[#172017] dark:text-[#F5F7F2] truncate">
                      {vm.caller_name || vm.caller_phone || vm.phone_number || "Caller Note"}
                    </p>
                    <p className="text-[11px] text-[#566156] dark:text-[#A0A69D] line-clamp-2">
                      {vm.summary || vm.transcript || vm.message || "Voice message saved."}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#DCE4D5] dark:border-[#262C26]">
            <Link
              href="/voicemail"
              className="inline-flex items-center gap-1 text-xs font-extrabold text-[#2E4606] dark:text-[#B7F34A] hover:underline"
            >
              <span>Open Voicemail</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
            <Link
              href="/call-manager"
              className="inline-flex items-center gap-1 text-xs font-bold text-[#566156] dark:text-[#A0A69D] hover:underline"
            >
              <span>Manage Rules</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </div>
      </div>

      <ContactPermissionModal
        isOpen={isPermissionModalOpen}
        onClose={() => {
          setIsPermissionModalOpen(false);
          setPendingOpenAddContact(false);
          if (typeof window !== "undefined" && user?.id) {
            sessionStorage.setItem(`callmate_perm_skip_${user.id}`, "1");
          }
        }}
        onApproved={() => {
          setPermissionsGranted(true);
          void loadDashboardData(true);
          if (pendingOpenAddContact) {
            setPendingOpenAddContact(false);
            setIsAddContactOpen(true);
          }
        }}
      />

      <QuickAddContactModal
        isOpen={isAddContactOpen}
        onClose={() => {
          setIsAddContactOpen(false);
          setContactPrefill(null);
        }}
        onContactAdded={() => loadDashboardData(false)}
        initialData={contactPrefill}
      />

      <CallDetailModal
        callLogId={selectedCallId}
        onClose={() => setSelectedCallId(null)}
        onRetrySuccess={() => loadDashboardData(false)}
      />
    </DashboardLayout>
  );
}
