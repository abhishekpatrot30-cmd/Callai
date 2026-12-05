import base64
import hashlib
import hmac
import uuid
from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.core.security import get_password_hash
from backend.app.models import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationJobStatus,
    AutomationStatus,
    CallAttempt,
    CallLog,
    CallSchedule,
    CallStatus,
    Contact,
    Message,
    User,
)
from backend.app.services.telephony_service import TelephonyService
from backend.app.worker.automation_worker import dispatch_due_automation_jobs


async def _setup_webhook_job(db_session: AsyncSession, *, language: str = "kn"):
    user = User(
        email=f"wh_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Webhook Owner",
        timezone="Asia/Kolkata",
    )
    db_session.add(user)
    await db_session.flush()

    contact = Contact(user_id=user.id, name="Kavita Rao", phone="+919845011223", preferred_language=language)
    db_session.add(contact)
    await db_session.flush()

    msg = Message(
        user_id=user.id,
        title="Webhook Check",
        content="ನಮಸ್ಕಾರ ಕವಿತಾ, ನಿಮ್ಮ ಅಪಾಯಿಂಟ್‌ಮೆಂಟ್ ಇಂದು ಇದೆ.",
        language=language,
    )
    db_session.add(msg)
    await db_session.flush()

    due_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    automation = Automation(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        name="Webhook Test Rule",
        frequency=AutomationFrequency.ONCE,
        status=AutomationStatus.ACTIVE,
        timezone="Asia/Kolkata",
        language=language,
        start_at=due_at,
        next_run_at=due_at,
        is_approved=True,
        approved_at=datetime.now(timezone.utc),
    )
    db_session.add(automation)
    await db_session.flush()

    schedule = CallSchedule(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        scheduled_time=due_at,
        timezone="Asia/Kolkata",
        status=CallStatus.SCHEDULED,
        language=language,
        voice_identifier="kannada_female",
    )
    db_session.add(schedule)
    await db_session.flush()

    job = AutomationJob(
        automation_id=automation.id,
        user_id=user.id,
        contact_id=contact.id,
        call_schedule_id=schedule.id,
        status=AutomationJobStatus.PENDING,
        scheduled_for=due_at,
        idempotency_key=f"wh-{automation.id}-{uuid.uuid4().hex[:8]}",
    )
    db_session.add(job)
    await db_session.commit()
    return user, contact, automation, schedule, job


