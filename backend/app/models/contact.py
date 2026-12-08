from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, DateTime, ForeignKey, Text, Boolean, Index
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class Contact(Base):
    __tablename__ = "contacts"
    __table_args__ = (
        Index("ix_contacts_user_id_phone", "user_id", "phone"),
        Index("ix_contacts_user_id_created_at", "user_id", "created_at"),
    )

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    
    # Names
    first_name = Column(String(128), nullable=True)
    last_name = Column(String(128), nullable=True)
    name = Column(String(255), nullable=False) # Full display name (first_name + last_name)
    
    # Phone & Email
    phone = Column(String(32), nullable=False, index=True) # Normalized E.164 (+91...)
    email = Column(String(255), nullable=True)
    country_calling_code = Column(String(10), default="+91", nullable=True)
    
    # Relationship & Company
    relationship_type = Column(String(64), default="personal", nullable=False) # personal, business, family, vendor
    organization = Column(String(255), nullable=True)
    company = Column(String(255), nullable=True) # Alias / display company
    
    # Address details
    country = Column(String(100), default="India", nullable=True)
    street_address = Column(Text, nullable=True)
    city = Column(String(100), nullable=True)
    zip_code = Column(String(20), nullable=True)
    
    # Preferences & Privacy
    preferred_language = Column(String(10), default="en", nullable=False) # en, hi, kn, ta, te, ml, mr
    inbound_handling = Column(String(32), default="default", nullable=False) # default, ai_speak, forward_owner, voicemail
    notes = Column(Text, nullable=True)
    private_contact = Column(Boolean, default=False, nullable=False)
    
    created_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    updated_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc), nullable=False)

    user = relationship("User", back_populates="contacts")
    schedules = relationship("CallSchedule", back_populates="contact", cascade="all, delete-orphan")
    call_logs = relationship("CallLog", back_populates="contact")
    automations = relationship("Automation", back_populates="contact", cascade="all, delete-orphan")
    automation_jobs = relationship("AutomationJob", back_populates="contact", cascade="all, delete-orphan")

    @property
    def contact_id(self) -> int:
        return self.id

    @property
    def owner_user_id(self) -> int:
        return self.user_id

    @property
    def full_name(self) -> str:
        return self.name

    @property
    def phone_number(self) -> str:
        return self.phone

    @property
    def relationship(self) -> str:
        return self.relationship_type
