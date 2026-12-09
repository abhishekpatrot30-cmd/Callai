import { api } from "@/lib/api";
import type { AssistantLanguageOption, SupportedLanguageCode } from "@/lib/languages";
import { normalizeLanguageCode } from "@/lib/languages";
import { CALL_RULE_PRESETS } from "@/data/call-rule-presets";
import type { AssistantMemory, InboundRoute } from "@/types/assistant";
import type {
  AvailabilitySettings,
  CallManagerSettingsBundle,
  CallRuleConfig,
  CallRuleRecord,
  PhoneNumberBundle,
  SimPhoneConfig,
} from "@/types/call-manager";

/**
 * CallMate AI Phase 1 Typed Service Adapter
 *
 * Reuses existing FastAPI endpoints without altering backend DB migrations:
 * - GET/PUT  /api/v1/assistant/preferences        -> assistant language, quiet hours, timezone
 * - GET/POST/PUT /api/v1/assistant/memory          -> persistent call rules, availability JSON, SIM config
 * - GET/POST/PUT /api/v1/assistant/inbound-routes  -> dedicated DID & SIM handoff routing
 * - GET      /api/v1/calls/history                 -> genuine inbound/outbound call logs
 * - GET      /api/v1/calls/voicemails              -> saved caller messages/voicemails
 * - GET      /api/v1/notifications                 -> real-time call/rule notifications
 * - GET      /api/v1/contacts                      -> trusted contacts picker
 * - GET      /api/v1/health                        -> live telephony provider verification
 *
 * Missing dedicated backend endpoints documented for Phase 2:
 * - POST /api/v1/phone-numbers/sim-forwarding-test (carrier USSD/SIP hairpin verification)
 * - GET/PUT /api/v1/call-settings/availability      (native availability table with date windows)
 * - GET/POST/PUT /api/v1/call-rules                 (first-class structured rule schema)
 */

const AVAILABILITY_MEMORY_KEY = "call_manager:availability";
const SIM_MEMORY_KEY = "call_manager:sim_config";

function defaultAvailability(timezone?: string | null): AvailabilitySettings {
  return {
    mode: "available",
    autoAnswerEnabled: true,
    workingHoursStart: "09:00",
    workingHoursEnd: "19:00",
    nightHoursStart: "22:00",
    nightHoursEnd: "07:00",
    timezone: timezone || "Asia/Kolkata",
    customStartDate: "",
    customEndDate: "",
    trustedContactIds: [],
    emergencyEscalationEnabled: true,
    emergencyKeywords: "emergency, urgent, hospital, accident",
  };
}

function defaultSimConfig(userPhone?: string | null, dedicatedPhone?: string | null): SimPhoneConfig {
  return {
    mobileNumber: userPhone || "",
    carrierName: "Jio",
    forwardingCondition: "when_unanswered",
    forwardingConfigured: false,
    destinationNumber: dedicatedPhone || "",
    lastTestedAt: null,
    testStatus: "untested",
    testDetail: null,
  };
}

function parseJsonSafe<T>(raw?: string | null): Partial<T> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{")) return null;
  try {
    return JSON.parse(trimmed) as Partial<T>;
  } catch {
    return null;
  }
}

export function serializeRuleContent(config: CallRuleConfig): string {
  const payload = {
    v: 1,
    slug: config.slug,
    ruleName: config.ruleName,
    triggerCondition: config.triggerCondition,
    callerCategory: config.callerCategory,
    activeHoursStart: config.activeHoursStart,
    activeHoursEnd: config.activeHoursEnd,
    days: config.days,
    aiGreeting: config.aiGreeting.slice(0, 320),
    aiInstructions: config.aiInstructions.slice(0, 500),
    actions: config.actions,
    notifyInApp: config.notifyInApp,
    notifyEmail: config.notifyEmail,
    notifyUrgent: config.notifyUrgent,
    priority: config.priority,
    businessName: config.businessName || undefined,
  };
  return JSON.stringify(payload).slice(0, 1980);
}

