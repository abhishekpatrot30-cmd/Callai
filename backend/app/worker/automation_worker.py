import asyncio
import json
import os
import re
import socket
import uuid
import logging
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from arq import create_pool, cron
from arq.connections import RedisSettings
from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.core.config import settings
from backend.app.core.database import AsyncSessionLocal
from backend.app.models.automation import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationJobStatus,
    AutomationStatus,
)
from backend.app.models.call import CallLog, CallSchedule, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.telephony import CallAttempt
from backend.app.models.user import UserStatus
from backend.app.services.automation_service import (
    compute_next_run_utc,
    ensure_pending_job_for_automation,
    ensure_utc,
    is_within_calling_window,
    next_calling_window_start_utc,
)
from backend.app.services.telephony_service import TelephonyService

logger = logging.getLogger(__name__)

DEFAULT_AUTOMATION_GREETINGS = {
    "en": "Hello, this is CallMate AI calling with your scheduled reminder.",
    "hi": "नमस्ते, यह कॉलमेट एआई से आपका निर्धारित रिमाइंडर कॉल है।",
    "kn": "ನಮಸ್ಕಾರ, ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಮೂಲಕ ನಿಮ್ಮ ನಿಗದಿತ ಜ್ಞಾಪನೆ ಕರೆಯಾಗಿದೆ.",
    "ta": "வணக்கம், இது கால்மேட் ஏஐ வழியாக உங்கள் நினைவூட்டல் அழைப்பு.",
    "te": "నమస్కారం, ఇది కాల్‌మేట్ ఏఐ ద్వారా మీ షెడ్యూల్ రిమైండర్ కాల్.",
    "ml": "നമസ്കാരം, ഇത് കോൾമേറ്റ് എഐ വഴി നിങ്ങളുടെ റിമൈൻഡർ കോളാണ്.",
    "mr": "नमस्कार, हा कॉलमेट एआय कडून तुमचा नियोजित स्मरणपत्र कॉल आहे.",
}

WORKER_RUNTIME_METRICS: Dict[str, Any] = {
    "jobs_claimed": 0,
    "jobs_completed": 0,
    "jobs_dispatched_twilio": 0,
    "jobs_retried": 0,
    "jobs_failed_permanent": 0,
    "jobs_failed_exhausted": 0,
    "jobs_deferred_window": 0,
    "jobs_cancelled_consent": 0,
    "jobs_cancelled_inactive": 0,
    "leases_recovered": 0,
    "last_poll_at": None,
}


def default_worker_id() -> str:
    return f"{socket.gethostname()}:{os.getpid()}:{uuid.uuid4().hex[:6]}"


def _log_event(level: int, event: str, **fields: Any) -> None:
    payload = {"event": event, **fields}
    logger.log(level, json.dumps(payload, default=str))


def get_redis_settings() -> RedisSettings:
    return RedisSettings.from_dsn(settings.REDIS_URL)


async def enqueue_automation_job(
    job_id: uuid.UUID,
    defer_until: Optional[datetime] = None,
    attempt: int = 0,
) -> bool:
    """
    Enqueues an AutomationJob to ARQ (Redis) for asynchronous processing while keeping
    PostgreSQL/SQLite as the source of truth. Gracefully returns False if Redis is offline.
    """
    pool = None
    try:
        redis_settings = get_redis_settings()
        redis_settings.conn_timeout = 1
        redis_settings.conn_retries = 0
        pool = await asyncio.wait_for(create_pool(redis_settings), timeout=0.5)
        enqueue_kwargs: Dict[str, Any] = {
            "_job_id": f"automation_job:{job_id}:{attempt}",
        }
        if defer_until is not None:
            utc_defer = ensure_utc(defer_until)
            if utc_defer and utc_defer > datetime.now(timezone.utc):
                enqueue_kwargs["_defer_until"] = utc_defer

        await asyncio.wait_for(
            pool.enqueue_job("arq_process_automation_job", str(job_id), **enqueue_kwargs),
            timeout=0.5,
        )
        _log_event(
            logging.INFO,
            "automation_job_enqueued",
            job_id=str(job_id),
            attempt=attempt,
            defer_until=defer_until.isoformat() if defer_until else None,
        )
        return True
    except Exception as exc:
        _log_event(
            logging.WARNING,
            "automation_redis_enqueue_skipped",
            job_id=str(job_id),
            reason=str(exc),
        )
        return False
    finally:
        if pool is not None:
            try:
                await pool.aclose()
            except Exception:
                pass


