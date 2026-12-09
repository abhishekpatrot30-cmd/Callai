import json
import asyncio
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional
from sqlalchemy import select, update, and_, or_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.core.config import settings
from backend.app.core.database import AsyncSessionLocal
from backend.app.models.automation import AutomationJob
from backend.app.models.call import CallSchedule, CallLog, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.telephony import CallAttempt
from backend.app.services.consent_service import is_outbound_consent_revoked
from backend.app.services.notification_service import create_notification
from backend.app.services.telephony_service import TelephonyService

logger = logging.getLogger(__name__)

DEFAULT_GREETINGS = {
    "en": "Hello, this is CallMate AI calling with an automated message.",
    "hi": "नमस्ते, यह कॉलमेट एआई का एक स्वचालित संदेश है।",
    "kn": "ನಮಸ್ಕಾರ, ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಮೂಲಕ ಕಳುಹಿಸಲಾದ ಸ್ವಯಂಚಾಲಿತ ಸಂದೇಶವಾಗಿದೆ.",
    "ta": "வணக்கம், இது கால்மேட் ஏஐ வழியாக தானியங்கி அழைப்பு.",
    "te": "నమస్కారం, ఇది కాల్‌మేట్ ఏఐ ద్వారా ఆటోమేటెడ్ కాల్.",
    "ml": "നമസ്കാരം, ഇത് കോൾമേറ്റ് എഐ വഴി ഓട്ടോമേറ്റഡ് കോളാണ്.",
    "mr": "नमस्कार, हा कॉलमेट एआय कडून स्वयंचलित निरोप आहे.",
    "bn": "নমস্কার, এটি কলমেট এআই থেকে একটি স্বয়ংক্রিয় কল বার্তা।",
}


async def _is_consent_revoked(
    db: AsyncSession,
    user_id: int,
    contact_id: Optional[int],
    phone_number: str,
) -> bool:
    """Checks whether the latest outbound AI call consent record for this recipient is REVOKED."""
    return await is_outbound_consent_revoked(
        db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
    )