export function hydrateRuleRecord(
  preset: CallRuleConfig,
  memory?: AssistantMemory
): CallRuleRecord {
  if (!memory) {
    return {
      preset,
      enabled: false,
      config: { ...preset },
      isPersisted: false,
    };
  }

  const parsed = parseJsonSafe<CallRuleConfig>(memory.content);
  const config: CallRuleConfig = parsed
    ? {
        ...preset,
        ...parsed,
        slug: preset.slug,
        memoryKey: preset.memoryKey,
        section: preset.section,
      }
    : {
        ...preset,
        aiInstructions: memory.content || preset.aiInstructions,
      };

  return {
    preset,
    memoryId: memory.id,
    enabled: Boolean(memory.is_active),
    config,
    updatedAt: memory.updated_at,
    isPersisted: true,
  };
}

export async function fetchCallSettings(userContext?: {
  phone?: string | null;
  timezone?: string | null;
  preferred_language?: string | null;
}): Promise<CallManagerSettingsBundle> {
  const [
    prefRes,
    memRes,
    routesRes,
    historyRes,
    vmRes,
    notifRes,
    contactsRes,
    healthRes,
  ] = await Promise.allSettled([
    api.getAssistantPreferences(),
    api.listAssistantMemories(),
    api.listInboundRoutes(),
    api.listCallHistory({ limit: 25 }),
    api.listVoicemails(),
    api.listNotifications({ limit: 15 }),
    api.listContacts(undefined, 0, 100),
    fetch("/api/v1/health").then((r) => (r.ok ? r.json() : null)),
  ]);

  const backendReachable =
    prefRes.status === "fulfilled" ||
    memRes.status === "fulfilled" ||
    routesRes.status === "fulfilled";

  const preferences = prefRes.status === "fulfilled" ? prefRes.value : null;
  const memories = memRes.status === "fulfilled" && Array.isArray(memRes.value) ? memRes.value : [];
  const allRoutes: InboundRoute[] =
    routesRes.status === "fulfilled" && Array.isArray(routesRes.value) ? routesRes.value : [];
  const callHistory =
    historyRes.status === "fulfilled" && Array.isArray(historyRes.value) ? historyRes.value : [];
  const voicemails = vmRes.status === "fulfilled" && Array.isArray(vmRes.value) ? vmRes.value : [];
  const notifications =
    notifRes.status === "fulfilled" && Array.isArray(notifRes.value?.items)
      ? notifRes.value.items
      : [];
  const unreadNotifications =
    notifRes.status === "fulfilled" ? notifRes.value?.unread_count || 0 : 0;
  const contacts =
    contactsRes.status === "fulfilled" && Array.isArray(contactsRes.value)
      ? contactsRes.value
      : [];
  const health = healthRes.status === "fulfilled" ? healthRes.value : null;

  const dedicatedRoute = allRoutes.find((r) => r.is_active) || allRoutes[0] || null;
  const effectiveTz = preferences?.timezone || userContext?.timezone || "Asia/Kolkata";

  const availMem = memories.find((m) => m.memory_key === AVAILABILITY_MEMORY_KEY);
  const availParsed = parseJsonSafe<AvailabilitySettings>(availMem?.content);
  const baseAvail = defaultAvailability(effectiveTz);
  const availability: AvailabilitySettings = {
    ...baseAvail,
    ...(availParsed || {}),
    autoAnswerEnabled:
      dedicatedRoute !== null
        ? Boolean(dedicatedRoute.is_active)
        : availParsed?.autoAnswerEnabled ?? baseAvail.autoAnswerEnabled,
    timezone: availParsed?.timezone || effectiveTz,
  };

  const simMem = memories.find((m) => m.memory_key === SIM_MEMORY_KEY);
  const simParsed = parseJsonSafe<SimPhoneConfig>(simMem?.content);
  const baseSim = defaultSimConfig(userContext?.phone, dedicatedRoute?.phone_number);
  const sim: SimPhoneConfig = {
    ...baseSim,
    ...(simParsed || {}),
    mobileNumber: simParsed?.mobileNumber || userContext?.phone || "",
    destinationNumber:
      simParsed?.destinationNumber ||
      dedicatedRoute?.phone_number ||
      health?.telephony_from_number ||
      "",
  };

  const rules: CallRuleRecord[] = CALL_RULE_PRESETS.map((preset) => {
    const matched = memories.find(
      (m) => m.memory_key.toLowerCase() === preset.memoryKey.toLowerCase()
    );
    return hydrateRuleRecord(preset, matched);
  });

  const storedLang =
    preferences?.preferred_language || userContext?.preferred_language || "en";
  const languageSetting: AssistantLanguageOption = normalizeLanguageCode(storedLang);

  return {
    preferences,
    availability,
    availabilityMemoryId: availMem?.id,
    phones: {
      sim,
      dedicatedRoute,
      allRoutes,
      telephonyProvider: health?.telephony_provider || "mock",
      telephonyFromNumber: health?.telephony_from_number || null,
      simMemoryId: simMem?.id,
    },
    rules,
    contacts,
    callHistory,
    voicemails,
    notifications,
    unreadNotifications,
    languageSetting,
    backendReachable,
    usingDemoData: !backendReachable,
  };
}

