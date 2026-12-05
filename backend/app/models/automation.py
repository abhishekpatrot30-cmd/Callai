import enum
import uuid
from datetime import datetime, timezone
from sqlalchemy import (
    Column,
    Integer,
    String,
    Text,
    Float,
    Boolean,
    DateTime,
    Enum,
    ForeignKey,
    JSON,
    Index,
    UniqueConstraint,
    CheckConstraint,
    Uuid,
)
from sqlalchemy.orm import relationship
from backend.app.core.database import Base


class AutomationFrequency(str, enum.Enum):
    ONCE = "ONCE"
    DAILY = "DAILY"
    WEEKLY = "WEEKLY"
    MONTHLY = "MONTHLY"


class AutomationStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    PAUSED = "PAUSED"
    COMPLETED = "COMPLETED"
    CANCELLED = "CANCELLED"
    FAILED = "FAILED"


class AutomationJobStatus(str, enum.Enum):
    PENDING = "PENDING"
    LEASED = "LEASED"
    DISPATCHED = "DISPATCHED"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"
    SKIPPED = "SKIPPED"


class Automation(Base):
    """Recurring or one-time Smart Automation rule owned by a user for a contact."""

    __tablename__ = "automations"
    __table_args__ = (
        UniqueConstraint("user_id", "idempotency_key", name="uq_automations_user_idempotency"),
        Index("ix_automations_user_status_next_run", "user_id", "status", "next_run_at"),
        Index("ix_automations_user_contact", "user_id", "contact_id"),
        CheckConstraint("run_time_hour >= 0 AND run_time_hour <= 23", name="ck_automations_run_hour_range"),
        CheckConstraint("run_time_minute >= 0 AND run_time_minute <= 59", name="ck_automations_run_minute_range"),
        CheckConstraint(
            "day_of_month IS NULL OR (day_of_month >= 1 AND day_of_month <= 31)",
            name="ck_automations_day_of_month_range",
        ),
        CheckConstraint("max_retries >= 0", name="ck_automations_max_retries_nonneg"),
        CheckConstraint("retry_delay_seconds >= 1", name="ck_automations_retry_delay_pos"),
        CheckConstraint("retry_backoff_multiplier >= 1.0", name="ck_automations_retry_backoff_min"),
        CheckConstraint("occurrence_count >= 0", name="ck_automations_occurrence_nonneg"),
        CheckConstraint("max_occurrences IS NULL OR max_occurrences >= 1", name="ck_automations_max_occ_pos"),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False, index=True)
    message_id = Column(Integer, ForeignKey("messages.id", ondelete="SET NULL"), nullable=True, index=True)
    audio_asset_id = Column(Integer, ForeignKey("audio_assets.id", ondelete="SET NULL"), nullable=True, index=True)
    consent_record_id = Column(Integer, ForeignKey("consent_records.id", ondelete="SET NULL"), nullable=True, index=True)

    name = Column(String(255), nullable=False)
    description = Column(Text, nullable=True)

    frequency = Column(
        Enum(AutomationFrequency, name="automation_frequency_enum"),
        nullable=False,
        index=True,
    )
    status = Column(
        Enum(AutomationStatus, name="automation_status_enum"),
        default=AutomationStatus.ACTIVE,
        nullable=False,
        index=True,
    )

    # Scheduling & localization (timestamps stored in UTC; local run window evaluated in timezone)
    timezone = Column(String(64), default="Asia/Kolkata", nullable=False)
    language = Column(String(10), default="en", nullable=False)
    voice_identifier = Column(String(100), default="alloy", nullable=False)

    start_at = Column(DateTime(timezone=True), nullable=False, index=True)
    end_at = Column(DateTime(timezone=True), nullable=True)
    next_run_at = Column(DateTime(timezone=True), nullable=True, index=True)
    last_run_at = Column(DateTime(timezone=True), nullable=True)

    run_time_hour = Column(Integer, default=9, nullable=False)
    run_time_minute = Column(Integer, default=0, nullable=False)
    days_of_week = Column(JSON, nullable=True)  # 0=Mon..6=Sun for WEEKLY automations
    day_of_month = Column(Integer, nullable=True)  # 1..31 for MONTHLY automations
    occurrence_count = Column(Integer, default=0, nullable=False)
    max_occurrences = Column(Integer, nullable=True)

    # Retry policy
    max_retries = Column(Integer, default=3, nullable=False)
    retry_delay_seconds = Column(Integer, default=60, nullable=False)
    retry_backoff_multiplier = Column(Float, default=2.0, nullable=False)

    # Review & Confirmation before execution
    is_approved = Column(Boolean, default=False, nullable=False, index=True)
    approved_at = Column(DateTime(timezone=True), nullable=True)
    approval_notes = Column(Text, nullable=True)

    idempotency_key = Column(String(128), nullable=True, index=True)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    user = relationship("User", back_populates="automations")
    contact = relationship("Contact", back_populates="automations")
    message = relationship("Message")
    audio_asset = relationship("AudioAsset")
    consent_record = relationship("ConsentRecord", back_populates="automations")
    jobs = relationship("AutomationJob", back_populates="automation", cascade="all, delete-orphan")


