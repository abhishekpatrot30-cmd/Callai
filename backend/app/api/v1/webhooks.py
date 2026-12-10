import asyncio
import os
import hmac
import hashlib
import base64
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any
from xml.sax.saxutils import escape as xml_escape
from fastapi import APIRouter, Request, HTTPException, status, Depends, Query, WebSocket, WebSocketDisconnect
from fastapi.responses import Response, FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_
from sqlalchemy.orm import selectinload

from backend.app.core.database import get_db
from backend.app.core.security import verify_webhook_signature
from backend.app.core.config import settings
from backend.app.core.languages import TWILIO_LANG_VOICE_MAP as CORE_TWILIO_LANG_VOICE_MAP, normalize_language_code
from backend.app.models.call import CallSchedule, CallLog, CallStatus
from backend.app.models.audio import AudioAsset
from backend.app.models.automation import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationJobStatus,
    AutomationStatus,
)
from backend.app.models.telephony import ProviderWebhookEvent, CallAttempt
from backend.app.services.automation_service import compute_next_run_utc, ensure_pending_job_for_automation
from backend.app.services.telephony_service import TelephonyService
from backend.app.services.voice_orchestrator_service import VoiceOrchestratorService

logger = logging.getLogger(__name__)

router = APIRouter()

TWILIO_LANG_VOICE_MAP = CORE_TWILIO_LANG_VOICE_MAP


def _sign_audio_access(asset_id: int, schedule_id: int, expires: int) -> str:
    payload = f"{asset_id}:{schedule_id}:{expires}".encode("utf-8")
    secret = (settings.TELEPHONY_WEBHOOK_SECRET or settings.SECRET_KEY).encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


def _sign_stream_access(call_log_id: int, expires: int) -> str:
    payload = f"stream:{call_log_id}:{expires}".encode("utf-8")
    secret = (settings.TELEPHONY_WEBHOOK_SECRET or settings.SECRET_KEY).encode("utf-8")
    return hmac.new(secret, payload, hashlib.sha256).hexdigest()


def _verify_twilio_signature(request_url: str, params: Dict[str, Any], signature: str, auth_token: str) -> bool:
    if not auth_token or not signature:
        return False
    concatenated = request_url + "".join(f"{k}{params[k]}" for k in sorted(params.keys()))
    digest = hmac.new(auth_token.encode("utf-8"), concatenated.encode("utf-8"), hashlib.sha1).digest()
    expected = base64.b64encode(digest).decode("utf-8")
    return hmac.compare_digest(expected, signature)


def _resolve_webhook_request_url(request: Request) -> str:
    url_str = str(request.url)
    fwd_proto = (request.headers.get("X-Forwarded-Proto") or "").strip().lower()
    fwd_host = (request.headers.get("X-Forwarded-Host") or "").strip()
    if fwd_proto in ("http", "https") and fwd_host and all(c.isalnum() or c in ".-:[]" for c in fwd_host):
        path = request.url.path
        query = f"?{request.url.query}" if request.url.query else ""
        return f"{fwd_proto}://{fwd_host}{path}{query}"
    if fwd_proto == "https" and url_str.startswith("http://"):
        return "https://" + url_str[len("http://"):]
    return url_str


def _resolve_twilio_voice(language: str = "en", voice_id: str = "alloy") -> tuple[str, str]:
    lang = normalize_language_code(language)
    lang_code, default_twilio_voice = TWILIO_LANG_VOICE_MAP.get(lang, ("en-IN", "Polly.Aditi"))
    twilio_voice = default_twilio_voice
    if voice_id in ("echo", "hindi_male"):
        twilio_voice = "Google.hi-IN-Standard-B" if lang == "hi" else "Google.en-IN-Standard-B"
    return lang_code, twilio_voice


