import os
import hmac
import hashlib
import base64
import json
import logging
from datetime import datetime, timezone, timedelta
from typing import Optional, Dict, Any
from xml.sax.saxutils import escape as xml_escape
from fastapi import APIRouter, Request, HTTPException, status, Depends, Query
from fastapi.responses import Response, FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from sqlalchemy.orm import selectinload

from backend.app.core.database import get_db
from backend.app.core.security import verify_webhook_signature
from backend.app.core.config import settings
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

logger = logging.getLogger(__name__)

router = APIRouter()

TWILIO_LANG_VOICE_MAP = {
    "en": ("en-IN", "Polly.Aditi"),
    "hi": ("hi-IN", "Polly.Aditi"),
    "kn": ("kn-IN", "Google.kn-IN-Standard-A"),
}


def _sign_audio_access(asset_id: int, schedule_id: int, expires: int) -> str:
    payload = f"{asset_id}:{schedule_id}:{expires}".encode("utf-8")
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
    fwd_proto = request.headers.get("X-Forwarded-Proto")
    fwd_host = request.headers.get("X-Forwarded-Host")
    if fwd_proto and fwd_host:
        path = request.url.path
        query = f"?{request.url.query}" if request.url.query else ""
        return f"{fwd_proto}://{fwd_host}{path}{query}"
    if fwd_proto and url_str.startswith("http://") and fwd_proto == "https":
        return "https://" + url_str[len("http://"):]
    return url_str


def _twiml_say_response(message_text: str, language: str = "en", voice_id: str = "alloy") -> Response:
    lang_code, default_twilio_voice = TWILIO_LANG_VOICE_MAP.get((language or "en").lower(), ("en-IN", "Polly.Aditi"))
    twilio_voice = default_twilio_voice
    if language == "kn":
        twilio_voice = "Google.kn-IN-Standard-A"
    elif language == "hi":
        twilio_voice = "Polly.Aditi"
    elif voice_id in ("echo", "hindi_male"):
        twilio_voice = "Google.hi-IN-Standard-B" if language == "hi" else "Google.en-IN-Standard-B"

    safe_text = xml_escape(message_text or "Hello, this is CallMate AI calling with your scheduled message.")
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        f'<Response><Say language="{xml_escape(lang_code)}" voice="{xml_escape(twilio_voice)}">{safe_text}</Say></Response>'
    )
    return Response(content=xml, media_type="application/xml")


@router.api_route("/telephony/twiml/{schedule_id}", methods=["GET", "POST"])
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

    message_text = (
        schedule.message.content
        if schedule.message and schedule.message.content
        else f"Hello {schedule.contact.name if schedule.contact else ''}, this is CallMate AI calling with your scheduled update."
    )
    return _twiml_say_response(
        message_text=message_text,
        language=schedule.language,
        voice_id=schedule.voice_identifier,
    )


