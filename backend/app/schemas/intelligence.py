import uuid
from datetime import datetime
from typing import List, Optional
from pydantic import BaseModel, ConfigDict, Field
from backend.app.core.languages import LANGUAGE_PATTERN


class AssistantMemoryCreate(BaseModel):
    category: str = Field(default="instruction", pattern="^(instruction|contact_note|schedule_rule)$")
    memory_key: str = Field(..., min_length=1, max_length=120)
    content: str = Field(..., min_length=1, max_length=2000)
    approved_by_user: bool = True


class AssistantMemoryUpdate(BaseModel):
    category: Optional[str] = Field(default=None, pattern="^(instruction|contact_note|schedule_rule)$")
    memory_key: Optional[str] = Field(default=None, min_length=1, max_length=120)
    content: Optional[str] = Field(default=None, min_length=1, max_length=2000)
    is_active: Optional[bool] = None


class AssistantMemoryResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    category: str
    memory_key: str
    content: str
    approved_by_user: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    type: str
    title: str
    message: str
    is_read: bool
    reference_type: Optional[str] = None
    reference_id: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class NotificationListResponse(BaseModel):
    items: List[NotificationResponse]
    total: int
    unread_count: int


class CallSummaryResponse(BaseModel):
    id: uuid.UUID
    call_log_id: int
    user_id: int
    outcome: str
    sentiment: str
    summary_text: str
    action_items: List[str]
    follow_up_suggested: bool
    follow_up_prompt: Optional[str] = None
    consent_verified: bool
    created_at: datetime


class InboundRouteCreate(BaseModel):
    phone_number: str = Field(..., min_length=7, max_length=32)
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    greeting_en: Optional[str] = Field(default=None, max_length=500)
    greeting_hi: Optional[str] = Field(default=None, max_length=500)
    greeting_kn: Optional[str] = Field(default=None, max_length=500)
    handoff_phone_number: Optional[str] = Field(default=None, max_length=32)
    answer_mode: str = Field(default="ALWAYS_AI", pattern="^(AI_AFTER_RING|ALWAYS_AI|VOICEMAIL_ONLY)$")
    ring_timeout_seconds: int = Field(default=15, ge=5, le=60)
    voicemail_enabled: bool = True
    enable_recording: bool = False
    ai_disclosure_enabled: bool = True


class InboundRouteUpdate(BaseModel):
    language: Optional[str] = Field(default=None, pattern=LANGUAGE_PATTERN)
    greeting_en: Optional[str] = Field(default=None, max_length=500)
    greeting_hi: Optional[str] = Field(default=None, max_length=500)
    greeting_kn: Optional[str] = Field(default=None, max_length=500)
    handoff_phone_number: Optional[str] = Field(default=None, max_length=32)
    answer_mode: Optional[str] = Field(default=None, pattern="^(AI_AFTER_RING|ALWAYS_AI|VOICEMAIL_ONLY)$")
    ring_timeout_seconds: Optional[int] = Field(default=None, ge=5, le=60)
    voicemail_enabled: Optional[bool] = None
    enable_recording: Optional[bool] = None
    ai_disclosure_enabled: Optional[bool] = None
    is_active: Optional[bool] = None


class InboundRouteResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    phone_number: str
    language: str
    greeting_en: str
    greeting_hi: str
    greeting_kn: str
    handoff_phone_number: Optional[str] = None
    answer_mode: str = "ALWAYS_AI"
    ring_timeout_seconds: int = 15
    voicemail_enabled: bool = True
    enable_recording: bool = False
    ai_disclosure_enabled: bool = True
    is_active: bool
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class MessageDispatchResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    contact_id: Optional[int] = None
    channel: str
    recipient: str
    subject: Optional[str] = None
    body: str
    status: str
    provider_message_id: Optional[str] = None
    error_message: Optional[str] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)
