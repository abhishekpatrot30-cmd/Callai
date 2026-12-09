import io
import csv
import json
import re
import uuid
from datetime import datetime, timezone, timedelta
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Request, status, Query, Response, UploadFile, File, Form
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_
from sqlalchemy.orm import selectinload

from backend.app.api.deps import get_current_user
from backend.app.core.config import settings
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.models.contact import Contact
from backend.app.models.message import Message
from backend.app.models.audio import AudioAsset
from backend.app.models.call import CallSchedule, CallLog, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.telephony import CallAttempt
from backend.app.schemas.call import (
    CallScheduleCreate,
    CallDialNowRequest,
    CallScheduleUpdate,
    CallScheduleResponse,
    CallLogResponse,
    CallMetricsResponse,
    LiveCallComplete,
    CallRescheduleRequest,
    ConsentUpdateRequest,
    ConsentRecordResponse,
)
from backend.app.services.telephony_service import TelephonyService
from backend.app.core.languages import SUPPORTED_LANGUAGES_SET, normalize_language_code
from backend.app.services.audit_service import AuditService
from backend.app.services.ai_service import AIService
from backend.app.services.consent_service import (
    build_explicit_consent_record,
    ensure_outbound_consent_not_revoked,
)

router = APIRouter()

DEFAULT_GREETINGS = {
    "en": "Hello, this is CallMate AI calling with a scheduled message.",
    "hi": "नमस्ते, यह कॉलमेट एआई का एक निर्धारित संदेश है।",
    "kn": "ನಮಸ್ಕಾರ, ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಮೂಲಕ ನಿಗದಿತ ಸಂದೇಶವಾಗಿದೆ.",
    "ta": "வணக்கம், இது கால்மேட் ஏஐ வழியாக திட்டமிடப்பட்ட அழைப்பு.",
    "te": "నమస్కారం, ఇది కాల్‌మేట్ ఏఐ ద్వారా షెడ్యూల్ చేసిన కాల్.",
    "ml": "നമസ്കാരം, ഇത് കോൾമേറ്റ് എഐ വഴി ഷെഡ്യൂൾ ചെയ്ത കോളാണ്.",
    "mr": "नमस्कार, हा कॉलमेट एआय कडून नियोजित कॉल आहे.",
    "bn": "নমস্কার, এটি কলমেট এআই থেকে একটি নির্ধারিত কল।",
}


def _normalize_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def _schedule_load_options():
    return (
        selectinload(CallSchedule.contact),
        selectinload(CallSchedule.message),
        selectinload(CallSchedule.audio_asset),
    )


async def _ensure_outbound_consent_not_revoked(
    db: AsyncSession,
    user_id: int,
    contact_id: Optional[int],
    phone_number: str,
) -> None:
    await ensure_outbound_consent_not_revoked(
        db=db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
    )