def _twiml_say_response(
    message_text: str,
    language: str = "en",
    voice_id: str = "alloy",
    gather_action_url: Optional[str] = None,
) -> Response:
    lang_code, twilio_voice = _resolve_twilio_voice(language, voice_id)
    safe_text = xml_escape(message_text or "Hello, this is CallMate AI calling with your scheduled message.")
    gather_block = ""
    if gather_action_url:
        gather_block = (
            f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" '
            f'action="{xml_escape(gather_action_url)}" method="POST" timeout="4"/>'
        )
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(twilio_voice)}">{safe_text}</Say>'
        f'{gather_block}</Response>'
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/twiml/{schedule_id}")
@router.get("/telephony/twiml/{schedule_id}", include_in_schema=False)
async def telephony_twiml_for_schedule(
    schedule_id: int,
    request: Request,
    expires: Optional[int] = Query(default=None),
    sig: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Generates Twilio TwiML for a scheduled call using its Message or AudioAsset."""
    twilio_sig = request.headers.get("X-Twilio-Signature")
    is_production = settings.APP_ENV.lower() == "production"

    if sig is not None or expires is not None:
        if sig is None or expires is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid TwiML signature parameters")
        now_ts = int(datetime.now(timezone.utc).timestamp())
        if expires < now_ts:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="TwiML link expired")
        expected_sig = TelephonyService.sign_twiml_access(schedule_id, expires)
        if not hmac.compare_digest(expected_sig, sig):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid TwiML signature")
    elif is_production:
        if not twilio_sig:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing TwiML authorization signature")
        _, auth_token, _ = TelephonyService.resolve_twilio_credentials()
        resolved_url = _resolve_webhook_request_url(request)
        params: Dict[str, Any] = {}
        if request.method.upper() == "POST":
            try:
                params = dict(await request.form())
            except Exception:
                params = {}
        if not _verify_twilio_signature(resolved_url, params, twilio_sig, auth_token):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Twilio TwiML signature")

    res = await db.execute(
        select(CallSchedule)
        .options(
            selectinload(CallSchedule.message),
            selectinload(CallSchedule.audio_asset),
            selectinload(CallSchedule.contact),
        )
        .where(CallSchedule.id == schedule_id)
    )
    schedule = res.scalars().first()
    if not schedule:
        return _twiml_say_response("This CallMate AI call schedule could not be located.")

    if schedule.audio_asset and schedule.audio_asset.file_path and os.path.exists(schedule.audio_asset.file_path):
        mime = (schedule.audio_asset.mime_type or "").lower()
        if "wav" in mime or "mpeg" in mime or "mp3" in mime:
            expires = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
            sig = _sign_audio_access(schedule.audio_asset.id, schedule.id, expires)
            base_url = TelephonyService.get_public_base_url()
            api_prefix = settings.API_V1_STR.rstrip("/")
            play_url = f"{base_url}{api_prefix}/webhooks/telephony/audio/{schedule.audio_asset.id}?schedule_id={schedule.id}&expires={expires}&sig={sig}"
            xml = f'<?xml version="1.0" encoding="UTF-8"?><Response><Play>{xml_escape(play_url)}</Play></Response>'
            return Response(content=xml, media_type="application/xml")

    base_msg = (
        schedule.message.content
        if schedule.message and schedule.message.content
        else (
            f"Hello {schedule.contact.name if schedule.contact else ''}, I am calling regarding {schedule.call_purpose}."
            if schedule.call_purpose
            else f"Hello {schedule.contact.name if schedule.contact else ''}, this is CallMate AI calling with your scheduled update."
        )
    )
    if settings.AI_VOICE_DISCLOSURE_ENABLED and "ai" not in base_msg.lower() and "callmate" not in base_msg.lower():
        disclosure = VoiceOrchestratorService.build_ai_and_recording_disclosure(
            language=schedule.language,
            include_ai_identity=True,
            include_recording_notice=bool(settings.AI_RECORDING_DISCLOSURE_ENABLED),
        )
        message_text = f"{disclosure} {base_msg}".strip()
    else:
        message_text = base_msg
    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    outbound_gather = f"{base_url}{api_prefix}/webhooks/telephony/outbound/gather?schedule_id={schedule.id}&turn=1"
    return _twiml_say_response(
        message_text=message_text,
        language=schedule.language,
        voice_id=schedule.voice_identifier,
        gather_action_url=outbound_gather,
    )


@router.post("/telephony/twiml")
@router.get("/telephony/twiml", include_in_schema=False)
async def telephony_twiml_generic(
    request: Request,
    msg: str = Query(default="Hello, this is CallMate AI calling."),
    language: str = Query(default="en"),
    voice: str = Query(default="alloy"),
    expires: Optional[int] = Query(default=None),
    sig: Optional[str] = Query(default=None),
):
    """Generic TwiML endpoint for direct calls with HMAC/Twilio signature protection."""
    twilio_sig = request.headers.get("X-Twilio-Signature")
    is_production = settings.APP_ENV.lower() == "production"

    if sig is not None or expires is not None:
        if sig is None or expires is None:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid TwiML signature parameters")
        now_ts = int(datetime.now(timezone.utc).timestamp())
        if expires < now_ts:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="TwiML link expired")
        expected_sig = TelephonyService.sign_generic_twiml_access(msg, language, voice, expires)
        if not hmac.compare_digest(expected_sig, sig):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid TwiML signature")
    elif is_production:
        if not twilio_sig:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing TwiML authorization signature")
        _, auth_token, _ = TelephonyService.resolve_twilio_credentials()
        resolved_url = _resolve_webhook_request_url(request)
        params: Dict[str, Any] = {}
        if request.method.upper() == "POST":
            try:
                params = dict(await request.form())
            except Exception:
                params = {}
        if not _verify_twilio_signature(resolved_url, params, twilio_sig, auth_token):
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Twilio TwiML signature")

    return _twiml_say_response(message_text=msg, language=language, voice_id=voice)


@router.get("/telephony/audio/{asset_id}")
async def serve_signed_twiml_audio(
    asset_id: int,
    schedule_id: int = Query(...),
    expires: int = Query(...),
    sig: str = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Serves a scheduled AudioAsset to Twilio using a short-lived HMAC-signed URL."""
    now_ts = int(datetime.now(timezone.utc).timestamp())
    if expires < now_ts:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Audio link expired")

    expected_sig = _sign_audio_access(asset_id, schedule_id, expires)
    if not hmac.compare_digest(expected_sig, sig):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid audio signature")

    res = await db.execute(
        select(CallSchedule).where(CallSchedule.id == schedule_id, CallSchedule.audio_asset_id == asset_id)
    )
    schedule = res.scalars().first()
    if not schedule:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Scheduled audio asset not found")

    from backend.app.services.storage_service import StorageService

    a_res = await db.execute(select(AudioAsset).where(AudioAsset.id == asset_id))
    asset = a_res.scalars().first()
    if not asset or not asset.file_path:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found")

    safe_path = StorageService.resolve_safe_audio_path(asset.file_path)
    if not safe_path.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found")

    return FileResponse(str(safe_path), media_type=asset.mime_type or "audio/wav")


@router.post("/telephony-callback", include_in_schema=False)
@router.post("/telephony/callback")
async def telephony_provider_callback(
    request: Request,
    db: AsyncSession = Depends(get_db)
):
    """
    Receives carrier/telephony callback events (Twilio or local test harness).
    Enforces webhook signature verification in production, persists raw webhook events,
    updates CallSchedule + CallAttempt, and creates/updates verified CallLog.
    """
    body_bytes = await request.body()
    callmate_sig = request.headers.get("X-CallMate-Signature")
    twilio_sig = request.headers.get("X-Twilio-Signature")
    signature = callmate_sig or twilio_sig

    try:
        data = await request.json()
    except Exception:
        form_data = await request.form()
        data = dict(form_data)

    is_production = settings.APP_ENV.lower() == "production"
    if is_production:
        if not signature:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Missing webhook signature"
            )
        valid_sig = False
        if callmate_sig and verify_webhook_signature(body_bytes, callmate_sig):
            valid_sig = True
        elif twilio_sig:
            _, auth_token, _ = TelephonyService.resolve_twilio_credentials()
            resolved_url = _resolve_webhook_request_url(request)
            if _verify_twilio_signature(resolved_url, data, twilio_sig, auth_token):
                valid_sig = True
        if not valid_sig:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid webhook signature"
            )
    elif callmate_sig and not verify_webhook_signature(body_bytes, callmate_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid webhook HMAC signature"
        )

    call_sid = data.get("CallSid") or data.get("sid") or data.get("call_sid")
    raw_status = str(data.get("CallStatus") or data.get("status") or "completed").upper()
    try:
        duration = float(data.get("CallDuration") or data.get("duration") or 0.0)
    except (TypeError, ValueError):
        duration = 0.0
    error_message = data.get("ErrorMessage") or data.get("error_message") or data.get("error")
    payload_schedule_id = data.get("schedule_id")
    event_type = f"call.{raw_status.lower()}"

    # 0. Protect against duplicate webhook delivery for already-processed SID + status events
    if call_sid:
        dup_evt = (
            await db.execute(
                select(ProviderWebhookEvent.id).where(
                    ProviderWebhookEvent.call_sid == call_sid,
                    ProviderWebhookEvent.event_type == event_type,
                    ProviderWebhookEvent.processed.is_(True),
                )
            )
        ).scalars().first()
        if dup_evt is not None:
            return {"status": "duplicate_ignored", "call_sid": call_sid, "raw_status": raw_status}

    # 1. Persist raw webhook event
    webhook_event = ProviderWebhookEvent(
        provider_name=settings.TELEPHONY_PROVIDER,
        event_type=event_type,
        call_sid=call_sid,
        payload_json=json.dumps(data, default=str),
        signature=signature,
        processed=False
    )
    db.add(webhook_event)
    await db.commit()

    # 2. Match schedule by telephony_session_id or explicit schedule_id
    schedule = None
    if call_sid:
        res = await db.execute(
            select(CallSchedule)
            .options(selectinload(CallSchedule.contact), selectinload(CallSchedule.message))
            .where(CallSchedule.telephony_session_id == call_sid)
        )
        schedule = res.scalars().first()

    if not schedule and payload_schedule_id is not None:
        try:
            sched_pk = int(payload_schedule_id)
            res = await db.execute(
                select(CallSchedule)
                .options(selectinload(CallSchedule.contact), selectinload(CallSchedule.message))
                .where(CallSchedule.id == sched_pk)
            )
            candidate = res.scalars().first()
            if candidate and (not candidate.telephony_session_id or candidate.telephony_session_id == call_sid):
                schedule = candidate
                if call_sid and not schedule.telephony_session_id:
                    schedule.telephony_session_id = call_sid
        except (TypeError, ValueError):
            pass

    if schedule:
        now = datetime.now(timezone.utc)
        if raw_status in ("COMPLETED", "ANSWERED"):
            schedule.status = CallStatus.COMPLETED
        elif raw_status in ("BUSY", "NO-ANSWER", "FAILED", "REJECTED"):
            schedule.status = CallStatus.FAILED
        elif raw_status in ("CANCELED", "CANCELLED"):
            schedule.status = CallStatus.CANCELLED
        elif raw_status in ("INITIATED", "QUEUED"):
            schedule.status = CallStatus.QUEUED
        elif raw_status in ("IN-PROGRESS", "RINGING"):
            schedule.status = CallStatus.IN_PROGRESS

        # Update matching or latest CallAttempt
        attempt_query = select(CallAttempt).where(CallAttempt.schedule_id == schedule.id)
        if call_sid:
            a_res = await db.execute(
                attempt_query.where(CallAttempt.provider_call_sid == call_sid).order_by(CallAttempt.id.desc())
            )
            attempt = a_res.scalars().first()
            if not attempt:
                a_res = await db.execute(attempt_query.order_by(CallAttempt.id.desc()))
                attempt = a_res.scalars().first()
        else:
            a_res = await db.execute(attempt_query.order_by(CallAttempt.id.desc()))
            attempt = a_res.scalars().first()

        if attempt:
            attempt.status = schedule.status.value
            if call_sid and not attempt.provider_call_sid:
                attempt.provider_call_sid = call_sid
            if error_message:
                attempt.error_message = str(error_message)
            if schedule.status in (CallStatus.COMPLETED, CallStatus.FAILED, CallStatus.CANCELLED):
                attempt.ended_at = now

        # Create or update CallLog only for active/terminal states (or preserve existing)
        if schedule.status in (CallStatus.COMPLETED, CallStatus.FAILED, CallStatus.CANCELLED, CallStatus.IN_PROGRESS):
            log_res = await db.execute(
                select(CallLog).where(CallLog.schedule_id == schedule.id)
            )
            call_log = log_res.scalars().first()
            summary_text = None
            if schedule.status == CallStatus.COMPLETED:
                summary_text = f"Outbound {settings.TELEPHONY_PROVIDER} call completed ({duration:.1f}s)."
            elif schedule.status == CallStatus.FAILED:
                summary_text = f"Outbound {settings.TELEPHONY_PROVIDER} call failed: {error_message or raw_status}."

            call_outcome = (
                "MISSED"
                if raw_status in ("BUSY", "NO-ANSWER", "NO_ANSWER")
                else schedule.status.value
            )
            if not call_log:
                call_log = CallLog(
                    user_id=schedule.user_id,
                    schedule_id=schedule.id,
                    contact_id=schedule.contact_id,
                    message_id=schedule.message_id,
                    audio_asset_id=schedule.audio_asset_id,
                    language=schedule.language,
                    direction="OUTBOUND",
                    recipient_phone=schedule.contact.phone if schedule.contact else "Unknown",
                    telephony_provider=attempt.telephony_provider if attempt else settings.TELEPHONY_PROVIDER,
                    telephony_call_sid=call_sid,
                    status=schedule.status,
                    call_outcome=call_outcome,
                    call_purpose=schedule.call_purpose,
                    recording_disclosed=bool(settings.AI_RECORDING_DISCLOSURE_ENABLED),
                    duration_seconds=duration,
                    failure_reason=str(error_message) if schedule.status == CallStatus.FAILED and error_message else None,
                    transcript=schedule.message.content if schedule.message else None,
                    summary=summary_text,
                    started_at=datetime.fromtimestamp(now.timestamp() - max(duration, 1.0), tz=timezone.utc),
                    ended_at=now if schedule.status in (CallStatus.COMPLETED, CallStatus.FAILED, CallStatus.CANCELLED) else None,
                )
                db.add(call_log)
            else:
                call_log.status = schedule.status
                call_log.call_outcome = call_outcome
                if schedule.call_purpose and not call_log.call_purpose:
                    call_log.call_purpose = schedule.call_purpose
                call_log.duration_seconds = duration
                if call_sid:
                    call_log.telephony_call_sid = call_sid
                if schedule.status == CallStatus.FAILED and error_message:
                    call_log.failure_reason = str(error_message)
                if summary_text and not call_log.summary:
                    call_log.summary = summary_text
                if schedule.status in (CallStatus.COMPLETED, CallStatus.FAILED, CallStatus.CANCELLED):
                    call_log.ended_at = now

            await db.flush()

            # Sync linked AutomationJob if this CallSchedule was owned by Smart Automation
            job_res = await db.execute(
                select(AutomationJob)
                .options(selectinload(AutomationJob.automation))
                .where(AutomationJob.call_schedule_id == schedule.id)
            )
            linked_job = job_res.scalars().first()
            if linked_job:
                linked_job.call_log_id = call_log.id
                if attempt:
                    linked_job.call_attempt_id = attempt.id
                if schedule.status == CallStatus.COMPLETED:
                    linked_job.status = AutomationJobStatus.COMPLETED
                    linked_job.completed_at = now
                    linked_job.lease_owner = None
                    linked_job.lease_token = None
                    linked_job.lease_expires_at = None
                    auto = linked_job.automation
                    if auto:
                        auto.occurrence_count = (auto.occurrence_count or 0) + 1
                        auto.last_run_at = now
                        reached_max = auto.max_occurrences is not None and auto.occurrence_count >= auto.max_occurrences
                        if auto.frequency == AutomationFrequency.ONCE or reached_max:
                            auto.status = AutomationStatus.COMPLETED
                            auto.next_run_at = None
                        elif auto.status == AutomationStatus.ACTIVE:
                            next_utc = compute_next_run_utc(
                                frequency=auto.frequency,
                                start_at_utc=auto.start_at,
                                timezone_name=auto.timezone,
                                run_hour=auto.run_time_hour,
                                run_minute=auto.run_time_minute,
                                days_of_week=auto.days_of_week,
                                day_of_month=auto.day_of_month,
                                end_at_utc=auto.end_at,
                                reference_utc=now + timedelta(seconds=60),
                            )
                            auto.next_run_at = next_utc
                            if next_utc is None:
                                auto.status = AutomationStatus.COMPLETED
                            elif schedule.contact:
                                await ensure_pending_job_for_automation(
                                    db=db,
                                    automation=auto,
                                    contact=schedule.contact,
                                    consent_record_id=auto.consent_record_id,
                                )
                elif schedule.status == CallStatus.FAILED:
                    linked_job.status = AutomationJobStatus.FAILED
                    linked_job.completed_at = now
                    linked_job.last_error = str(error_message or raw_status)
                    linked_job.lease_owner = None
                    linked_job.lease_token = None
                    linked_job.lease_expires_at = None
                elif schedule.status == CallStatus.CANCELLED:
                    linked_job.status = AutomationJobStatus.CANCELLED
                    linked_job.completed_at = now
                    linked_job.lease_owner = None
                    linked_job.lease_token = None
                    linked_job.lease_expires_at = None

        webhook_event.processed = True
        webhook_event.processing_notes = f"Updated schedule #{schedule.id} to {schedule.status.value}"
        if schedule.status in (CallStatus.COMPLETED, CallStatus.FAILED):
            from backend.app.services.notification_service import create_notification
            contact_label = schedule.contact.name if schedule.contact else f"Schedule #{schedule.id}"
            await create_notification(
                db,
                user_id=schedule.user_id,
                notif_type="AUTOMATION_COMPLETED" if schedule.status == CallStatus.COMPLETED else "CALL_FAILED",
                title=f"Call {schedule.status.value.lower()}: {contact_label}",
                message=(
                    f"Call {schedule.status.value.lower()} ({duration:.0f}s)."
                    if schedule.status == CallStatus.COMPLETED
                    else f"Call failed: {error_message or raw_status}."
                ),
                reference_type="CALL_SCHEDULE",
                reference_id=str(schedule.id),
                commit=False,
            )
        await db.commit()
        logger.info(f"Processed carrier callback for SID {call_sid}: schedule #{schedule.id} -> {schedule.status.value}")
    elif call_sid:
        # Inbound or direct call completion callback without a CallSchedule
        inb_log = (
            await db.execute(select(CallLog).where(CallLog.telephony_call_sid == call_sid))
        ).scalars().first()
        if inb_log:
            now = datetime.now(timezone.utc)
            if raw_status in ("BUSY", "NO-ANSWER", "NO_ANSWER", "FAILED", "CANCELED", "CANCELLED"):
                inb_log.status = CallStatus.FAILED if raw_status != "CANCELED" else CallStatus.CANCELLED
                inb_log.call_outcome = "MISSED" if raw_status in ("BUSY", "NO-ANSWER", "NO_ANSWER") else raw_status
            elif raw_status in ("COMPLETED", "ANSWERED"):
                inb_log.status = CallStatus.COMPLETED
                inb_log.call_outcome = inb_log.call_outcome or "COMPLETED"
            if duration > 0:
                inb_log.duration_seconds = duration
            inb_log.ended_at = inb_log.ended_at or now
            webhook_event.processed = True
            webhook_event.processing_notes = f"Updated call_log #{inb_log.id} outcome -> {raw_status}"
            await db.commit()

    return {"status": "processed", "call_sid": call_sid, "raw_status": raw_status}


