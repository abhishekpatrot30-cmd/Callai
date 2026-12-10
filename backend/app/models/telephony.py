from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey, Boolean, Float, Index
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class ProviderWebhookEvent(Base):
    __tablename__ = "provider_webhook_events"
    __table_args__ = (
        Index("ix_provider_webhook_sid_event_proc", "call_sid", "event_type", "processed"),
    )

    id = Column(Integer, primary_key=True, index=True)
    provider_name = Column(String(64), nullable=False, index=True) # e.g. "twilio", "exotel", "mock"
    event_type = Column(String(64), nullable=True, index=True) # e.g. "call.completed", "call.ringing"
    call_sid = Column(String(128), nullable=True, index=True)
    payload_json = Column(Text, nullable=False)
    signature = Column(String(255), nullable=True)
    processed = Column(Boolean, default=False, nullable=False)
    processing_notes = Column(Text, nullable=True)
    received_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False, index=True)

class CallAttempt(Base):
    __tablename__ = "call_attempts"

    id = Column(Integer, primary_key=True, index=True)
    schedule_id = Column(Integer, ForeignKey("call_schedules.id", ondelete="CASCADE"), nullable=False, index=True)
    attempt_number = Column(Integer, default=1, nullable=False)
    telephony_provider = Column(String(64), default="mock", nullable=False)
    provider_call_sid = Column(String(128), nullable=True, index=True)
    status = Column(String(64), nullable=False) # e.g. "INITIATING", "QUEUED", "IN_PROGRESS", "COMPLETED", "FAILED"
    error_message = Column(Text, nullable=True)
    attempted_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    ended_at = Column(DateTime(timezone=True), nullable=True)

    schedule = relationship("CallSchedule", back_populates="attempts")
    automation_jobs = relationship("AutomationJob", back_populates="call_attempt")