@router.get("/metrics", response_model=CallMetricsResponse)
async def get_user_call_metrics(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Calculates live metrics exclusively from real database records."""
    # Scheduled pending
    sched_res = await db.execute(
        select(func.count(CallSchedule.id)).where(
            CallSchedule.user_id == current_user.id,
            CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING])
        )
    )
    scheduled_pending = sched_res.scalar() or 0

    # Total completed calls
    comp_res = await db.execute(
        select(func.count(CallLog.id), func.sum(CallLog.duration_seconds)).where(
            CallLog.user_id == current_user.id,
            CallLog.status == CallStatus.COMPLETED
        )
    )
    comp_row = comp_res.first()
    completed_calls = comp_row[0] or 0
    total_seconds = comp_row[1] or 0.0

    # Failed calls
    failed_res = await db.execute(
        select(func.count(CallLog.id)).where(
            CallLog.user_id == current_user.id,
            CallLog.status == CallStatus.FAILED
        )
    )
    failed_calls = failed_res.scalar() or 0

    total_calls = completed_calls + failed_calls
    success_rate = round((completed_calls / total_calls * 100.0), 1) if total_calls > 0 else 0.0

    return CallMetricsResponse(
        total_calls=total_calls,
        completed_calls=completed_calls,
        failed_calls=failed_calls,
        scheduled_pending=scheduled_pending,
        success_rate_percent=success_rate,
        total_duration_minutes=round(total_seconds / 60.0, 1)
    )

@router.post("/schedule", response_model=CallScheduleResponse, status_code=status.HTTP_201_CREATED)
async def create_call_schedule(
    schedule_in: CallScheduleCreate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    # Verify contact belongs to user
    c_res = await db.execute(
        select(Contact).where(Contact.id == schedule_in.contact_id, Contact.user_id == current_user.id)
    )
    contact = c_res.scalars().first()
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    # Ensure outbound call consent has not been revoked for this recipient
    await _ensure_outbound_consent_not_revoked(db, current_user.id, contact.id, contact.phone)

    # If message_id provided, verify ownership
    if schedule_in.message_id:
        m_res = await db.execute(
            select(Message).where(Message.id == schedule_in.message_id, Message.user_id == current_user.id)
        )
        msg = m_res.scalars().first()
        if not msg:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    # If audio_asset_id provided, verify ownership
    if schedule_in.audio_asset_id:
        a_res = await db.execute(
            select(AudioAsset).where(AudioAsset.id == schedule_in.audio_asset_id, AudioAsset.user_id == current_user.id)
        )
        audio = a_res.scalars().first()
        if not audio:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio asset not found")

    # Validate future scheduling and normalize to UTC
    now = datetime.now(timezone.utc)
    target_time = _normalize_utc(schedule_in.scheduled_time)
    if target_time < now - timedelta(minutes=2):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Scheduled time must be in the future."
        )

    # Duplicate check: same contact within the same minute
    dup_res = await db.execute(
        select(CallSchedule).where(
            CallSchedule.user_id == current_user.id,
            CallSchedule.contact_id == schedule_in.contact_id,
            CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED]),
            CallSchedule.scheduled_time >= target_time - timedelta(seconds=59),
            CallSchedule.scheduled_time <= target_time + timedelta(seconds=59),
        )
    )
    if dup_res.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="A call is already scheduled for this contact at the exact same time."
        )

    schedule = CallSchedule(
        user_id=current_user.id,
        contact_id=schedule_in.contact_id,
        message_id=schedule_in.message_id,
        audio_asset_id=schedule_in.audio_asset_id,
        scheduled_time=target_time,
        timezone=schedule_in.timezone or current_user.timezone or "Asia/Kolkata",
        language=schedule_in.language,
        voice_identifier=schedule_in.voice_identifier,
        call_purpose=(schedule_in.call_purpose or "").strip() or None,
        ai_instructions=(schedule_in.ai_instructions or "").strip() or None,
        status=CallStatus.SCHEDULED
    )
    db.add(schedule)

    # Regulatory compliance: store explicit consent audit record
    consent_channel = schedule_in.consent_channel or ("EXPLICIT_UI_CONSENT" if schedule_in.consent_confirmed else "WEB_PORTAL")
    consent_entry = build_explicit_consent_record(
        user_id=current_user.id,
        contact_id=contact.id,
        phone_number=contact.phone,
        consent_channel=consent_channel,
        ip_address=request.client.host if request.client else None,
        proof_notes=f"User authorized outbound scheduled call to contact {contact.name} (explicit={schedule_in.consent_confirmed})",
    )
    db.add(consent_entry)

    await db.commit()
    await db.refresh(schedule)

    await AuditService.log_action(
        db=db,
        action="CALL_SCHEDULED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details=f"Scheduled call for contact {contact.name} ({contact.phone})"
    )

    # Reload with relations
    res = await db.execute(
        select(CallSchedule)
        .options(*_schedule_load_options())
        .where(CallSchedule.id == schedule.id)
    )
    return res.scalars().first()


@router.post("/dial-now", response_model=CallScheduleResponse, status_code=status.HTTP_201_CREATED)
async def dial_call_now(
    dial_in: CallDialNowRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Immediately initiates a real outbound call (Twilio or Mock fallback) for the user's contact."""
    c_res = await db.execute(
        select(Contact).where(Contact.id == dial_in.contact_id, Contact.user_id == current_user.id)
    )
    contact = c_res.scalars().first()
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    if current_user.phone:
        own_digits = re.sub(r"\D", "", current_user.phone)[-10:]
        target_digits = re.sub(r"\D", "", contact.phone or "")[-10:]
        if own_digits and target_digits and own_digits == target_digits:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Cannot dial your own linked phone number. Select another contact to call or manage inbound calls.",
            )

    await _ensure_outbound_consent_not_revoked(db, current_user.id, contact.id, contact.phone)

    msg = None
    if dial_in.message_id:
        m_res = await db.execute(
            select(Message).where(Message.id == dial_in.message_id, Message.user_id == current_user.id)
        )
        msg = m_res.scalars().first()
        if not msg:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    audio = None
    if dial_in.audio_asset_id:
        a_res = await db.execute(
            select(AudioAsset).where(AudioAsset.id == dial_in.audio_asset_id, AudioAsset.user_id == current_user.id)
        )
        audio = a_res.scalars().first()
        if not audio:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio asset not found")

    now = datetime.now(timezone.utc)
    configured_provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()

    clean_purpose = (dial_in.call_purpose or "").strip() or None
    clean_instructions = (dial_in.ai_instructions or "").strip() or None

    schedule = CallSchedule(
        user_id=current_user.id,
        contact_id=contact.id,
        message_id=dial_in.message_id,
        audio_asset_id=dial_in.audio_asset_id,
        scheduled_time=now,
        timezone=dial_in.timezone or current_user.timezone or "Asia/Kolkata",
        language=dial_in.language,
        voice_identifier=dial_in.voice_identifier,
        call_purpose=clean_purpose,
        ai_instructions=clean_instructions,
        status=CallStatus.INITIATING,
        attempts_count=1,
    )
    db.add(schedule)
    consent_channel = dial_in.consent_channel or ("EXPLICIT_UI_CONSENT" if dial_in.consent_confirmed else "WEB_PORTAL")
    db.add(
        build_explicit_consent_record(
            user_id=current_user.id,
            contact_id=contact.id,
            phone_number=contact.phone,
            consent_channel=consent_channel,
            ip_address=request.client.host if request.client else None,
            proof_notes=f"User authorized immediate outbound call to contact {contact.name} (explicit={dial_in.consent_confirmed})",
        )
    )
    await db.commit()
    await db.refresh(schedule)

    attempt = CallAttempt(
        schedule_id=schedule.id,
        attempt_number=1,
        telephony_provider=configured_provider,
        status="INITIATING",
        attempted_at=now,
    )
    db.add(attempt)
    await db.commit()

    message_content = (
        msg.content
        if msg and msg.content
        else (
            f"Hello {contact.name}, I am calling from CallMate AI regarding {clean_purpose}."
            if clean_purpose
            else DEFAULT_GREETINGS.get(dial_in.language.lower(), DEFAULT_GREETINGS["en"])
        )
    )

    telephony_result = await TelephonyService.initiate_call(
        to_phone=contact.phone,
        message_text=message_content,
        voice_id=dial_in.voice_identifier,
        language=dial_in.language,
        schedule_id=schedule.id,
    )

    finished_at = datetime.now(timezone.utc)
    provider_used = telephony_result.get("provider", configured_provider)

    if telephony_result.get("success"):
        schedule.telephony_session_id = telephony_result.get("call_sid")
        attempt.telephony_provider = provider_used
        attempt.provider_call_sid = schedule.telephony_session_id
        if provider_used == "mock":
            est_duration = (
                round(float(audio.duration_seconds), 1)
                if audio and audio.duration_seconds
                else round(max(3.0, len(message_content) / 14.0), 1)
            )
            schedule.status = CallStatus.COMPLETED
            attempt.status = "COMPLETED"
            attempt.ended_at = finished_at
            db.add(
                CallLog(
                    user_id=current_user.id,
                    schedule_id=schedule.id,
                    contact_id=contact.id,
                    message_id=dial_in.message_id,
                    audio_asset_id=dial_in.audio_asset_id,
                    language=dial_in.language,
                    direction="OUTBOUND",
                    recipient_phone=contact.phone,
                    telephony_provider="mock",
                    telephony_call_sid=schedule.telephony_session_id,
                    status=CallStatus.COMPLETED,
                    call_outcome="COMPLETED",
                    call_purpose=clean_purpose,
                    ai_provider_used="builtin",
                    recording_disclosed=bool(settings.AI_RECORDING_DISCLOSURE_ENABLED),
                    duration_seconds=est_duration,
                    transcript=message_content,
                    summary=f"Completed immediate simulated outbound call in {dial_in.language.upper()} to {contact.name}.",
                    action_items=json.dumps([]),
                    started_at=now,
                    ended_at=finished_at,
                )
            )
        else:
            schedule.status = CallStatus.IN_PROGRESS
            attempt.status = "IN_PROGRESS"
    else:
        error_msg = telephony_result.get("error", "Carrier dispatch rejected")
        schedule.status = CallStatus.FAILED
        attempt.telephony_provider = provider_used
        attempt.status = "FAILED"
        attempt.error_message = error_msg
        attempt.ended_at = finished_at
        db.add(
            CallLog(
                user_id=current_user.id,
                schedule_id=schedule.id,
                contact_id=contact.id,
                message_id=dial_in.message_id,
                audio_asset_id=dial_in.audio_asset_id,
                language=dial_in.language,
                direction="OUTBOUND",
                recipient_phone=contact.phone,
                telephony_provider=provider_used,
                telephony_call_sid=schedule.telephony_session_id or f"FAIL_{schedule.id}",
                status=CallStatus.FAILED,
                call_outcome="FAILED",
                call_purpose=clean_purpose,
                duration_seconds=0.0,
                failure_reason=error_msg,
                started_at=now,
                ended_at=finished_at,
            )
        )

    await db.commit()
    await AuditService.log_action(
        db=db,
        action="CALL_DIAL_NOW",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details=f"Immediate outbound call to {contact.name} ({contact.phone}) via {provider_used}: {schedule.status.value}",
    )

    if not telephony_result.get("success"):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=telephony_result.get("error", "Failed to initiate outbound call"),
        )

    res = await db.execute(
        select(CallSchedule).options(*_schedule_load_options()).where(CallSchedule.id == schedule.id)
    )
    return res.scalars().first()


