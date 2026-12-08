import enum
from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Boolean, DateTime, Enum, Text
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class UserRole(str, enum.Enum):
    USER = "USER"
    ADMIN = "ADMIN"
    SUPERADMIN = "SUPERADMIN"

class UserStatus(str, enum.Enum):
    ACTIVE = "ACTIVE"
    SUSPENDED = "SUSPENDED"
    PENDING_VERIFICATION = "PENDING_VERIFICATION"

class User(Base):
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, index=True, nullable=False)
    phone = Column(String(32), unique=True, index=True, nullable=True)
    hashed_password = Column(String(255), nullable=False)
    full_name = Column(String(255), nullable=False)
    
    # RBAC & Status
    role = Column(Enum(UserRole), default=UserRole.USER, nullable=False)
    custom_role = Column(String(64), nullable=True) # e.g. "Operations Manager", "Support Admin", "Billing Admin"
    allowed_modules = Column(Text, nullable=True) # JSON list e.g. '["Dashboard", "Calls", "Users"]'
    status = Column(Enum(UserStatus), default=UserStatus.ACTIVE, nullable=False)
    token_version = Column(Integer, default=1, server_default="1", nullable=False)
    is_verified = Column(Boolean, default=True, nullable=False)
    email_verified = Column(Boolean, default=False, nullable=False)
    phone_verified = Column(Boolean, default=False, nullable=False)
    onboarding_completed = Column(Boolean, default=False, nullable=False)
    
    # Preferences
    preferred_language = Column(String(10), default="en", nullable=False) # 'en', 'hi', 'kn'
    preferred_voice = Column(String(64), default="alloy", nullable=False) # 'alloy', 'kavya', 'aarav', 'custom'
    timezone = Column(String(64), default="Asia/Kolkata", nullable=False)
    notification_preferences = Column(Text, default='{"email": true, "sms": false, "in_app": true}', nullable=False)
    allow_profile_sharing = Column(Boolean, default=False, nullable=False) # Opt-in for contact discovery
    
    # Audit timestamps
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)
    last_login_at = Column(DateTime(timezone=True), nullable=True)

    # Relationships
    contacts = relationship("Contact", back_populates="user", cascade="all, delete-orphan")
    messages = relationship("Message", back_populates="user", cascade="all, delete-orphan")
    audio_assets = relationship("AudioAsset", back_populates="user", cascade="all, delete-orphan")
    schedules = relationship("CallSchedule", back_populates="user", cascade="all, delete-orphan")
    call_logs = relationship("CallLog", back_populates="user", cascade="all, delete-orphan")
    verification_codes = relationship("VerificationCode", back_populates="user", cascade="all, delete-orphan")
    automations = relationship("Automation", back_populates="user", cascade="all, delete-orphan")
    automation_jobs = relationship("AutomationJob", back_populates="user", cascade="all, delete-orphan")
    preference = relationship("UserPreference", back_populates="user", uselist=False, cascade="all, delete-orphan")
    conversations = relationship("Conversation", back_populates="user", cascade="all, delete-orphan")
    conversation_messages = relationship("ConversationMessage", back_populates="user", cascade="all, delete-orphan")
    memories = relationship("AssistantMemory", back_populates="user", cascade="all, delete-orphan")
    notifications = relationship("Notification", back_populates="user", cascade="all, delete-orphan")
    call_summaries = relationship("CallSummary", back_populates="user", cascade="all, delete-orphan")
    inbound_routes = relationship("InboundRoute", back_populates="user", cascade="all, delete-orphan")
    message_dispatches = relationship("MessageDispatch", back_populates="user", cascade="all, delete-orphan")
    owned_workspaces = relationship("Workspace", back_populates="owner", cascade="all, delete-orphan")
    subscription = relationship("Subscription", back_populates="user", uselist=False, cascade="all, delete-orphan")
    usage_entries = relationship("UsageLedger", back_populates="user", cascade="all, delete-orphan")