async def _process_due_scheduled_calls_with_session(db: AsyncSession) -> int:
    now = datetime.now(timezone.utc)
    due_res = await db.execute(
        select(CallSchedule.id)
        .where(
            ~CallSchedule.automation_job.has(),
            or_(
                and_(
                    CallSchedule.status == CallStatus.SCHEDULED,
                    CallSchedule.scheduled_time <= now,
                ),
                and_(
                    CallSchedule.status == CallStatus.QUEUED,
                    CallSchedule.next_retry_at.is_not(None),
                    CallSchedule.next_retry_at <= now,
                ),
            )
        )
        .order_by(CallSchedule.scheduled_time.asc())
        .limit(50)
    )
    due_ids = [row[0] for row in due_res.fetchall()]
    processed_count = 0

    for schedule_id in due_ids:
        claim_res = await db.execute(
            update(CallSchedule)
            .where(
                CallSchedule.id == schedule_id,
                CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED]),
            )
            .values(status=CallStatus.INITIATING, next_retry_at=None)
        )
        if not claim_res.rowcount:
            continue
        await db.commit()

        call_res = await db.execute(
            select(CallSchedule)
            .options(
                selectinload(CallSchedule.contact),
                selectinload(CallSchedule.message),
                selectinload(CallSchedule.audio_asset),
            )
            .where(CallSchedule.id == schedule_id)
        )
        call = call_res.scalars().first()
        if not call:
            continue

        processed_count += 1
        call.attempts_count = (call.attempts_count or 0) + 1
        configured_provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()
        recipient_phone = call.contact.phone if call.contact else ""
        recipient_name = call.contact.name if call.contact else "Recipient"

        if not recipient_phone:
            call.status = CallStatus.FAILED
            attempt = CallAttempt(
                schedule_id=call.id,
                attempt_number=call.attempts_count,
                telephony_provider=configured_provider,
                status="FAILED",
                error_message="Missing recipient phone number.",
                attempted_at=now,
                ended_at=now,
            )
            db.add(attempt)
            db.add(
                CallLog(
                    user_id=call.user_id,
                    schedule_id=call.id,
                    contact_id=call.contact_id,
                    message_id=call.message_id,
                    audio_asset_id=call.audio_asset_id,
                    language=call.language,
                    recipient_phone="Unknown",
                    telephony_provider=configured_provider,
                    telephony_call_sid=f"FAIL_{call.id}",
                    status=CallStatus.FAILED,
                    duration_seconds=0.0,
                    failure_reason="Missing recipient phone number.",
                    started_at=now,
                    ended_at=now,
                )
            )
            await db.commit()
            continue

        if await _is_consent_revoked(db, call.user_id, call.contact_id, recipient_phone):
            call.status = CallStatus.CANCELLED
            attempt = CallAttempt(
                schedule_id=call.id,
                attempt_number=call.attempts_count,
                telephony_provider=configured_provider,
                status="CANCELLED",
                error_message="Outbound AI call consent has been revoked for this contact.",
                attempted_at=now,
                ended_at=now,
            )
            db.add(attempt)
            db.add(
                CallLog(
                    user_id=call.user_id,
                    schedule_id=call.id,
                    contact_id=call.contact_id,
                    message_id=call.message_id,
                    audio_asset_id=call.audio_asset_id,
                    language=call.language,
                    recipient_phone=recipient_phone,
                    telephony_provider=configured_provider,
                    telephony_call_sid=f"REVOKED_{call.id}",
                    status=CallStatus.CANCELLED,
                    duration_seconds=0.0,
                    failure_reason="Outbound AI call consent has been revoked.",
                    started_at=now,
                    ended_at=now,
                )
            )
            await db.commit()
            logger.info(f"Cancelled scheduled call {call.id} due to revoked consent.")
            continue

        attempt = CallAttempt(
            schedule_id=call.id,
            attempt_number=call.attempts_count,
            telephony_provider=configured_provider,
            status="INITIATING",
            attempted_at=now,
        )
        db.add(attempt)
        await db.commit()

        message_content = (
            call.message.content
            if call.message and call.message.content
            else DEFAULT_GREETINGS.get((call.language or "en").lower(), DEFAULT_GREETINGS["en"])
        )

        try:
            telephony_result = await TelephonyService.initiate_call(
                to_phone=recipient_phone,
                message_text=message_content,
                voice_id=call.voice_identifier,
                language=call.language,
                schedule_id=call.id,
            )
        except Exception as e:
            telephony_result = {
                "success": False,
                "error": str(e),
                "provider": configured_provider,
                "retryable": True,
            }

        finished_at = datetime.now(timezone.utc)
        provider_used = telephony_result.get("provider", configured_provider)

        if telephony_result.get("success"):
            call.telephony_session_id = telephony_result.get("call_sid")
            attempt.telephony_provider = provider_used
            attempt.provider_call_sid = call.telephony_session_id

            if provider_used == "mock":
                est_duration = (
                    round(float(call.audio_asset.duration_seconds), 1)
                    if call.audio_asset and call.audio_asset.duration_seconds
                    else round(max(3.0, len(message_content) / 14.0), 1)
                )
                call.status = CallStatus.COMPLETED
                attempt.status = "COMPLETED"
                attempt.ended_at = finished_at

                existing_log_res = await db.execute(
                    select(CallLog).where(CallLog.schedule_id == call.id)
                )
                existing_log = existing_log_res.scalars().first()
                if not existing_log:
                    db.add(
                        CallLog(
                            user_id=call.user_id,
                            schedule_id=call.id,
                            contact_id=call.contact_id,
                            message_id=call.message_id,
                            audio_asset_id=call.audio_asset_id,
                            language=call.language,
                            recipient_phone=recipient_phone,
                            telephony_provider="mock",
                            telephony_call_sid=call.telephony_session_id,
                            status=CallStatus.COMPLETED,
                            duration_seconds=est_duration,
                            transcript=message_content,
                            summary=f"Completed simulated outbound call in {(call.language or 'en').upper()} to {recipient_name}.",
                            action_items=json.dumps([]),
                            started_at=now,
                            ended_at=finished_at,
                        )
                    )
                logger.info(
                    f"Scheduled call {call.id} completed via mock telephony ({call.telephony_session_id})."
                )
                await create_notification(
                    db,
                    user_id=call.user_id,
                    notif_type="CALL_COMPLETED",
                    title=f"Call completed: {recipient_name}",
                    message=f"Simulated call in {(call.language or 'en').upper()} finished ({est_duration:.0f}s).",
                    reference_type="CALL_SCHEDULE",
                    reference_id=str(call.id),
                    commit=False,
                )
            else:
                call.status = CallStatus.IN_PROGRESS
                attempt.status = "IN_PROGRESS"
                logger.info(
                    f"Scheduled call {call.id} dispatched to {provider_used} ({call.telephony_session_id}). Status: IN_PROGRESS"
                )
        else:
            error_msg = telephony_result.get("error", "Carrier dispatch rejected")
            attempt.telephony_provider = provider_used
            attempt.status = "FAILED"
            attempt.error_message = error_msg
            attempt.ended_at = finished_at

            max_attempts = call.max_attempts or 3
            retryable = telephony_result.get("retryable", True)
            if retryable and call.attempts_count < max_attempts:
                backoff_seconds = 60 * (2 ** (call.attempts_count - 1))
                call.status = CallStatus.QUEUED
                call.next_retry_at = finished_at + timedelta(seconds=backoff_seconds)
                logger.warning(
                    f"Scheduled call {call.id} attempt {call.attempts_count}/{max_attempts} failed ({error_msg}); retrying at {call.next_retry_at.isoformat()}."
                )
            else:
                call.status = CallStatus.FAILED
                call.next_retry_at = None
                existing_log_res = await db.execute(
                    select(CallLog).where(CallLog.schedule_id == call.id)
                )
                if not existing_log_res.scalars().first():
                    db.add(
                        CallLog(
                            user_id=call.user_id,
                            schedule_id=call.id,
                            contact_id=call.contact_id,
                            message_id=call.message_id,
                            audio_asset_id=call.audio_asset_id,
                            language=call.language,
                            recipient_phone=recipient_phone,
                            telephony_provider=provider_used,
                            telephony_call_sid=call.telephony_session_id or f"FAIL_{call.id}",
                            status=CallStatus.FAILED,
                            duration_seconds=0.0,
                            failure_reason=error_msg,
                            started_at=now,
                            ended_at=finished_at,
                        )
                    )
                logger.warning(f"Scheduled call {call.id} permanently failed dispatch: {error_msg}")
                await create_notification(
                    db,
                    user_id=call.user_id,
                    notif_type="CALL_FAILED",
                    title=f"Call failed: {recipient_name}",
                    message=f"Call dispatch failed: {error_msg}",
                    reference_type="CALL_SCHEDULE",
                    reference_id=str(call.id),
                    commit=False,
                )

        await db.commit()

    return processed_count


async def process_due_scheduled_calls(db: Optional[AsyncSession] = None) -> int:
    """
    Scans for due scheduled calls (including queued retries), enforces consent,
    dispatches via TelephonyService, completes mock dispatches cleanly, and manages retries.
    """
    if db is not None:
        return await _process_due_scheduled_calls_with_session(db)

    async with AsyncSessionLocal() as session:
        return await _process_due_scheduled_calls_with_session(session)


async def run_scheduler_loop(poll_interval_seconds: int = 15):
    """Continuous background loop for manual schedules and ARQ-compatible automation recovery."""
    from backend.app.worker.automation_worker import dispatch_due_automation_jobs, recover_expired_leases

    logger.info("CallMate AI background scheduler loop initiated.")
    try:
        recovered = await recover_expired_leases()
        if recovered:
            logger.info(f"Recovered {recovered} unfinished/expired automation job leases on startup.")
    except Exception as exc:
        logger.warning(f"Startup automation lease recovery note: {exc}")

    while True:
        try:
            await process_due_scheduled_calls()
            await dispatch_due_automation_jobs()
        except Exception as e:
            logger.error(f"Error in scheduler execution loop: {e}")
        await asyncio.sleep(poll_interval_seconds)
