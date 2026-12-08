import re
import uuid
from datetime import datetime, timezone
from typing import Optional, List
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones
from pydantic import BaseModel, Field, ConfigDict, field_validator, model_validator

from backend.app.core.languages import LANGUAGE_PATTERN
from backend.app.models.automation import (
    AutomationFrequency,
    AutomationStatus,
    AutomationJobStatus,
)
from backend.app.models.call import CallStatus

IANA_FALLBACK_REGEX = re.compile(
    r"^(UTC|GMT|Etc/GMT([+-](1[0-4]|[0-9]))?|"
    r"(Africa|America|Antarctica|Arctic|Asia|Atlantic|Australia|Europe|Indian|Pacific)"
    r"/[A-Za-z][A-Za-z0-9_+-]*(/[A-Za-z][A-Za-z0-9_+-]*)?)$"
)


def validate_iana_timezone(value: str) -> str:
    tz_name = (value or "").strip()
    if tz_name.upper() in ("IST", "INDIA STANDARD TIME", "INDIA STANDARD TIME (IST)"):
        tz_name = "Asia/Kolkata"
    if not tz_name or len(tz_name) > 64:
        raise ValueError("Timezone must be a non-empty IANA time zone string.")

    system_zones = available_timezones()
    if system_zones:
        if tz_name not in system_zones:
            try:
                ZoneInfo(tz_name)
            except (ZoneInfoNotFoundError, KeyError, ValueError) as exc:
                raise ValueError(f"Unknown IANA timezone: '{tz_name}'") from exc
        return tz_name

    # Fallback validation on environments without system tzdata (e.g. minimal Windows)
    if not IANA_FALLBACK_REGEX.match(tz_name):
        raise ValueError(f"Invalid IANA timezone format: '{tz_name}'")
    return tz_name


def normalize_utc_datetime(value: Optional[datetime]) -> Optional[datetime]:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


class AutomationBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=2000)
    contact_id: int = Field(..., gt=0)
    message_id: Optional[int] = Field(default=None, gt=0)
    audio_asset_id: Optional[int] = Field(default=None, gt=0)
    consent_record_id: Optional[int] = Field(default=None, gt=0)

    frequency: AutomationFrequency
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    voice_identifier: str = Field(default="alloy", min_length=1, max_length=100)

    start_at: datetime
    end_at: Optional[datetime] = None
    run_time_hour: int = Field(default=9, ge=0, le=23)
    run_time_minute: int = Field(default=0, ge=0, le=59)
    days_of_week: Optional[List[int]] = None
    day_of_month: Optional[int] = Field(default=None, ge=1, le=31)
    max_occurrences: Optional[int] = Field(default=None, ge=1)

    max_retries: int = Field(default=3, ge=0, le=10)
    retry_delay_seconds: int = Field(default=60, ge=1, le=86400)
    retry_backoff_multiplier: float = Field(default=2.0, ge=1.0, le=10.0)
    idempotency_key: Optional[str] = Field(default=None, min_length=1, max_length=128)

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, v: str) -> str:
        return validate_iana_timezone(v)

    @field_validator("start_at", "end_at")
    @classmethod
    def check_utc_timestamps(cls, v: Optional[datetime]) -> Optional[datetime]:
        return normalize_utc_datetime(v)

    @field_validator("days_of_week")
    @classmethod
    def check_days_of_week(cls, v: Optional[List[int]]) -> Optional[List[int]]:
        if v is None:
            return None
        for d in v:
            if d < 0 or d > 6:
                raise ValueError("days_of_week entries must be integers between 0 (Monday) and 6 (Sunday).")
        return sorted(set(v))

    @model_validator(mode="after")
    def validate_schedule_configuration(self):
        if self.end_at is not None and self.end_at <= self.start_at:
            raise ValueError("end_at must be strictly after start_at.")

        if self.frequency == AutomationFrequency.WEEKLY:
            if not self.days_of_week:
                raise ValueError("WEEKLY automations require at least one day in days_of_week (0..6).")
            if self.day_of_month is not None:
                raise ValueError("day_of_month is only allowed for MONTHLY automations.")
        elif self.frequency == AutomationFrequency.MONTHLY:
            if self.day_of_month is None:
                raise ValueError("MONTHLY automations require day_of_month (1..31).")
            if self.days_of_week:
                raise ValueError("days_of_week is only allowed for WEEKLY automations.")
        elif self.frequency == AutomationFrequency.DAILY:
            if self.days_of_week:
                raise ValueError("days_of_week is only allowed for WEEKLY automations.")
            if self.day_of_month is not None:
                raise ValueError("day_of_month is only allowed for MONTHLY automations.")
        elif self.frequency == AutomationFrequency.ONCE:
            if self.days_of_week:
                raise ValueError("ONCE automations cannot specify days_of_week.")
            if self.day_of_month is not None:
                raise ValueError("ONCE automations cannot specify day_of_month.")
            if self.max_occurrences is not None and self.max_occurrences != 1:
                raise ValueError("ONCE automations cannot have max_occurrences other than 1.")

        return self