@router.get("/consent", response_model=List[ConsentRecordResponse])
async def list_consent_records(
    contact_id: Optional[int] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Lists outbound AI call consent records owned by the current user."""
    query = select(ConsentRecord).where(ConsentRecord.user_id == current_user.id)
    if contact_id is not None:
        query = query.where(ConsentRecord.contact_id == contact_id)
    res = await db.execute(query.order_by(ConsentRecord.id.desc()).limit(100))
    return res.scalars().all()


@router.post("/consent", response_model=ConsentRecordResponse, status_code=status.HTTP_201_CREATED)
async def update_consent_record(
    consent_in: ConsentUpdateRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Grants or revokes outbound AI call consent for a user's contact or phone number."""
    contact = None
    phone_number = (consent_in.phone_number or "").strip()

    if consent_in.contact_id is not None:
        c_res = await db.execute(
            select(Contact).where(Contact.id == consent_in.contact_id, Contact.user_id == current_user.id)
        )
        contact = c_res.scalars().first()
        if not contact:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")
        if not phone_number:
            phone_number = contact.phone

    if not phone_number:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Either contact_id or phone_number is required.",
        )

    now = datetime.now(timezone.utc)
    record = ConsentRecord(
        user_id=current_user.id,
        contact_id=contact.id if contact else None,
        phone_number=phone_number,
        consent_type=consent_in.consent_type,
        status=consent_in.status,
        consent_channel="WEB_PORTAL",
        ip_address=request.client.host if request.client else None,
        proof_notes=consent_in.proof_notes or f"User updated consent status to {consent_in.status}",
        granted_at=now,
        revoked_at=now if consent_in.status == "REVOKED" else None,
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)

    await AuditService.log_action(
        db=db,
        action=f"CONSENT_{consent_in.status}",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CONSENT_RECORD",
        target_id=str(record.id),
        details=f"Consent {consent_in.status} for {phone_number}",
    )
    return record

