"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Activity,
  AlertCircle,
  Bot,
  Briefcase,
  CheckCircle2,
  Clock3,
  Globe,
  Layers,
  Loader2,
  MessageSquareText,
  Phone,
  PhoneIncoming,
  Radio,
  RefreshCw,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { api } from "@/lib/api";
import {
  createCallRule,
  fetchCallSettings,
  saveAvailabilitySettings,
  saveCallSettings,
  saveSimPhoneSettings,
  testPhoneConnection,
  toggleCallRule,
  updateCallRule,
} from "@/lib/call-manager-api";
import type {
  AvailabilitySettings,
  CallManagerSettingsBundle,
  CallRuleConfig,
  CallRuleRecord,
  SimPhoneConfig,
} from "@/types/call-manager";
import type { AssistantLanguageOption } from "@/lib/languages";
import BusyRulesSection from "./BusyRulesSection";
import EverydayCallsSection from "./EverydayCallsSection";
import BusinessCallsSection from "./BusinessCallsSection";
import CallRuleEditor from "./CallRuleEditor";
import PhoneNumberManager from "./PhoneNumberManager";
import AvailabilityStatus from "./AvailabilityStatus";
import LanguageSelector from "./LanguageSelector";
import AIResponsePreview from "./AIResponsePreview";
import RecentCallList from "./RecentCallList";
import CallNotificationPanel from "./CallNotificationPanel";

export type CallManagerTabId =
  | "all"
  | "rules"
  | "everyday"
  | "business"
  | "numbers"
  | "availability"
  | "training";

const TABS: { id: CallManagerTabId; label: string; icon: any }[] = [
  { id: "all", label: "All Controls", icon: Layers },
  { id: "rules", label: "Call Rules", icon: Clock3 },
  { id: "everyday", label: "Everyday Calls", icon: ShieldAlert },
  { id: "business", label: "Business Assistant", icon: Briefcase },
  { id: "numbers", label: "Phone Numbers", icon: Phone },
  { id: "availability", label: "Availability", icon: Activity },
  { id: "training", label: "AI Preview & Language", icon: Sparkles },
];

const MODE_BADGES: Record<string, string> = {
  available: "Available",
  busy: "Busy",
  driving: "Driving",
  dnd: "Do Not Disturb",
  custom: "Custom Schedule",
};

