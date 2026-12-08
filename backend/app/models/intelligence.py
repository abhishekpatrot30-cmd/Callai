import uuid
from datetime import datetime, timezone
from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Index, Integer, String, Text, Uuid
from sqlalchemy.orm import relationship

from backend.app.core.database import Base


class AssistantMemory(Base):
    __tablename__ = "assistant_memories"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    category = Column(String(40), default="instruction", nullable=False)  # instruction, contact_note, schedule_rule
    memory_key = Column(String(120), nullable=False)
    content = Column(Text, nullable=False)
    approved_by_user = Column(Boolean, default=True, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False, index=True)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    user = relationship("User", back_populates="memories")


class Notification(Base):
    __tablename__ = "notifications"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    type = Column(String(64), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    message = Column(Text, nullable=False)
    is_read = Column(Boolean, default=False, nullable=False, index=True)
    reference_type = Column(String(64), nullable=True)
    reference_id = Column(String(128), nullable=True)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="notifications")

    __table_args__ = (
        Index("ix_notifications_user_read_created", "user_id", "is_read", "created_at"),
    )


class CallSummary(Base):
    __tablename__ = "call_summaries"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    call_log_id = Column(Integer, ForeignKey("call_logs.id", ondelete="CASCADE"), nullable=False, unique=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)

    outcome = Column(String(48), default="ANSWERED", nullable=False)
    sentiment = Column(String(32), default="neutral", nullable=False)
    summary_text = Column(Text, nullable=False)
    action_items_json = Column(Text, default="[]", nullable=False)
    follow_up_suggested = Column(Boolean, default=False, nullable=False)
    follow_up_prompt = Column(Text, nullable=True)
    consent_verified = Column(Boolean, default=True, nullable=False)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    call_log = relationship("CallLog", back_populates="ai_summary")
    user = relationship("User", back_populates="call_summaries")


class InboundRoute(Base):
    __tablename__ = "inbound_routes"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    phone_number = Column(String(32), nullable=False, unique=True, index=True)
    language = Column(String(10), default="en", nullable=False)
    greeting_en = Column(Text, default="Hello, thank you for calling CallMate AI. Please leave a message after the tone.", nullable=False)
    greeting_hi = Column(Text, default="नमस्ते, कॉलमेट एआई में आपका स्वागत है। कृपया अपना संदेश बोलें।", nullable=False)
    greeting_kn = Column(Text, default="ನಮಸ್ಕಾರ, ಕಾಲ್‌ಮೇಟ್ ಎಐಗೆ ಸ್ವಾಗತ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ತಿಳಿಸಿ.", nullable=False)
    handoff_phone_number = Column(String(32), nullable=True)
    answer_mode = Column(String(32), default="ALWAYS_AI", nullable=False)  # ALWAYS_AI | AI_AFTER_RING | VOICEMAIL_ONLY
    ring_timeout_seconds = Column(Integer, default=15, nullable=False)
    voicemail_enabled = Column(Boolean, default=True, nullable=False)
    enable_recording = Column(Boolean, default=False, nullable=False)
    ai_disclosure_enabled = Column(Boolean, default=True, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="inbound_routes")


class MessageDispatch(Base):
    __tablename__ = "message_dispatches"

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True, index=True)
    channel = Column(String(16), nullable=False, index=True)  # EMAIL | SMS
    recipient = Column(String(255), nullable=False)
    subject = Column(String(255), nullable=True)
    body = Column(Text, nullable=False)
    status = Column(String(24), default="SENT", nullable=False)  # SENT | MOCKED | FAILED
    provider_message_id = Column(String(128), nullable=True)
    error_message = Column(Text, nullable=True)
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="message_dispatches")
