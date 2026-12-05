from datetime import datetime, timezone
from sqlalchemy import Column, Integer, String, Text, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from backend.app.core.database import Base

class ConsentRecord(Base):
    __tablename__ = "consent_records"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    contact_id = Column(Integer, ForeignKey("contacts.id", ondelete="CASCADE"), nullable=True, index=True)
    
    phone_number = Column(String(32), nullable=False, index=True)
    consent_type = Column(String(64), default="OUTBOUND_AI_CALL", nullable=False) # e.g. 'OUTBOUND_AI_CALL', 'SMS_REMINDER'
    status = Column(String(32), default="GRANTED", nullable=False) # 'GRANTED', 'REVOKED', 'EXPIRED'
    consent_channel = Column(String(64), default="WEB_PORTAL", nullable=False) # 'WEB_PORTAL', 'DIRECT_OPT_IN'
    ip_address = Column(String(45), nullable=True)
    proof_notes = Column(Text, nullable=True)
    
    granted_at = Column(DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), nullable=False)
    revoked_at = Column(DateTime(timezone=True), nullable=True)

    user = relationship("User")
    contact = relationship("Contact")
    automations = relationship("Automation", back_populates="consent_record")
    automation_jobs = relationship("AutomationJob", back_populates="consent_record")