async def _is_consent_revoked_for_job(
    db: AsyncSession,
    user_id: int,
    contact_id: int,
    phone_number: str,
    explicit_consent_id: Optional[int] = None,
) -> bool:
    if explicit_consent_id is not None:
        exp_res = await db.execute(
            select(ConsentRecord).where(
                ConsentRecord.id == explicit_consent_id,
                ConsentRecord.user_id == user_id,
            )
        )
        exp = exp_res.scalars().first()
        if exp and (exp.status or "").upper() == "REVOKED":
            return True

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
    return bool(latest and (latest.status or "").upper() == "REVOKED")


async def _advance_recurring_automation(
    db: AsyncSession,
    automation: Automation,
    contact,
    completed_at: datetime,
) -> None:
    automation.occurrence_count = (automation.occurrence_count or 0) + 1
    automation.last_run_at = completed_at

    reached_max = (
        automation.max_occurrences is not None
        and automation.occurrence_count >= automation.max_occurrences
    )
    if automation.frequency == AutomationFrequency.ONCE or reached_max:
        automation.status = AutomationStatus.COMPLETED
        automation.next_run_at = None
        return

    if automation.status != AutomationStatus.ACTIVE:
        return

    next_run = compute_next_run_utc(
        frequency=automation.frequency,
        start_at_utc=automation.start_at,
        timezone_name=automation.timezone,
        run_hour=automation.run_time_hour,
        run_minute=automation.run_time_minute,
        days_of_week=automation.days_of_week,
        day_of_month=automation.day_of_month,
        end_at_utc=automation.end_at,
        reference_utc=completed_at + timedelta(seconds=60),
    )
    automation.next_run_at = next_run
    if next_run is None:
        automation.status = AutomationStatus.COMPLETED
        return

    next_job = await ensure_pending_job_for_automation(
        db=db,
        automation=automation,
        contact=contact,
        consent_record_id=automation.consent_record_id,
    )
    if next_job is not None:
        await db.flush()
        await enqueue_automation_job(next_job.id, defer_until=next_job.scheduled_for, attempt=0)


async def _recover_expired_leases_with_session(
    db: AsyncSession,
    now_utc: Optional[datetime] = None,
) -> int:
    now = ensure_utc(now_utc) or datetime.now(timezone.utc)
    res = await db.execute(
        select(AutomationJob).where(
            AutomationJob.status.in_([AutomationJobStatus.LEASED, AutomationJobStatus.DISPATCHED]),
            AutomationJob.lease_expires_at.is_not(None),
            AutomationJob.lease_expires_at < now,
        )
    )
    stale_jobs = res.scalars().all()
    recovered = 0

    for job in stale_jobs:
        # Check whether a CallLog already exists for the linked schedule to avoid double dialing
        existing_log = None
        if job.call_log_id:
            existing_log = (
                await db.execute(select(CallLog).where(CallLog.id == job.call_log_id))
            ).scalars().first()
        elif job.call_schedule_id:
            existing_log = (
                await db.execute(select(CallLog).where(CallLog.schedule_id == job.call_schedule_id))
            ).scalars().first()

        if existing_log:
            job.call_log_id = existing_log.id
            if existing_log.status == CallStatus.COMPLETED:
                job.status = AutomationJobStatus.COMPLETED
                job.completed_at = existing_log.ended_at or now
            elif existing_log.status == CallStatus.FAILED:
                job.status = AutomationJobStatus.FAILED
                job.completed_at = existing_log.ended_at or now
                job.last_error = existing_log.failure_reason or "Recovered terminal failure from call log"
            elif existing_log.status == CallStatus.CANCELLED:
                job.status = AutomationJobStatus.CANCELLED
                job.completed_at = existing_log.ended_at or now
            else:
                # Active carrier call awaiting webhook: clear stale lease only
                job.lease_owner = None
                job.lease_token = None
                job.lease_expires_at = None
                continue

            job.lease_owner = None
            job.lease_token = None
            job.leased_at = None
            job.lease_expires_at = None
            recovered += 1
            continue

        # Also prevent re-dialing if a DISPATCHED job already created a CallAttempt with a provider SID
        if job.status == AutomationJobStatus.DISPATCHED and job.call_attempt_id:
            attempt = (
                await db.execute(select(CallAttempt).where(CallAttempt.id == job.call_attempt_id))
            ).scalars().first()
            if attempt and attempt.provider_call_sid:
                job.lease_owner = None
                job.lease_token = None
                job.lease_expires_at = None
                _log_event(
                    logging.WARNING,
                    "automation_dispatched_job_preserved",
                    job_id=str(job.id),
                    provider_call_sid=attempt.provider_call_sid,
                )
                continue

        # Safe to recover unexecuted/crashed LEASED job
        job.lease_owner = None
        job.lease_token = None
        job.leased_at = None
        job.lease_expires_at = None
        if (job.attempt_number or 0) < (job.max_retries or 0):
            job.status = AutomationJobStatus.PENDING
            job.next_retry_at = now
            job.last_error = "Recovered expired worker processing lease after restart/crash."
        else:
            job.status = AutomationJobStatus.FAILED
            job.completed_at = now
            job.last_error = "Worker lease expired and maximum retry attempts were exhausted."
        recovered += 1
        WORKER_RUNTIME_METRICS["leases_recovered"] += 1
        _log_event(logging.WARNING, "automation_lease_recovered", job_id=str(job.id), status=job.status.value)

    if recovered:
        await db.commit()
    return recovered