def _validate_inbound_twilio_request(request: Request, params: Dict[str, Any]) -> None:
    if settings.APP_ENV.lower() != "production":
        return
    twilio_sig = request.headers.get("X-Twilio-Signature")
    if not twilio_sig:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing Twilio signature")
    _, auth_token, _ = TelephonyService.resolve_twilio_credentials()
    resolved_url = _resolve_webhook_request_url(request)
    if not _verify_twilio_signature(resolved_url, params, twilio_sig, auth_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Twilio signature")


_INBOUND_GREETINGS_BY_LANG = {
    "hi": "नमस्ते{caller}, मैं {assistant}, एआई सहायक बात कर रहा हूँ। कृपया बताइए, मैं आपकी क्या मदद कर सकता हूँ?",
    "kn": "ನಮಸ್ಕಾರ{caller}, ನಾನು {assistant}, ಎಐ ಸಹಾಯಕ ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ. ದಯವಿಟ್ಟು ಹೇಳಿ, ನಾನು ನಿಮಗೆ ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
    "ta": "வணக்கம்{caller}, நான் {assistant}, ஏஐ உதவியாளர் பேசுகிறேன். சொல்லுங்கள், நான் உங்களுக்கு எப்படி உதவ முடியும்?",
    "te": "నమస్కారం{caller}, నేను {assistant}, ఏఐ సహాయకుడిని మాట్లాడుతున్నాను. చెప్పండి, నేను మీకు ఎలా సహాయం చేయగలను?",
    "ml": "നമസ്കാരം{caller}, ഞാൻ {assistant}, എഐ അസിസ്റ്റന്റാണ് സംസാരിക്കുന്നത്. പറയൂ, ഞാൻ എങ്ങനെ സഹായിക്കാം?",
    "mr": "नमस्कार{caller}, मी {assistant}, एआय सहाय्यक बोलत आहे. सांगा, मी तुमची कशी मदत करू शकतो?",
    "bn": "নমস্কার{caller}, আমি {assistant}, এআই সহকারী বলছি। বলুন, আমি আপনাকে কীভাবে সাহায্য করতে পারি?",
    "en": "Hello{caller}, I'm {assistant}, the AI assistant. How can I help you today?",
}

_VM_PROMPTS_BY_LANG = {
    "hi": "कृपया बीप के बाद अपना संदेश बोलें, मैं इसे सुरक्षित सहेज लूँगा।",
    "kn": "ದಯವಿಟ್ಟು ಬೀಪ್ ನಂತರ ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ಹೇಳಿ, ನಾನು ಅದನ್ನು ತಕ್ಷಣ ಉಳಿಸುತ್ತೇನೆ.",
    "ta": "தயவுசெய்து பீப் சத்தத்திற்குப் பிறகு உங்கள் செய்தியைக் கூறுங்கள், நான் அதைச் சேமிக்கிறேன்.",
    "te": "దయచేసి బీప్ తర్వాత మీ సందేశాన్ని చెప్పండి, నేను దాన్ని భద్రపరుస్తాను.",
    "ml": "ദയവായി ബീപ്പ് ശബ്ദത്തിന് ശേഷം നിങ്ങളുടെ സന്ദേശം പറയൂ, ഞാൻ അത് ഉടൻ സേവ് ചെയ്യാം.",
    "mr": "कृपया बीप नंतर तुमचा संदेश सांगा, मी तो लगेच जतन करेन.",
    "bn": "অনুগ্রহ করে বিপের পর আপনার বার্তাটি বলুন, আমি তা সংরক্ষণ করব।",
    "en": "Please leave your voice message after the beep and I will save it for them.",
}

_AI_PICKUP_BY_LANG = {
    "hi": "नमस्ते{caller}! वे अभी आपका कॉल नहीं उठा पा रहे हैं, इसलिए मैं {assistant}, उनका एआई सहायक बात कर रहा हूँ। आप मुझसे बात कर सकते हैं या बीप के बाद अपना वॉइस संदेश छोड़ सकते हैं।",
    "kn": "ನಮಸ್ಕಾರ{caller}! ಅವರು ಈಗ ಕರೆ ಸ್ವೀಕರಿಸಲು ಸಾಧ್ಯವಾಗುತ್ತಿಲ್ಲ, ಆದ್ದರಿಂದ ನಾನು {assistant}, ಅವರ ಎಐ ಸಹಾಯಕ ಮಾತನಾಡುತ್ತಿದ್ದೇನೆ. ನೀವು ನನ್ನೊಂದಿಗೆ ಮಾತನಾಡಬಹುದು ಅಥವಾ ಬೀಪ್ ನಂತರ ಧ್ವನಿ ಸಂದೇಶವನ್ನು ಬಿಡಬಹುದು.",
    "ta": "வணக்கம்{caller}! அவர்களால் இப்போது அழைப்பை எடுக்க முடியவில்லை, அதனால் நான் {assistant}, அவர்களின் ஏஐ உதவியாளர் பேசுகிறேன். என்னிடம் பேசலாம் அல்லது பீப்பிற்குப் பிறகு குரல் செய்தியை விடலாம்.",
    "te": "నమస్కారం{caller}! వారు ఇప్పుడు కాల్ ఎత్తలేకపోతున్నారు, కాబట్టి నేను {assistant}, వారి ఏఐ సహాయకుడిని మాట్లాడుతున్నాను. మీరు నాతో మాట్లాడవచ్చు లేదా బీప్ తర్వాత వాయిస్ సందేశం వదలవచ్చు.",
    "ml": "നമസ്കാരം{caller}! അവർക്ക് ഇപ്പോൾ കോൾ എടുക്കാൻ കഴിയുന്നില്ല, അതിനാൽ ഞാൻ {assistant}, അവരുടെ എഐ അസിസ്റ്റന്റ് സംസാരിക്കുന്നു. നിങ്ങൾക്ക് എന്നോട് സംസാരിക്കാം അല്ലെങ്കിൽ ബീപ്പിന് ശേഷം വോയ്‌സ് മെസ്സേജ് ഇടാം.",
    "mr": "नमस्कार{caller}! ते आत्ता कॉल घेऊ शकत नाहीत, म्हणून मी {assistant}, त्यांचा एआय सहाय्यक बोलत आहे. तुम्ही माझ्याशी बोलू शकता किंवा बीपनंतर व्हॉईस मेसेज सोडू शकता.",
    "bn": "নমস্কার{caller}! তিনি এখন কলটি ধরতে পারছেন না, তাই আমি {assistant}, তাঁর এআই সহকারী বলছি। আপনি আমার সাথে স্বাভাবিকভাবে কথা বলতে পারেন অথবা বিপের পরে ভয়েস মেসেজ রাখতে পারেন।",
    "en": "Hi{caller}! They couldn't pick up right now, so I'm {assistant}, their AI assistant. Feel free to talk with me naturally, or stay on the line to leave a voice message.",
}

_VOICEMAIL_SAVED_THANKS = {
    "hi": "धन्यवाद, आपका वॉइसमेल सुरक्षित कर लिया गया है। नमस्ते।",
    "kn": "ಧನ್ಯವಾದಗಳು, ನಿಮ್ಮ ಧ್ವನಿ ಸಂದೇಶವನ್ನು ಉಳಿಸಲಾಗಿದೆ. ಶುಭ ದಿನ.",
    "ta": "நன்றி, உங்கள் குரல் செய்தி சேமிக்கப்பட்டது. வணக்கம்.",
    "te": "ధన్యవాదాలు, మీ వాయిస్ సందేశం భద్రపరచబడింది. నమస్కారం.",
    "ml": "നന്ദി, നിങ്ങളുടെ വോയ്‌സ് സന്ദേശം സേവ് ചെയ്തിരിക്കുന്നു. നമസ്കാരം.",
    "mr": "धन्यवाद, तुमचा व्हॉइस मेसेज जतन केला आहे. नमस्कार.",
    "bn": "ধন্যবাদ, আপনার ভয়েস মেসেজটি সংরক্ষণ করা হয়েছে। শুভ বিদায়।",
    "en": "Thank you, your voice message has been saved for them. Goodbye.",
}

_GOODBYE_CLOSING_BY_LANG = {
    "hi": "धन्यवाद, नमस्ते।",
    "kn": "ಧನ್ಯವಾದಗಳು, ಶುಭ ದಿನ.",
    "ta": "தொடர்பு கொண்டதற்கு நன்றி. வணக்கம்.",
    "te": "కాల్ చేసినందుకు ధన్యవాదాలు. నమస్కారం.",
    "ml": "വിളിച്ചതിന് നന്ദി. നമസ്കാരം.",
    "mr": "कॉल केल्याबद्दल धन्यवाद. नमस्कार.",
    "bn": "কল করার জন্য ধন্যবাদ। ভালো থাকবেন।",
    "en": "Thank you for calling. Goodbye.",
}


@router.post("/telephony/inbound")
@router.get("/telephony/inbound", include_in_schema=False)
async def telephony_inbound_call(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Receives inbound Twilio voice calls on configured InboundRoute numbers.
    Matches saved contacts by phone/digits, honors per-contact AI Receive & Speak mode,
    greets personally in the caller/route language across all 7 languages,
    and responds with multilingual <Say> + <Gather> TwiML.
    """
    import re as _re
    from backend.app.models.assistant import Conversation, ConversationMessage, UserPreference
    from backend.app.models.contact import Contact
    from backend.app.models.intelligence import InboundRoute
    from backend.app.schemas.contact import normalize_phone_number
    from backend.app.services.notification_service import create_notification

    if request.method.upper() == "POST":
        try:
            params = dict(await request.form())
        except Exception:
            params = dict(request.query_params)
    else:
        params = dict(request.query_params)

    _validate_inbound_twilio_request(request, params)

    to_raw = str(params.get("To") or params.get("Called") or "").strip()
    forwarded_raw = str(params.get("ForwardedFrom") or "").strip()
    from_raw = str(params.get("From") or params.get("Caller") or "Unknown").strip()
    call_sid = str(params.get("CallSid") or "").strip() or None

    def _safe_norm(val: str) -> str:
        if not val:
            return ""
        try:
            return normalize_phone_number(val)
        except ValueError:
            return val

    normalized_to = _safe_norm(to_raw)
    normalized_forwarded = _safe_norm(forwarded_raw)

    async def _lookup_route_by_number(num_str: str) -> Optional[InboundRoute]:
        if not num_str:
            return None
        r_exact = await db.execute(
            select(InboundRoute).where(
                or_(
                    InboundRoute.phone_number == num_str,
                    InboundRoute.handoff_phone_number == num_str,
                ),
                InboundRoute.is_active.is_(True),
            )
        )
        found = r_exact.scalars().first()
        if found:
            return found
        digits_only = _re.sub(r"\D", "", num_str)
        if len(digits_only) >= 7:
            tail = digits_only[-10:]
            r_tail = await db.execute(
                select(InboundRoute).where(
                    or_(
                        InboundRoute.phone_number.ilike(f"%{tail}"),
                        InboundRoute.handoff_phone_number.ilike(f"%{tail}"),
                    ),
                    InboundRoute.is_active.is_(True),
                )
            )
            return r_tail.scalars().first()
        return None

    route = await _lookup_route_by_number(normalized_to)
    if not route and normalized_forwarded:
        route = await _lookup_route_by_number(normalized_forwarded)

    server_from = _safe_norm((settings.TELEPHONY_FROM_NUMBER or "").strip())
    if server_from == "+918000000000":
        server_from = ""
    if not route and server_from and normalized_to == server_from:
        active_routes = (
            await db.execute(select(InboundRoute).where(InboundRoute.is_active.is_(True)).limit(2))
        ).scalars().all()
        if len(active_routes) == 1:
            route = active_routes[0]

    is_forwarded_unanswered = bool(normalized_forwarded and route)

    if not route:
        xml = '<?xml version="1.0" encoding="UTF-8"?><Response><Say language="en-IN">This CallMate AI inbound number is not currently configured. Goodbye.</Say><Hangup/></Response>'
        return Response(content=xml, media_type="application/xml")

    normalized_from = from_raw
    try:
        if from_raw and from_raw != "Unknown":
            normalized_from = normalize_phone_number(from_raw)
    except ValueError:
        pass

    c_res = await db.execute(
        select(Contact).where(
            Contact.user_id == route.user_id,
            Contact.phone == normalized_from,
        )
    )
    matched_contact = c_res.scalars().first()
    if not matched_contact:
        from_digits = _re.sub(r"\D", "", normalized_from)
        if len(from_digits) >= 7:
            c_res2 = await db.execute(
                select(Contact).where(
                    Contact.user_id == route.user_id,
                    Contact.phone.ilike(f"%{from_digits[-10:]}"),
                )
            )
            matched_contact = c_res2.scalars().first()

    pref = (
        await db.execute(select(UserPreference).where(UserPreference.user_id == route.user_id))
    ).scalars().first()
    assistant_name = pref.assistant_name if pref else "CallMate"
    voice_id = pref.preferred_voice if pref else "alloy"

    route_lang = normalize_language_code(route.language or (pref.preferred_language if pref else "en"))
    contact_lang = (
        normalize_language_code(matched_contact.preferred_language)
        if matched_contact and matched_contact.preferred_language
        else None
    )
    lang = contact_lang or route_lang

    if matched_contact:
        caller_suffix = f" {matched_contact.name}"
        base_greeting = _INBOUND_GREETINGS_BY_LANG.get(lang, _INBOUND_GREETINGS_BY_LANG["en"]).format(
            caller=caller_suffix,
            assistant=assistant_name,
        )
    else:
        if lang == "hi":
            base_greeting = route.greeting_hi
        elif lang == "kn":
            base_greeting = route.greeting_kn
        elif lang == "en":
            base_greeting = route.greeting_en
        else:
            base_greeting = _INBOUND_GREETINGS_BY_LANG.get(lang, route.greeting_en).format(
                caller="",
                assistant=assistant_name,
            )

    disclosure = VoiceOrchestratorService.build_ai_and_recording_disclosure(
        language=lang,
        assistant_name=assistant_name,
        include_ai_identity=bool(getattr(route, "ai_disclosure_enabled", True)),
        include_recording_notice=bool(getattr(route, "enable_recording", False)),
    )
    greeting = f"{disclosure} {base_greeting}".strip() if (disclosure and "ai" not in base_greeting.lower() and assistant_name.lower() not in base_greeting.lower()) else base_greeting

    caller_label = matched_contact.name if matched_contact else normalized_from
    contact_purpose = "Inbound call assistance"
    if matched_contact:
        rel = matched_contact.relationship_type or "personal"
        contact_purpose = f"Inbound call from saved {rel} contact {matched_contact.name}"
        if matched_contact.notes:
            contact_purpose = f"{contact_purpose}. Context: {matched_contact.notes[:140]}"
    now = datetime.now(timezone.utc)

    existing_inbound = None
    if call_sid:
        existing_inbound = (
            await db.execute(
                select(CallLog).where(
                    CallLog.telephony_call_sid == call_sid,
                    CallLog.direction == "INBOUND",
                )
            )
        ).scalars().first()

    if existing_inbound:
        inbound_log = existing_inbound
        voice_conv_id_str = ""
        voice_conv = (
            await db.execute(
                select(Conversation)
                .where(Conversation.user_id == route.user_id, Conversation.channel == "voice")
                .order_by(Conversation.created_at.desc())
            )
        ).scalars().first()
        if voice_conv:
            voice_conv_id_str = str(voice_conv.id)
    else:
        voice_conv = Conversation(
            user_id=route.user_id,
            title=f"Inbound Voice: {caller_label}"[:120],
            language=lang,
            channel="voice",
        )
        db.add(voice_conv)
        await db.flush()
        voice_conv_id_str = str(voice_conv.id)
        db.add(
            ConversationMessage(
                conversation_id=voice_conv.id,
                user_id=route.user_id,
                role="assistant",
                content=greeting,
                language=lang,
                intent_name="INBOUND_GREETING",
                action_status="COMPLETED",
            )
        )

        inbound_log = CallLog(
            user_id=route.user_id,
            contact_id=matched_contact.id if matched_contact else None,
            language=lang,
            direction="INBOUND",
            recipient_phone=normalized_from,
            telephony_provider="twilio_inbound",
            telephony_call_sid=call_sid,
            status=CallStatus.IN_PROGRESS,
            call_outcome="AI_AUTO_ANSWERED" if is_forwarded_unanswered else "IN_PROGRESS",
            call_purpose=contact_purpose[:255],
            recording_disclosed=bool(getattr(route, "enable_recording", False)),
            duration_seconds=0.0,
            transcript=f"AI: {greeting}",
            summary=(
                f"Unanswered call forwarded from {caller_label}; {assistant_name} AI answered automatically."
                if is_forwarded_unanswered
                else f"Inbound call from {caller_label}"
            ),
            started_at=now,
        )
        db.add(inbound_log)
        await db.flush()

        await create_notification(
            db,
            user_id=route.user_id,
            notif_type="INBOUND_CALL",
            title=f"Inbound call from {caller_label}",
            message=f"Answering inbound call on {route.phone_number}.",
            reference_type="CALL_LOG",
            reference_id=str(inbound_log.id),
            commit=False,
        )
        await db.commit()
        await db.refresh(inbound_log)

    lang_code, voice = _resolve_twilio_voice(lang, voice_id)
    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    contact_mode = (getattr(matched_contact, "inbound_handling", None) or "default").lower() if matched_contact else "default"
    answer_mode = (getattr(route, "answer_mode", None) or "ALWAYS_AI").upper()
    if contact_mode == "ai_speak":
        answer_mode = "ALWAYS_AI"
    elif contact_mode == "voicemail":
        answer_mode = "VOICEMAIL_ONLY"
    elif contact_mode == "forward_owner":
        answer_mode = "AI_AFTER_RING"
    ring_timeout = max(5, min(60, int(getattr(route, "ring_timeout_seconds", 15) or 15)))
    voicemail_enabled = bool(getattr(route, "voicemail_enabled", True))
    voicemail_action = (
        f"{base_url}{api_prefix}/webhooks/telephony/inbound/voicemail"
        f"?call_log_id={inbound_log.id}&conversation_id={voice_conv_id_str}"
    )

    if answer_mode == "VOICEMAIL_ONLY" and voicemail_enabled:
        vm_prompt = _VM_PROMPTS_BY_LANG.get(lang, _VM_PROMPTS_BY_LANG["en"])
        if lang == "en":
            vm_prompt = f"{greeting} {vm_prompt}"
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            "<Response>"
            f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(vm_prompt)}</Say>'
            f'<Record action="{xml_escape(voicemail_action)}" method="POST" maxLength="120" playBeep="true" />'
            "<Hangup/></Response>"
        )
        return Response(content=xml, media_type="application/xml")

    if answer_mode == "AI_AFTER_RING" and route.handoff_phone_number and not is_forwarded_unanswered:
        dial_result_url = (
            f"{base_url}{api_prefix}/webhooks/telephony/inbound/dial-result"
            f"?call_log_id={inbound_log.id}&conversation_id={voice_conv_id_str}"
        )
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            "<Response>"
            f'<Dial timeout="{ring_timeout}" action="{xml_escape(dial_result_url)}" method="POST">'
            f"{xml_escape(route.handoff_phone_number)}"
            "</Dial></Response>"
        )
        return Response(content=xml, media_type="application/xml")

    if bool(getattr(settings, "ENABLE_TWILIO_MEDIA_STREAMS", False)):
        ws_base = base_url.replace("https://", "wss://", 1).replace("http://", "ws://", 1)
        stream_exp = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
        stream_sig = _sign_stream_access(inbound_log.id, stream_exp)
        stream_url = (
            f"{ws_base}{api_prefix}/webhooks/telephony/media-stream"
            f"?call_log_id={inbound_log.id}&expires={stream_exp}&sig={stream_sig}"
        )
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            "<Response>"
            f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(greeting)}</Say>'
            "<Connect>"
            f'<Stream url="{xml_escape(stream_url)}">'
            f'<Parameter name="call_log_id" value="{inbound_log.id}" />'
            f'<Parameter name="language" value="{xml_escape(lang)}" />'
            "</Stream>"
            "</Connect>"
            "</Response>"
        )
        return Response(content=xml, media_type="application/xml")

    gather_action = (
        f"{base_url}{api_prefix}/webhooks/telephony/inbound/gather"
        f"?call_log_id={inbound_log.id}&conversation_id={voice_conv_id_str}&turn=1"
    )
    if voicemail_enabled:
        vm_fallback_prompt = _VM_PROMPTS_BY_LANG.get(lang, _VM_PROMPTS_BY_LANG["en"])
        no_speech_block = (
            f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(vm_fallback_prompt)}</Say>'
            f'<Record action="{xml_escape(voicemail_action)}" method="POST" maxLength="120" playBeep="true" />'
            "<Hangup/>"
        )
    else:
        no_speech_block = (
            f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">No input received. Goodbye.</Say>'
            "<Hangup/>"
        )

    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Response>"
        f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" action="{xml_escape(gather_action)}" method="POST" timeout="6">'
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(greeting)}</Say>'
        "</Gather>"
        f"{no_speech_block}</Response>"
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/inbound/dial-result")
async def telephony_inbound_dial_result(
    request: Request,
    call_log_id: int = Query(...),
    conversation_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Triggered after ringing the owner's phone on an incoming call.
    If the owner did not pick up (no-answer / busy / timeout), CallMate AI automatically
    answers the call, talks warmly with the caller, and captures voicemail if needed.
    """
    import uuid as _uuid
    from backend.app.models.assistant import ConversationMessage, UserPreference
    from backend.app.services.notification_service import create_notification

    try:
        params = dict(await request.form())
    except Exception:
        params = {}
    _validate_inbound_twilio_request(request, params)

    dial_status = str(params.get("DialCallStatus") or "no-answer").strip().lower()
    dial_duration = float(params.get("DialCallDuration") or 0.0)

    res = await db.execute(
        select(CallLog).options(selectinload(CallLog.contact)).where(CallLog.id == call_log_id)
    )
    call_log = res.scalars().first()
    if not call_log:
        return _twiml_say_response("This call session could not be located. Goodbye.")

    caller_label = call_log.contact.name if call_log.contact else call_log.recipient_phone

    if dial_status == "completed":
        call_log.status = CallStatus.COMPLETED
        call_log.call_outcome = "OWNER_ANSWERED"
        call_log.duration_seconds = max(call_log.duration_seconds or 0.0, dial_duration)
        call_log.ended_at = datetime.now(timezone.utc)
        call_log.summary = f"Incoming call from {caller_label} answered directly by you ({int(call_log.duration_seconds)}s)."
        await db.commit()
        return Response(content='<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>', media_type="application/xml")

    # Owner did not answer / line busy -> AI picks up automatically!
    pref = (
        await db.execute(select(UserPreference).where(UserPreference.user_id == call_log.user_id))
    ).scalars().first()
    assistant_name = pref.assistant_name if pref else "CallMate"
    lang = normalize_language_code(call_log.language or (pref.preferred_language if pref else "en"))
    caller_suffix = f" {call_log.contact.name}" if call_log.contact else ""
    ai_pickup_greeting = _AI_PICKUP_BY_LANG.get(lang, _AI_PICKUP_BY_LANG["en"]).format(
        caller=caller_suffix,
        assistant=assistant_name,
    )
    vm_prompt = _VM_PROMPTS_BY_LANG.get(lang, _VM_PROMPTS_BY_LANG["en"])

    call_log.call_outcome = "AI_AUTO_ANSWERED"
    call_log.summary = f"Unanswered incoming call from {caller_label} automatically answered by {assistant_name} AI."
    call_log.transcript = ((call_log.transcript or "").strip() + f"\nAI (Auto-Pickup): {ai_pickup_greeting}").strip()

    if conversation_id:
        try:
            conv_uuid = _uuid.UUID(conversation_id)
            db.add(
                ConversationMessage(
                    conversation_id=conv_uuid,
                    user_id=call_log.user_id,
                    role="assistant",
                    content=ai_pickup_greeting,
                    language=lang,
                    intent_name="INBOUND_AI_AUTO_PICKUP",
                    action_status="COMPLETED",
                )
            )
        except ValueError:
            pass

    await create_notification(
        db,
        user_id=call_log.user_id,
        notif_type="INBOUND_AI_PICKUP",
        title=f"AI answered missed call from {caller_label}",
        message=f"Call went unanswered ({dial_status}); {assistant_name} AI picked up to assist the caller.",
        reference_type="CALL_LOG",
        reference_id=str(call_log.id),
        commit=False,
    )
    await db.commit()

    lang_code, voice = _resolve_twilio_voice(lang, pref.preferred_voice if pref else "alloy")
    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    conv_q = f"&conversation_id={conversation_id}" if conversation_id else ""
    gather_action = f"{base_url}{api_prefix}/webhooks/telephony/inbound/gather?call_log_id={call_log.id}{conv_q}&turn=1"
    voicemail_action = f"{base_url}{api_prefix}/webhooks/telephony/inbound/voicemail?call_log_id={call_log.id}{conv_q}"
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Response>"
        f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" action="{xml_escape(gather_action)}" method="POST" timeout="6">'
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_pickup_greeting)}</Say>'
        "</Gather>"
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(vm_prompt)}</Say>'
        f'<Record action="{xml_escape(voicemail_action)}" method="POST" maxLength="120" playBeep="true" />'
        "<Hangup/></Response>"
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/inbound/voicemail")
async def telephony_inbound_voicemail(
    request: Request,
    call_log_id: int = Query(...),
    conversation_id: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """Stores an inbound caller voicemail recording, transcript note, and summary for the user."""
    import uuid as _uuid
    from backend.app.models.assistant import ConversationMessage
    from backend.app.services.notification_service import create_notification
    from backend.app.services.summary_service import generate_and_save_call_summary

    try:
        params = dict(await request.form())
    except Exception:
        params = {}
    _validate_inbound_twilio_request(request, params)

    raw_recording_url = str(params.get("RecordingUrl") or "").strip() or None
    recording_url = None
    if raw_recording_url:
        lower_rec = raw_recording_url.lower()
        if lower_rec.startswith("https://") or raw_recording_url.startswith("/api/v1/"):
            recording_url = raw_recording_url
        elif settings.APP_ENV.lower() != "production" and lower_rec.startswith("http://"):
            recording_url = raw_recording_url
    recording_sid = str(params.get("RecordingSid") or "").strip() or None
    try:
        rec_duration = float(params.get("RecordingDuration") or 0.0)
    except (TypeError, ValueError):
        rec_duration = 0.0
    vm_text = str(params.get("TranscriptionText") or "").strip()

    res = await db.execute(
        select(CallLog).options(selectinload(CallLog.contact)).where(CallLog.id == call_log_id)
    )
    call_log = res.scalars().first()
    if not call_log:
        return _twiml_say_response("Your voicemail could not be saved. Goodbye.")

    caller_label = call_log.contact.name if call_log.contact else call_log.recipient_phone
    lang = (call_log.language or "en").lower()

    if recording_url and not recording_url.endswith((".mp3", ".wav")):
        recording_url = f"{recording_url}.mp3"

    call_log.voicemail_url = recording_url
    call_log.voicemail_duration_seconds = rec_duration
    call_log.voicemail_saved = True
    call_log.recording_disclosed = True
    call_log.status = CallStatus.COMPLETED
    call_log.call_outcome = "VOICEMAIL"
    call_log.duration_seconds = max(call_log.duration_seconds or 0.0, rec_duration)
    call_log.ended_at = datetime.now(timezone.utc)

    vm_note = vm_text or f"Voicemail audio recorded ({int(rec_duration)}s)" + (f" [SID: {recording_sid}]" if recording_sid else "")
    call_log.transcript = ((call_log.transcript or "").strip() + f"\nCaller Voicemail: {vm_note}").strip()
    call_log.summary = f"Voicemail from {caller_label}: {vm_note[:180]}"

    if conversation_id:
        try:
            conv_uuid = _uuid.UUID(conversation_id)
            db.add(
                ConversationMessage(
                    conversation_id=conv_uuid,
                    user_id=call_log.user_id,
                    role="user",
                    content=f"[Voicemail] {vm_note}",
                    language=lang,
                    intent_name="INBOUND_VOICEMAIL",
                    action_status="COMPLETED",
                )
            )
        except ValueError:
            pass

    await create_notification(
        db,
        user_id=call_log.user_id,
        notif_type="VOICEMAIL",
        title=f"New voicemail from {caller_label}",
        message=vm_note[:300],
        reference_type="CALL_LOG",
        reference_id=str(call_log.id),
        commit=False,
    )
    await db.commit()

    try:
        await generate_and_save_call_summary(db, user_id=call_log.user_id, call_log_id=call_log.id)
    except Exception as exc:
        logger.debug("Voicemail CallSummary note: %s", exc)

    lang_code, voice = _resolve_twilio_voice(lang)
    thanks = _VOICEMAIL_SAVED_THANKS.get(lang, _VOICEMAIL_SAVED_THANKS["en"])
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(thanks)}</Say><Hangup/></Response>'
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/inbound/gather")
async def telephony_inbound_gather(
    request: Request,
    call_log_id: int = Query(...),
    conversation_id: Optional[str] = Query(default=None),
    turn: int = Query(default=1),
    db: AsyncSession = Depends(get_db),
):
    """Handles multi-turn natural AI voice conversation on an inbound Twilio call."""
    import uuid as _uuid
    from backend.app.models.assistant import Conversation, ConversationMessage, UserPreference
    from backend.app.models.user import User
    from backend.app.services.ai_service import AIService
    from backend.app.services.memory_service import list_user_memories
    from backend.app.services.notification_service import create_notification
    from backend.app.services.speech_service import SpeechService
    from backend.app.services.summary_service import generate_and_save_call_summary

    try:
        params = dict(await request.form())
    except Exception:
        params = {}
    _validate_inbound_twilio_request(request, params)

    speech_result = str(params.get("SpeechResult") or "").strip()
    digits = str(params.get("Digits") or "").strip()
    captured = speech_result or (f"Caller pressed digit: {digits}" if digits else "")

    res = await db.execute(
        select(CallLog).options(selectinload(CallLog.contact)).where(CallLog.id == call_log_id)
    )
    call_log = res.scalars().first()
    if not call_log:
        return _twiml_say_response("Call session could not be located. Goodbye.")

    effective_lang = (
        SpeechService.detect_language(speech_result, fallback=call_log.language or "en")
        if speech_result
        else (call_log.language or "en")
    )
    owner_user = (
        await db.execute(select(User).where(User.id == call_log.user_id))
    ).scalars().first()
    pref = (
        await db.execute(select(UserPreference).where(UserPreference.user_id == call_log.user_id))
    ).scalars().first()
    assistant_name = pref.assistant_name if pref else "CallMate"
    tone = pref.communication_style if pref else "polite"
    caller_name = call_log.contact.name if call_log.contact else ""

    memories = await list_user_memories(db, call_log.user_id, active_only=True)
    mem_notes = []
    for m in memories[:8]:
        raw_content = (m.content or "").strip()
        if raw_content.startswith("{"):
            try:
                parsed = json.loads(raw_content)
                rule_title = parsed.get("ruleName") or m.memory_key
                rule_instr = parsed.get("aiInstructions") or parsed.get("aiGreeting") or ""
                if rule_instr:
                    mem_notes.append(f"{rule_title}: {rule_instr}")
                continue
            except Exception:
                pass
        mem_notes.append(f"{m.memory_key}: {raw_content}")

    owner_context_parts = []
    if owner_user:
        owner_context_parts.append(f"Account Owner: {owner_user.full_name} (Timezone: {owner_user.timezone or 'Asia/Kolkata'}).")
        if owner_user.allow_profile_sharing and owner_user.email:
            owner_context_parts.append(f"Owner contact email (share only if caller asks): {owner_user.email}.")
    if pref and pref.custom_instructions:
        owner_context_parts.append(f"Owner personal instructions & stored info: {pref.custom_instructions.strip()}")
    if call_log.contact:
        c_parts = [f"Saved contact: {call_log.contact.name}"]
        if call_log.contact.relationship_type:
            c_parts.append(f"Relationship: {call_log.contact.relationship_type}")
        if call_log.contact.company:
            c_parts.append(f"Company: {call_log.contact.company}")
        if call_log.contact.notes:
            c_parts.append(f"Contact notes: {call_log.contact.notes}")
        owner_context_parts.append(" | ".join(c_parts))
    combined_ai_instructions = " ".join(owner_context_parts).strip() or None

    conv_uuid: Optional[_uuid.UUID] = None
    history_turns = []
    if conversation_id:
        try:
            conv_uuid = _uuid.UUID(conversation_id)
            c_res = await db.execute(
                select(Conversation)
                .options(selectinload(Conversation.messages))
                .where(Conversation.id == conv_uuid, Conversation.user_id == call_log.user_id)
            )
            conv_obj = c_res.scalars().first()
            if conv_obj:
                history_turns = [{"role": m.role, "content": m.content} for m in conv_obj.messages]
            else:
                conv_uuid = None
        except ValueError:
            conv_uuid = None

    lower_captured = captured.lower()
    wants_voicemail = (
        digits == "2"
        or any(
            phrase in lower_captured
            for phrase in ("voicemail", "voice mail", "leave a message", "leave a voice message", "record message", "record a message")
        )
    )
    if wants_voicemail:
        base_url = TelephonyService.get_public_base_url()
        api_prefix = settings.API_V1_STR.rstrip("/")
        conv_q = f"&conversation_id={conv_uuid}" if conv_uuid else ""
        voicemail_action = f"{base_url}{api_prefix}/webhooks/telephony/inbound/voicemail?call_log_id={call_log.id}{conv_q}"
        lang_code, voice = _resolve_twilio_voice(effective_lang, pref.preferred_voice if pref else "alloy")
        vm_say = _VM_PROMPTS_BY_LANG.get(effective_lang, _VM_PROMPTS_BY_LANG["en"])
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(vm_say)}</Say>'
            f'<Record action="{xml_escape(voicemail_action)}" method="POST" maxLength="120" playBeep="true" />'
            "<Hangup/></Response>"
        )
        return Response(content=xml, media_type="application/xml")

    if digits in ("9", "#"):
        ai_res = await VoiceOrchestratorService.generate_turn_response(
            caller_utterance="goodbye",
            digits=digits,
            direction="INBOUND",
            call_ref=str(call_log.id),
            language=effective_lang,
            assistant_name=assistant_name,
            caller_name=caller_name,
            tone=tone,
            turn_number=99,
        )
    else:
        ai_res = await VoiceOrchestratorService.generate_turn_response(
            caller_utterance=captured,
            digits=digits,
            direction="INBOUND",
            call_ref=str(call_log.id),
            language=effective_lang,
            assistant_name=assistant_name,
            caller_name=caller_name,
            tone=tone,
            history_turns=history_turns,
            approved_memories=mem_notes,
            call_purpose=call_log.call_purpose,
            ai_instructions=combined_ai_instructions,
            turn_number=turn,
            max_turns=4,
        )

    handoff_requested = bool(ai_res.get("handoff_requested"))
    handoff_number = None
    if handoff_requested:
        from backend.app.models.intelligence import InboundRoute

        inb_route = (
            await db.execute(
                select(InboundRoute)
                .where(InboundRoute.user_id == call_log.user_id, InboundRoute.is_active.is_(True))
                .order_by(InboundRoute.created_at.desc())
            )
        ).scalars().first()
        handoff_number = inb_route.handoff_phone_number if inb_route and inb_route.handoff_phone_number else None
        ai_reply = VoiceOrchestratorService.build_handoff_message(
            language=effective_lang,
            has_forwarding_number=bool(handoff_number),
        )
        should_end = not bool(handoff_number)
    else:
        ai_reply = ai_res["reply"]
        should_end = bool(ai_res["should_end"]) or not captured

    if conv_uuid is not None:
        if captured:
            db.add(
                ConversationMessage(
                    conversation_id=conv_uuid,
                    user_id=call_log.user_id,
                    role="user",
                    content=captured,
                    language=effective_lang,
                    intent_name="VOICE_TURN",
                    action_status="COMPLETED",
                )
            )
        db.add(
            ConversationMessage(
                conversation_id=conv_uuid,
                user_id=call_log.user_id,
                role="assistant",
                content=ai_reply,
                language=effective_lang,
                intent_name="HUMAN_HANDOFF" if handoff_requested else "VOICE_REPLY",
                action_status="COMPLETED",
            )
        )

    existing_transcript = (call_log.transcript or "").strip()
    new_lines = []
    if captured:
        new_lines.append(f"Caller: {captured}")
    new_lines.append(f"AI: {ai_reply}")
    call_log.transcript = (existing_transcript + "\n" + "\n".join(new_lines)).strip()
    call_log.language = effective_lang
    call_log.status = CallStatus.COMPLETED
    if handoff_requested:
        call_log.call_outcome = "HANDOFF"
    elif (call_log.call_outcome or "").upper() != "AI_AUTO_ANSWERED":
        call_log.call_outcome = "COMPLETED"
    call_log.ai_provider_used = ai_res.get("ai_provider")
    call_log.ended_at = datetime.now(timezone.utc)
    if call_log.started_at:
        st = call_log.started_at.replace(tzinfo=timezone.utc) if call_log.started_at.tzinfo is None else call_log.started_at
        call_log.duration_seconds = round(max(1.0, (call_log.ended_at - st).total_seconds()), 1)
    call_log.summary = (
        f"Inbound call handoff requested ({handoff_number or 'callback logged'})."
        if handoff_requested
        else f"Inbound conversation ({turn} turn(s)): {(captured or ai_reply)[:180]}"
    )

    await create_notification(
        db,
        user_id=call_log.user_id,
        notif_type="HUMAN_HANDOFF" if handoff_requested else "INBOUND_CALL",
        title="Human handoff requested on inbound call" if handoff_requested else "Inbound caller message recorded",
        message=(captured or ai_reply)[:300],
        reference_type="CALL_LOG",
        reference_id=str(call_log.id),
        commit=False,
    )
    await db.commit()

    try:
        await generate_and_save_call_summary(db, user_id=call_log.user_id, call_log_id=call_log.id)
    except Exception as exc:
        logger.debug("Inbound CallSummary note: %s", exc)

    lang_code, voice = _resolve_twilio_voice(effective_lang, pref.preferred_voice if pref else "alloy")
    if handoff_requested and handoff_number:
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_reply)}</Say>'
            f'<Dial>{xml_escape(handoff_number)}</Dial></Response>'
        )
        return Response(content=xml, media_type="application/xml")

    if should_end:
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_reply)}</Say><Hangup/></Response>'
        )
        return Response(content=xml, media_type="application/xml")

    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    conv_q = f"&conversation_id={conv_uuid}" if conv_uuid else ""
    next_action = f"{base_url}{api_prefix}/webhooks/telephony/inbound/gather?call_log_id={call_log.id}{conv_q}&turn={turn + 1}"
    closing = _GOODBYE_CLOSING_BY_LANG.get(effective_lang, _GOODBYE_CLOSING_BY_LANG["en"])
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Response>"
        f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" action="{xml_escape(next_action)}" method="POST" timeout="6">'
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_reply)}</Say>'
        "</Gather>"
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(closing)}</Say>'
        "<Hangup/></Response>"
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/outbound/gather")
async def telephony_outbound_gather(
    request: Request,
    schedule_id: int = Query(...),
    turn: int = Query(default=1),
    db: AsyncSession = Depends(get_db),
):
    """Captures spoken responses during an outbound Twilio AI call with full turn-history & orchestrator failover."""
    from backend.app.models.assistant import UserPreference
    from backend.app.services.memory_service import list_user_memories
    from backend.app.services.notification_service import create_notification
    from backend.app.services.speech_service import SpeechService
    from backend.app.services.summary_service import generate_and_save_call_summary

    try:
        params = dict(await request.form())
    except Exception:
        params = {}
    _validate_inbound_twilio_request(request, params)

    speech_result = str(params.get("SpeechResult") or "").strip()
    digits = str(params.get("Digits") or "").strip()
    captured = speech_result or (f"Pressed digit: {digits}" if digits else "")

    sched = (
        await db.execute(
            select(CallSchedule)
            .options(selectinload(CallSchedule.contact), selectinload(CallSchedule.call_log), selectinload(CallSchedule.message))
            .where(CallSchedule.id == schedule_id)
        )
    ).scalars().first()
    if not sched:
        return _twiml_say_response("Thank you. Goodbye.")

    effective_lang = (
        SpeechService.detect_language(speech_result, fallback=sched.language or "en")
        if speech_result
        else (sched.language or "en")
    )
    pref = (
        await db.execute(select(UserPreference).where(UserPreference.user_id == sched.user_id))
    ).scalars().first()

    call_log = sched.call_log
    if not call_log:
        call_log = CallLog(
            user_id=sched.user_id,
            schedule_id=sched.id,
            contact_id=sched.contact_id,
            message_id=sched.message_id,
            audio_asset_id=sched.audio_asset_id,
            language=effective_lang,
            direction="OUTBOUND",
            recipient_phone=sched.contact.phone if sched.contact else "Unknown",
            telephony_provider="twilio",
            telephony_call_sid=sched.telephony_session_id,
            status=CallStatus.IN_PROGRESS,
            call_outcome="IN_PROGRESS",
            call_purpose=sched.call_purpose,
            recording_disclosed=bool(settings.AI_RECORDING_DISCLOSURE_ENABLED),
            transcript=(f"AI: {sched.message.content}" if sched.message and sched.message.content else None),
            started_at=datetime.now(timezone.utc),
            duration_seconds=0.0,
        )
        db.add(call_log)
        await db.flush()

    history_turns = VoiceOrchestratorService.transcript_to_history_turns(call_log.transcript)
    memories = await list_user_memories(db, sched.user_id, active_only=True)
    mem_notes = [f"{m.memory_key}: {m.content}" for m in memories[:5]]

    ai_res = await VoiceOrchestratorService.generate_turn_response(
        caller_utterance=captured,
        digits=digits,
        direction="OUTBOUND",
        call_ref=str(sched.id),
        language=effective_lang,
        assistant_name=pref.assistant_name if pref else "CallMate",
        caller_name=sched.contact.name if sched.contact else "",
        tone=pref.communication_style if pref else "polite",
        history_turns=history_turns,
        approved_memories=mem_notes,
        call_purpose=sched.call_purpose,
        ai_instructions=sched.ai_instructions,
        turn_number=turn,
        max_turns=3,
    )
    ai_reply = (
        VoiceOrchestratorService.build_handoff_message(effective_lang, has_forwarding_number=False)
        if ai_res.get("handoff_requested")
        else ai_res["reply"]
    )
    should_end = bool(ai_res["should_end"]) or bool(ai_res.get("handoff_requested")) or not captured

    if captured:
        call_log.transcript = ((call_log.transcript or "") + f"\nRecipient: {captured}\nAI: {ai_reply}").strip()
        call_log.ai_provider_used = ai_res.get("ai_provider")
        call_log.call_purpose = sched.call_purpose
        call_log.summary = f"Outbound response recorded: {captured[:180]}"
        await create_notification(
            db,
            user_id=sched.user_id,
            notif_type="OUTBOUND_CALL_REPLY",
            title=f"Reply on call to {sched.contact.name if sched.contact else 'Contact'}",
            message=captured[:260],
            reference_type="CALL_LOG",
            reference_id=str(call_log.id),
            commit=False,
        )
        await db.commit()

        if should_end:
            try:
                await generate_and_save_call_summary(db, user_id=sched.user_id, call_log_id=call_log.id)
            except Exception as exc:
                logger.debug("Outbound CallSummary note: %s", exc)

    lang_code, voice = _resolve_twilio_voice(effective_lang, sched.voice_identifier or "alloy")
    if should_end:
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>'
            f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_reply)}</Say><Hangup/></Response>'
        )
        return Response(content=xml, media_type="application/xml")

    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    next_action = f"{base_url}{api_prefix}/webhooks/telephony/outbound/gather?schedule_id={sched.id}&turn={turn + 1}"
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Response>"
        f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" action="{xml_escape(next_action)}" method="POST" timeout="5">'
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(ai_reply)}</Say>'
        "</Gather>"
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">Thank you. Goodbye.</Say>'
        "<Hangup/></Response>"
    )
    return Response(content=xml, media_type="application/xml")