class AutomationCreate(AutomationBase):
    confirm_execution: bool = Field(
        default=False,
        description="Explicit user confirmation to approve and activate automation immediately.",
    )
    approval_notes: Optional[str] = Field(default=None, max_length=1000)


class AutomationApproveRequest(BaseModel):
    confirmed: bool = Field(..., description="Must be true to confirm reviewed configuration before execution.")
    approval_notes: Optional[str] = Field(default=None, max_length=1000)


class AutomationContactSummary(BaseModel):
    id: int
    name: str
    phone: str
    preferred_language: str

    model_config = ConfigDict(from_attributes=True)


class AutomationMessageSummary(BaseModel):
    id: int
    title: str
    content: str
    language: str

    model_config = ConfigDict(from_attributes=True)


class AutomationCallLogSummary(BaseModel):
    id: int
    status: CallStatus
    duration_seconds: float
    telephony_provider: str
    telephony_call_sid: Optional[str] = None
    failure_reason: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AutomationUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=255)
    description: Optional[str] = Field(default=None, max_length=2000)
    message_id: Optional[int] = Field(default=None, gt=0)
    audio_asset_id: Optional[int] = Field(default=None, gt=0)
    consent_record_id: Optional[int] = Field(default=None, gt=0)
    status: Optional[AutomationStatus] = None
    frequency: Optional[AutomationFrequency] = None
    timezone: Optional[str] = Field(default=None, min_length=1, max_length=64)
    language: Optional[str] = Field(default=None, pattern=LANGUAGE_PATTERN)
    voice_identifier: Optional[str] = Field(default=None, min_length=1, max_length=100)
    start_at: Optional[datetime] = None
    end_at: Optional[datetime] = None
    run_time_hour: Optional[int] = Field(default=None, ge=0, le=23)
    run_time_minute: Optional[int] = Field(default=None, ge=0, le=59)
    days_of_week: Optional[List[int]] = None
    day_of_month: Optional[int] = Field(default=None, ge=1, le=31)
    max_occurrences: Optional[int] = Field(default=None, ge=1)
    max_retries: Optional[int] = Field(default=None, ge=0, le=10)
    retry_delay_seconds: Optional[int] = Field(default=None, ge=1, le=86400)
    retry_backoff_multiplier: Optional[float] = Field(default=None, ge=1.0, le=10.0)

    @field_validator("timezone")
    @classmethod
    def check_timezone(cls, v: Optional[str]) -> Optional[str]:
        return validate_iana_timezone(v) if v is not None else None

    @field_validator("start_at", "end_at")
    @classmethod
    def check_utc_timestamps(cls, v: Optional[datetime]) -> Optional[datetime]:
        return normalize_utc_datetime(v)

    @field_validator("days_of_week")
    @classmethod
    def check_days_of_week(cls, v: Optional[List[int]]) -> Optional[List[int]]:
        if v is None:
            return None
        for d in v:
            if d < 0 or d > 6:
                raise ValueError("days_of_week entries must be integers between 0 (Monday) and 6 (Sunday).")
        return sorted(set(v))

    @model_validator(mode="after")
    def check_update_consistency(self):
        if self.start_at is not None and self.end_at is not None and self.end_at <= self.start_at:
            raise ValueError("end_at must be strictly after start_at.")
        if self.frequency == AutomationFrequency.WEEKLY and self.days_of_week is not None and len(self.days_of_week) == 0:
            raise ValueError("WEEKLY automations require at least one day in days_of_week.")
        return self


class AutomationResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    contact_id: int
    message_id: Optional[int] = None
    audio_asset_id: Optional[int] = None
    consent_record_id: Optional[int] = None
    name: str
    description: Optional[str] = None
    frequency: AutomationFrequency
    status: AutomationStatus
    timezone: str
    language: str
    voice_identifier: str
    start_at: datetime
    end_at: Optional[datetime] = None
    next_run_at: Optional[datetime] = None
    last_run_at: Optional[datetime] = None
    run_time_hour: int
    run_time_minute: int
    days_of_week: Optional[List[int]] = None
    day_of_month: Optional[int] = None
    occurrence_count: int
    max_occurrences: Optional[int] = None
    max_retries: int
    retry_delay_seconds: int
    retry_backoff_multiplier: float
    is_approved: bool = False
    approved_at: Optional[datetime] = None
    approval_notes: Optional[str] = None
    idempotency_key: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    contact: Optional[AutomationContactSummary] = None
    message: Optional[AutomationMessageSummary] = None

    model_config = ConfigDict(from_attributes=True)


class AutomationListResponse(BaseModel):
    items: List[AutomationResponse]
    total: int
    skip: int
    limit: int
    has_more: bool


class AutomationMetricsResponse(BaseModel):
    total_automations: int
    active_automations: int
    paused_automations: int
    completed_automations: int
    cancelled_automations: int
    pending_approval_automations: int
    total_jobs: int
    pending_jobs: int
    completed_jobs: int
    failed_jobs: int
    cancelled_jobs: int
    success_rate_percent: float
    total_call_duration_minutes: float


class AutomationWorkerMetricsResponse(BaseModel):
    leased_jobs: int
    dispatched_jobs: int
    pending_due_jobs: int
    expired_leases_pending_recovery: int
    retried_jobs: int
    calling_window_start_hour: int
    calling_window_end_hour: int
    enforce_calling_window: bool
    runtime_counters: dict


class AutomationJobRetryRequest(BaseModel):
    scheduled_for: Optional[datetime] = None
    reason: Optional[str] = Field(default=None, max_length=500)

    @field_validator("scheduled_for")
    @classmethod
    def check_retry_scheduled_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        return normalize_utc_datetime(v)


class AutomationJobCreate(BaseModel):
    automation_id: uuid.UUID
    contact_id: int = Field(..., gt=0)
    scheduled_for: datetime
    max_retries: int = Field(default=3, ge=0, le=10)
    idempotency_key: str = Field(..., min_length=1, max_length=160)
    consent_record_id: Optional[int] = Field(default=None, gt=0)

    @field_validator("scheduled_for")
    @classmethod
    def check_scheduled_for_utc(cls, v: datetime) -> datetime:
        normalized = normalize_utc_datetime(v)
        if normalized is None:
            raise ValueError("scheduled_for is required.")
        return normalized


class AutomationJobLeaseAcquire(BaseModel):
    lease_owner: str = Field(..., min_length=1, max_length=128)
    lease_duration_seconds: int = Field(default=120, ge=15, le=3600)


class AutomationJobUpdate(BaseModel):
    status: Optional[AutomationJobStatus] = None
    call_schedule_id: Optional[int] = Field(default=None, gt=0)
    call_log_id: Optional[int] = Field(default=None, gt=0)
    call_attempt_id: Optional[int] = Field(default=None, gt=0)
    consent_record_id: Optional[int] = Field(default=None, gt=0)
    attempt_number: Optional[int] = Field(default=None, ge=0)
    next_retry_at: Optional[datetime] = None
    last_error: Optional[str] = Field(default=None, max_length=4000)

    @field_validator("next_retry_at")
    @classmethod
    def check_next_retry_utc(cls, v: Optional[datetime]) -> Optional[datetime]:
        return normalize_utc_datetime(v)


class AutomationJobResponse(BaseModel):
    id: uuid.UUID
    automation_id: uuid.UUID
    user_id: int
    contact_id: int
    call_schedule_id: Optional[int] = None
    call_log_id: Optional[int] = None
    call_attempt_id: Optional[int] = None
    consent_record_id: Optional[int] = None
    status: AutomationJobStatus
    scheduled_for: datetime
    attempt_number: int
    max_retries: int
    next_retry_at: Optional[datetime] = None
    lease_owner: Optional[str] = None
    lease_token: Optional[uuid.UUID] = None
    leased_at: Optional[datetime] = None
    lease_expires_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    completed_at: Optional[datetime] = None
    idempotency_key: str
    last_error: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    call_log: Optional[AutomationCallLogSummary] = None

    model_config = ConfigDict(from_attributes=True)


class AutomationJobListResponse(BaseModel):
    items: List[AutomationJobResponse]
    total: int
    skip: int
    limit: int
    has_more: bool