export default function CallManagerDashboard() {
  const { user } = useAuth();
  const searchParams = useSearchParams();

  const [activeTab, setActiveTab] = useState<CallManagerTabId>("all");
  const [bundle, setBundle] = useState<CallManagerSettingsBundle | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savingLang, setSavingLang] = useState(false);

  // Rule Editor Modal state
  const [editingRecord, setEditingRecord] = useState<CallRuleRecord | null>(null);
  const [editorMode, setEditorMode] = useState<"apply" | "edit">("apply");

  // Preview rule selector
  const [previewSlug, setPreviewSlug] = useState<string>("busy");

  useEffect(() => {
    const rawTab = searchParams?.get("tab");
    if (
      rawTab &&
      ["all", "rules", "everyday", "business", "numbers", "availability", "training"].includes(rawTab)
    ) {
      setActiveTab(rawTab as CallManagerTabId);
    } else if (!rawTab) {
      setActiveTab("all");
    }
  }, [searchParams]);

  const loadData = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      setErrorMsg(null);
      try {
        const res = await fetchCallSettings({
          phone: user?.phone,
          timezone: user?.timezone,
          preferred_language: user?.preferred_language,
        });
        setBundle(res);
      } catch (err: any) {
        setErrorMsg(
          err?.response?.data?.detail ||
            err?.message ||
            "Could not load Call Manager settings."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user?.phone, user?.timezone, user?.preferred_language]
  );

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  const handleToggleRule = async (record: CallRuleRecord) => {
    if (!bundle) return;
    try {
      const updated = await toggleCallRule(record);
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              rules: prev.rules.map((r) =>
                r.config.slug === updated.config.slug ? updated : r
              ),
            }
          : prev
      );
    } catch (err: any) {
      setErrorMsg(
        err?.response?.data?.detail ||
          err?.message ||
          "Failed to update rule status."
      );
    }
  };

  const handleSaveRule = async (record: CallRuleRecord, updatedConfig: CallRuleConfig) => {
    if (!bundle) return;
    // Prevent duplicate rows: match by existing record.memoryId or existing memoryKey in loaded state
    const existing = bundle.rules.find(
      (r) =>
        r.memoryId &&
        (r.memoryId === record.memoryId ||
          r.config.memoryKey.toLowerCase() === updatedConfig.memoryKey.toLowerCase())
    );
    const existingId = record.memoryId || existing?.memoryId;
    const saved = existingId
      ? await updateCallRule(existingId, updatedConfig, true)
      : await createCallRule(updatedConfig, true);

    setBundle((prev) =>
      prev
        ? {
            ...prev,
            rules: prev.rules.map((r) =>
              r.config.slug === saved.config.slug ? saved : r
            ),
          }
        : prev
    );
    setPreviewSlug(saved.config.slug);
  };

  const handleSaveAvailability = async (next: AvailabilitySettings) => {
    if (!bundle) return;
    const { memory, updatedRoute } = await saveAvailabilitySettings(
      next,
      bundle.availabilityMemoryId,
      bundle.phones.dedicatedRoute
    );
    if (next.timezone && next.timezone !== bundle.preferences?.timezone) {
      await saveCallSettings({ timezone: next.timezone });
    }
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            availability: next,
            availabilityMemoryId: memory.id,
            phones: {
              ...prev.phones,
              dedicatedRoute: updatedRoute || prev.phones.dedicatedRoute,
            },
          }
        : prev
    );
  };

  const handleLanguageChange = async (nextLang: AssistantLanguageOption) => {
    if (!bundle) return;
    setSavingLang(true);
    try {
      const updatedPrefs = await saveCallSettings({ language: nextLang });
      setBundle((prev) =>
        prev
          ? {
              ...prev,
              preferences: updatedPrefs,
              languageSetting: nextLang,
            }
          : prev
      );
    } catch (err: any) {
      setErrorMsg(
        err?.response?.data?.detail || err?.message || "Could not save language preference."
      );
    } finally {
      setSavingLang(false);
    }
  };

  const handleSaveSim = async (sim: SimPhoneConfig) => {
    if (!bundle) return;
    const mem = await saveSimPhoneSettings(sim, bundle.phones.simMemoryId);
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            phones: {
              ...prev.phones,
              sim,
              simMemoryId: mem.id,
            },
          }
        : prev
    );
  };

  const handleTestConnection = async (sim: SimPhoneConfig) => {
    if (!bundle) {
      return {
        ok: false,
        status: "error" as const,
        message: "Settings not loaded yet.",
      };
    }
    const result = await testPhoneConnection(sim, bundle.phones.dedicatedRoute);
    const updatedSim: SimPhoneConfig = {
      ...sim,
      testStatus: result.status,
      lastTestedAt: new Date().toISOString(),
      testDetail: result.message,
    };
    const mem = await saveSimPhoneSettings(updatedSim, bundle.phones.simMemoryId);
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            phones: {
              ...prev.phones,
              sim: updatedSim,
              simMemoryId: mem.id,
            },
          }
        : prev
    );
    return result;
  };

  const handleMarkNotificationRead = async (id: string) => {
    await api.markNotificationRead(id);
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            notifications: prev.notifications.map((n) =>
              n.id === id ? { ...n, is_read: true } : n
            ),
            unreadNotifications: Math.max(0, prev.unreadNotifications - 1),
          }
        : prev
    );
  };

  const handleMarkAllRead = async () => {
    await api.markAllNotificationsRead();
    setBundle((prev) =>
      prev
        ? {
            ...prev,
            notifications: prev.notifications.map((n) => ({ ...n, is_read: true })),
            unreadNotifications: 0,
          }
        : prev
    );
  };

  const metrics = useMemo(() => {
    if (!bundle) {
      return {
        incoming: 0,
        aiAnswered: 0,
        messages: 0,
        urgent: 0,
        activeSessions: 0,
        activeRules: 0,
      };
    }
    const incoming = bundle.callHistory.filter(
      (c) => String(c.direction || "").toLowerCase() === "inbound"
    ).length;
    const aiAnswered = bundle.callHistory.filter((c) =>
      ["AI_AUTO_ANSWERED", "COMPLETED"].includes(
        String(c.call_outcome || c.status || "").toUpperCase()
      )
    ).length;
    const messages = bundle.voicemails.length;
    const urgent = bundle.notifications.filter(
      (n) =>
        n.type.toLowerCase().includes("urgent") ||
        n.title.toLowerCase().includes("urgent")
    ).length;
    const activeSessions = bundle.callHistory.filter((c) =>
      ["IN_PROGRESS", "RINGING", "INITIATED", "ACTIVE"].includes(
        String(c.status || "").toUpperCase()
      )
    ).length;
    const activeRules = bundle.rules.filter((r) => r.enabled).length;
    return { incoming, aiAnswered, messages, urgent, activeSessions, activeRules };
  }, [bundle]);

  const selectedPreviewRule = useMemo(() => {
    if (!bundle) return null;
    return (
      bundle.rules.find((r) => r.config.slug === previewSlug)?.config ||
      bundle.rules[0]?.config ||
      null
    );
  }, [bundle, previewSlug]);

  if (loading && !bundle) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[55vh] gap-3 text-[#566156] dark:text-[#A0A69D]">
        <Loader2 className="w-7 h-7 animate-spin text-[#B7F34A]" />
        <p className="text-xs font-bold">Loading CallMate AI Call Manager...</p>
      </div>
    );
  }

  const dedicatedConnected = Boolean(
    bundle?.phones.dedicatedRoute && bundle.phones.dedicatedRoute.is_active
  );
  const simConnected = Boolean(
    dedicatedConnected &&
      bundle?.phones.sim.forwardingConfigured &&
      bundle?.phones.sim.testStatus === "verified"
  );

  return (
    <div className="space-y-6 pb-10">
      {/* Top Hero Banner */}
      <div className="rounded-3xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-2 max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#B7F34A]/20 text-[#2E4606] dark:text-[#B7F34A] text-[11px] font-extrabold">
              <Bot className="w-3.5 h-3.5" />
              <span>CallMate AI • Smart Call Manager</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-black tracking-tight text-[#172017] dark:text-[#F5F7F2]">
              Control Every Call Without Lifting a Finger
            </h1>
            <p className="text-xs sm:text-sm text-[#566156] dark:text-[#A0A69D]">
              Choose clear, plain-language rules for when you are busy, everyday spam & delivery calls, and your business line — in any language.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => loadData(true)}
              disabled={refreshing}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold bg-[#F6F8F4] dark:bg-[#111411] text-[#172017] dark:text-[#F5F7F2] border border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/60 transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Status pills */}
        {bundle && (
          <div className="mt-5 pt-4 border-t border-[#DCE4D5] dark:border-[#262C26] flex flex-wrap items-center gap-2.5 text-[11px] font-bold">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]">
              <Activity className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>Mode: {MODE_BADGES[bundle.availability.mode] || "Available"}</span>
            </span>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>{metrics.activeRules} Active Rules</span>
            </span>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]">
              <Phone className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>
                Lines:{" "}
                {dedicatedConnected
                  ? simConnected
                    ? "Dedicated + SIM Verified"
                    : "Dedicated Route Active"
                  : "Setup Required"}
              </span>
            </span>

            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#F6F8F4] dark:bg-[#111411] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2]">
              <Globe className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
              <span>AI Language: {bundle.languageSetting.toUpperCase()}</span>
            </span>
          </div>
        )}
      </div>

      {/* Warning/Error alerts */}
      {errorMsg && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs font-semibold text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {bundle?.usingDemoData && (
        <div className="flex items-center gap-2.5 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs font-semibold text-amber-800 dark:text-amber-200">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>
            Backend API did not respond — displaying preset rule templates in preview mode. Real saves require an authenticated backend connection.
          </span>
        </div>
      )}

      {/* KPI Metrics Grid */}
      {bundle && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">Incoming Calls</span>
              <PhoneIncoming className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">{metrics.incoming}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">AI Answered</span>
              <Bot className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">{metrics.aiAnswered}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">Messages</span>
              <MessageSquareText className="w-3.5 h-3.5 text-sky-500" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">{metrics.messages}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">Urgent Calls</span>
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">{metrics.urgent}</p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">Active Sessions</span>
              <Radio className="w-3.5 h-3.5 text-emerald-500" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">
              {metrics.activeSessions}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26]">
            <div className="flex items-center justify-between text-[#566156] dark:text-[#A0A69D] mb-1">
              <span className="text-[11px] font-bold">AI Status</span>
              <Sparkles className="w-3.5 h-3.5 text-[#65a30d] dark:text-[#B7F34A]" />
            </div>
            <p className="text-xl font-black text-[#172017] dark:text-[#F5F7F2]">
              {bundle.availability.autoAnswerEnabled ? "Active" : "Paused"}
            </p>
          </div>
        </div>
      )}

      {/* Horizontal View Filter Tabs */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-2xl text-xs font-extrabold whitespace-nowrap border transition-all cursor-pointer ${
                active
                  ? "bg-[#B7F34A] text-[#090B0A] border-[#B7F34A]"
                  : "bg-white dark:bg-[#191D19] text-[#566156] dark:text-[#A0A69D] border-[#DCE4D5] dark:border-[#262C26] hover:border-[#B7F34A]/50"
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{t.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Content */}
      {bundle && (
        <div className="space-y-8">
          {(activeTab === "all" || activeTab === "rules") && (
            <BusyRulesSection
              rules={bundle.rules}
              onToggle={handleToggleRule}
              onApply={(rec) => {
                setEditorMode("apply");
                setEditingRecord(rec);
              }}
              onEdit={(rec) => {
                setEditorMode("edit");
                setEditingRecord(rec);
              }}
            />
          )}

          {(activeTab === "all" || activeTab === "rules" || activeTab === "everyday") && (
            <EverydayCallsSection
              rules={bundle.rules}
              onToggle={handleToggleRule}
              onApply={(rec) => {
                setEditorMode("apply");
                setEditingRecord(rec);
              }}
              onEdit={(rec) => {
                setEditorMode("edit");
                setEditingRecord(rec);
              }}
            />
          )}

          {(activeTab === "all" || activeTab === "rules" || activeTab === "business") && (
            <BusinessCallsSection
              rules={bundle.rules}
              onToggle={handleToggleRule}
              onApply={(rec) => {
                setEditorMode("apply");
                setEditingRecord(rec);
              }}
              onEdit={(rec) => {
                setEditorMode("edit");
                setEditingRecord(rec);
              }}
            />
          )}

          {(activeTab === "all" || activeTab === "numbers") && (
            <PhoneNumberManager
              bundle={bundle.phones}
              onSaveSim={handleSaveSim}
              onTestConnection={handleTestConnection}
            />
          )}

          {(activeTab === "all" || activeTab === "availability") && (
            <AvailabilityStatus
              settings={bundle.availability}
              contacts={bundle.contacts}
              onSave={handleSaveAvailability}
            />
          )}

          {(activeTab === "all" || activeTab === "availability" || activeTab === "training") && (
            <LanguageSelector
              value={bundle.languageSetting}
              onChange={handleLanguageChange}
              isSaving={savingLang}
            />
          )}

          {(activeTab === "all" ||
            activeTab === "everyday" ||
            activeTab === "business" ||
            activeTab === "training") &&
            selectedPreviewRule && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-extrabold text-[#172017] dark:text-[#F5F7F2]">
                      AI Response Simulator & Voice Training
                    </h2>
                    <p className="text-xs text-[#566156] dark:text-[#A0A69D]">
                      Pick any rule below to test how CallMate AI responds to real callers before turning it live
                    </p>
                  </div>

                  <select
                    value={previewSlug}
                    onChange={(e) => setPreviewSlug(e.target.value)}
                    aria-label="Choose rule to preview"
                    className="px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#191D19] border border-[#DCE4D5] dark:border-[#262C26] text-[#172017] dark:text-[#F5F7F2] outline-none focus:border-[#B7F34A]"
                  >
                    {bundle.rules.map((r) => (
                      <option key={r.config.slug} value={r.config.slug}>
                        {r.config.ruleName} ({r.enabled ? "Active" : "Draft"})
                      </option>
                    ))}
                  </select>
                </div>

                <AIResponsePreview
                  selectedRule={selectedPreviewRule}
                  ownerStatus={bundle.availability.mode}
                  language={bundle.languageSetting}
                />
              </div>
            )}

          {activeTab === "all" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <RecentCallList
                calls={bundle.callHistory}
                voicemails={bundle.voicemails}
                usingDemoData={bundle.usingDemoData}
              />
              <CallNotificationPanel
                notifications={bundle.notifications}
                unreadCount={bundle.unreadNotifications}
                onMarkRead={handleMarkNotificationRead}
                onMarkAllRead={handleMarkAllRead}
              />
            </div>
          )}
        </div>
      )}

      {/* Apply / Edit Modal */}
      {bundle && (
        <CallRuleEditor
          record={editingRecord}
          mode={editorMode}
          ownerStatus={bundle.availability.mode}
          language={bundle.languageSetting}
          onClose={() => setEditingRecord(null)}
          onSave={handleSaveRule}
        />
      )}
    </div>
  );
}