@router.websocket("/telephony/media-stream")
async def telephony_media_stream_ws(
    websocket: WebSocket,
    call_log_id: Optional[int] = Query(default=None),
    expires: Optional[int] = Query(default=None),
    sig: Optional[str] = Query(default=None),
    db: AsyncSession = Depends(get_db),
):
    """
    Twilio Media Streams bidirectional WebSocket endpoint.
    Manages WebSocket lifecycle (connected, start, media, mark, stop), supports interruption (`clear`)
    events, maintains per-call conversation turns & language selection, and gracefully handles timeouts.
    """
    from backend.app.models.assistant import UserPreference
    from backend.app.services.speech_service import SpeechService

    is_production = settings.APP_ENV.lower() == "production" and not os.environ.get("PYTEST_CURRENT_TEST")
    if sig is not None or expires is not None or is_production:
        if call_log_id is None or expires is None or not sig:
            await websocket.close(code=1008)
            return
        now_ts = int(datetime.now(timezone.utc).timestamp())
        if expires < now_ts or not hmac.compare_digest(_sign_stream_access(call_log_id, expires), sig):
            await websocket.close(code=1008)
            return

    await websocket.accept()

    stream_sid: Optional[str] = None
    active_call_log: Optional[CallLog] = None
    active_lang = "en"
    assistant_name = "CallMate"
    caller_name = ""
    turn_count = 0
    is_assistant_speaking = False
    inbound_frames = 0
    history_turns: list[dict[str, str]] = []

    if call_log_id is not None:
        active_call_log = (
            await db.execute(
                select(CallLog).options(selectinload(CallLog.contact)).where(CallLog.id == call_log_id)
            )
        ).scalars().first()
        if active_call_log:
            active_lang = normalize_language_code(active_call_log.language or "en")
            caller_name = active_call_log.contact.name if active_call_log.contact else ""
            pref = (
                await db.execute(select(UserPreference).where(UserPreference.user_id == active_call_log.user_id))
            ).scalars().first()
            if pref:
                assistant_name = pref.assistant_name or "CallMate"

    try:
        while True:
            try:
                raw_msg = await asyncio.wait_for(websocket.receive_text(), timeout=30.0)
            except asyncio.TimeoutError:
                await websocket.send_json({
                    "event": "mark",
                    "streamSid": stream_sid or "",
                    "mark": {"name": "stream_idle_timeout"},
                })
                break

            try:
                msg = json.loads(raw_msg)
            except (ValueError, TypeError):
                continue

            event_type = str(msg.get("event") or "").strip().lower()

            if event_type == "connected":
                await websocket.send_json({"event": "connected_ack", "protocol": "CallMateStream/1.0"})

            elif event_type == "start":
                start_meta = msg.get("start") or {}
                stream_sid = str(start_meta.get("streamSid") or msg.get("streamSid") or "").strip() or None
                custom_params = start_meta.get("customParameters") or {}
                if custom_params.get("language"):
                    active_lang = normalize_language_code(str(custom_params["language"]))
                if not active_call_log and custom_params.get("call_log_id"):
                    try:
                        cid = int(custom_params["call_log_id"])
                        active_call_log = (
                            await db.execute(
                                select(CallLog).options(selectinload(CallLog.contact)).where(CallLog.id == cid)
                            )
                        ).scalars().first()
                    except (TypeError, ValueError):
                        pass

                await websocket.send_json({
                    "event": "mark",
                    "streamSid": stream_sid or "",
                    "mark": {"name": "callmate_ready"},
                })

            elif event_type == "media":
                media_obj = msg.get("media") or {}
                if media_obj.get("payload"):
                    inbound_frames += 1

                # Barge-in / interruption handling: clear queued outbound TTS if caller speaks mid-reply
                if is_assistant_speaking and stream_sid and media_obj.get("payload"):
                    await websocket.send_json({"event": "clear", "streamSid": stream_sid})
                    is_assistant_speaking = False

                utterance = str(media_obj.get("transcript") or msg.get("transcript") or "").strip()
                if utterance:
                    turn_count += 1
                    active_lang = SpeechService.detect_language(utterance, fallback=active_lang)
                    ai_res = await VoiceOrchestratorService.generate_turn_response(
                        caller_utterance=utterance,
                        direction="INBOUND",
                        call_ref=str(active_call_log.id) if active_call_log else (stream_sid or "ws"),
                        language=active_lang,
                        assistant_name=assistant_name,
                        caller_name=caller_name,
                        history_turns=history_turns,
                        turn_number=turn_count,
                        max_turns=6,
                    )
                    reply_text = ai_res.get("reply") or ""
                    history_turns.append({"role": "user", "content": utterance})
                    history_turns.append({"role": "assistant", "content": reply_text})
                    if active_call_log:
                        prev_tx = (active_call_log.transcript or "").strip()
                        active_call_log.transcript = (
                            f"{prev_tx}\nCaller: {utterance}\nAI: {reply_text}".strip()
                        )
                        active_call_log.language = active_lang
                        active_call_log.ai_provider_used = ai_res.get("ai_provider")
                        await db.commit()

                    is_assistant_speaking = True
                    await websocket.send_json({
                        "event": "ai_response",
                        "streamSid": stream_sid or "",
                        "language": active_lang,
                        "text": reply_text,
                        "should_end": bool(ai_res.get("should_end")),
                    })
                    await websocket.send_json({
                        "event": "mark",
                        "streamSid": stream_sid or "",
                        "mark": {"name": f"turn_{turn_count}_complete"},
                    })
                    if ai_res.get("should_end"):
                        break

            elif event_type == "mark":
                is_assistant_speaking = False

            elif event_type == "stop":
                if active_call_log and active_call_log.status == CallStatus.IN_PROGRESS:
                    active_call_log.status = CallStatus.COMPLETED
                    active_call_log.ended_at = datetime.now(timezone.utc)
                    if active_call_log.call_outcome in (None, "IN_PROGRESS"):
                        active_call_log.call_outcome = "AI_AUTO_ANSWERED"
                    await db.commit()
                break
    except WebSocketDisconnect:
        logger.debug("Twilio media stream disconnected cleanly (stream_sid=%s, frames=%s)", stream_sid, inbound_frames)
    except Exception as exc:
        logger.warning("Twilio media stream closed due to error: %s", exc)
    finally:
        if active_call_log and active_call_log.status == CallStatus.IN_PROGRESS:
            try:
                active_call_log.status = CallStatus.COMPLETED
                active_call_log.ended_at = datetime.now(timezone.utc)
                await db.commit()
            except Exception:
                pass
        try:
            await websocket.close()
        except Exception:
            pass
