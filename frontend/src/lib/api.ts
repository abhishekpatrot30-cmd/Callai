function normalizeApiUrl(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, "");
  if (!clean) return "";
  if (clean.startsWith("http://") || clean.startsWith("https://")) {
    if (clean.endsWith("/api/v1")) return clean;
    if (clean.endsWith("/api")) return `${clean}/v1`;
    return `${clean}/api/v1`;
  }
  return clean;
}

function resolveApiBase(): string {
  const publicUrl = normalizeApiUrl(process.env.NEXT_PUBLIC_API_URL || "");
  if (publicUrl) return publicUrl;
  const publicBackend = normalizeApiUrl(process.env.NEXT_PUBLIC_BACKEND_URL || "");
  if (publicBackend) return publicBackend;
  if (typeof window !== "undefined") {
    return "/api/v1";
  }
  const serverBackend = normalizeApiUrl(
    process.env.BACKEND_URL || process.env.BACKEND_PUBLIC_URL || "http://127.0.0.1:8000"
  );
  return serverBackend || "http://127.0.0.1:8000/api/v1";
}

const API_BASE = resolveApiBase();

import type { AssistantLanguageOption, SupportedLanguageCode } from "@/lib/languages";
import type {
  Automation,
  AutomationCreatePayload,
  AutomationJob,
  AutomationJobListResponse,
  AutomationListResponse,
  AutomationMetrics,
  AutomationWorkerMetrics,
} from "@/types/automation";
import type {
  AICapabilitiesResponse,
  AIRunAllResponse,
  AssistantCommandResponse,
  AssistantConfirmResponse,
  AssistantMemory,
  AssistantVoiceResponse,
  CallSummary,
  ConversationDetail,
  ConversationSummary,
  InboundRoute,
  MessageDispatch,
  NotificationItem,
  NotificationListResponse,
  Subscription,
  SubscriptionPlan,
  UsageSummary,
  UserPreference,
  UserPreferenceUpdatePayload,
  Workspace,
  WorkspaceAnalytics,
  CustomerCategory,
} from "@/types/assistant";

export class ApiError extends Error {
  status: number;
  data: any;
  constructor(status: number, message: string, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("callmate_token");
}

export function getStoredRefreshToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("callmate_refresh_token");
}

export function setStoredToken(token: string): void {
  if (typeof window !== "undefined") {
    localStorage.setItem("callmate_token", token);
  }
}

export function setStoredRefreshToken(refreshToken: string): void {
  if (typeof window !== "undefined" && refreshToken) {
    localStorage.setItem("callmate_refresh_token", refreshToken);
  }
}

export function setStoredAuthTokens(accessToken: string, refreshToken?: string | null): void {
  setStoredToken(accessToken);
  if (refreshToken) {
    setStoredRefreshToken(refreshToken);
  }
}

export function removeStoredToken(): void {
  if (typeof window !== "undefined") {
    localStorage.removeItem("callmate_token");
    localStorage.removeItem("callmate_refresh_token");
    localStorage.removeItem("callmate_user");
  }
}

function notifyUnauthorized(): void {
  if (typeof window !== "undefined") {
    removeStoredToken();
    window.dispatchEvent(new CustomEvent("callmate:unauthorized"));
  }
}

let activeRefreshPromise: Promise<string | null> | null = null;