@router.get("/schedules", response_model=List[CallScheduleResponse])
async def list_schedules(
    status_filter: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    query = (
        select(CallSchedule)
        .options(*_schedule_load_options())
        .where(CallSchedule.user_id == current_user.id)
    )
    if status_filter and status_filter.strip().upper() != "ALL":
        clean_status = status_filter.strip().upper()
        if clean_status in CallStatus.__members__:
            query = query.where(CallSchedule.status == CallStatus[clean_status])
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid call status filter: {status_filter}"
            )
        
    query = query.order_by(CallSchedule.scheduled_time.asc())
    res = await db.execute(query)
    return res.scalars().all()


@router.patch("/schedules/{schedule_id}", response_model=CallScheduleResponse)
async def update_schedule(
    schedule_id: int,
    schedule_in: CallScheduleUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Updates an unlogged pending call schedule belonging to the authenticated user."""
    res = await db.execute(
        select(CallSchedule).where(CallSchedule.id == schedule_id, CallSchedule.user_id == current_user.id)
    )
    schedule = res.scalars().first()
    if not schedule:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scheduled call not found")

    if schedule.status in (CallStatus.IN_PROGRESS, CallStatus.COMPLETED, CallStatus.FAILED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot modify a call schedule with status {schedule.status.value}.",
        )

    if schedule_in.scheduled_time is not None:
        new_time = _normalize_utc(schedule_in.scheduled_time)
        if new_time < datetime.now(timezone.utc) - timedelta(minutes=2):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Scheduled time must be in the future.",
            )
        schedule.scheduled_time = new_time
    if schedule_in.timezone is not None:
        schedule.timezone = schedule_in.timezone
    if schedule_in.language is not None:
        schedule.language = schedule_in.language
    if schedule_in.voice_identifier is not None:
        schedule.voice_identifier = schedule_in.voice_identifier
    if schedule_in.call_purpose is not None:
        schedule.call_purpose = schedule_in.call_purpose.strip() or None
    if schedule_in.ai_instructions is not None:
        schedule.ai_instructions = schedule_in.ai_instructions.strip() or None
    if schedule_in.status is not None:
        if schedule_in.status not in (CallStatus.SCHEDULED, CallStatus.CANCELLED):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Schedule status can only be updated to SCHEDULED or CANCELLED.",
            )
        schedule.status = schedule_in.status

    await db.commit()
    await db.refresh(schedule)
    await AuditService.log_action(
        db=db,
        action="CALL_SCHEDULE_UPDATED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details=f"Updated call schedule #{schedule.id}",
    )
    reloaded = await db.execute(
        select(CallSchedule).options(*_schedule_load_options()).where(CallSchedule.id == schedule.id)
    )
    return reloaded.scalars().first()


@router.delete("/schedules/{schedule_id}", status_code=status.HTTP_200_OK)
async def cancel_schedule(
    schedule_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    res = await db.execute(
        select(CallSchedule).where(CallSchedule.id == schedule_id, CallSchedule.user_id == current_user.id)
    )
    schedule = res.scalars().first()
    if not schedule:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scheduled call not found")
        
    if schedule.status in [CallStatus.COMPLETED, CallStatus.IN_PROGRESS]:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot cancel a call that is {schedule.status.value}"
        )
        
    schedule.status = CallStatus.CANCELLED
    schedule.next_retry_at = None
    await db.commit()
    
    await AuditService.log_action(
        db=db,
        action="CALL_CANCELLED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details="User cancelled scheduled call"
    )
    return {"message": "Call schedule has been cancelled successfully."}


@router.post("/schedules/{schedule_id}/reschedule", response_model=CallScheduleResponse)
async def reschedule_call(
    schedule_id: int,
    reschedule_in: CallRescheduleRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Reschedules an eligible unlogged call to a new future time in the user's timezone."""
    res = await db.execute(
        select(CallSchedule)
        .options(selectinload(CallSchedule.contact))
        .where(CallSchedule.id == schedule_id, CallSchedule.user_id == current_user.id)
    )
    schedule = res.scalars().first()
    if not schedule:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scheduled call not found")

    if schedule.status in (CallStatus.IN_PROGRESS, CallStatus.COMPLETED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot reschedule a call that is {schedule.status.value}."
        )

    existing_log_res = await db.execute(select(CallLog).where(CallLog.schedule_id == schedule.id))
    if existing_log_res.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Calls with an existing history log cannot be rescheduled in place; please retry from Call History."
        )

    if schedule.contact:
        await _ensure_outbound_consent_not_revoked(db, current_user.id, schedule.contact_id, schedule.contact.phone)

    now = datetime.now(timezone.utc)
    new_time = _normalize_utc(reschedule_in.scheduled_time)
    if new_time < now - timedelta(minutes=2):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Rescheduled time must be set in the future."
        )

    old_time = schedule.scheduled_time
    schedule.scheduled_time = new_time
    if reschedule_in.timezone:
        schedule.timezone = reschedule_in.timezone
    schedule.status = CallStatus.SCHEDULED
    schedule.attempts_count = 0
    schedule.next_retry_at = None

    await db.commit()
    await db.refresh(schedule)

    await AuditService.log_action(
        db=db,
        action="CALL_RESCHEDULED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details=f"Rescheduled call #{schedule.id} from {old_time.isoformat()} to {new_time.isoformat()} ({schedule.timezone}). Reason: {reschedule_in.reason or 'User requested'}"
    )

    reloaded = await db.execute(
        select(CallSchedule)
        .options(*_schedule_load_options())
        .where(CallSchedule.id == schedule.id)
    )
    return reloaded.scalars().first()

