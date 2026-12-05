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
    CallLog,
    CallSchedule,
    CallStatus,
    Contact,
    Message,
    User,
)
from backend.app.services.telephony_service import TelephonyService, classify_twilio_failure
from backend.app.worker.automation_worker import dispatch_due_automation_jobs


async def _setup_retry_job(
    db_session: AsyncSession,
    *,
    max_retries: int = 3,
    retry_delay_seconds: int = 30,
    retry_backoff_multiplier: float = 2.0,
):
    user = User(
        email=f"rty_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Retry User",
        timezone="Asia/Kolkata",
    )
    db_session.add(user)
    await db_session.flush()

    contact = Contact(user_id=user.id, name="Retry Contact", phone="+919876511122")
    db_session.add(contact)
    await db_session.flush()

    msg = Message(user_id=user.id, title="Retry Msg", content="Retry reminder test", language="en")
    db_session.add(msg)
    await db_session.flush()

    due_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    automation = Automation(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        name="Retry Test Automation",
        frequency=AutomationFrequency.ONCE,
        status=AutomationStatus.ACTIVE,
        timezone="Asia/Kolkata",
        start_at=due_at,
        next_run_at=due_at,
        max_retries=max_retries,
        retry_delay_seconds=retry_delay_seconds,
        retry_backoff_multiplier=retry_backoff_multiplier,
        is_approved=True,
        approved_at=datetime.now(timezone.utc),
    )
    db_session.add(automation)
    await db_session.flush()

    call_schedule = CallSchedule(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        scheduled_time=due_at,
        timezone="Asia/Kolkata",
        status=CallStatus.SCHEDULED,
        max_attempts=max_retries,
    )
    db_session.add(call_schedule)
    await db_session.flush()

    job = AutomationJob(
        automation_id=automation.id,
        user_id=user.id,
        contact_id=contact.id,
        call_schedule_id=call_schedule.id,
        status=AutomationJobStatus.PENDING,
        scheduled_for=due_at,
        attempt_number=0,
        max_retries=max_retries,
        idempotency_key=f"retry-{automation.id}-{uuid.uuid4().hex[:8]}",
    )
    db_session.add(job)
    await db_session.commit()
    return user, contact, automation, call_schedule, job


@pytest.mark.asyncio
async def test_temporary_vs_permanent_failures_and_backoff_policy(
    db_session: AsyncSession,
    monkeypatch,
):
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.ENFORCE_CALLING_WINDOW = False
    try:
        is_perm, _, code = classify_twilio_failure(400, '{"code": 21211, "message": "Invalid phone"}')
        assert is_perm is True and code == "21211"
        is_perm_temp, _, _ = classify_twilio_failure(503, "Service Unavailable")
        assert is_perm_temp is False

        # Temporary failure respects retry_delay_seconds & max_retries=2
        _, _, _, _, job = await _setup_retry_job(
            db_session,
            max_retries=2,
            retry_delay_seconds=30,
            retry_backoff_multiplier=2.0,
        )

        async def _temp_fail(*args, **kwargs):
            return {
                "success": False,
                "status": "FAILED",
                "error": "Twilio 503 temporary outage",
                "provider": "twilio",
                "retryable": True,
                "permanent": False,
            }

        monkeypatch.setattr(TelephonyService, "initiate_call", _temp_fail)
        t0 = datetime.now(timezone.utc)
        res1 = await dispatch_due_automation_jobs(db_session, worker_id="worker-temp", now_utc=t0)
        assert res1["retried"] == 1

        await db_session.refresh(job)
        assert job.status == AutomationJobStatus.PENDING
        assert job.attempt_number == 1
        assert job.next_retry_at is not None

        t1 = t0 + timedelta(seconds=35)
        res2 = await dispatch_due_automation_jobs(db_session, worker_id="worker-temp", now_utc=t1)
        assert res2["failed"] == 1

        await db_session.refresh(job)
        assert job.status == AutomationJobStatus.FAILED
        assert job.attempt_number == 2
        assert job.call_log_id is not None

        # Permanent error NEVER auto-retries even with max_retries=3
        _, _, _, _, perm_job = await _setup_retry_job(db_session, max_retries=3)

        async def _perm_fail(*args, **kwargs):
            return {
                "success": False,
                "status": "FAILED",
                "error": "Twilio permanent error (21610): Recipient opted out",
                "provider": "twilio",
                "retryable": False,
                "permanent": True,
            }

        monkeypatch.setattr(TelephonyService, "initiate_call", _perm_fail)
        res_perm = await dispatch_due_automation_jobs(db_session, worker_id="worker-perm", now_utc=t1)
        assert res_perm["failed"] == 1

        await db_session.refresh(perm_job)
        assert perm_job.status == AutomationJobStatus.FAILED
        assert perm_job.attempt_number == 1
        assert perm_job.next_retry_at is None
    finally:
        settings.ENFORCE_CALLING_WINDOW = orig_window