async def recover_expired_leases(
    db: Optional[AsyncSession] = None,
    now_utc: Optional[datetime] = None,
) -> int:
    if db is not None:
        return await _recover_expired_leases_with_session(db, now_utc=now_utc)
    async with AsyncSessionLocal() as session:
        return await _recover_expired_leases_with_session(session, now_utc=now_utc)


async def claim_automation_job(
    db: AsyncSession,
    job_id: uuid.UUID,
    worker_id: str,
    lease_seconds: Optional[int] = None,
    now_utc: Optional[datetime] = None,
) -> Optional[uuid.UUID]:
    """
    Atomically claims a due PENDING (or expired LEASED) AutomationJob using row locking
    on PostgreSQL (`FOR UPDATE SKIP LOCKED`) or conditional UPDATE on SQLite.
    """
    now = ensure_utc(now_utc) or datetime.now(timezone.utc)
    lease_ttl = lease_seconds or settings.AUTOMATION_LEASE_SECONDS
    lease_expires = now + timedelta(seconds=lease_ttl)
    lease_token = uuid.uuid4()

    dialect_name = db.bind.dialect.name if db.bind is not None else "sqlite"

    if dialect_name == "postgresql":
        lock_res = await db.execute(
            select(AutomationJob)
            .where(
                AutomationJob.id == job_id,
                AutomationJob.scheduled_for <= now,
                or_(
                    AutomationJob.status == AutomationJobStatus.PENDING,
                    and_(
                        AutomationJob.status == AutomationJobStatus.LEASED,
                        AutomationJob.lease_expires_at.is_not(None),
                        AutomationJob.lease_expires_at < now,
                    ),
                ),
            )
            .with_for_update(skip_locked=True)
        )
        locked_job = lock_res.scalars().first()
        if not locked_job:
            await db.rollback()
            return None

        locked_job.status = AutomationJobStatus.LEASED
        locked_job.lease_owner = worker_id
        locked_job.lease_token = lease_token
        locked_job.leased_at = now
        locked_job.lease_expires_at = lease_expires
        await db.commit()
    else:
        upd = await db.execute(
            update(AutomationJob)
            .where(
                AutomationJob.id == job_id,
                AutomationJob.scheduled_for <= now,
                or_(
                    AutomationJob.status == AutomationJobStatus.PENDING,
                    and_(
                        AutomationJob.status == AutomationJobStatus.LEASED,
                        AutomationJob.lease_expires_at.is_not(None),
                        AutomationJob.lease_expires_at < now,
                    ),
                ),
            )
            .values(
                status=AutomationJobStatus.LEASED,
                lease_owner=worker_id,
                lease_token=lease_token,
                leased_at=now,
                lease_expires_at=lease_expires,
            )
            .execution_options(synchronize_session=False)
        )
        if not upd.rowcount:
            await db.rollback()
            return None
        await db.commit()

    WORKER_RUNTIME_METRICS["jobs_claimed"] += 1
    _log_event(
        logging.INFO,
        "automation_job_claimed",
        job_id=str(job_id),
        worker_id=worker_id,
        lease_token=str(lease_token),
        lease_expires_at=lease_expires.isoformat(),
    )
    return lease_token


