import re
import calendar
from datetime import datetime, timedelta, timezone, tzinfo
from typing import Optional, List
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones
from fastapi import HTTPException, status
from sqlalchemy import select, or_
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models.automation import (
    Automation,
    AutomationJob,
    AutomationFrequency,
    AutomationJobStatus,
)
from backend.app.models.call import CallSchedule, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.contact import Contact

COMMON_TZ_OFFSETS = {
    "UTC": timedelta(0),
    "GMT": timedelta(0),
    "Asia/Kolkata": timedelta(hours=5, minutes=30),
    "Asia/Calcutta": timedelta(hours=5, minutes=30),
    "Asia/Dubai": timedelta(hours=4),
    "Asia/Singapore": timedelta(hours=8),
    "Asia/Tokyo": timedelta(hours=9),
    "Europe/London": timedelta(hours=0),
    "Europe/Berlin": timedelta(hours=1),
    "America/New_York": timedelta(hours=-5),
    "America/Chicago": timedelta(hours=-6),
    "America/Denver": timedelta(hours=-7),
    "America/Los_Angeles": timedelta(hours=-8),
}


def get_tzinfo(tz_name: str) -> tzinfo:
    """Resolves an IANA timezone cleanly on Linux/Docker and minimal Windows runtimes."""
    clean = (tz_name or "Asia/Kolkata").strip()
    if available_timezones():
        try:
            return ZoneInfo(clean)
        except (ZoneInfoNotFoundError, KeyError, ValueError):
            pass
    if clean in COMMON_TZ_OFFSETS:
        return timezone(COMMON_TZ_OFFSETS[clean])
    return timezone.utc


def validate_dialable_phone(phone: Optional[str]) -> str:
    """Ensures a contact has a non-empty dialable phone number."""
    clean = (phone or "").strip()
    digits = re.sub(r"\D", "", clean)
    if len(digits) < 7:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Selected contact does not have a valid dialable phone number.",
        )
    return clean


