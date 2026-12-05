import uuid
from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock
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
    ConsentRecord,
    Contact,
    Message,
    User,
    UserStatus,
)
from backend.app.services.telephony_service import TelephonyService
from backend.app.worker import automation_worker
from backend.app.worker.automation_worker import (
    WorkerSettings,
    claim_automation_job,
    dispatch_due_automation_jobs,
    enqueue_automation_job,
    execute_claimed_automation_job,
)
from backend.app.worker.scheduler import process_due_scheduled_calls


async def _setup_worker_job(
    db_session: AsyncSession,
    *,
    frequency: AutomationFrequency = AutomationFrequency.DAILY,
    tz: str = "Asia/Kolkata",
    max_retries: int = 3,
    phone: str = "+919876509988",
    status: AutomationStatus = AutomationStatus.ACTIVE,
):
    user = User(
        email=f"wrk_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Worker Integration User",
        timezone=tz,
    )
    db_session.add(user)
    await db_session.flush()

    contact = Contact(user_id=user.id, name="Suresh Nair", phone=phone, preferred_language="en")
    db_session.add(contact)
    await db_session.flush()

    msg = Message(user_id=user.id, title="Worker Test Msg", content="Hello Suresh, automated reminder.", language="en")
    db_session.add(msg)
    await db_session.flush()

    due_at = datetime.now(timezone.utc) - timedelta(seconds=10)
    automation = Automation(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        name="Worker Test Automation",
        frequency=frequency,
        status=status,
        timezone=tz,
        language="en",
        voice_identifier="alloy",
        start_at=due_at,
        next_run_at=due_at,
        run_time_hour=10,
        run_time_minute=0,
        max_retries=max_retries,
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
        timezone=tz,
        status=CallStatus.SCHEDULED,
        language="en",
        voice_identifier="alloy",
        max_attempts=max(1, max_retries),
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
        idempotency_key=f"{automation.id}:{uuid.uuid4().hex[:8]}",
    )
    db_session.add(job)
    await db_session.commit()
    return user, contact, automation, call_schedule, job


@pytest.mark.asyncio
async def test_worker_atomic_claim_fencing_and_scheduler_exclusion(db_session: AsyncSession):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.TELEPHONY_PROVIDER = "mock"
    settings.ENFORCE_CALLING_WINDOW = False
    try:
        _, _, automation, call_schedule, job = await _setup_worker_job(db_session)
        job_id = job.id

        # 15s manual scheduler MUST NOT pick up AutomationJob-owned CallSchedule
        assert await process_due_scheduled_calls(db_session) == 0
        await db_session.refresh(job)
        assert job.status == AutomationJobStatus.PENDING

        # Atomic claim succeeds once and rejects second concurrent worker
        token_1 = await claim_automation_job(db_session, job_id, worker_id="worker-1")
        assert token_1 is not None
        assert await claim_automation_job(db_session, job_id, worker_id="worker-2") is None

        # Wrong fencing token is rejected
        assert await execute_claimed_automation_job(db_session, job_id, lease_token=uuid.uuid4(), worker_id="rogue") == "FENCED"

        # Execute with valid lease token -> links CallAttempt & CallLog, schedules next DAILY run
        assert await execute_claimed_automation_job(db_session, job_id, lease_token=token_1, worker_id="worker-1") == "COMPLETED"

        await db_session.refresh(job)
        await db_session.refresh(automation)
        await db_session.refresh(call_schedule)

        assert job.status == AutomationJobStatus.COMPLETED
        assert job.lease_owner is None
        assert job.call_attempt_id is not None
        assert job.call_log_id is not None

        attempt = (await db_session.execute(select(CallAttempt).where(CallAttempt.id == job.call_attempt_id))).scalars().first()
        call_log = (await db_session.execute(select(CallLog).where(CallLog.id == job.call_log_id))).scalars().first()
        assert attempt.status == "COMPLETED"
        assert attempt.provider_call_sid == call_log.telephony_call_sid
        assert call_log.status == CallStatus.COMPLETED
        assert call_schedule.status == CallStatus.COMPLETED
        assert automation.occurrence_count == 1

        all_jobs = (
            await db_session.execute(select(AutomationJob).where(AutomationJob.automation_id == automation.id))
        ).scalars().all()
        assert len(all_jobs) == 2
        assert any(j.status == AutomationJobStatus.PENDING for j in all_jobs)

        # Clean up generated future pending job
        for j in all_jobs:
            if j.status == AutomationJobStatus.PENDING:
                j.status = AutomationJobStatus.CANCELLED
        await db_session.commit()
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.ENFORCE_CALLING_WINDOW = orig_window