class AutomationJob(Base):
    """Discrete scheduled execution unit of an Automation with worker leasing and idempotency."""

    __tablename__ = "automation_jobs"
    __table_args__ = (
        Index("ix_automation_jobs_status_sched", "status", "scheduled_for"),
        Index("ix_automation_jobs_status_lease", "status", "lease_expires_at"),
        Index("ix_automation_jobs_user_status", "user_id", "status", "scheduled_for"),
        CheckConstraint("attempt_number >= 0", name="ck_automation_jobs_attempt_nonneg"),
        CheckConstraint("max_retries >= 0", name="ck_automation_jobs_max_retries_nonneg"),
    )

    id = Column(Uuid(as_uuid=True), primary_key=True, default=uuid.uuid4, index=True)
    automation_id = Column(
        Uuid(as_uuid=True),
        ForeignKey("automations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=False, index=True)

    # Links to canonical call execution & compliance records (no duplicate call history/contact data)
    call_schedule_id = Column(Integer, ForeignKey("call_schedules.id", ondelete="SET NULL"), nullable=True, unique=True)
    call_log_id = Column(Integer, ForeignKey("call_logs.id", ondelete="SET NULL"), nullable=True, unique=True)
    call_attempt_id = Column(Integer, ForeignKey("call_attempts.id", ondelete="SET NULL"), nullable=True, index=True)
    consent_record_id = Column(Integer, ForeignKey("consent_records.id", ondelete="SET NULL"), nullable=True, index=True)

    status = Column(
        Enum(AutomationJobStatus, name="automation_job_status_enum"),
        default=AutomationJobStatus.PENDING,
        nullable=False,
        index=True,
    )
    scheduled_for = Column(DateTime(timezone=True), nullable=False, index=True)

    # Retry state
    attempt_number = Column(Integer, default=0, nullable=False)
    max_retries = Column(Integer, default=3, nullable=False)
    next_retry_at = Column(DateTime(timezone=True), nullable=True, index=True)

    # Distributed worker processing lease
    lease_owner = Column(String(128), nullable=True, index=True)
    lease_token = Column(Uuid(as_uuid=True), nullable=True, index=True)
    leased_at = Column(DateTime(timezone=True), nullable=True)
    lease_expires_at = Column(DateTime(timezone=True), nullable=True, index=True)

    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    idempotency_key = Column(String(160), nullable=False, unique=True, index=True)
    last_error = Column(Text, nullable=True)

    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        onupdate=lambda: datetime.now(timezone.utc),
        nullable=False,
    )

    # Relationships
    automation = relationship("Automation", back_populates="jobs")
    user = relationship("User", back_populates="automation_jobs")
    contact = relationship("Contact", back_populates="automation_jobs")
    call_schedule = relationship("CallSchedule", back_populates="automation_job")
    call_log = relationship("CallLog", back_populates="automation_job")
    call_attempt = relationship("CallAttempt", back_populates="automation_jobs")
    consent_record = relationship("ConsentRecord", back_populates="automation_jobs")