async def execute_claimed_automation_job(
    db: AsyncSession,
    job_id: uuid.UUID,
    lease_token: uuid.UUID,
    worker_id: str,
    now_utc: Optional[datetime] = None,
) -> str:
    """Executes an atomically leased AutomationJob with full compliance, window, and retry checks."""
    now = ensure_utc(now_utc) or datetime.now(timezone.utc)

    res = await db.execute(
        select(AutomationJob)
        .options(
            selectinload(AutomationJob.automation).selectinload(Automation.message),
            selectinload(AutomationJob.automation).selectinload(Automation.audio_asset),
            selectinload(AutomationJob.user),
            selectinload(AutomationJob.contact),
        )
        .where(AutomationJob.id == job_id)
        .execution_options(populate_existing=True)
    )
    job = res.scalars().first()
    if not job:
        return "MISSING"

    if job.status != AutomationJobStatus.LEASED or job.lease_token != lease_token:
        _log_event(
            logging.WARNING,
            "automation_lease_fenced",
            job_id=str(job.id),
            expected_token=str(lease_token),
            actual_token=str(job.lease_token),
        )
        return "FENCED"

    automation = job.automation
    owner = job.user
    contact = job.contact

    def _clear_lease():
        job.lease_owner = None
        job.lease_token = None
        job.leased_at = None
        job.lease_expires_at = None

    async def _cancel_backing_schedule(reason: str):
        if job.call_schedule_id:
            cs = (
                await db.execute(select(CallSchedule).where(CallSchedule.id == job.call_schedule_id))
            ).scalars().first()
            if cs and cs.status in (CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING):
                cs.status = CallStatus.CANCELLED
        job.last_error = reason

    # 1. User ownership & account active status verification
    if not automation or not owner or not contact:
        job.status = AutomationJobStatus.CANCELLED
        job.completed_at = now
        _clear_lease()
        await _cancel_backing_schedule("Automation, owner, or contact record missing.")
        await db.commit()
        return "CANCELLED"

    if automation.user_id != job.user_id or contact.user_id != job.user_id or owner.status != UserStatus.ACTIVE:
        job.status = AutomationJobStatus.CANCELLED
        job.completed_at = now
        _clear_lease()
        await _cancel_backing_schedule("User ownership mismatch or owner account inactive.")
        await db.commit()
        WORKER_RUNTIME_METRICS["jobs_cancelled_inactive"] += 1
        _log_event(
            logging.WARNING,
            "automation_job_cancelled_ownership_or_user",
            job_id=str(job.id),
            automation_id=str(automation.id),
            user_id=job.user_id,
        )
        return "CANCELLED"

    # 2. Automation status, approval, pause, and cancellation checks
    if not automation.is_approved or automation.status != AutomationStatus.ACTIVE:
        job.status = AutomationJobStatus.CANCELLED
        job.completed_at = now
        _clear_lease()
        await _cancel_backing_schedule(
            f"Automation not executable (status={automation.status.value}, approved={automation.is_approved})."
        )
        await db.commit()
        WORKER_RUNTIME_METRICS["jobs_cancelled_inactive"] += 1
        _log_event(
            logging.INFO,
            "automation_job_cancelled_status",
            job_id=str(job.id),
            automation_status=automation.status.value,
            is_approved=automation.is_approved,
        )
        return "CANCELLED"

    end_at_utc = ensure_utc(automation.end_at)
    if end_at_utc is not None and end_at_utc < now:
        automation.status = AutomationStatus.COMPLETED
        automation.next_run_at = None
        job.status = AutomationJobStatus.CANCELLED
        job.completed_at = now
        _clear_lease()
        await _cancel_backing_schedule("Automation end_at window has elapsed.")
        await db.commit()
        _log_event(
            logging.INFO,
            "automation_job_skipped_past_end_at",
            job_id=str(job.id),
            automation_id=str(automation.id),
        )
        return "CANCELLED"

    # 3. Duplicate call prevention via existing CallLog link
    existing_log = None
    if job.call_log_id:
        existing_log = (
            await db.execute(select(CallLog).where(CallLog.id == job.call_log_id))
        ).scalars().first()
    elif job.call_schedule_id:
        existing_log = (
            await db.execute(select(CallLog).where(CallLog.schedule_id == job.call_schedule_id))
        ).scalars().first()

    if existing_log:
        job.call_log_id = existing_log.id
        job.status = (
            AutomationJobStatus.COMPLETED
            if existing_log.status == CallStatus.COMPLETED
            else AutomationJobStatus.FAILED
            if existing_log.status == CallStatus.FAILED
            else AutomationJobStatus.CANCELLED
        )
        job.completed_at = existing_log.ended_at or now
        _clear_lease()
        await db.commit()
        _log_event(
            logging.INFO,
            "automation_job_deduplicated",
            job_id=str(job.id),
            call_log_id=existing_log.id,
        )
        return "DEDUPLICATED"

    # 4. Recipient consent & revocation check (never auto-retry revoked consent)
    raw_phone = (contact.phone or "").strip()
    if await _is_consent_revoked_for_job(
        db=db,
        user_id=job.user_id,
        contact_id=contact.id,
        phone_number=raw_phone,
        explicit_consent_id=job.consent_record_id or automation.consent_record_id,
    ):
        job.status = AutomationJobStatus.CANCELLED
        job.completed_at = now
        _clear_lease()
        await _cancel_backing_schedule("Outbound AI call consent has been revoked.")

        if job.call_schedule_id:
            db.add(
                CallAttempt(
                    schedule_id=job.call_schedule_id,
                    attempt_number=(job.attempt_number or 0) + 1,
                    telephony_provider=(settings.TELEPHONY_PROVIDER or "mock").lower(),
                    status="CANCELLED",
                    error_message="Outbound AI call consent revoked",
                    attempted_at=now,
                    ended_at=now,
                )
            )
            clog = CallLog(
                user_id=job.user_id,
                schedule_id=job.call_schedule_id,
                contact_id=contact.id,
                message_id=automation.message_id,
                audio_asset_id=automation.audio_asset_id,
                language=automation.language,
                recipient_phone=raw_phone or "Unknown",
                telephony_provider=(settings.TELEPHONY_PROVIDER or "mock").lower(),
                telephony_call_sid=f"REVOKED_{job.id.hex[:16]}",
                status=CallStatus.CANCELLED,
                duration_seconds=0.0,
                failure_reason="Outbound AI call consent revoked",
                started_at=now,
                ended_at=now,
            )
            db.add(clog)
            await db.flush()
            job.call_log_id = clog.id

        await db.commit()
        WORKER_RUNTIME_METRICS["jobs_cancelled_consent"] += 1
        _log_event(
            logging.WARNING,
            "automation_job_cancelled_consent_revoked",
            job_id=str(job.id),
            automation_id=str(automation.id),
            contact_id=contact.id,
        )
        return "CANCELLED_CONSENT"

    # 5. Phone number validation (permanent failure; never auto-retry)
    phone_digits = re.sub(r"\D", "", raw_phone)
    if len(phone_digits) < 7:
        job.status = AutomationJobStatus.FAILED
        job.completed_at = now
        job.last_error = "Invalid or missing recipient phone number."
        _clear_lease()
        if job.call_schedule_id:
            cs = (
                await db.execute(select(CallSchedule).where(CallSchedule.id == job.call_schedule_id))
            ).scalars().first()
            if cs:
                cs.status = CallStatus.FAILED
            clog = CallLog(
                user_id=job.user_id,
                schedule_id=job.call_schedule_id,
                contact_id=contact.id,
                message_id=automation.message_id,
                audio_asset_id=automation.audio_asset_id,
                language=automation.language,
                recipient_phone=raw_phone or "Invalid",
                telephony_provider=(settings.TELEPHONY_PROVIDER or "mock").lower(),
                telephony_call_sid=f"BADNUM_{job.id.hex[:16]}",
                status=CallStatus.FAILED,
                duration_seconds=0.0,
                failure_reason=job.last_error,
                started_at=now,
                ended_at=now,
            )
            db.add(clog)
            await db.flush()
            job.call_log_id = clog.id
        await db.commit()
        WORKER_RUNTIME_METRICS["jobs_failed_permanent"] += 1
        _log_event(
            logging.ERROR,
            "automation_job_permanent_invalid_phone",
            job_id=str(job.id),
            contact_id=contact.id,
        )
        return "FAILED_PERMANENT"

    # 6. Calling window check in automation's configured IANA timezone
    if settings.ENFORCE_CALLING_WINDOW and not is_within_calling_window(
        now_utc=now,
        timezone_name=automation.timezone,
        window_start_hour=settings.CALLING_WINDOW_START_HOUR,
        window_end_hour=settings.CALLING_WINDOW_END_HOUR,
    ):
        next_window_utc = next_calling_window_start_utc(
            now_utc=now,
            timezone_name=automation.timezone,
            window_start_hour=settings.CALLING_WINDOW_START_HOUR,
            window_end_hour=settings.CALLING_WINDOW_END_HOUR,
        )
        job.status = AutomationJobStatus.PENDING
        job.scheduled_for = next_window_utc
        job.next_retry_at = None
        job.last_error = (
            f"Deferred: outside calling window ({settings.CALLING_WINDOW_START_HOUR:02d}:00-"
            f"{settings.CALLING_WINDOW_END_HOUR:02d}:00 {automation.timezone})"
        )
        _clear_lease()
        if job.call_schedule_id:
            cs = (
                await db.execute(select(CallSchedule).where(CallSchedule.id == job.call_schedule_id))
            ).scalars().first()
            if cs and cs.status in (CallStatus.SCHEDULED, CallStatus.QUEUED):
                cs.scheduled_time = next_window_utc
        await db.commit()
        await enqueue_automation_job(job.id, defer_until=next_window_utc, attempt=job.attempt_number)
        WORKER_RUNTIME_METRICS["jobs_deferred_window"] += 1
        _log_event(
            logging.INFO,
            "automation_job_deferred_calling_window",
            job_id=str(job.id),
            timezone=automation.timezone,
            deferred_until=next_window_utc.isoformat(),
        )
        return "DEFERRED_WINDOW"

    # 7. Ensure backing CallSchedule & create CallAttempt before invoking TelephonyService
    call_schedule = None
    if job.call_schedule_id:
        call_schedule = (
            await db.execute(select(CallSchedule).where(CallSchedule.id == job.call_schedule_id))
        ).scalars().first()

    if not call_schedule:
        call_schedule = CallSchedule(
            user_id=job.user_id,
            contact_id=contact.id,
            message_id=automation.message_id,
            audio_asset_id=automation.audio_asset_id,
            scheduled_time=ensure_utc(job.scheduled_for) or now,
            timezone=automation.timezone,
            status=CallStatus.INITIATING,
            language=automation.language,
            voice_identifier=automation.voice_identifier,
            max_attempts=max(1, automation.max_retries),
        )
        db.add(call_schedule)
        await db.flush()
        job.call_schedule_id = call_schedule.id
    else:
        call_schedule.status = CallStatus.INITIATING

    configured_provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()
    job.attempt_number = (job.attempt_number or 0) + 1
    call_schedule.attempts_count = (call_schedule.attempts_count or 0) + 1
    job.started_at = job.started_at or now
    job.status = AutomationJobStatus.DISPATCHED

    attempt = CallAttempt(
        schedule_id=call_schedule.id,
        attempt_number=job.attempt_number,
        telephony_provider=configured_provider,
        status="INITIATING",
        attempted_at=now,
    )
    db.add(attempt)
    await db.flush()
    job.call_attempt_id = attempt.id
    await db.commit()

    message_text = (
        automation.message.content
        if automation.message and automation.message.content
        else DEFAULT_AUTOMATION_GREETINGS.get((automation.language or "en").lower(), DEFAULT_AUTOMATION_GREETINGS["en"])
    )

    try:
        telephony_result = await TelephonyService.initiate_call(
            to_phone=raw_phone,
            message_text=message_text,
            voice_id=automation.voice_identifier,
            language=automation.language,
            schedule_id=call_schedule.id,
            idempotency_key=f"{job.idempotency_key}:attempt:{job.attempt_number}",
        )
    except Exception as exc:
        telephony_result = {
            "success": False,
            "error": str(exc),
            "provider": configured_provider,
            "retryable": True,
            "permanent": False,
        }

    finished_at = datetime.now(timezone.utc)
    provider_used = telephony_result.get("provider", configured_provider)
    call_sid = telephony_result.get("call_sid")

    if telephony_result.get("success"):
        call_schedule.telephony_session_id = call_sid
        attempt.telephony_provider = provider_used
        attempt.provider_call_sid = call_sid

        if provider_used == "mock":
            est_duration = (
                round(float(automation.audio_asset.duration_seconds), 1)
                if automation.audio_asset and automation.audio_asset.duration_seconds
                else round(max(3.0, len(message_text) / 14.0), 1)
            )
            call_schedule.status = CallStatus.COMPLETED
            attempt.status = "COMPLETED"
            attempt.ended_at = finished_at

            call_log = CallLog(
                user_id=job.user_id,
                schedule_id=call_schedule.id,
                contact_id=contact.id,
                message_id=automation.message_id,
                audio_asset_id=automation.audio_asset_id,
                language=automation.language,
                recipient_phone=raw_phone,
                telephony_provider="mock",
                telephony_call_sid=call_sid,
                status=CallStatus.COMPLETED,
                duration_seconds=est_duration,
                transcript=message_text,
                summary=f"Completed automated mock call in {(automation.language or 'en').upper()} for '{automation.name}'.",
                action_items=json.dumps([]),
                started_at=now,
                ended_at=finished_at,
            )
            db.add(call_log)
            await db.flush()

            job.call_log_id = call_log.id
            job.status = AutomationJobStatus.COMPLETED
            job.completed_at = finished_at
            job.last_error = None
            _clear_lease()

            await _advance_recurring_automation(db, automation, contact, finished_at)
            from backend.app.services.notification_service import create_notification
            from backend.app.services.billing_service import record_usage
            await record_usage(
                db,
                user_id=job.user_id,
                metric_type="call_seconds",
                quantity=float(call_log.duration_seconds or 18.0),
                reference_type="AUTOMATION_JOB",
                reference_id=str(job.id),
                commit=False,
            )
            await record_usage(
                db,
                user_id=job.user_id,
                metric_type="telephony_calls",
                quantity=1.0,
                reference_type="AUTOMATION_JOB",
                reference_id=str(job.id),
                commit=False,
            )
            await create_notification(
                db,
                user_id=job.user_id,
                notif_type="AUTOMATION_COMPLETED",
                title=f"Automation completed: {automation.name}",
                message=f"Completed call to {contact.name} ({raw_phone}).",
                reference_type="AUTOMATION_JOB",
                reference_id=str(job.id),
                commit=False,
            )
            await db.commit()
            WORKER_RUNTIME_METRICS["jobs_completed"] += 1
            _log_event(
                logging.INFO,
                "automation_job_completed_mock",
                job_id=str(job.id),
                automation_id=str(automation.id),
                call_sid=call_sid,
                call_log_id=call_log.id,
            )
            return "COMPLETED"

        # Live carrier call (Twilio): persist active CallLog linked with CallSid while awaiting webhook
        call_schedule.status = CallStatus.IN_PROGRESS
        attempt.status = "IN_PROGRESS"

        call_log = CallLog(
            user_id=job.user_id,
            schedule_id=call_schedule.id,
            contact_id=contact.id,
            message_id=automation.message_id,
            audio_asset_id=automation.audio_asset_id,
            language=automation.language,
            recipient_phone=raw_phone,
            telephony_provider=provider_used,
            telephony_call_sid=call_sid,
            status=CallStatus.IN_PROGRESS,
            duration_seconds=0.0,
            transcript=message_text if automation.message else None,
            summary=f"Outbound {provider_used} automation call dispatched.",
            started_at=now,
        )
        db.add(call_log)
        await db.flush()
        job.call_log_id = call_log.id
        job.status = AutomationJobStatus.DISPATCHED
        _clear_lease()
        await db.commit()
        WORKER_RUNTIME_METRICS["jobs_dispatched_twilio"] += 1
        _log_event(
            logging.INFO,
            "automation_job_dispatched_twilio",
            job_id=str(job.id),
            automation_id=str(automation.id),
            call_sid=call_sid,
            call_log_id=call_log.id,
        )
        return "DISPATCHED"

    # Failure handling: permanent vs temporary
    error_msg = telephony_result.get("error", "Carrier dispatch rejected")
    is_permanent = bool(telephony_result.get("permanent", False)) or not bool(telephony_result.get("retryable", True))
    attempt.telephony_provider = provider_used
    attempt.status = "FAILED"
    attempt.error_message = error_msg
    attempt.ended_at = finished_at

    max_allowed_retries = min(job.max_retries or 0, automation.max_retries or 0)
    if not is_permanent and job.attempt_number < max_allowed_retries:
        delay_seconds = int(
            (automation.retry_delay_seconds or 60)
            * ((automation.retry_backoff_multiplier or 2.0) ** (job.attempt_number - 1))
        )
        retry_at = finished_at + timedelta(seconds=max(1, delay_seconds))
        job.status = AutomationJobStatus.PENDING
        job.next_retry_at = retry_at
        job.scheduled_for = retry_at
        job.last_error = error_msg
        _clear_lease()

        call_schedule.status = CallStatus.SCHEDULED
        call_schedule.scheduled_time = retry_at
        from backend.app.services.notification_service import create_notification
        await create_notification(
            db,
            user_id=job.user_id,
            notif_type="RETRY_SCHEDULED",
            title=f"Retry scheduled: {automation.name}",
            message=f"Attempt {job.attempt_number}/{max_allowed_retries} failed ({error_msg}). Next retry queued.",
            reference_type="AUTOMATION_JOB",
            reference_id=str(job.id),
            commit=False,
        )
        await db.commit()
        await enqueue_automation_job(job.id, defer_until=retry_at, attempt=job.attempt_number)
        WORKER_RUNTIME_METRICS["jobs_retried"] += 1
        _log_event(
            logging.WARNING,
            "automation_job_scheduled_retry",
            job_id=str(job.id),
            attempt_number=job.attempt_number,
            max_retries=max_allowed_retries,
            next_retry_at=retry_at.isoformat(),
            error=error_msg,
        )
        return "RETRY_SCHEDULED"

    # Permanent failure or retry budget exhausted
    call_schedule.status = CallStatus.FAILED
    job.status = AutomationJobStatus.FAILED
    job.completed_at = finished_at
    job.last_error = error_msg
    _clear_lease()

    call_log = CallLog(
        user_id=job.user_id,
        schedule_id=call_schedule.id,
        contact_id=contact.id,
        message_id=automation.message_id,
        audio_asset_id=automation.audio_asset_id,
        language=automation.language,
        recipient_phone=raw_phone,
        telephony_provider=provider_used,
        telephony_call_sid=call_sid or f"FAIL_{call_schedule.id}",
        status=CallStatus.FAILED,
        duration_seconds=0.0,
        failure_reason=error_msg,
        started_at=now,
        ended_at=finished_at,
    )
    db.add(call_log)
    await db.flush()
    job.call_log_id = call_log.id
    from backend.app.services.notification_service import create_notification
    await create_notification(
        db,
        user_id=job.user_id,
        notif_type="CALL_FAILED",
        title=f"Call failed: {automation.name}",
        message=f"Failed calling {contact.name} ({raw_phone}): {error_msg}",
        reference_type="AUTOMATION_JOB",
        reference_id=str(job.id),
        commit=False,
    )
    await db.commit()

    if is_permanent:
        WORKER_RUNTIME_METRICS["jobs_failed_permanent"] += 1
    else:
        WORKER_RUNTIME_METRICS["jobs_failed_exhausted"] += 1

    _log_event(
        logging.ERROR,
        "automation_job_failed_terminal",
        job_id=str(job.id),
        permanent=is_permanent,
        attempt_number=job.attempt_number,
        error=error_msg,
    )
    return "FAILED_PERMANENT" if is_permanent else "FAILED_EXHAUSTED"