@pytest.mark.asyncio
async def test_worker_consent_phone_pause_cancel_and_ownership(
    db_session: AsyncSession,
    monkeypatch,
):
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.ENFORCE_CALLING_WINDOW = False
    dial_called = False

    async def _guard_dial(*args, **kwargs):
        nonlocal dial_called
        dial_called = True
        return {"success": True, "call_sid": "CA_should_not_run", "provider": "mock"}

    monkeypatch.setattr(TelephonyService, "initiate_call", _guard_dial)

    try:
        user1, contact1, _, _, j_revoked = await _setup_worker_job(db_session, max_retries=3)
        db_session.add(
            ConsentRecord(
                user_id=user1.id,
                contact_id=contact1.id,
                phone_number=contact1.phone,
                consent_type="OUTBOUND_AI_CALL",
                status="REVOKED",
            )
        )
        await db_session.commit()

        _, _, _, _, j_bad_phone = await _setup_worker_job(db_session, phone="123", max_retries=3)
        _, _, _, _, j_paused = await _setup_worker_job(db_session, status=AutomationStatus.PAUSED)
        user_susp, _, _, _, j_susp = await _setup_worker_job(db_session)
        user_susp.status = UserStatus.SUSPENDED
        await db_session.commit()

        await dispatch_due_automation_jobs(db_session, worker_id="worker-guard")
        assert dial_called is False

        for j in (j_revoked, j_bad_phone, j_paused, j_susp):
            await db_session.refresh(j)

        assert j_revoked.status == AutomationJobStatus.CANCELLED
        assert j_bad_phone.status == AutomationJobStatus.FAILED
        assert j_paused.status == AutomationJobStatus.CANCELLED
        assert j_susp.status == AutomationJobStatus.CANCELLED
    finally:
        settings.ENFORCE_CALLING_WINDOW = orig_window


@pytest.mark.asyncio
async def test_worker_calling_window_and_timezone_deferral(db_session: AsyncSession, monkeypatch):
    orig_window = settings.ENFORCE_CALLING_WINDOW
    orig_start = settings.CALLING_WINDOW_START_HOUR
    orig_end = settings.CALLING_WINDOW_END_HOUR
    orig_provider = settings.TELEPHONY_PROVIDER

    settings.ENFORCE_CALLING_WINDOW = True
    settings.CALLING_WINDOW_START_HOUR = 8
    settings.CALLING_WINDOW_END_HOUR = 21
    settings.TELEPHONY_PROVIDER = "mock"
    monkeypatch.setattr(automation_worker, "enqueue_automation_job", AsyncMock(return_value=True))

    try:
        _, _, _, call_schedule, job = await _setup_worker_job(
            db_session,
            frequency=AutomationFrequency.ONCE,
            tz="Asia/Kolkata",
        )
        outside_utc = datetime(2026, 12, 3, 22, 0, tzinfo=timezone.utc)  # 03:30 IST
        job.scheduled_for = outside_utc - timedelta(minutes=1)
        await db_session.commit()

        res = await dispatch_due_automation_jobs(db_session, worker_id="worker-tz", now_utc=outside_utc)
        assert res["deferred"] >= 1

        await db_session.refresh(job)
        await db_session.refresh(call_schedule)
        assert job.status == AutomationJobStatus.PENDING
        assert job.attempt_number == 0

        deferred_dt = job.scheduled_for
        if deferred_dt.tzinfo is None:
            deferred_dt = deferred_dt.replace(tzinfo=timezone.utc)
        assert deferred_dt == datetime(2026, 12, 4, 2, 30, tzinfo=timezone.utc)  # 08:00 IST
        assert call_schedule.scheduled_time.replace(tzinfo=timezone.utc) == deferred_dt

        inside_utc = datetime(2026, 12, 4, 4, 30, tzinfo=timezone.utc)  # 10:00 IST
        res_in = await dispatch_due_automation_jobs(db_session, worker_id="worker-tz", now_utc=inside_utc)
        assert res_in["completed"] >= 1
        await db_session.refresh(job)
        assert job.status == AutomationJobStatus.COMPLETED
    finally:
        settings.ENFORCE_CALLING_WINDOW = orig_window
        settings.CALLING_WINDOW_START_HOUR = orig_start
        settings.CALLING_WINDOW_END_HOUR = orig_end
        settings.TELEPHONY_PROVIDER = orig_provider


@pytest.mark.asyncio
async def test_worker_arq_settings_redis_enqueue_and_metrics(client: AsyncClient, monkeypatch):
    assert len(WorkerSettings.functions) == 2
    assert len(WorkerSettings.cron_jobs) == 1

    fake_pool = AsyncMock()
    fake_pool.enqueue_job = AsyncMock(return_value=None)
    fake_pool.aclose = AsyncMock(return_value=None)
    monkeypatch.setattr(automation_worker, "create_pool", AsyncMock(return_value=fake_pool))

    enqueued = await enqueue_automation_job(uuid.uuid4())
    assert enqueued is True
    fake_pool.enqueue_job.assert_awaited_once()

    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "email": f"wm.{uuid.uuid4().hex[:6]}@example.com",
            "password": "Password123!",
            "full_name": "Worker Metrics User",
        },
    )
    assert reg.status_code == 201
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    wm_res = await client.get("/api/v1/automations/worker-metrics", headers=headers)
    assert wm_res.status_code == 200
    wm_data = wm_res.json()
    assert wm_data["leased_jobs"] >= 0
    assert "jobs_completed" in wm_data["runtime_counters"]