export async function saveCallSettings(params: {
  language?: AssistantLanguageOption;
  timezone?: string;
  customInstructions?: string;
}) {
  const prefLang: SupportedLanguageCode | undefined =
    params.language && params.language !== "auto"
      ? normalizeLanguageCode(params.language)
      : undefined;

  return api.updateAssistantPreferences({
    ...(prefLang ? { preferred_language: prefLang } : {}),
    ...(params.timezone ? { timezone: params.timezone } : {}),
    ...(params.customInstructions !== undefined
      ? { custom_instructions: params.customInstructions }
      : {}),
  });
}

export async function saveAvailabilitySettings(
  settings: AvailabilitySettings,
  existingMemoryId?: string,
  dedicatedRoute?: InboundRoute | null
): Promise<{ memory: AssistantMemory; updatedRoute?: InboundRoute }> {
  const serialized = JSON.stringify(settings).slice(0, 1980);
  const memory = existingMemoryId
    ? await api.updateAssistantMemory(existingMemoryId, {
        category: "schedule_rule",
        content: serialized,
        is_active: true,
      })
    : await api.createAssistantMemory({
        category: "schedule_rule",
        memory_key: AVAILABILITY_MEMORY_KEY,
        content: serialized,
        approved_by_user: true,
      });

  let updatedRoute: InboundRoute | undefined;
  if (dedicatedRoute) {
    const targetAnswerMode =
      settings.mode === "dnd" ? "VOICEMAIL_ONLY" : settings.mode === "available" ? "AI_AFTER_RING" : "ALWAYS_AI";
    updatedRoute = await api.updateInboundRoute(dedicatedRoute.id, {
      is_active: settings.autoAnswerEnabled,
      answer_mode: targetAnswerMode,
    });
  }

  return { memory, updatedRoute };
}

export async function fetchPhoneNumbers(): Promise<PhoneNumberBundle> {
  const [routes, memories, health] = await Promise.all([
    api.listInboundRoutes(),
    api.listAssistantMemories(),
    fetch("/api/v1/health").then((r) => (r.ok ? r.json() : null)).catch(() => null),
  ]);
  const dedicatedRoute = routes.find((r) => r.is_active) || routes[0] || null;
  const simMem = memories.find((m) => m.memory_key === SIM_MEMORY_KEY);
  const simParsed = parseJsonSafe<SimPhoneConfig>(simMem?.content);
  const sim: SimPhoneConfig = {
    ...defaultSimConfig("", dedicatedRoute?.phone_number),
    ...(simParsed || {}),
  };
  return {
    sim,
    dedicatedRoute,
    allRoutes: routes,
    telephonyProvider: health?.telephony_provider || "mock",
    telephonyFromNumber: health?.telephony_from_number || null,
    simMemoryId: simMem?.id,
  };
}

