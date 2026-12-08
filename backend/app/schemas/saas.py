import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.core.languages import LANGUAGE_PATTERN
from backend.app.schemas.automation import validate_iana_timezone


class WorkspaceCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=160)
    mode: str = Field(default="business", pattern="^(personal|business)$")
    default_language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    timezone: str = Field(default="Asia/Kolkata", min_length=1, max_length=64)

    @field_validator("timezone")
    @classmethod
    def check_tz(cls, v: str) -> str:
        return validate_iana_timezone(v)


class WorkspaceResponse(BaseModel):
    id: uuid.UUID
    owner_user_id: int
    name: str
    mode: str
    default_language: str
    timezone: str
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WorkspaceMemberAdd(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    role: str = Field(default="MEMBER", pattern="^(ADMIN|MEMBER)$")


class WorkspaceMemberResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    user_id: int
    role: str
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class CustomerCategoryCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(default=None, max_length=500)


class CustomerCategoryResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    user_id: int
    name: str
    description: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class WorkspaceAnalyticsResponse(BaseModel):
    workspace_id: uuid.UUID
    member_count: int
    category_count: int
    total_automations: int
    total_calls: int
    completed_calls: int


class SubscriptionPlanResponse(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    monthly_price_inr: int
    monthly_call_minutes_limit: int
    monthly_ai_tokens_limit: int
    monthly_stt_seconds_limit: int
    monthly_tts_chars_limit: int
    storage_mb_limit: int
    is_active: bool

    model_config = ConfigDict(from_attributes=True)


class SubscriptionPlanUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1, max_length=100)
    monthly_price_inr: Optional[int] = Field(default=None, ge=0)
    monthly_call_minutes_limit: Optional[int] = Field(default=None, ge=1)
    monthly_ai_tokens_limit: Optional[int] = Field(default=None, ge=100)
    monthly_stt_seconds_limit: Optional[int] = Field(default=None, ge=10)
    monthly_tts_chars_limit: Optional[int] = Field(default=None, ge=100)
    storage_mb_limit: Optional[int] = Field(default=None, ge=1)
    is_active: Optional[bool] = None


class SubscriptionResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    plan_id: uuid.UUID
    status: str
    auto_renew: bool
    started_at: datetime
    current_period_end: Optional[datetime] = None
    plan: SubscriptionPlanResponse

    model_config = ConfigDict(from_attributes=True)


class SelectPlanRequest(BaseModel):
    plan_code: str = Field(..., min_length=2, max_length=40)


class UsageLedgerEntryResponse(BaseModel):
    id: uuid.UUID
    metric_type: str
    quantity: float
    reference_type: Optional[str] = None
    reference_id: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UsageSummaryResponse(BaseModel):
    plan: SubscriptionPlanResponse
    period_start: datetime
    ai_tokens_used: float
    stt_seconds_used: float
    tts_chars_used: float
    call_minutes_used: float
    telephony_calls_used: int
    storage_mb_used: float
    recent_entries: List[UsageLedgerEntryResponse] = Field(default_factory=list)


class AdminMonitoringResponse(BaseModel):
    active_users: int
    automation_jobs_by_status: Dict[str, int]
    calls_completed: int
    calls_failed: int
    webhook_events_total: int
    webhook_events_processed: int
    usage_totals: Dict[str, float]
    subscriptions_by_plan: Dict[str, int]
    redis_status: str
    worker_runtime_counters: Dict[str, Any]