@router.get("/export-history")
async def export_call_history(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Exports authenticated user's call history as a structured CSV document."""
    query = (
        select(CallLog)
        .outerjoin(Contact, CallLog.contact_id == Contact.id)
        .options(selectinload(CallLog.contact))
        .where(CallLog.user_id == current_user.id)
        .order_by(CallLog.created_at.desc())
    )
    res = await db.execute(query)
    logs = res.scalars().all()

    def _csv_safe(val: object, allow_phone_plus: bool = False) -> str:
        text = str(val or "").replace("\r", " ").replace("\n", " ")
        if not text:
            return ""
        if allow_phone_plus and text.startswith("+") and text[1:].replace(" ", "").isdigit():
            return text
        if text[0] in ("=", "+", "-", "@", "\t"):
            return "'" + text
        return text

    output = io.StringIO()
    writer = csv.writer(output)
    writer.writerow([
        "Call ID", "Contact Name", "Phone", "Date (UTC)", "Duration (Seconds)",
        "Status", "Provider", "Provider SID", "Summary", "Failure Reason"
    ])
    for l in logs:
        contact_name = l.contact.name if l.contact else "Unknown"
        writer.writerow([
            l.id,
            _csv_safe(contact_name),
            _csv_safe(l.recipient_phone, allow_phone_plus=True),
            l.created_at.isoformat() if l.created_at else "",
            f"{l.duration_seconds:.1f}",
            l.status.value if hasattr(l.status, 'value') else str(l.status),
            _csv_safe(l.telephony_provider),
            _csv_safe(l.telephony_call_sid or ""),
            _csv_safe(l.summary or ""),
            _csv_safe(l.failure_reason or ""),
        ])

    csv_data = output.getvalue()
    return Response(
        content=csv_data,
        media_type="text/csv",
        headers={
            "Content-Disposition": f"attachment; filename=callmate_history_{current_user.id}.csv",
            "X-Content-Type-Options": "nosniff",
        },
    )

@router.get("/history/search", response_model=List[CallLogResponse])
async def search_call_history(
    q: str = Query(..., min_length=1, max_length=200),
    limit: int = Query(30, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Search user-owned call logs by contact, phone, transcript, or AI summary."""
    pattern = f"%{q.strip()}%"
    query = (
        select(CallLog)
        .outerjoin(Contact, CallLog.contact_id == Contact.id)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(
            CallLog.user_id == current_user.id,
            or_(
                CallLog.recipient_phone.ilike(pattern),
                CallLog.transcript.ilike(pattern),
                CallLog.summary.ilike(pattern),
                CallLog.failure_reason.ilike(pattern),
                Contact.name.ilike(pattern),
            ),
        )
        .order_by(CallLog.created_at.desc())
        .limit(limit)
    )
    res = await db.execute(query)
    return res.scalars().all()

@router.post("/history/{call_log_id}/summarize")
async def summarize_call_log(
    call_log_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Generates and persists a consent-verified CallSummary for a user-owned call."""
    from backend.app.services.summary_service import generate_and_save_call_summary
    return await generate_and_save_call_summary(db, user_id=current_user.id, call_log_id=call_log_id)

@router.get("/history/{call_log_id}", response_model=CallLogResponse)
async def get_call_history_detail(
    call_log_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Returns complete details of a specific call for the Call Details modal/page."""
    res = await db.execute(
        select(CallLog)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(CallLog.id == call_log_id, CallLog.user_id == current_user.id)
    )
    log = res.scalars().first()
    if not log:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Call record not found")
    return log

@router.get("/voicemails", response_model=List[CallLogResponse])
async def list_voicemails_and_unanswered_calls(
    limit: int = Query(50, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Lists saved inbound voicemails and unanswered calls handled automatically by AI."""
    query = (
        select(CallLog)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(
            CallLog.user_id == current_user.id,
            or_(
                CallLog.voicemail_saved.is_(True),
                CallLog.call_outcome.in_(["VOICEMAIL", "AI_AUTO_ANSWERED", "MISSED", "HANDOFF"]),
            ),
        )
        .order_by(CallLog.created_at.desc())
        .limit(limit)
    )
    res = await db.execute(query)
    return res.scalars().all()


@router.post("/voicemails", response_model=CallLogResponse, status_code=status.HTTP_201_CREATED)
async def save_inbound_voicemail(
    caller_phone: str = Form("Unknown"),
    caller_name: str = Form(""),
    language: str = Form("en"),
    transcript_hint: str = Form(""),
    file: Optional[UploadFile] = File(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Records/saves an incoming caller voicemail audio file (when user did not receive the call),
    transcribes it, generates a friendly AI reply + call summary, and stores it in CallLog for playback.
    """
    from backend.app.schemas.contact import normalize_phone_number
    from backend.app.services.notification_service import create_notification
    from backend.app.services.speech_service import SpeechService
    from backend.app.services.storage_service import StorageService
    from backend.app.services.summary_service import generate_and_save_call_summary
    from backend.app.services.voice_orchestrator_service import VoiceOrchestratorService

    norm_phone = caller_phone.strip() or "Unknown"
    try:
        if norm_phone != "Unknown":
            norm_phone = normalize_phone_number(norm_phone)
    except ValueError:
        pass

    matched_contact = None
    if norm_phone != "Unknown":
        c_res = await db.execute(
            select(Contact).where(Contact.user_id == current_user.id, Contact.phone == norm_phone)
        )
        matched_contact = c_res.scalars().first()

    caller_label = caller_name.strip() or (matched_contact.name if matched_contact else norm_phone)
    lang = normalize_language_code(language or current_user.preferred_language)

    audio_bytes: Optional[bytes] = None
    audio_asset_id: Optional[int] = None
    voicemail_url: Optional[str] = None
    voicemail_duration = 0.0
    filename = "voicemail.webm"

    if file is not None:
        audio_bytes = await file.read()
        if audio_bytes:
            safe_ext, safe_mime = StorageService.validate_audio_upload(
                filename=file.filename or "voicemail.webm",
                content_type=file.content_type,
                content=audio_bytes,
            )
            filename = f"voicemail{safe_ext}"
            stored_path = await StorageService.save_audio_file(audio_bytes, filename)
            voicemail_duration = round(max(1.0, len(audio_bytes) / 16000.0), 1)
            asset = AudioAsset(
                user_id=current_user.id,
                title=f"Voicemail from {caller_label}",
                file_path=stored_path,
                file_size_bytes=len(audio_bytes),
                duration_seconds=voicemail_duration,
                mime_type=safe_mime,
                is_synthetic_ai=False,
                is_user_recording=False,
            )
            db.add(asset)
            await db.flush()
            audio_asset_id = asset.id
            voicemail_url = f"/api/v1/audio/{asset.id}/file"

    stt = await VoiceOrchestratorService.speech_adapter.transcribe(
        audio_bytes=audio_bytes,
        filename=filename,
        hint_language=lang,
        transcript_hint=transcript_hint,
    )
    spoken_text = (stt.get("transcript") or transcript_hint or "").strip()
    if not spoken_text and audio_bytes:
        spoken_text = "Caller left an audio voicemail while you were unavailable."
    elif not spoken_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide voicemail audio or a spoken message.",
        )

    ai_turn = await VoiceOrchestratorService.generate_turn_response(
        caller_utterance=spoken_text,
        direction="INBOUND",
        call_ref=f"vm-{uuid.uuid4().hex[:8]}",
        language=lang,
        caller_name=caller_label,
        call_purpose="Unanswered incoming call voicemail",
        turn_number=1,
    )
    ai_reply = ai_turn.get("reply") or "Thank you, your message has been saved for the owner."

    now = datetime.now(timezone.utc)
    call_log = CallLog(
        user_id=current_user.id,
        contact_id=matched_contact.id if matched_contact else None,
        audio_asset_id=audio_asset_id,
        language=lang,
        direction="INBOUND",
        recipient_phone=norm_phone,
        telephony_provider="twilio_inbound",
        telephony_call_sid=f"VM_{uuid.uuid4().hex[:20]}",
        status=CallStatus.COMPLETED,
        call_outcome="VOICEMAIL",
        call_purpose="Unanswered incoming call voicemail",
        ai_provider_used=ai_turn.get("ai_provider"),
        recording_disclosed=True,
        voicemail_url=voicemail_url,
        voicemail_duration_seconds=voicemail_duration,
        voicemail_saved=True,
        duration_seconds=voicemail_duration,
        transcript=f"Caller: {spoken_text}\nAI: {ai_reply}",
        summary=f"Voicemail from {caller_label}: {spoken_text[:180]}",
        started_at=now,
        ended_at=now,
    )
    db.add(call_log)
    await db.flush()

    await create_notification(
        db,
        user_id=current_user.id,
        notif_type="VOICEMAIL",
        title=f"New voicemail from {caller_label}",
        message=spoken_text[:300],
        reference_type="CALL_LOG",
        reference_id=str(call_log.id),
        commit=False,
    )
    await db.commit()

    try:
        await generate_and_save_call_summary(db, user_id=current_user.id, call_log_id=call_log.id)
    except Exception:
        pass

    reloaded = await db.execute(
        select(CallLog)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(CallLog.id == call_log.id)
    )
    return reloaded.scalars().first()


@router.get("/history", response_model=List[CallLogResponse])
async def list_call_history(
    status_filter: Optional[str] = Query(None),
    direction: Optional[str] = Query(None),
    outcome: Optional[str] = Query(None),
    search: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=100),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    query = (
        select(CallLog)
        .outerjoin(Contact, CallLog.contact_id == Contact.id)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(CallLog.user_id == current_user.id)
    )
    if status_filter and status_filter.strip().upper() != "ALL":
        clean_status = status_filter.strip().upper()
        if clean_status == "MISSED":
            query = query.where(CallLog.call_outcome == "MISSED")
        elif clean_status in CallStatus.__members__:
            query = query.where(CallLog.status == CallStatus[clean_status])
        else:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid call status filter: {status_filter}"
            )
    if direction and direction.strip().upper() in ("INBOUND", "OUTBOUND"):
        clean_dir = direction.strip().upper()
        if clean_dir == "INBOUND":
            query = query.where(or_(CallLog.direction == "INBOUND", CallLog.telephony_provider == "twilio_inbound"))
        else:
            query = query.where(CallLog.direction != "INBOUND", CallLog.telephony_provider != "twilio_inbound")
    if outcome and outcome.strip().upper() != "ALL":
        query = query.where(CallLog.call_outcome == outcome.strip().upper())
    if search:
        s = f"%{search.strip()}%"
        query = query.where(or_(CallLog.recipient_phone.ilike(s), Contact.name.ilike(s), CallLog.call_purpose.ilike(s)))
        
    query = query.order_by(CallLog.created_at.desc()).limit(limit)
    res = await db.execute(query)
    return res.scalars().all()

@router.post("/history/{call_log_id}/retry", response_model=CallScheduleResponse)
async def retry_call(
    call_log_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Safely creates a new call schedule for a previously failed call while inheriting language, voice, and audio settings."""
    res = await db.execute(
        select(CallLog)
        .options(
            selectinload(CallLog.schedule),
            selectinload(CallLog.message),
        )
        .where(CallLog.id == call_log_id, CallLog.user_id == current_user.id)
    )
    log = res.scalars().first()
    if not log:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Eligible call record not found for retry")

    contact_id = log.contact_id
    phone_number = log.recipient_phone
    if contact_id:
        c_res = await db.execute(
            select(Contact).where(Contact.id == contact_id, Contact.user_id == current_user.id)
        )
        contact = c_res.scalars().first()
        if not contact:
            contact_id = None
        else:
            phone_number = contact.phone

    if not contact_id and phone_number:
        c_res = await db.execute(
            select(Contact).where(Contact.user_id == current_user.id, Contact.phone == phone_number)
        )
        contact = c_res.scalars().first()
        if contact:
            contact_id = contact.id

    if not contact_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Original contact is no longer in your address book; recreate the contact before retrying.",
        )

    await _ensure_outbound_consent_not_revoked(db, current_user.id, contact_id, phone_number)

    orig_schedule = log.schedule
    retry_language = (
        (orig_schedule.language if orig_schedule and orig_schedule.language else None)
        or log.language
        or (log.message.language if log.message and log.message.language else None)
        or current_user.preferred_language
        or "en"
    )
    retry_voice = (
        (orig_schedule.voice_identifier if orig_schedule and orig_schedule.voice_identifier else None)
        or current_user.preferred_voice
        or "alloy"
    )
    retry_audio_id = (orig_schedule.audio_asset_id if orig_schedule else None) or log.audio_asset_id
    retry_timezone = (orig_schedule.timezone if orig_schedule and orig_schedule.timezone else None) or current_user.timezone or "Asia/Kolkata"

    new_schedule = CallSchedule(
        user_id=current_user.id,
        contact_id=contact_id,
        message_id=log.message_id,
        audio_asset_id=retry_audio_id,
        scheduled_time=datetime.now(timezone.utc),
        timezone=retry_timezone,
        status=CallStatus.SCHEDULED,
        language=retry_language,
        voice_identifier=retry_voice,
        rescheduled_from_id=orig_schedule.id if orig_schedule else None,
    )
    db.add(new_schedule)
    await db.commit()
    await db.refresh(new_schedule)

    await AuditService.log_action(
        db=db,
        action="CALL_RETRIED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(new_schedule.id),
        details=f"Created retry schedule #{new_schedule.id} from call log #{log.id}",
    )

    reloaded = await db.execute(
        select(CallSchedule)
        .options(*_schedule_load_options())
        .where(CallSchedule.id == new_schedule.id)
    )
    return reloaded.scalars().first()

@router.post("/live-complete", response_model=CallLogResponse, status_code=status.HTTP_201_CREATED)
async def complete_live_call(
    call_data: LiveCallComplete,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Saves an active live telephony session to genuine database CallLog with duration,
    transcript, and automatic AI summary/action item extraction.
    """
    contact = None
    if call_data.contact_id is not None:
        c_res = await db.execute(
            select(Contact).where(Contact.id == call_data.contact_id, Contact.user_id == current_user.id)
        )
        contact = c_res.scalars().first()
        if not contact:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    from backend.app.schemas.contact import normalize_phone_number
    raw_phone = call_data.recipient_phone or (contact.phone if contact else "")
    try:
        resolved_phone = normalize_phone_number(raw_phone)
    except ValueError:
        resolved_phone = (raw_phone or "").strip()

    await _ensure_outbound_consent_not_revoked(
        db=db,
        user_id=current_user.id,
        contact_id=contact.id if contact else None,
        phone_number=resolved_phone,
    )

    summary = call_data.summary
    action_items = call_data.action_items
    if not summary or not action_items:
        ai_extracted = AIService.extract_summary_and_action_items(call_data.transcript)
        if not summary:
            summary = ai_extracted["summary"]
        if not action_items:
            action_items = json.dumps(ai_extracted["action_items"])

    now = datetime.now(timezone.utc)
    started_at = datetime.fromtimestamp(now.timestamp() - max(call_data.duration_seconds, 1.0), tz=timezone.utc)

    call_log = CallLog(
        user_id=current_user.id,
        contact_id=contact.id if contact else None,
        language=call_data.language or current_user.preferred_language or "en",
        recipient_phone=resolved_phone,
        telephony_provider="live_console",
        telephony_call_sid=f"LIVE_{uuid.uuid4().hex[:20]}",
        status=call_data.status,
        duration_seconds=call_data.duration_seconds,
        transcript=call_data.transcript,
        summary=summary,
        action_items=action_items,
        started_at=started_at,
        ended_at=now
    )
    db.add(call_log)
    await db.commit()
    await db.refresh(call_log)

    await AuditService.log_action(
        db=db,
        action="LIVE_CALL_COMPLETED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="CALL_LOG",
        target_id=str(call_log.id),
        details=f"Live call completed for {call_data.recipient_phone} ({call_data.duration_seconds:.1f}s)"
    )

    res = await db.execute(
        select(CallLog)
        .options(
            selectinload(CallLog.contact),
            selectinload(CallLog.message),
            selectinload(CallLog.audio_asset),
            selectinload(CallLog.schedule).selectinload(CallSchedule.contact),
            selectinload(CallLog.schedule).selectinload(CallSchedule.message),
            selectinload(CallLog.schedule).selectinload(CallSchedule.audio_asset),
        )
        .where(CallLog.id == call_log.id)
    )
    return res.scalars().first()