async def dispatch_due_automation_jobs(
    db: Optional[AsyncSession] = None,
    worker_id: Optional[str] = None,
    limit: int = 20,
    now_utc: Optional[datetime] = None,
) -> Dict[str, int]:
    """
    Recovers expired worker leases and atomically claims & executes due AutomationJobs.
    Safe across multiple ARQ workers and fallback scheduler ticks.
    """
    resolved_worker = worker_id or default_worker_id()
    now = ensure_utc(now_utc) or datetime.now(timezone.utc)
    WORKER_RUNTIME_METRICS["last_poll_at"] = now.isoformat()

    counts: Dict[str, int] = {
        "recovered": 0,
        "claimed": 0,
        "completed": 0,
        "dispatched": 0,
        "retried": 0,
        "failed": 0,
        "deferred": 0,
        "cancelled": 0,
    }

    async def _run(session: AsyncSession) -> None:
        counts["recovered"] = await _recover_expired_leases_with_session(session, now_utc=now)
        due_res = await session.execute(
            select(AutomationJob.id)
            .where(
                AutomationJob.status == AutomationJobStatus.PENDING,
                AutomationJob.scheduled_for <= now,
                or_(AutomationJob.next_retry_at.is_(None), AutomationJob.next_retry_at <= now),
            )
            .order_by(AutomationJob.scheduled_for.asc())
            .limit(limit)
        )
        due_ids: List[uuid.UUID] = [row[0] for row in due_res.fetchall()]

        for jid in due_ids:
            token = await claim_automation_job(session, jid, worker_id=resolved_worker, now_utc=now)
            if not token:
                continue
            counts["claimed"] += 1
            outcome = await execute_claimed_automation_job(
                session, jid, lease_token=token, worker_id=resolved_worker, now_utc=now
            )
            if outcome == "COMPLETED":
                counts["completed"] += 1
            elif outcome == "DISPATCHED":
                counts["dispatched"] += 1
            elif outcome == "RETRY_SCHEDULED":
                counts["retried"] += 1
            elif outcome in ("FAILED_PERMANENT", "FAILED_EXHAUSTED"):
                counts["failed"] += 1
            elif outcome == "DEFERRED_WINDOW":
                counts["deferred"] += 1
            elif outcome in ("CANCELLED", "CANCELLED_CONSENT"):
                counts["cancelled"] += 1

    if db is not None:
        await _run(db)
    else:
        async with AsyncSessionLocal() as session:
            await _run(session)
    return counts


