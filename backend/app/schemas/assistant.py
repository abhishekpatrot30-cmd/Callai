import uuid
from datetime import datetime
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, ConfigDict, Field, field_validator

from backend.app.core.languages import LANGUAGE_PATTERN, LANGUAGE_WITH_AUTO_PATTERN, SUPPORTED_LANGUAGES_SET
from backend.app.schemas.automation import validate_iana_timezone


SUPPORTED_LANGUAGES = SUPPORTED_LANGUAGES_SET
SUPPORTED_STYLES = {"polite", "formal", "friendly", "concise"}


class UserPreferenceResponse(BaseModel):
    id: uuid.UUID
    user_id: int
    assistant_name: str
    preferred_language: str
    preferred_voice: str
    communication_style: str
    timezone: str
    quiet_hours_start: int
    quiet_hours_end: int
    require_call_confirmation: bool
    default_max_retries: int
    custom_instructions: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class UserPreferenceUpdate(BaseModel):
    assistant_name: Optional[str] = Field(default=None, min_length=1, max_length=80)
    preferred_language: Optional[str] = Field(default=None, pattern=LANGUAGE_PATTERN)
    preferred_voice: Optional[str] = Field(default=None, min_length=1, max_length=64)
    communication_style: Optional[str] = Field(default=None, pattern="^(polite|formal|friendly|concise)$")
    timezone: Optional[str] = Field(default=None, min_length=1, max_length=64)
    quiet_hours_start: Optional[int] = Field(default=None, ge=0, le=23)
    quiet_hours_end: Optional[int] = Field(default=None, ge=0, le=23)
    require_call_confirmation: Optional[bool] = None
    default_max_retries: Optional[int] = Field(default=None, ge=0, le=10)
    custom_instructions: Optional[str] = Field(default=None, max_length=1000)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        return validate_iana_timezone(value)


class AssistantCommandRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    conversation_id: Optional[uuid.UUID] = None
    language: Optional[str] = Field(default=None, pattern=LANGUAGE_WITH_AUTO_PATTERN)
    timezone: Optional[str] = Field(default=None, max_length=64)

    @field_validator("timezone")
    @classmethod
    def validate_timezone(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return value
        return validate_iana_timezone(value)


class AssistantConfirmRequest(BaseModel):
    message_id: uuid.UUID
    confirmed: bool
    override_contact_id: Optional[int] = None
    override_message_text: Optional[str] = Field(default=None, max_length=1500)
    override_scheduled_time: Optional[datetime] = None


class AssistantActionPreview(BaseModel):
    action_type: str  # SCHEDULE_CALL, CREATE_AUTOMATION, LIST_UPCOMING_CALLS, EXPLAIN_FAILED_CALL, FIND_CONTACT, DRAFT_MESSAGE, HELP
    requires_confirmation: bool = False
    can_execute: bool = False
    status: str = "NONE"
    contact_id: Optional[int] = None
    contact_name: Optional[str] = None
    contact_phone: Optional[str] = None
    language: str = "en"
    timezone: str = "Asia/Kolkata"
    frequency: Optional[str] = None
    scheduled_time: Optional[datetime] = None
    days_of_week: Optional[List[int]] = None
    day_of_month: Optional[int] = None
    suggested_message_title: Optional[str] = None
    suggested_message_content: Optional[str] = None
    consent_status: Optional[str] = None
    blocking_reason: Optional[str] = None
    data: Optional[Dict[str, Any]] = None


class ConversationMessageResponse(BaseModel):
    id: uuid.UUID
    conversation_id: uuid.UUID
    role: str
    content: str
    language: str
    intent_name: Optional[str] = None
    action_status: str
    action_preview: Optional[Dict[str, Any]] = None
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ConversationSummaryResponse(BaseModel):
    id: uuid.UUID
    title: str
    language: str
    channel: str
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ConversationDetailResponse(ConversationSummaryResponse):
    messages: List[ConversationMessageResponse] = Field(default_factory=list)


class AssistantCommandResponse(BaseModel):
    conversation_id: uuid.UUID
    user_message: ConversationMessageResponse
    assistant_message: ConversationMessageResponse
    action_preview: Optional[AssistantActionPreview] = None


class AssistantConfirmResponse(BaseModel):
    message_id: uuid.UUID
    action_status: str
    summary: str
    created_schedule_id: Optional[int] = None
    created_automation_id: Optional[uuid.UUID] = None
    created_message_id: Optional[int] = None
    created_dispatch_id: Optional[uuid.UUID] = None