export async function saveSimPhoneSettings(
  sim: SimPhoneConfig,
  existingMemoryId?: string
): Promise<AssistantMemory> {
  const serialized = JSON.stringify(sim).slice(0, 1980);
  if (existingMemoryId) {
    return api.updateAssistantMemory(existingMemoryId, {
      category: "instruction",
      content: serialized,
      is_active: true,
    });
  }
  return api.createAssistantMemory({
    category: "instruction",
    memory_key: SIM_MEMORY_KEY,
    content: serialized,
    approved_by_user: true,
  });
}

export async function testPhoneConnection(
  sim: SimPhoneConfig,
  dedicatedRoute: InboundRoute | null
): Promise<{
  ok: boolean;
  status: SimPhoneConfig["testStatus"];
  message: string;
}> {
  const [routes, health] = await Promise.all([
    api.listInboundRoutes(),
    fetch("/api/v1/health").then((r) => (r.ok ? r.json() : null)),
  ]);
  const activeRoute =
    routes.find((r) => r.id === dedicatedRoute?.id && r.is_active) ||
    routes.find((r) => r.is_active) ||
    null;

  if (!activeRoute) {
    return {
      ok: false,
      status: "pending_forwarding",
      message:
        "No active dedicated CallMate inbound route verified in backend yet. Link or create your CallMate number first.",
    };
  }
  if (!sim.mobileNumber.trim()) {
    return {
      ok: false,
      status: "error",
      message: "Enter your existing SIM mobile number before running a connection check.",
    };
  }
  if (!sim.forwardingConfigured) {
    return {
      ok: false,
      status: "pending_forwarding",
      message: `Dedicated route ${activeRoute.phone_number} is active (${String(
        health?.telephony_provider || "mock"
      ).toUpperCase()}), but SIM conditional forwarding must be dialed on your handset before carrier forwarding is complete.`,
    };
  }

  return {
    ok: true,
    status: "verified",
    message: `Backend verified active route ${activeRoute.phone_number} ready to handle forwarded calls from ${sim.mobileNumber}.`,
  };
}

export async function createCallRule(
  config: CallRuleConfig,
  enabled: boolean = true
): Promise<CallRuleRecord> {
  const existingList = await api.listAssistantMemories();
  const existing = existingList.find(
    (m) => m.memory_key.toLowerCase() === config.memoryKey.toLowerCase()
  );
  if (existing) {
    return updateCallRule(existing.id, config, enabled);
  }
  const created = await api.createAssistantMemory({
    category: config.section === "busy" && config.slug === "dnd" ? "schedule_rule" : "instruction",
    memory_key: config.memoryKey,
    content: serializeRuleContent(config),
    approved_by_user: true,
  });
  if (!enabled) {
    const disabled = await api.updateAssistantMemory(created.id, { is_active: false });
    return hydrateRuleRecord(config, disabled);
  }
  return hydrateRuleRecord(config, created);
}

export async function updateCallRule(
  memoryId: string,
  config: CallRuleConfig,
  enabled: boolean = true
): Promise<CallRuleRecord> {
  const updated = await api.updateAssistantMemory(memoryId, {
    content: serializeRuleContent(config),
    is_active: enabled,
  });
  return hydrateRuleRecord(config, updated);
}

export async function toggleCallRule(record: CallRuleRecord): Promise<CallRuleRecord> {
  const nextEnabled = !record.enabled;
  if (record.memoryId) {
    return updateCallRule(record.memoryId, record.config, nextEnabled);
  }
  return createCallRule(record.config, nextEnabled);
}

export async function fetchCallHistory(limit: number = 25) {
  return api.listCallHistory({ limit });
}
