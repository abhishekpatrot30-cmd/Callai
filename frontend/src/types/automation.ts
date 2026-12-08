import type { SupportedLanguageCode } from "@/lib/languages";

export type AutomationFrequency = "ONCE" | "DAILY" | "WEEKLY" | "MONTHLY";

export type AutomationStatus =
  | "ACTIVE"
  | "PAUSED"
  | "COMPLETED"
  | "CANCELLED"
  | "FAILED";

export type AutomationJobStatus =
  | "PENDING"
  | "LEASED"
  | "DISPATCHED"
  | "COMPLETED"
  | "FAILED"
  | "CANCELLED"
  | "SKIPPED";

export interface AutomationContactSummary {
  id: number;
  name: string;
  phone: string;
  preferred_language: string;
}

export interface AutomationMessageSummary {
  id: number;
  title: string;
  content: string;
  language: string;
}

export interface AutomationCallLogSummary {
  id: number;
  status: string;
  duration_seconds: number;
  telephony_provider: string;
  telephony_call_sid?: string | null;
  failure_reason?: string | null;
  created_at: string;
}

export interface Automation {
  id: string;
  user_id: number;
  contact_id: number;
  message_id?: number | null;
  audio_asset_id?: number | null;
  consent_record_id?: number | null;
  name: string;
  description?: string | null;
  frequency: AutomationFrequency;
  status: AutomationStatus;
  timezone: string;
  language: SupportedLanguageCode | string;
  voice_identifier: string;
  start_at: string;
  end_at?: string | null;
  next_run_at?: string | null;
  last_run_at?: string | null;
  run_time_hour: number;
  run_time_minute: number;
  days_of_week?: number[] | null;
  day_of_month?: number | null;
  occurrence_count: number;
  max_occurrences?: number | null;
  max_retries: number;
  retry_delay_seconds: number;
  retry_backoff_multiplier: number;
  is_approved: boolean;
  approved_at?: string | null;
  approval_notes?: string | null;
  idempotency_key?: string | null;
  created_at: string;
  updated_at: string;
  contact?: AutomationContactSummary | null;
  message?: AutomationMessageSummary | null;
}

export interface AutomationCreatePayload {
  name: string;
  description?: string | null;
  contact_id: number;
  message_id?: number | null;
  audio_asset_id?: number | null;
  consent_record_id?: number | null;
  frequency: AutomationFrequency;
  timezone: string;
  language: SupportedLanguageCode;
  voice_identifier: string;
  start_at: string;
  end_at?: string | null;
  run_time_hour: number;
  run_time_minute: number;
  days_of_week?: number[] | null;
  day_of_month?: number | null;
  max_occurrences?: number | null;
  max_retries: number;
  retry_delay_seconds: number;
  retry_backoff_multiplier: number;
  idempotency_key?: string | null;
  confirm_execution: boolean;
  approval_notes?: string | null;
}

export interface AutomationListResponse {
  items: Automation[];
  total: number;
  skip: number;
  limit: number;
  has_more: boolean;
}

export interface AutomationMetrics {
  total_automations: number;
  active_automations: number;
  paused_automations: number;
  completed_automations: number;
  cancelled_automations: number;
  pending_approval_automations: number;
  total_jobs: number;
  pending_jobs: number;
  completed_jobs: number;
  failed_jobs: number;
  cancelled_jobs: number;
  success_rate_percent: number;
  total_call_duration_minutes: number;
}

export interface AutomationWorkerMetrics {
  leased_jobs: number;
  dispatched_jobs: number;
  pending_due_jobs: number;
  expired_leases_pending_recovery: number;
  retried_jobs: number;
  calling_window_start_hour: number;
  calling_window_end_hour: number;
  enforce_calling_window: boolean;
  runtime_counters: Record<string, any>;
}

export interface AutomationJob {
  id: string;
  automation_id: string;
  user_id: number;
  contact_id: number;
  call_schedule_id?: number | null;
  call_log_id?: number | null;
  call_attempt_id?: number | null;
  consent_record_id?: number | null;
  status: AutomationJobStatus;
  scheduled_for: string;
  attempt_number: number;
  max_retries: number;
  next_retry_at?: string | null;
  lease_owner?: string | null;
  lease_token?: string | null;
  leased_at?: string | null;
  lease_expires_at?: string | null;
  started_at?: string | null;
  completed_at?: string | null;
  idempotency_key: string;
  last_error?: string | null;
  created_at: string;
  updated_at: string;
  call_log?: AutomationCallLogSummary | null;
}

export interface AutomationJobListResponse {
  items: AutomationJob[];
  total: number;
  skip: number;
  limit: number;
  has_more: boolean;
}
