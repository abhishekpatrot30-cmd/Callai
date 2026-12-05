import uuid
from datetime import datetime, timedelta, timezone
import pytest
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.core.security import get_password_hash
from backend.app.models import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationJobStatus,
    AutomationStatus,
    CallSchedule,
    CallStatus,
    Contact,
    Message,
    User,
)
from backend.app.worker.automation_worker import dispatch_due_automation_jobs, recover_expired_leases


async def _create_recovery_job(
    db_session: AsyncSession,
    *,
    job_status: AutomationJobStatus = AutomationJobStatus.PENDING,
    lease_expires_at: datetime | None = None,
    end_at: datetime | None = None,
):
    user = User(
        email=f"rec_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Recovery Owner",
        timezone="Asia/Kolkata",
    )
    db_session.add(user)
    await db_session.flush()

    contact = Contact(user_id=user.id, name="Rohan Kulkarni", phone="+919890123456")
    db_session.add(contact)
    await db_session.flush()

    msg = Message(user_id=user.id, title="Recovery Test", content="Call recovery check", language="en")
    db_session.add(msg)
    await db_session.flush()

    due_at = datetime.now(timezone.utc) - timedelta(seconds=30)
    automation = Automation(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        name="Recovery Rule",
        frequency=AutomationFrequency.ONCE,
        status=AutomationStatus.ACTIVE,
        timezone="Asia/Kolkata",
        start_at=due_at - timedelta(hours=2),
        end_at=end_at,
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
    )
    db_session.add(schedule)
    await db_session.flush()

    job = AutomationJob(
        automation_id=automation.id,
        user_id=user.id,
        contact_id=contact.id,
        call_schedule_id=schedule.id,
        status=job_status,
        scheduled_for=due_at,
        lease_owner="crashed-worker-01" if job_status == AutomationJobStatus.LEASED else None,
        lease_token=uuid.uuid4() if job_status == AutomationJobStatus.LEASED else None,
        leased_at=(datetime.now(timezone.utc) - timedelta(minutes=10)) if job_status == AutomationJobStatus.LEASED else None,
        lease_expires_at=lease_expires_at,
        idempotency_key=f"rec-{automation.id}-{uuid.uuid4().hex[:8]}",
    )
    db_session.add(job)
    await db_session.commit()
    return user, contact, automation, schedule, job


@pytest.mark.asyncio
async def test_recover_expired_leases_and_redispatch_after_crash(db_session: AsyncSession):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.TELEPHONY_PROVIDER = "mock"
    settings.ENFORCE_CALLING_WINDOW = False

    try:
        now = datetime.now(timezone.utc)
        _, _, automation, _, crashed_job = await _create_recovery_job(
            db_session,
            job_status=AutomationJobStatus.LEASED,
            lease_expires_at=now - timedelta(minutes=5),
        )

        # Active lease belonging to another worker MUST NOT be disturbed
        _, _, _, _, active_job = await _create_recovery_job(
            db_session,
            job_status=AutomationJobStatus.LEASED,
            lease_expires_at=now + timedelta(minutes=5),
        )

        recovered = await recover_expired_leases(db_session, now_utc=now)
        assert recovered >= 1

        await db_session.refresh(crashed_job)
        await db_session.refresh(active_job)
        assert crashed_job.status == AutomationJobStatus.PENDING
        assert crashed_job.lease_owner is None
        assert crashed_job.lease_token is None
        assert active_job.status == AutomationJobStatus.LEASED

        # Dispatch recovered job cleanly in mock mode
        res = await dispatch_due_automation_jobs(db_session, worker_id="recovery-worker", now_utc=now)
        assert res["completed"] >= 1

        await db_session.refresh(crashed_job)
        await db_session.refresh(automation)
        assert crashed_job.status == AutomationJobStatus.COMPLETED
        assert crashed_job.call_log_id is not None
        assert automation.status == AutomationStatus.COMPLETED

        # Clean up active_job
        active_job.status = AutomationJobStatus.CANCELLED
        await db_session.commit()
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.ENFORCE_CALLING_WINDOW = orig_window


@pytest.mark.asyncio
async def test_end_at_expiration_prevents_execution_and_completes_automation(db_session: AsyncSession):
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.ENFORCE_CALLING_WINDOW = False
    try:
        now = datetime.now(timezone.utc)
        _, _, expired_auto, _, expired_job = await _create_recovery_job(
            db_session,
            job_status=AutomationJobStatus.PENDING,
            end_at=now - timedelta(hours=1),
        )

        await dispatch_due_automation_jobs(db_session, worker_id="worker-endat-rec", now_utc=now)
        await db_session.refresh(expired_auto)
        await db_session.refresh(expired_job)

        assert expired_auto.status == AutomationStatus.COMPLETED
        assert expired_job.status == AutomationJobStatus.CANCELLED
    finally:
        settings.ENFORCE_CALLING_WINDOW = orig_window
