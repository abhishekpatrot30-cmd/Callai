from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field, ConfigDict
from backend.app.core.languages import LANGUAGE_PATTERN
from backend.app.models.call import CallStatus
from backend.app.schemas.contact import ContactResponse
from backend.app.schemas.message import MessageResponse


class AudioAssetSummary(BaseModel):
    id: int
    title: str
    duration_seconds: float
    mime_type: str
    voice_identifier: Optional[str] = None
    is_user_recording: bool

    model_config = ConfigDict(from_attributes=True)


class CallScheduleCreate(BaseModel):
    contact_id: int
    message_id: Optional[int] = None
    audio_asset_id: Optional[int] = None
    scheduled_time: datetime
    timezone: str = Field(default="Asia/Kolkata")
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    voice_identifier: str = Field(default="alloy")
    call_purpose: Optional[str] = Field(default=None, max_length=255)
    ai_instructions: Optional[str] = Field(default=None, max_length=2000)
    consent_confirmed: bool = False
    consent_channel: Optional[str] = None


class CallDialNowRequest(BaseModel):
    contact_id: int
    message_id: Optional[int] = None
    audio_asset_id: Optional[int] = None
    timezone: str = Field(default="Asia/Kolkata")
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    voice_identifier: str = Field(default="alloy")
    call_purpose: Optional[str] = Field(default=None, max_length=255)
    ai_instructions: Optional[str] = Field(default=None, max_length=2000)
    consent_confirmed: bool = False
    consent_channel: Optional[str] = None


class CallScheduleUpdate(BaseModel):
    scheduled_time: Optional[datetime] = None
    timezone: Optional[str] = None
    language: Optional[str] = Field(default=None, pattern=LANGUAGE_PATTERN)
    voice_identifier: Optional[str] = None
    call_purpose: Optional[str] = Field(default=None, max_length=255)
    ai_instructions: Optional[str] = Field(default=None, max_length=2000)
    status: Optional[CallStatus] = None


class CallRescheduleRequest(BaseModel):
    scheduled_time: datetime
    timezone: Optional[str] = None
    reason: Optional[str] = None


class LiveCallComplete(BaseModel):
    contact_id: Optional[int] = None
    recipient_phone: str
    duration_seconds: float = Field(default=0.0, ge=0.0)
    transcript: str
    summary: Optional[str] = None
    action_items: Optional[str] = None
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    status: CallStatus = CallStatus.COMPLETED


class CallScheduleResponse(BaseModel):
    id: int
    user_id: int
    contact_id: int
    message_id: Optional[int] = None
    audio_asset_id: Optional[int] = None
    scheduled_time: datetime
    timezone: str
    status: CallStatus
    language: str
    voice_identifier: str
    call_purpose: Optional[str] = None
    ai_instructions: Optional[str] = None
    attempts_count: int
    max_attempts: int = 3
    telephony_session_id: Optional[str] = None
    rescheduled_from_id: Optional[int] = None
    created_at: datetime
    contact: Optional[ContactResponse] = None
    message: Optional[MessageResponse] = None
    audio_asset: Optional[AudioAssetSummary] = None

    model_config = ConfigDict(from_attributes=True)


class CallLogResponse(BaseModel):
    id: int
    user_id: int
    schedule_id: Optional[int] = None
    contact_id: Optional[int] = None
    message_id: Optional[int] = None
    audio_asset_id: Optional[int] = None
    language: Optional[str] = "en"
    recipient_phone: str
    direction: str = "OUTBOUND"
    telephony_provider: str
    telephony_call_sid: Optional[str] = None
    status: CallStatus
    call_outcome: Optional[str] = None
    call_purpose: Optional[str] = None
    ai_provider_used: Optional[str] = None
    recording_disclosed: bool = False
    voicemail_url: Optional[str] = None
    voicemail_duration_seconds: Optional[float] = None
    voicemail_saved: bool = False
    duration_seconds: float
    failure_reason: Optional[str] = None
    transcript: Optional[str] = None
    summary: Optional[str] = None
    action_items: Optional[str] = None
    started_at: Optional[datetime] = None
    ended_at: Optional[datetime] = None
    created_at: datetime
    contact: Optional[ContactResponse] = None
    message: Optional[MessageResponse] = None
    audio_asset: Optional[AudioAssetSummary] = None
    schedule: Optional[CallScheduleResponse] = None

    model_config = ConfigDict(from_attributes=True)


class CallMetricsResponse(BaseModel):
    total_calls: int
    completed_calls: int
    failed_calls: int
    scheduled_pending: int
    success_rate_percent: float
    total_duration_minutes: float


class ConsentUpdateRequest(BaseModel):
    contact_id: Optional[int] = None
    phone_number: Optional[str] = None
    status: str = Field(..., pattern="^(GRANTED|REVOKED)$")
    consent_type: str = Field(default="OUTBOUND_AI_CALL")
    proof_notes: Optional[str] = None


class ConsentRecordResponse(BaseModel):
    id: int
    user_id: int
    contact_id: Optional[int] = None
    phone_number: str
    consent_type: str
    status: str
    consent_channel: str
    proof_notes: Optional[str] = None
    granted_at: datetime
    revoked_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class WebhookCallback(BaseModel):
    CallSid: str
    CallStatus: str
    Duration: Optional[float] = 0.0
    ErrorMessage: Optional[str] = None