@pytest.mark.asyncio
async def test_webhook_callback_syncs_completed_and_failed_automation_jobs(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.TELEPHONY_PROVIDER = "twilio"
    settings.ENFORCE_CALLING_WINDOW = False

    try:
        # 1. Completed callback flow
        _, _, _, _, job_ok = await _setup_webhook_job(db_session)
        sid_ok = f"CA_wh_ok_{uuid.uuid4().hex[:8]}"

        async def _twilio_dispatch_ok(*args, **kwargs):
            return {
                "success": True,
                "call_sid": sid_ok,
                "status": "QUEUED",
                "provider": "twilio",
                "retryable": False,
                "permanent": False,
            }

        monkeypatch.setattr(TelephonyService, "initiate_call", _twilio_dispatch_ok)
        res = await dispatch_due_automation_jobs(db_session, worker_id="worker-wh-ok")
        assert res["dispatched"] == 1

        await db_session.refresh(job_ok)
        assert job_ok.status == AutomationJobStatus.DISPATCHED
        assert job_ok.call_log_id is not None

        in_prog_log = (
            await db_session.execute(select(CallLog).where(CallLog.id == job_ok.call_log_id))
        ).scalars().first()
        assert in_prog_log.telephony_call_sid == sid_ok
        assert in_prog_log.status == CallStatus.IN_PROGRESS

        wh_ok = await client.post(
            "/api/v1/webhooks/telephony/callback",
            json={"CallSid": sid_ok, "CallStatus": "completed", "CallDuration": "42"},
        )
        assert wh_ok.status_code == 200

        await db_session.refresh(job_ok)
        await db_session.refresh(in_prog_log)
        attempt_ok = (
            await db_session.execute(select(CallAttempt).where(CallAttempt.id == job_ok.call_attempt_id))
        ).scalars().first()
        assert job_ok.status == AutomationJobStatus.COMPLETED
        assert in_prog_log.status == CallStatus.COMPLETED
        assert in_prog_log.duration_seconds == 42.0
        assert attempt_ok.status == "COMPLETED"

        # 2. Failed (busy) callback flow
        _, _, _, _, job_fail = await _setup_webhook_job(db_session)
        sid_fail = f"CA_wh_busy_{uuid.uuid4().hex[:8]}"

        async def _twilio_dispatch_busy(*args, **kwargs):
            return {
                "success": True,
                "call_sid": sid_fail,
                "status": "QUEUED",
                "provider": "twilio",
                "retryable": False,
                "permanent": False,
            }

        monkeypatch.setattr(TelephonyService, "initiate_call", _twilio_dispatch_busy)
        res_fail = await dispatch_due_automation_jobs(db_session, worker_id="worker-wh-busy")
        assert res_fail["dispatched"] == 1

        wh_fail = await client.post(
            "/api/v1/webhooks/telephony/callback",
            json={
                "CallSid": sid_fail,
                "CallStatus": "busy",
                "CallDuration": "0",
                "ErrorMessage": "Line busy",
            },
        )
        assert wh_fail.status_code == 200

        await db_session.refresh(job_fail)
        assert job_fail.status == AutomationJobStatus.FAILED
        assert "Line busy" in (job_fail.last_error or "")
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.ENFORCE_CALLING_WINDOW = orig_window


@pytest.mark.asyncio
async def test_webhook_twilio_signature_proxy_twiml_and_signed_audio(
    client: AsyncClient,
    db_session: AsyncSession,
):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_token = settings.TELEPHONY_AUTH_TOKEN
    orig_env = settings.APP_ENV

    try:
        settings.TELEPHONY_PROVIDER = "twilio"
        settings.TELEPHONY_AUTH_TOKEN = "test_auth_token_123"
        settings.APP_ENV = "production"

        form_params = {
            "CallSid": f"CA_proxy_sig_{uuid.uuid4().hex[:8]}",
            "CallStatus": "completed",
            "CallDuration": "28",
        }
        public_url = "https://api.callmate.example/api/v1/webhooks/telephony/callback"
        concatenated = public_url + "".join(f"{k}{form_params[k]}" for k in sorted(form_params.keys()))
        digest = hmac.new(b"test_auth_token_123", concatenated.encode("utf-8"), hashlib.sha1).digest()
        valid_twilio_sig = base64.b64encode(digest).decode("utf-8")

        bad_wh = await client.post(
            "/api/v1/webhooks/telephony/callback",
            data=form_params,
            headers={
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "api.callmate.example",
                "X-Twilio-Signature": "invalid-sig==",
            },
        )
        assert bad_wh.status_code == 401

        good_wh = await client.post(
            "/api/v1/webhooks/telephony/callback",
            data=form_params,
            headers={
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "api.callmate.example",
                "X-Twilio-Signature": valid_twilio_sig,
            },
        )
        assert good_wh.status_code == 200

        # Check production TwiML rejects unauthenticated requests, accepts signed URL, and rejects tampered audio
        _, _, _, sched, job = await _setup_webhook_job(db_session, language="kn")
        unauth_twiml = await client.get(f"/api/v1/webhooks/telephony/twiml/{sched.id}")
        assert unauth_twiml.status_code == 401

        expires_ts = int((datetime.now(timezone.utc) + timedelta(minutes=15)).timestamp())
        valid_twiml_sig = TelephonyService.sign_twiml_access(sched.id, expires_ts)
        twiml_res = await client.get(
            f"/api/v1/webhooks/telephony/twiml/{sched.id}?expires={expires_ts}&sig={valid_twiml_sig}"
        )
        assert twiml_res.status_code == 200
        assert "application/xml" in twiml_res.headers["content-type"]
        assert "kn-IN" in twiml_res.text

        bad_audio = await client.get(
            f"/api/v1/webhooks/telephony/audio/999?schedule_id={sched.id}&expires=9999999999&sig=tampered"
        )
        assert bad_audio.status_code == 403

        # Clean up pending job
        job.status = AutomationJobStatus.CANCELLED
        await db_session.commit()
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.TELEPHONY_AUTH_TOKEN = orig_token
        settings.APP_ENV = orig_env