async def arq_process_automation_job(ctx: Dict[str, Any], job_id_str: str) -> str:
    """ARQ task entrypoint for executing a single AutomationJob backed by DB leasing."""
    worker_id = ctx.get("worker_id") or default_worker_id()
    job_uuid = uuid.UUID(job_id_str)
    async with AsyncSessionLocal() as db:
        token = await claim_automation_job(db, job_uuid, worker_id=worker_id)
        if not token:
            return "SKIPPED_NOT_CLAIMED"
        return await execute_claimed_automation_job(db, job_uuid, lease_token=token, worker_id=worker_id)


async def arq_dispatch_due_jobs(ctx: Dict[str, Any]) -> Dict[str, int]:
    """ARQ cron entrypoint for recovering stale leases and scanning due automation jobs."""
    worker_id = ctx.get("worker_id") or default_worker_id()
    return await dispatch_due_automation_jobs(worker_id=worker_id)


async def on_worker_startup(ctx: Dict[str, Any]) -> None:
    worker_id = default_worker_id()
    ctx["worker_id"] = worker_id
    recovered = await recover_expired_leases()
    _log_event(logging.INFO, "arq_automation_worker_started", worker_id=worker_id, leases_recovered=recovered)


async def on_worker_shutdown(ctx: Dict[str, Any]) -> None:
    _log_event(logging.INFO, "arq_automation_worker_stopped", worker_id=ctx.get("worker_id"))


class WorkerSettings:
    """ARQ WorkerSettings (`arq backend.app.worker.automation_worker.WorkerSettings`)."""

    redis_settings = get_redis_settings()
    functions = [arq_process_automation_job, arq_dispatch_due_jobs]
    cron_jobs = [cron(arq_dispatch_due_jobs, second={0, 30})]
    on_startup = on_worker_startup
    on_shutdown = on_worker_shutdown
    max_jobs = 10
    job_timeout = 300
    keep_result = 3600
