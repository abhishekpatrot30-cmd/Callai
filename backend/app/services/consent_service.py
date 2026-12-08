from datetime import datetime, timezone
from typing import Optional, Tuple

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models.consent import ConsentRecord


async def get_latest_consent_record(
    db: AsyncSession,
    *,
    user_id: int,
    contact_id: Optional[int] = None,
    phone_number: Optional[str] = None,
    consent_type: str = "OUTBOUND_AI_CALL",
) -> Optional[ConsentRecord]:
    """Fetches the most recent consent record owned by user_id for a contact or phone."""
    filters = [
        ConsentRecord.user_id == user_id,
        ConsentRecord.consent_type == consent_type,
    ]
    clean_phone = (phone_number or "").strip()
    if contact_id is not None and clean_phone:
        filters.append(or_(ConsentRecord.contact_id == contact_id, ConsentRecord.phone_number == clean_phone))
    elif contact_id is not None:
        filters.append(ConsentRecord.contact_id == contact_id)
    elif clean_phone:
        filters.append(ConsentRecord.phone_number == clean_phone)

    res = await db.execute(
        select(ConsentRecord)
        .where(*filters)
        .order_by(ConsentRecord.id.desc())
        .limit(1)
    )
    return res.scalars().first()


async def get_outbound_consent_status(
    db: AsyncSession,
    *,
    user_id: int,
    contact_id: Optional[int] = None,
    phone_number: Optional[str] = None,
    consent_type: str = "OUTBOUND_AI_CALL",
) -> Tuple[str, Optional[ConsentRecord]]:
    """Returns normalized consent status ('IMPLICIT_ALLOWED'|'GRANTED'|'REVOKED'|...) and latest record."""
    latest = await get_latest_consent_record(
        db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
        consent_type=consent_type,
    )
    if not latest:
        return "IMPLICIT_ALLOWED", None
    return (latest.status or "GRANTED").upper(), latest


async def is_outbound_consent_revoked(
    db: AsyncSession,
    *,
    user_id: int,
    contact_id: Optional[int] = None,
    phone_number: Optional[str] = None,
    consent_type: str = "OUTBOUND_AI_CALL",
) -> bool:
    """Boolean helper for background workers checking whether outbound AI call consent was revoked."""
    status_str, _ = await get_outbound_consent_status(
        db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
        consent_type=consent_type,
    )
    return status_str == "REVOKED"


async def ensure_outbound_consent_not_revoked(
    db: AsyncSession,
    *,
    user_id: int,
    contact_id: Optional[int],
    phone_number: str,
    explicit_consent_id: Optional[int] = None,
    consent_type: str = "OUTBOUND_AI_CALL",
    detail_message: str = "Outbound AI call consent has been revoked for this contact. Grant consent again before calling.",
) -> Optional[ConsentRecord]:
    """
    Unified consent enforcement for outbound calling, scheduling, automations, and SMS:
    - Verifies explicit ConsentRecord ownership when explicit_consent_id is supplied.
    - Rejects REVOKED recipients with HTTP 403.
    """
    if explicit_consent_id is not None:
        c_res = await db.execute(
            select(ConsentRecord).where(
                ConsentRecord.id == explicit_consent_id,
                ConsentRecord.user_id == user_id,
            )
        )
        explicit = c_res.scalars().first()
        if not explicit:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Consent record not found",
            )
        if (explicit.status or "").upper() == "REVOKED":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=detail_message,
            )

    status_str, latest = await get_outbound_consent_status(
        db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
        consent_type=consent_type,
    )
    if status_str == "REVOKED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail_message,
        )
    return latest


def build_explicit_consent_record(
    *,
    user_id: int,
    contact_id: Optional[int],
    phone_number: str,
    consent_channel: str = "WEB_PORTAL",
    ip_address: Optional[str] = None,
    proof_notes: str = "User authorized outbound AI communication",
    consent_type: str = "OUTBOUND_AI_CALL",
) -> ConsentRecord:
    """Constructs a consistent GRANTED ConsentRecord for user-authorized calls and automations."""
    return ConsentRecord(
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
        consent_type=consent_type,
        status="GRANTED",
        consent_channel=consent_channel,
        ip_address=ip_address,
        proof_notes=proof_notes,
        granted_at=datetime.now(timezone.utc),
    )