@router.api_route("/telephony/twiml", methods=["GET", "POST"])
async def telephony_twiml_generic(
    msg: str = Query(default="Hello, this is CallMate AI calling."),
    language: str = Query(default="en"),
    voice: str = Query(default="alloy"),
):
    """Generic TwiML endpoint for direct calls without a schedule record."""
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

    a_res = await db.execute(select(AudioAsset).where(AudioAsset.id == asset_id))
    asset = a_res.scalars().first()
    if not asset or not asset.file_path or not os.path.exists(asset.file_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found")

    return FileResponse(asset.file_path, media_type=asset.mime_type or "audio/wav")


@router.post("/telephony-callback")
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

    # 1. Persist raw webhook event
    webhook_event = ProviderWebhookEvent(
        provider_name=settings.TELEPHONY_PROVIDER,
        event_type=f"call.{raw_status.lower()}",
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

            if not call_log:
                call_log = CallLog(
                    user_id=schedule.user_id,
                    schedule_id=schedule.id,
                    contact_id=schedule.contact_id,
                    message_id=schedule.message_id,
                    audio_asset_id=schedule.audio_asset_id,
                    language=schedule.language,
                    recipient_phone=schedule.contact.phone if schedule.contact else "Unknown",
                    telephony_provider=attempt.telephony_provider if attempt else settings.TELEPHONY_PROVIDER,
                    telephony_call_sid=call_sid,
                    status=schedule.status,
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


@router.api_route("/telephony/inbound", methods=["GET", "POST"])
async def telephony_inbound_call(
    request: Request,
    db: AsyncSession = Depends(get_db),
):
    """
    Receives inbound Twilio voice calls on configured InboundRoute numbers.
    Requires X-Twilio-Signature in production, records CallLog + Notification for the owning user,
    and responds with multilingual <Say> + <Gather> TwiML.
    """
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
    from_raw = str(params.get("From") or params.get("Caller") or "Unknown").strip()
    call_sid = str(params.get("CallSid") or "").strip() or None

    normalized_to = to_raw
    try:
        if to_raw:
            normalized_to = normalize_phone_number(to_raw)
    except ValueError:
        pass

    route = None
    if normalized_to:
        r_res = await db.execute(
            select(InboundRoute).where(
                InboundRoute.phone_number == normalized_to,
                InboundRoute.is_active.is_(True),
            )
        )
        route = r_res.scalars().first()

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

    now = datetime.now(timezone.utc)
    inbound_log = CallLog(
        user_id=route.user_id,
        contact_id=matched_contact.id if matched_contact else None,
        language=route.language or "en",
        recipient_phone=normalized_from,
        telephony_provider="twilio_inbound",
        telephony_call_sid=call_sid,
        status=CallStatus.IN_PROGRESS,
        duration_seconds=0.0,
        summary=f"Inbound call from {matched_contact.name if matched_contact else normalized_from}",
        started_at=now,
    )
    db.add(inbound_log)
    await db.flush()

    caller_label = matched_contact.name if matched_contact else normalized_from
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

    lang = (route.language or "en").lower()
    lang_code, voice = TWILIO_LANG_VOICE_MAP.get(lang, ("en-IN", "Polly.Aditi"))
    if lang == "hi":
        greeting = route.greeting_hi
    elif lang == "kn":
        greeting = route.greeting_kn
    else:
        greeting = route.greeting_en

    base_url = TelephonyService.get_public_base_url()
    api_prefix = settings.API_V1_STR.rstrip("/")
    gather_action = f"{base_url}{api_prefix}/webhooks/telephony/inbound/gather?call_log_id={inbound_log.id}"
    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        "<Response>"
        f'<Gather input="speech dtmf" language="{xml_escape(lang_code)}" action="{xml_escape(gather_action)}" method="POST" timeout="6">'
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">{xml_escape(greeting)}</Say>'
        "</Gather>"
        f'<Say language="{xml_escape(lang_code)}" voice="{xml_escape(voice)}">No input received. Goodbye.</Say>'
        "</Response>"
    )
    return Response(content=xml, media_type="application/xml")


@router.post("/telephony/inbound/gather")
async def telephony_inbound_gather(
    request: Request,
    call_log_id: int = Query(...),
    db: AsyncSession = Depends(get_db),
):
    """Captures caller speech or DTMF response on an inbound call cleanly into CallLog."""
    from backend.app.services.notification_service import create_notification

    try:
        params = dict(await request.form())
    except Exception:
        params = {}
    _validate_inbound_twilio_request(request, params)

    speech_result = str(params.get("SpeechResult") or "").strip()
    digits = str(params.get("Digits") or "").strip()
    captured = speech_result or (f"Caller pressed digit: {digits}" if digits else "Caller hung up without message.")

    res = await db.execute(select(CallLog).where(CallLog.id == call_log_id))
    call_log = res.scalars().first()
    if call_log:
        call_log.transcript = captured
        call_log.status = CallStatus.COMPLETED
        call_log.ended_at = datetime.now(timezone.utc)
        call_log.summary = f"Inbound voicemail/input: {captured[:200]}"
        await create_notification(
            db,
            user_id=call_log.user_id,
            notif_type="INBOUND_CALL",
            title="Inbound caller message recorded",
            message=captured[:300],
            reference_type="CALL_LOG",
            reference_id=str(call_log.id),
            commit=False,
        )
        await db.commit()

    xml = (
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<Response><Say language="en-IN" voice="Polly.Aditi">'
        "Thank you. Your message has been recorded for the assistant owner. Goodbye."
        "</Say><Hangup/></Response>"
    )
    return Response(content=xml, media_type="application/xml")
