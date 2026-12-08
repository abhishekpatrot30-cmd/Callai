import type { SupportedLanguageCode } from "@/lib/languages";

export interface UserPreference {
  id: string;
  user_id: number;
  assistant_name: string;
  preferred_language: SupportedLanguageCode;
  preferred_voice: string;
  communication_style: "polite" | "formal" | "friendly" | "concise";
  timezone: string;
  quiet_hours_start: number;
  quiet_hours_end: number;
  require_call_confirmation: boolean;
  default_max_retries: number;
  custom_instructions?: string | null;
  created_at: string;
  updated_at: string;
}

export interface UserPreferenceUpdatePayload {
  assistant_name?: string;
  preferred_language?: SupportedLanguageCode;
  preferred_voice?: string;
  communication_style?: "polite" | "formal" | "friendly" | "concise";
  timezone?: string;
  quiet_hours_start?: number;
  quiet_hours_end?: number;
  require_call_confirmation?: boolean;
  default_max_retries?: number;
  custom_instructions?: string;
}

export interface AssistantActionPreview {
  action_type: string;
  requires_confirmation: boolean;
  can_execute: boolean;
  status: string;
  contact_id?: number | null;
  contact_name?: string | null;
  contact_phone?: string | null;
  language: string;
  timezone: string;
  frequency?: string | null;
  scheduled_time?: string | null;
  days_of_week?: number[] | null;
  day_of_month?: number | null;
  suggested_message_title?: string | null;
  suggested_message_content?: string | null;
  consent_status?: string | null;
  blocking_reason?: string | null;
  data?: Record<string, any> | null;
}

export interface ConversationMessage {
  id: string;
  conversation_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  language: string;
  intent_name?: string | null;
  action_status: string;
  action_preview?: AssistantActionPreview | null;
  created_at: string;
}

export interface ConversationSummary {
  id: string;
  title: string;
  language: string;
  channel: string;
  created_at: string;
  updated_at: string;
}

export interface ConversationDetail extends ConversationSummary {
  messages: ConversationMessage[];
}

export interface AssistantCommandResponse {
  conversation_id: string;
  user_message: ConversationMessage;
  assistant_message: ConversationMessage;
  action_preview?: AssistantActionPreview | null;
}

export interface AssistantConfirmResponse {
  message_id: string;
  action_status: string;
  summary: string;
  created_schedule_id?: number | null;
  created_automation_id?: string | null;
  created_message_id?: number | null;
  created_dispatch_id?: string | null;
}

export interface AssistantVoiceResponse {
  stt_provider: string;
  transcript: string;
  detected_language: SupportedLanguageCode;
  reply_audio_asset_id?: number | null;
  command_result: AssistantCommandResponse;
}

export interface AssistantMemory {
  id: string;
  user_id: number;
  category: "instruction" | "contact_note" | "schedule_rule";
  memory_key: string;
  content: string;
  approved_by_user: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface NotificationItem {
  id: string;
  user_id: number;
  type: string;
  title: string;
  message: string;
  is_read: boolean;
  reference_type?: string | null;
  reference_id?: string | null;
  created_at: string;
}

export interface NotificationListResponse {
  items: NotificationItem[];
  total: number;
  unread_count: number;
}

export interface CallSummary {
  id: string;
  call_log_id: number;
  user_id: number;
  outcome: string;
  sentiment: string;
  summary_text: string;
  action_items: string[];
  follow_up_suggested: boolean;
  follow_up_prompt?: string | null;
  consent_verified: boolean;
  created_at: string;
}

export interface InboundRoute {
  id: string;
  user_id: number;
  phone_number: string;
  language: SupportedLanguageCode;
  greeting_en: string;
  greeting_hi: string;
  greeting_kn: string;
  handoff_phone_number?: string | null;
  answer_mode?: "AI_AFTER_RING" | "ALWAYS_AI" | "VOICEMAIL_ONLY";
  ring_timeout_seconds?: number;
  voicemail_enabled?: boolean;
  enable_recording: boolean;
  ai_disclosure_enabled: boolean;
  is_active: boolean;
  created_at: string;
}

export interface AICapabilityItem {
  provider: string;
  display_name: string;
  configured: boolean;
  model: string;
  circuit_state: string;
  healthy: boolean;
  latency_ms?: number | null;
  consecutive_failures?: number;
  cooldown_remaining_seconds?: number;
  last_error?: string | null;
  last_checked_at?: string | null;
  supports_text?: boolean;
  supports_streaming?: boolean;
  supports_stt?: boolean;
  supports_tts?: boolean;
  supports_realtime_audio?: boolean;
  notes?: string;
}

export interface AICapabilitiesResponse {
  preferred_order: string[];
  providers: AICapabilityItem[];
  checked_at?: string;
}

export interface AIRunProviderResult {
  provider: string;
  display_name: string;
  configured: boolean;
  model: string;
  healthy: boolean;
  chat_ok: boolean;
  circuit_state: string;
  latency_ms?: number | null;
  cooldown_remaining_seconds?: number;
  last_error?: string | null;
  sample_reply?: string | null;
}

export interface AIRunAllResponse {
  preferred_order: string[];
  providers: AICapabilityItem[];
  results: AIRunProviderResult[];
  test_prompt: string;
  test_reply: string;
  test_provider: string;
}

export interface MessageDispatch {
  id: string;
  user_id: number;
  contact_id?: number | null;
  channel: "EMAIL" | "SMS";
  recipient: string;
  subject?: string | null;
  body: string;
  status: string;
  provider_message_id?: string | null;
  error_message?: string | null;
  created_at: string;
}

export interface Workspace {
  id: string;
  owner_user_id: number;
  name: string;
  mode: "personal" | "business";
  default_language: "en" | "hi" | "kn";
  timezone: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CustomerCategory {
  id: string;
  workspace_id: string;
  user_id: number;
  name: string;
  description?: string | null;
  created_at: string;
}

export interface WorkspaceAnalytics {
  workspace_id: string;
  member_count: number;
  category_count: number;
  total_automations: number;
  total_calls: number;
  completed_calls: number;
}

export interface SubscriptionPlan {
  id: string;
  code: string;
  name: string;
  monthly_price_inr: number;
  monthly_call_minutes_limit: number;
  monthly_ai_tokens_limit: number;
  monthly_stt_seconds_limit: number;
  monthly_tts_chars_limit: number;
  storage_mb_limit: number;
  is_active: boolean;
}

export interface Subscription {
  id: string;
  user_id: number;
  plan_id: string;
  status: string;
  auto_renew: boolean;
  started_at: string;
  current_period_end?: string | null;
  plan: SubscriptionPlan;
}

export interface UsageLedgerEntry {
  id: string;
  metric_type: string;
  quantity: number;
  reference_type?: string | null;
  reference_id?: string | null;
  created_at: string;
}

export interface UsageSummary {
  plan: SubscriptionPlan;
  period_start: string;
  ai_tokens_used: number;
  stt_seconds_used: number;
  tts_chars_used: number;
  call_minutes_used: number;
  telephony_calls_used: number;
  storage_mb_used: number;
  recent_entries: UsageLedgerEntry[];
}