async def check_outbound_consent_not_revoked(
    db: AsyncSession,
    user_id: int,
    contact_id: int,
    phone_number: str,
    explicit_consent_id: Optional[int] = None,
) -> Optional[ConsentRecord]:
    """
    Verifies user ownership on explicit ConsentRecord (if provided) and ensures
    the recipient's outbound AI call consent has NOT been revoked.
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
                detail="Outbound AI call consent has been revoked for this contact.",
            )

    res = await db.execute(
        select(ConsentRecord)
        .where(
            ConsentRecord.user_id == user_id,
            ConsentRecord.consent_type == "OUTBOUND_AI_CALL",
            or_(
                ConsentRecord.contact_id == contact_id,
                ConsentRecord.phone_number == phone_number,
            ),
        )
        .order_by(ConsentRecord.id.desc())
        .limit(1)
    )
    latest = res.scalars().first()
    if latest and (latest.status or "").upper() == "REVOKED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Outbound AI call consent has been revoked for this contact. Grant consent before activating automation.",
        )
    return latest


def ensure_utc(dt: Optional[datetime]) -> Optional[datetime]:
    """Normalizes naive (e.g. SQLite-loaded) or offset-aware datetimes to UTC."""
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def is_within_calling_window(
    now_utc: datetime,
    timezone_name: str,
    window_start_hour: int = 8,
    window_end_hour: int = 21,
) -> bool:
    """Checks whether the timestamp falls inside the permitted local calling window."""
    utc_dt = ensure_utc(now_utc) or datetime.now(timezone.utc)
    local_dt = utc_dt.astimezone(get_tzinfo(timezone_name))
    return window_start_hour <= local_dt.hour < window_end_hour


def next_calling_window_start_utc(
    now_utc: datetime,
    timezone_name: str,
    window_start_hour: int = 8,
    window_end_hour: int = 21,
) -> datetime:
    """Computes the next UTC instant when the local calling window opens."""
    utc_dt = ensure_utc(now_utc) or datetime.now(timezone.utc)
    tz = get_tzinfo(timezone_name)
    local_dt = utc_dt.astimezone(tz)
    if local_dt.hour < window_start_hour:
        target_local = local_dt.replace(hour=window_start_hour, minute=0, second=0, microsecond=0)
        return target_local.astimezone(timezone.utc)
    if local_dt.hour >= window_end_hour:
        target_local = (local_dt + timedelta(days=1)).replace(
            hour=window_start_hour, minute=0, second=0, microsecond=0
        )
        return target_local.astimezone(timezone.utc)
    return utc_dt


def compute_next_run_utc(
    frequency: AutomationFrequency,
    start_at_utc: datetime,
    timezone_name: str,
    run_hour: int,
    run_minute: int,
    days_of_week: Optional[List[int]] = None,
    day_of_month: Optional[int] = None,
    end_at_utc: Optional[datetime] = None,
    reference_utc: Optional[datetime] = None,
) -> Optional[datetime]:
    """Computes the next scheduled UTC instant for ONCE/DAILY/WEEKLY/MONTHLY automations."""
    start_utc = ensure_utc(start_at_utc)
    end_utc = ensure_utc(end_at_utc)
    ref_utc = ensure_utc(reference_utc)

    if frequency == AutomationFrequency.ONCE:
        if end_utc is not None and start_utc > end_utc:
            return None
        return start_utc

    tz = get_tzinfo(timezone_name)
    anchor_utc = max(start_utc, ref_utc) if ref_utc else start_utc
    anchor_local = anchor_utc.astimezone(tz)

    candidate_utc: Optional[datetime] = None

    if frequency == AutomationFrequency.DAILY:
        cand_local = anchor_local.replace(hour=run_hour, minute=run_minute, second=0, microsecond=0)
        if cand_local < anchor_local:
            cand_local += timedelta(days=1)
        candidate_utc = cand_local.astimezone(timezone.utc)

    elif frequency == AutomationFrequency.WEEKLY:
        allowed_days = sorted(set(days_of_week or [anchor_local.weekday()]))
        for offset in range(0, 8):
            day_local = (anchor_local + timedelta(days=offset)).replace(
                hour=run_hour, minute=run_minute, second=0, microsecond=0
            )
            if day_local.weekday() in allowed_days and day_local >= anchor_local:
                candidate_utc = day_local.astimezone(timezone.utc)
                break

    elif frequency == AutomationFrequency.MONTHLY:
        target_day = day_of_month or anchor_local.day
        year, month = anchor_local.year, anchor_local.month
        for _ in range(0, 14):
            last_day = calendar.monthrange(year, month)[1]
            clamped_day = min(target_day, last_day)
            cand_local = anchor_local.replace(
                year=year,
                month=month,
                day=clamped_day,
                hour=run_hour,
                minute=run_minute,
                second=0,
                microsecond=0,
            )
            if cand_local >= anchor_local:
                candidate_utc = cand_local.astimezone(timezone.utc)
                break
            month += 1
            if month > 12:
                month = 1
                year += 1

    if candidate_utc is not None and end_utc is not None and candidate_utc > end_utc:
        return None
    return candidate_utc


async def ensure_pending_job_for_automation(
    db: AsyncSession,
    automation: Automation,
    contact: Contact,
    consent_record_id: Optional[int] = None,
) -> Optional[AutomationJob]:
    """
    Creates the pending AutomationJob + backing CallSchedule for automation.next_run_at
    if one does not already exist (idempotent by automation_id + scheduled_for key).
    """
    if not automation.next_run_at or not automation.is_approved:
        return None

    scheduled_for = (
        automation.next_run_at
        if automation.next_run_at.tzinfo
        else automation.next_run_at.replace(tzinfo=timezone.utc)
    ).astimezone(timezone.utc)

    job_idem_key = f"{automation.id}:{scheduled_for.isoformat()}"
    existing_res = await db.execute(
        select(AutomationJob).where(AutomationJob.idempotency_key == job_idem_key)
    )
    existing_job = existing_res.scalars().first()
    if existing_job:
        return existing_job

    # Re-use CallSchedule pipeline for actual telephony execution
    call_schedule = CallSchedule(
        user_id=automation.user_id,
        contact_id=contact.id,
        message_id=automation.message_id,
        audio_asset_id=automation.audio_asset_id,
        scheduled_time=scheduled_for,
        timezone=automation.timezone,
        status=CallStatus.SCHEDULED,
        language=automation.language,
        voice_identifier=automation.voice_identifier,
        max_attempts=max(1, automation.max_retries),
    )
    db.add(call_schedule)
    await db.flush()

    job = AutomationJob(
        automation_id=automation.id,
        user_id=automation.user_id,
        contact_id=contact.id,
        call_schedule_id=call_schedule.id,
        consent_record_id=consent_record_id or automation.consent_record_id,
        status=AutomationJobStatus.PENDING,
        scheduled_for=scheduled_for,
        attempt_number=0,
        max_retries=automation.max_retries,
        idempotency_key=job_idem_key,
    )
    db.add(job)
    return job
