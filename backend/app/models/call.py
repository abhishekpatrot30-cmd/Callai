import enum
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, Integer, String, DateTime, ForeignKey, Enum, Text, Float, Index
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class CallStatus(str, enum.Enum):
    SCHEDULED = "SCHEDULED"
    QUEUED = "QUEUED"
    INITIATING = "INITIATING"
    IN_PROGRESS = "IN_PROGRESS"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"

class CallSchedule(Base):
    __tablename__ = "call_schedules"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False, index=True)
    message_id = Column(Integer, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    audio_asset_id = Column(Integer, ForeignKey("audio_assets.id", ondelete="SET NULL"), nullable=True)
    
    # Schedule Parameters
    scheduled_time = Column(DateTime(timezone=True), nullable=False, index=True)
    timezone = Column(String(64), default="Asia/Kolkata", nullable=False)
    status = Column(Enum(CallStatus), default=CallStatus.SCHEDULED, nullable=False, index=True)
    
    # Voice, Purpose & Language
    language = Column(String(10), default="en", nullable=False)
    voice_identifier = Column(String(100), default="alloy", nullable=False)
    call_purpose = Column(String(255), nullable=True)
    ai_instructions = Column(Text, nullable=True)
    
    # Retries, rescheduling, and provider link
    attempts_count = Column(Integer, default=0, nullable=False)
    max_attempts = Column(Integer, default=3, nullable=False)
    next_retry_at = Column(DateTime(timezone=True), nullable=True, index=True)
    telephony_session_id = Column(String(128), nullable=True, index=True)
    rescheduled_from_id = Column(Integer, ForeignKey("call_schedules.id", ondelete="SET NULL"), nullable=True)
    
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="schedules")
    contact = relationship("Contact", back_populates="schedules")
    message = relationship("Message", back_populates="schedules")
    audio_asset = relationship("AudioAsset", back_populates="schedules")
    call_log = relationship("CallLog", back_populates="schedule", uselist=False)
    attempts = relationship("CallAttempt", back_populates="schedule", cascade="all, delete-orphan")
    automation_job = relationship("AutomationJob", back_populates="call_schedule", uselist=False)

class CallLog(Base):
    __tablename__ = "call_logs"
    __table_args__ = (
        Index("ix_call_logs_user_created", "user_id", "created_at"),
        Index("ix_call_logs_user_status", "user_id", "status"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    schedule_id = Column(Integer, ForeignKey("call_schedules.id", ondelete="SET NULL"), nullable=True, unique=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True)
    message_id = Column(Integer, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True)
    audio_asset_id = Column(Integer, ForeignKey("audio_assets.id", ondelete="SET NULL"), nullable=True)
    language = Column(String(10), default="en", nullable=True)
    
    # Telephony Details
    direction = Column(String(16), default="OUTBOUND", nullable=False, index=True)
    recipient_phone = Column(String(32), nullable=False)
    telephony_provider = Column(String(64), default="mock", nullable=False)
    telephony_call_sid = Column(String(128), nullable=True, index=True)
    
    status = Column(Enum(CallStatus), default=CallStatus.COMPLETED, nullable=False, index=True)
    call_outcome = Column(String(32), nullable=True, index=True)
    call_purpose = Column(String(255), nullable=True)
    ai_provider_used = Column(String(64), nullable=True)
    recording_disclosed = Column(Boolean, default=False, nullable=False)
    voicemail_url = Column(Text, nullable=True)
    voicemail_duration_seconds = Column(Float, nullable=True)
    voicemail_saved = Column(Boolean, default=False, nullable=False, index=True)
    duration_seconds = Column(Float, default=0.0, nullable=False)
    failure_reason = Column(Text, nullable=True)
    
    # AI Transcription & Summary
    transcript = Column(Text, nullable=True)
    summary = Column(Text, nullable=True)
    action_items = Column(Text, nullable=True) # JSON serialized list of follow-ups
    
    started_at = Column(DateTime(timezone=True), nullable=True)
    ended_at = Column(DateTime(timezone=True), nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="call_logs")
    schedule = relationship("CallSchedule", back_populates="call_log")
    contact = relationship("Contact", back_populates="call_logs")
    message = relationship("Message", back_populates="call_logs")
    audio_asset = relationship("AudioAsset")
    automation_job = relationship("AutomationJob", back_populates="call_log", uselist=False)
    ai_summary = relationship("CallSummary", back_populates="call_log", uselist=False, cascade="all, delete-orphan")