async function rotateAccessToken(): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const refreshToken = getStoredRefreshToken();

  if (activeRefreshPromise) {
    return activeRefreshPromise;
  }

  activeRefreshPromise = (async () => {
    try {
      const res = await fetch(`${API_BASE}/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(refreshToken ? { refresh_token: refreshToken } : {}),
      });
      if (!res.ok) {
        return null;
      }
      const data = await res.json().catch(() => null);
      if (!data?.access_token) {
        return null;
      }
      setStoredAuthTokens(data.access_token, data.refresh_token);
      if (data.user) {
        localStorage.setItem("callmate_user", JSON.stringify(data.user));
      }
      window.dispatchEvent(
        new CustomEvent("callmate:token_refreshed", {
          detail: { access_token: data.access_token, user: data.user },
        })
      );
      return data.access_token as string;
    } catch {
      return null;
    } finally {
      activeRefreshPromise = null;
    }
  })();

  return activeRefreshPromise;
}

async function request<T>(
  endpoint: string,
  options: RequestInit = {},
  retries: number = 1,
  canRefresh: boolean = true
): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers || {});
  
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  
  if (!headers.has("Content-Type") && !(options.body instanceof FormData)) {
    headers.set("Content-Type", "application/json");
  }

  const url = endpoint.startsWith("http") ? endpoint : `${API_BASE}${endpoint}`;
  
  try {
    const res = await fetch(url, {
      ...options,
      credentials: options.credentials || "include",
      headers,
    });
    
    // If backend is restarting or transient 500/502/503/504, attempt one retry after 600ms
    if (!res.ok && res.status >= 500 && retries > 0) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return request<T>(endpoint, options, retries - 1, canRefresh);
    }

    if (res.status === 401 && canRefresh && typeof window !== "undefined" && !endpoint.includes("/auth/")) {
      const rotated = await rotateAccessToken();
      if (rotated) {
        const retryHeaders = new Headers(options.headers || {});
        retryHeaders.set("Authorization", `Bearer ${rotated}`);
        return request<T>(endpoint, { ...options, headers: retryHeaders }, retries, false);
      }
    }

    if (res.status === 204) {
      return {} as T;
    }
    
    const data = await res.json().catch(() => ({}));
    
    if (!res.ok) {
      if (res.status === 401 && typeof window !== "undefined" && !endpoint.includes("/auth/")) {
        notifyUnauthorized();
      }
      let message = "";
      if (typeof data.detail === "string") {
        message = data.detail;
      } else if (Array.isArray(data.detail)) {
        message = data.detail.map((d: any) => d.msg || JSON.stringify(d)).join(", ");
      } else if (typeof data.message === "string") {
        message = data.message;
      } else if (res.status === 401) {
        message = "Not authenticated";
      } else if (res.status === 404) {
        message = `API endpoint not found (404) at ${API_BASE}${endpoint}. Check NEXT_PUBLIC_API_URL or BACKEND_URL configuration.`;
      } else if (res.status === 500) {
        message = "Server error (500). Please try again shortly.";
      } else if (res.status === 502 || res.status === 503 || res.status === 504) {
        message = `Server temporarily unavailable (${res.status}). Please try again in a moment.`;
      } else {
        message = `Request failed with status ${res.status}`;
      }
      throw new ApiError(res.status, message, data);
    }
    
    return data as T;
  } catch (err: any) {
    if (err instanceof ApiError) throw err;
    if (retries > 0) {
      await new Promise((resolve) => setTimeout(resolve, 600));
      return request<T>(endpoint, options, retries - 1, canRefresh);
    }
    throw new ApiError(500, err.message || "Network error. Unable to reach the server. Please check your connection and try again.");
  }
}

// API methods
export const api = {
  // Auth
  register: (data: any) => request<any>("/auth/register", { method: "POST", body: JSON.stringify(data) }),
  login: (data: any) => request<any>("/auth/login", { method: "POST", body: JSON.stringify(data) }),
  requestOtpLogin: (data: { channel: "google" | "phone"; identifier: string }) =>
    request<any>("/auth/otp-login/request", { method: "POST", body: JSON.stringify(data) }),
  verifyOtpLogin: (data: { channel: "google" | "phone"; identifier: string; code: string; remember_me?: boolean }) =>
    request<any>("/auth/otp-login/verify", { method: "POST", body: JSON.stringify(data) }),
  refresh: (refreshToken: string) => request<any>("/auth/refresh", { method: "POST", body: JSON.stringify({ refresh_token: refreshToken }) }),
  verifyEmail: (data: { email: string; code: string }) =>
    request<any>("/auth/verify-email", { method: "POST", body: JSON.stringify(data) }),
  resendEmailVerification: (data: { email: string }) =>
    request<any>("/auth/resend-email-verification", { method: "POST", body: JSON.stringify(data) }),
  verifyPhone: (data: { phone: string; code: string }) =>
    request<any>("/auth/verify-phone", { method: "POST", body: JSON.stringify(data) }),
  resendPhoneOtp: (data: { phone: string }) =>
    request<any>("/auth/resend-phone-otp", { method: "POST", body: JSON.stringify(data) }),
  forgotPassword: (data: { identifier: string }) =>
    request<any>("/auth/forgot-password", { method: "POST", body: JSON.stringify(data) }),
  resetPasswordConfirm: (data: { identifier: string; code: string; new_password: string }) =>
    request<any>("/auth/reset-password", { method: "POST", body: JSON.stringify(data) }),
  completeOnboarding: (data: {
    preferred_language: string;
    preferred_voice: string;
    phone?: string;
    timezone?: string;
    allow_profile_sharing?: boolean;
    allow_contacts_access?: boolean;
    allow_ai_call_answering?: boolean;
    ai_instructions?: string;
  }) =>
    request<any>("/auth/onboarding", { method: "POST", body: JSON.stringify(data) }),
  logout: () => request<any>("/auth/logout", { method: "POST" }),

  // Profile
  getProfile: () => request<any>("/profile/me"),
  updateProfile: (data: any) => request<any>("/profile/me", { method: "PUT", body: JSON.stringify(data) }),
  changePassword: (data: { current_password: string; new_password: string }) =>
    request<any>("/profile/change-password", { method: "POST", body: JSON.stringify(data) }),
  deleteAccount: (data: { password: string }) =>
    request<any>("/profile/me", { method: "DELETE", body: JSON.stringify(data) }),
  exportData: () => request<any>("/profile/export"),

  // Contacts
  listContacts: (search?: string, skip: number = 0, limit: number = 100, sortBy: string = "name", sortOrder: string = "asc") => {
    const q = new URLSearchParams();
    if (search) q.append("search", search);
    if (skip) q.append("skip", skip.toString());
    if (limit) q.append("limit", limit.toString());
    if (sortBy) q.append("sort_by", sortBy);
    if (sortOrder) q.append("sort_order", sortOrder);
    const qs = q.toString();
    return request<any[]>(`/contacts${qs ? `?${qs}` : ""}`);
  },
  getContactsCount: () => request<{ total: number }>("/contacts/count"),
  findContactsByEmail: (email: string) =>
    request<{
      email: string;
      total: number;
      contacts: any[];
      shared_user?: {
        full_name: string;
        email: string;
        phone?: string | null;
        preferred_language: string;
        is_same_account: boolean;
      } | null;
    }>(`/contacts/by-email?email=${encodeURIComponent(email.trim().toLowerCase())}`),
  createContact: (data: any) => request<any>("/contacts", { method: "POST", body: JSON.stringify(data) }),
  bulkImportContacts: (contacts: any[]) => request<any>("/contacts/bulk-import", { method: "POST", body: JSON.stringify({ contacts }) }),
  getContact: (id: number) => request<any>(`/contacts/${id}`),
  updateContact: (id: number, data: any) => request<any>(`/contacts/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteContact: (id: number) => request<any>(`/contacts/${id}`, { method: "DELETE" }),

  // Messages & AI
  listMessages: () => request<any[]>("/messages"),
  createMessage: (data: any) => request<any>("/messages", { method: "POST", body: JSON.stringify(data) }),
  updateMessage: (id: number, data: any) => request<any>(`/messages/${id}`, { method: "PUT", body: JSON.stringify(data) }),
  deleteMessage: (id: number) => request<any>(`/messages/${id}`, { method: "DELETE" }),
  aiSuggest: (data: { intent_description: string; target_language?: string; tone?: string; recipient_name?: string }) =>
    request<any>("/messages/ai-suggest", { method: "POST", body: JSON.stringify(data) }),

  // Audio & Voices
  listVoices: () => request<any[]>("/audio/voices"),
  listAudioAssets: () => request<any[]>("/audio"),
  uploadAudio: (formData: FormData) => request<any>("/audio/upload", { method: "POST", body: formData }),
  deleteAudio: (id: number) => request<any>(`/audio/${id}`, { method: "DELETE" }),
  fetchAudioBlobUrl: async (id: number) => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    let res = await fetch(`${API_BASE}/audio/${id}/file`, { headers });
    if (res.status === 401) {
      const rotated = await rotateAccessToken();
      if (rotated) {
        res = await fetch(`${API_BASE}/audio/${id}/file`, {
          headers: { Authorization: `Bearer ${rotated}` },
        });
      }
    }
    if (res.status === 401) {
      notifyUnauthorized();
      throw new ApiError(401, "Not authenticated");
    }
    if (!res.ok) {
      throw new ApiError(res.status, "Failed to load audio recording.");
    }
    const blob = await res.blob();
    return window.URL.createObjectURL(blob);
  },

  // Dashboard
  getDashboardOverview: () => request<any>("/dashboard/overview"),
  getDashboardStatistics: () => request<any>("/dashboard/statistics"),
  getDashboardUpcomingCalls: (limit?: number) =>
    request<any[]>(`/dashboard/upcoming-calls${limit ? `?limit=${limit}` : ""}`),
  getDashboardRecentActivity: (limit?: number) =>
    request<any[]>(`/dashboard/recent-activity${limit ? `?limit=${limit}` : ""}`),
  getRecentContacts: (limit?: number) =>
    request<any[]>(`/contacts/recent${limit ? `?limit=${limit}` : ""}`),

  // Calls & Schedules
  getCallMetrics: () => request<any>("/calls/metrics"),
  listSchedules: (status?: string) => request<any[]>(`/calls/schedules${status ? `?status_filter=${status}` : ""}`),
  scheduleCall: (data: any) => request<any>("/calls/schedule", { method: "POST", body: JSON.stringify(data) }),
  dialCallNow: (data: {
    contact_id: number;
    message_id?: number | null;
    audio_asset_id?: number | null;
    timezone?: string;
    language?: string;
    voice_identifier?: string;
    call_purpose?: string;
    ai_instructions?: string;
    consent_confirmed?: boolean;
    consent_channel?: string;
  }) => request<any>("/calls/dial-now", { method: "POST", body: JSON.stringify(data) }),
  updateSchedule: (id: number, data: any) => request<any>(`/calls/schedules/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  cancelSchedule: (id: number) => request<any>(`/calls/schedules/${id}`, { method: "DELETE" }),
  rescheduleCall: (id: number, data: any) => request<any>(`/calls/schedules/${id}/reschedule`, { method: "POST", body: JSON.stringify(data) }),
  listConsentRecords: (contactId?: number) =>
    request<any[]>(`/calls/consent${contactId ? `?contact_id=${contactId}` : ""}`),
  updateConsent: (data: {
    contact_id?: number;
    phone_number?: string;
    status: "GRANTED" | "REVOKED";
    proof_notes?: string;
  }) => request<any>("/calls/consent", { method: "POST", body: JSON.stringify(data) }),
  completeLiveCall: (data: any) => request<any>("/calls/live-complete", { method: "POST", body: JSON.stringify(data) }),
  getCallDetail: (id: number) => request<any>(`/calls/history/${id}`),
  exportCallHistory: () => request<any>("/calls/export-history"),
  downloadCallHistoryCsv: async () => {
    const token = getStoredToken();
    const headers = new Headers();
    if (token) headers.set("Authorization", `Bearer ${token}`);
    const url = `${API_BASE}/calls/export-history`;
    const res = await fetch(url, { headers });
    if (res.status === 401) {
      notifyUnauthorized();
      throw new ApiError(401, "Not authenticated");
    }
    if (!res.ok) throw new ApiError(res.status, "Failed to export call history");
    const blob = await res.blob();
    const downloadUrl = window.URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = downloadUrl;
    a.download = `callmate_history_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.URL.revokeObjectURL(downloadUrl);
  },
  listCallHistory: (params?: { status?: string; direction?: string; outcome?: string; search?: string; limit?: number }) => {
    const q = new URLSearchParams();
    if (params?.status) q.append("status_filter", params.status);
    if (params?.direction) q.append("direction", params.direction);
    if (params?.outcome) q.append("outcome", params.outcome);
    if (params?.search) q.append("search", params.search);
    if (params?.limit) q.append("limit", params.limit.toString());
    return request<any[]>(`/calls/history?${q.toString()}`);
  },
  retryCall: (callLogId: number) => request<any>(`/calls/history/${callLogId}/retry`, { method: "POST" }),

  // Analytics
  getAnalyticsSummary: () => request<any>("/analytics/summary"),

  // Smart Automations
  listAutomations: (params?: {
    skip?: number;
    limit?: number;
    status_filter?: string;
    frequency_filter?: string;
    contact_id?: number;
    search?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.skip !== undefined) q.append("skip", String(params.skip));
    if (params?.limit !== undefined) q.append("limit", String(params.limit));
    if (params?.status_filter && params.status_filter !== "ALL") q.append("status_filter", params.status_filter);
    if (params?.frequency_filter && params.frequency_filter !== "ALL") q.append("frequency_filter", params.frequency_filter);
    if (params?.contact_id !== undefined) q.append("contact_id", String(params.contact_id));
    if (params?.search?.trim()) q.append("search", params.search.trim());
    const qs = q.toString();
    return request<AutomationListResponse>(`/automations${qs ? `?${qs}` : ""}`);
  },
  getAutomationMetrics: () => request<AutomationMetrics>("/automations/metrics"),
  getAutomationWorkerMetrics: () => request<AutomationWorkerMetrics>("/automations/worker-metrics"),
  getAutomation: (id: string) => request<Automation>(`/automations/${encodeURIComponent(id)}`),
  createAutomation: (data: AutomationCreatePayload) =>
    request<Automation>("/automations", { method: "POST", body: JSON.stringify(data) }),
  approveAutomation: (id: string, data: { confirmed: boolean; approval_notes?: string }) =>
    request<Automation>(`/automations/${encodeURIComponent(id)}/approve`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  pauseAutomation: (id: string) =>
    request<Automation>(`/automations/${encodeURIComponent(id)}/pause`, { method: "POST" }),
  resumeAutomation: (id: string) =>
    request<Automation>(`/automations/${encodeURIComponent(id)}/resume`, { method: "POST" }),
  cancelAutomation: (id: string) =>
    request<{ message: string }>(`/automations/${encodeURIComponent(id)}`, { method: "DELETE" }),
  listAutomationJobs: (
    id: string,
    params?: { skip?: number; limit?: number; status_filter?: string }
  ) => {
    const q = new URLSearchParams();
    if (params?.skip !== undefined) q.append("skip", String(params.skip));
    if (params?.limit !== undefined) q.append("limit", String(params.limit));
    if (params?.status_filter && params.status_filter !== "ALL") q.append("status_filter", params.status_filter);
    const qs = q.toString();
    return request<AutomationJobListResponse>(
      `/automations/${encodeURIComponent(id)}/jobs${qs ? `?${qs}` : ""}`
    );
  },
  retryAutomationJob: (
    automationId: string,
    jobId: string,
    data?: { scheduled_for?: string; reason?: string }
  ) =>
    request<AutomationJob>(
      `/automations/${encodeURIComponent(automationId)}/jobs/${encodeURIComponent(jobId)}/retry`,
      { method: "POST", body: JSON.stringify(data || {}) }
    ),

  // Personal AI Assistant & Preferences
  getAssistantPreferences: () => request<UserPreference>("/assistant/preferences"),
  updateAssistantPreferences: (data: UserPreferenceUpdatePayload) =>
    request<UserPreference>("/assistant/preferences", {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  sendAssistantCommand: (data: {
    message: string;
    conversation_id?: string;
    language?: AssistantLanguageOption;
    timezone?: string;
  }) =>
    request<AssistantCommandResponse>("/assistant/command", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  confirmAssistantAction: (data: {
    message_id: string;
    confirmed: boolean;
    override_contact_id?: number;
    override_message_text?: string;
    override_scheduled_time?: string;
  }) =>
    request<AssistantConfirmResponse>("/assistant/confirm", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  listConversations: () => request<ConversationSummary[]>("/assistant/conversations"),
  getConversation: (conversationId: string) =>
    request<ConversationDetail>(`/assistant/conversations/${encodeURIComponent(conversationId)}`),
  deleteConversation: (conversationId: string) =>
    request<{ message: string }>(`/assistant/conversations/${encodeURIComponent(conversationId)}`, {
      method: "DELETE",
    }),
  sendAssistantVoice: async (formData: FormData): Promise<AssistantVoiceResponse> => {
    return request<AssistantVoiceResponse>("/assistant/voice", {
      method: "POST",
      body: formData,
    });
  },
  listAssistantMemories: (activeOnly: boolean = false) =>
    request<AssistantMemory[]>(`/assistant/memory?active_only=${activeOnly}`),
  createAssistantMemory: (data: {
    category: "instruction" | "contact_note" | "schedule_rule";
    memory_key: string;
    content: string;
    approved_by_user?: boolean;
  }) =>
    request<AssistantMemory>("/assistant/memory", {
      method: "POST",
      body: JSON.stringify({ ...data, approved_by_user: data.approved_by_user ?? true }),
    }),
  updateAssistantMemory: (
    memoryId: string,
    data: { category?: string; memory_key?: string; content?: string; is_active?: boolean }
  ) =>
    request<AssistantMemory>(`/assistant/memory/${encodeURIComponent(memoryId)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteAssistantMemory: (memoryId: string) =>
    request<{ message: string }>(`/assistant/memory/${encodeURIComponent(memoryId)}`, {
      method: "DELETE",
    }),
  listNotifications: (params?: { skip?: number; limit?: number; unread_only?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.skip !== undefined) q.append("skip", String(params.skip));
    if (params?.limit !== undefined) q.append("limit", String(params.limit));
    if (params?.unread_only) q.append("unread_only", "true");
    const qs = q.toString();
    return request<NotificationListResponse>(`/notifications${qs ? `?${qs}` : ""}`);
  },
  markNotificationRead: (notificationId: string) =>
    request<NotificationItem>(`/notifications/${encodeURIComponent(notificationId)}/read`, {
      method: "POST",
    }),
  markAllNotificationsRead: () =>
    request<{ marked_read: number }>("/notifications/read-all", { method: "POST" }),
  summarizeCallLog: (callLogId: number) =>
    request<CallSummary>(`/calls/history/${callLogId}/summarize`, { method: "POST" }),
  searchCallHistory: (q: string) =>
    request<any[]>(`/calls/history/search?q=${encodeURIComponent(q)}`),
  synthesizeAudio: (data: { title: string; text: string; language: SupportedLanguageCode; voice_identifier: string }) =>
    request<any>("/audio/synthesize", { method: "POST", body: JSON.stringify(data) }),
  listVoicemails: () => request<any[]>("/calls/voicemails"),
  saveVoicemail: (formData: FormData) =>
    request<any>("/calls/voicemails", { method: "POST", body: formData }),
  listInboundRoutes: () => request<InboundRoute[]>("/assistant/inbound-routes"),
  quickLinkInboundRoute: (phoneNumber?: string) =>
    request<InboundRoute>("/assistant/inbound-routes/quick-link", {
      method: "POST",
      body: JSON.stringify(phoneNumber ? { phone_number: phoneNumber } : {}),
    }),
  createInboundRoute: (data: {
    phone_number: string;
    language: SupportedLanguageCode;
    greeting_en?: string;
    greeting_hi?: string;
    greeting_kn?: string;
    handoff_phone_number?: string;
    answer_mode?: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
    ring_timeout_seconds?: number;
    voicemail_enabled?: boolean;
    enable_recording?: boolean;
    ai_disclosure_enabled?: boolean;
  }) =>
    request<InboundRoute>("/assistant/inbound-routes", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  updateInboundRoute: (
    routeId: string,
    data: {
      language?: SupportedLanguageCode;
      greeting_en?: string;
      greeting_hi?: string;
      greeting_kn?: string;
      handoff_phone_number?: string | null;
      answer_mode?: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
      ring_timeout_seconds?: number;
      voicemail_enabled?: boolean;
      enable_recording?: boolean;
      ai_disclosure_enabled?: boolean;
      is_active?: boolean;
    }
  ) =>
    request<InboundRoute>(`/assistant/inbound-routes/${encodeURIComponent(routeId)}`, {
      method: "PUT",
      body: JSON.stringify(data),
    }),
  deleteInboundRoute: (routeId: string) =>
    request<{ message: string }>(`/assistant/inbound-routes/${encodeURIComponent(routeId)}`, {
      method: "DELETE",
    }),
  getAiCapabilities: () => request<AICapabilitiesResponse>("/assistant/ai/capabilities"),
  runAllAiProviders: (data?: { prompt?: string; language?: string }) =>
    request<AIRunAllResponse>("/assistant/ai/run-all", {
      method: "POST",
      body: JSON.stringify(data || {}),
    }),
  listMessageDispatches: () => request<MessageDispatch[]>("/assistant/dispatches"),

  // Workspaces (Business Communication)
  listWorkspaces: () => request<Workspace[]>("/workspaces"),
  createWorkspace: (data: {
    name: string;
    mode: "personal" | "business";
    default_language: "en" | "hi" | "kn";
    timezone: string;
  }) =>
    request<Workspace>("/workspaces", { method: "POST", body: JSON.stringify(data) }),
  addWorkspaceMember: (workspaceId: string, data: { email: string; role: "ADMIN" | "MEMBER" }) =>
    request<any>(`/workspaces/${encodeURIComponent(workspaceId)}/members`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  listWorkspaceCategories: (workspaceId: string) =>
    request<CustomerCategory[]>(`/workspaces/${encodeURIComponent(workspaceId)}/categories`),
  createWorkspaceCategory: (workspaceId: string, data: { name: string; description?: string }) =>
    request<CustomerCategory>(`/workspaces/${encodeURIComponent(workspaceId)}/categories`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  getWorkspaceAnalytics: (workspaceId: string) =>
    request<WorkspaceAnalytics>(`/workspaces/${encodeURIComponent(workspaceId)}/analytics`),

  // Subscriptions & Usage Accounting
  listSubscriptionPlans: () => request<SubscriptionPlan[]>("/subscriptions/plans"),
  getMySubscription: () => request<Subscription>("/subscriptions/me"),
  selectSubscriptionPlan: (planCode: string) =>
    request<Subscription>("/subscriptions/select-plan", {
      method: "POST",
      body: JSON.stringify({ plan_code: planCode }),
    }),
  getUsageSummary: () => request<UsageSummary>("/usage/summary"),
};