@pytest.mark.asyncio
async def test_manual_retry_api_exhaustion_and_consent_blocking(
    client: AsyncClient,
    db_session: AsyncSession,
):
    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"retry.api.{uuid.uuid4().hex[:6]}@example.com",
            "password": "Password123!",
            "full_name": "Manual Retry User",
        },
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    user_id = reg.json()["user"]["id"]

    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "Retry API Contact", "phone": "+919877665544"},
    )
    contact_id = c_res.json()["id"]

    future_iso = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    create_res = await client.post(
        "/api/v1/automations",
        headers=headers,
        json={
            "name": "Manual Retry Rule",
            "contact_id": contact_id,
            "frequency": "ONCE",
            "timezone": "Asia/Kolkata",
            "start_at": future_iso,
            "max_retries": 2,
            "confirm_execution": True,
        },
    )
    assert create_res.status_code == 201
    auto_id = create_res.json()["id"]

    jobs_res = await client.get(f"/api/v1/automations/{auto_id}/jobs", headers=headers)
    job_id = jobs_res.json()["items"][0]["id"]

    # Cannot retry a PENDING job
    assert (await client.post(f"/api/v1/automations/{auto_id}/jobs/{job_id}/retry", headers=headers)).status_code == 400

    # Mark FAILED with attempt_number=1 -> manual retry allowed and preserves failed CallLog
    job_row = (
        await db_session.execute(select(AutomationJob).where(AutomationJob.id == uuid.UUID(job_id)))
    ).scalars().first()
    failed_log = CallLog(
        user_id=user_id,
        schedule_id=job_row.call_schedule_id,
        contact_id=contact_id,
        recipient_phone="+919877665544",
        telephony_provider="twilio",
        telephony_call_sid=f"CA_fail_{uuid.uuid4().hex[:8]}",
        status=CallStatus.FAILED,
        duration_seconds=0.0,
        failure_reason="Busy",
    )
    db_session.add(failed_log)
    await db_session.flush()
    old_schedule_id = job_row.call_schedule_id
    job_row.status = AutomationJobStatus.FAILED
    job_row.attempt_number = 1
    job_row.call_log_id = failed_log.id
    job_row.last_error = "Busy"
    await db_session.commit()

    retry_res = await client.post(
        f"/api/v1/automations/{auto_id}/jobs/{job_id}/retry",
        headers=headers,
        json={"reason": "Retry after busy signal"},
    )
    assert retry_res.status_code == 200
    retry_data = retry_res.json()
    assert retry_data["status"] == "PENDING"
    assert retry_data["call_schedule_id"] != old_schedule_id

    retry_sched = (
        await db_session.execute(select(CallSchedule).where(CallSchedule.id == retry_data["call_schedule_id"]))
    ).scalars().first()
    assert retry_sched.rescheduled_from_id == old_schedule_id

    # Exhausted max_retries -> 400 Bad Request
    await db_session.refresh(job_row)
    job_row.status = AutomationJobStatus.FAILED
    job_row.attempt_number = 2
    await db_session.commit()
    exhausted = await client.post(f"/api/v1/automations/{auto_id}/jobs/{job_id}/retry", headers=headers)
    assert exhausted.status_code == 400
    assert "exhausted" in exhausted.json()["detail"].lower()

    # Revoked consent blocks retry -> 403 Forbidden
    job_row.attempt_number = 1
    await db_session.commit()
    await client.post("/api/v1/calls/consent", headers=headers, json={"contact_id": contact_id, "status": "REVOKED"})
    assert (await client.post(f"/api/v1/automations/{auto_id}/jobs/{job_id}/retry", headers=headers)).status_code == 403

    # Cancel rule so future dispatcher tests stay isolated
    await client.delete(f"/api/v1/automations/{auto_id}", headers=headers)
