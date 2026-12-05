import uuid
from datetime import datetime, timedelta, timezone
import pytest
from pydantic import ValidationError
from sqlalchemy import select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload
from sqlalchemy.schema import CreateIndex, CreateTable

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
)
from backend.app.schemas.automation import (
    AutomationCreate,
    AutomationJobCreate,
    AutomationJobLeaseAcquire,
    AutomationJobResponse,
    AutomationResponse,
    AutomationUpdate,
)


@pytest.mark.asyncio
async def test_automation_models_relationships_and_uuids(db_session: AsyncSession):
    user = User(
        email=f"auto_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Automation Owner",
        timezone="Asia/Kolkata",
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)

    contact = Contact(
        user_id=user.id,
        name="Dr. Vikram",
        phone="+919876500111",
        preferred_language="kn",
    )
    db_session.add(contact)
    await db_session.commit()
    await db_session.refresh(contact)

    msg = Message(
        user_id=user.id,
        title="Weekly Check-in",
        content="Hello, weekly health reminder.",
        language="en",
    )
    db_session.add(msg)
    await db_session.commit()
    await db_session.refresh(msg)

    consent = ConsentRecord(
        user_id=user.id,
        contact_id=contact.id,
        phone_number=contact.phone,
        consent_type="OUTBOUND_AI_CALL",
        status="GRANTED",
        consent_channel="WEB_PORTAL",
    )
    db_session.add(consent)
    await db_session.commit()
    await db_session.refresh(consent)

    now = datetime.now(timezone.utc)
    automation = Automation(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        consent_record_id=consent.id,
        name="Morning Follow-up",
        frequency=AutomationFrequency.WEEKLY,
        status=AutomationStatus.ACTIVE,
        timezone="Asia/Kolkata",
        language="kn",
        voice_identifier="kannada_female",
        start_at=now,
        next_run_at=now + timedelta(days=1),
        run_time_hour=9,
        run_time_minute=30,
        days_of_week=[0, 2, 4],
        max_retries=4,
        retry_delay_seconds=120,
        retry_backoff_multiplier=2.0,
        idempotency_key="auto-req-001",
    )
    db_session.add(automation)
    await db_session.commit()
    await db_session.refresh(automation)

    assert isinstance(automation.id, uuid.UUID)

    call_sched = CallSchedule(
        user_id=user.id,
        contact_id=contact.id,
        message_id=msg.id,
        scheduled_time=now + timedelta(hours=1),
        timezone="Asia/Kolkata",
        status=CallStatus.COMPLETED,
        language="kn",
        voice_identifier="kannada_female",
    )
    db_session.add(call_sched)
    await db_session.commit()
    await db_session.refresh(call_sched)

    attempt = CallAttempt(
        schedule_id=call_sched.id,
        attempt_number=1,
        telephony_provider="mock",
        provider_call_sid="CA_mock_auto_1",
        status="COMPLETED",
        attempted_at=now,
        ended_at=now + timedelta(seconds=20),
    )
    db_session.add(attempt)
    await db_session.commit()
    await db_session.refresh(attempt)

    call_log = CallLog(
        user_id=user.id,
        schedule_id=call_sched.id,
        contact_id=contact.id,
        message_id=msg.id,
        language="kn",
        recipient_phone=contact.phone,
        telephony_provider="mock",
        telephony_call_sid="CA_mock_auto_1",
        status=CallStatus.COMPLETED,
        duration_seconds=20.0,
    )
    db_session.add(call_log)
    await db_session.commit()
    await db_session.refresh(call_log)

    lease_token = uuid.uuid4()
    job = AutomationJob(
        automation_id=automation.id,
        user_id=user.id,
        contact_id=contact.id,
        call_schedule_id=call_sched.id,
        call_log_id=call_log.id,
        call_attempt_id=attempt.id,
        consent_record_id=consent.id,
        status=AutomationJobStatus.COMPLETED,
        scheduled_for=now,
        attempt_number=1,
        max_retries=automation.max_retries,
        lease_owner="worker-node-1",
        lease_token=lease_token,
        leased_at=now,
        lease_expires_at=now + timedelta(minutes=2),
        started_at=now,
        completed_at=now + timedelta(seconds=21),
        idempotency_key=f"{automation.id}:{now.isoformat()}",
    )
    db_session.add(job)
    await db_session.commit()
    await db_session.refresh(job)

    assert isinstance(job.id, uuid.UUID)
    assert job.automation_id == automation.id
    assert job.lease_token == lease_token

    loaded_job = (
        await db_session.execute(
            select(AutomationJob)
            .options(
                selectinload(AutomationJob.automation),
                selectinload(AutomationJob.user),
                selectinload(AutomationJob.contact),
                selectinload(AutomationJob.call_schedule),
                selectinload(AutomationJob.call_log),
                selectinload(AutomationJob.call_attempt),
                selectinload(AutomationJob.consent_record),
            )
            .where(AutomationJob.id == job.id)
        )
    ).scalars().first()
    assert loaded_job.user.id == user.id
    assert loaded_job.contact.id == contact.id
    assert loaded_job.call_schedule.id == call_sched.id
    assert loaded_job.call_log.id == call_log.id
    assert loaded_job.call_attempt.id == attempt.id
    assert loaded_job.consent_record.id == consent.id

    loaded_user = (
        await db_session.execute(
            select(User)
            .options(selectinload(User.automations), selectinload(User.automation_jobs))
            .where(User.id == user.id)
        )
    ).scalars().first()
    assert len(loaded_user.automations) == 1
    assert len(loaded_user.automation_jobs) == 1

    auto_out = AutomationResponse.model_validate(automation)
    job_out = AutomationJobResponse.model_validate(loaded_job)
    assert auto_out.id == automation.id
    assert job_out.id == job.id


@pytest.mark.asyncio
async def test_automation_idempotency_ownership_and_constraints(db_session: AsyncSession):
    user_1 = User(
        email=f"idem1_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Idem One",
    )
    user_2 = User(
        email=f"idem2_{uuid.uuid4().hex[:8]}@example.com",
        hashed_password=get_password_hash("Password123!"),
        full_name="Idem Two",
    )
    db_session.add_all([user_1, user_2])
    await db_session.commit()
    await db_session.refresh(user_1)
    await db_session.refresh(user_2)
    user_1_id = user_1.id
    user_2_id = user_2.id

    c1 = Contact(user_id=user_1_id, name="Contact 1", phone="+919800000001")
    c2 = Contact(user_id=user_2_id, name="Contact 2", phone="+919800000002")
    db_session.add_all([c1, c2])
    await db_session.commit()
    await db_session.refresh(c1)
    await db_session.refresh(c2)
    c1_id = c1.id
    c2_id = c2.id

    now = datetime.now(timezone.utc)
    a1 = Automation(
        user_id=user_1_id,
        contact_id=c1_id,
        name="Daily Ping",
        frequency=AutomationFrequency.DAILY,
        timezone="Asia/Kolkata",
        start_at=now,
        idempotency_key="shared-client-key",
    )
    a2 = Automation(
        user_id=user_2_id,
        contact_id=c2_id,
        name="Daily Ping U2",
        frequency=AutomationFrequency.DAILY,
        timezone="America/New_York",
        start_at=now,
        idempotency_key="shared-client-key",
    )
    db_session.add_all([a1, a2])
    await db_session.commit()
    await db_session.refresh(a1)
    a1_id = a1.id

    dup_same_user = Automation(
        user_id=user_1_id,
        contact_id=c1_id,
        name="Duplicate Key",
        frequency=AutomationFrequency.ONCE,
        timezone="Asia/Kolkata",
        start_at=now,
        idempotency_key="shared-client-key",
    )
    db_session.add(dup_same_user)
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

    j1 = AutomationJob(
        automation_id=a1_id,
        user_id=user_1_id,
        contact_id=c1_id,
        scheduled_for=now,
        idempotency_key="job-unique-key-1",
    )
    db_session.add(j1)
    await db_session.commit()

    j_dup = AutomationJob(
        automation_id=a1_id,
        user_id=user_1_id,
        contact_id=c1_id,
        scheduled_for=now + timedelta(minutes=5),
        idempotency_key="job-unique-key-1",
    )
    db_session.add(j_dup)
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()

    bad_hour = Automation(
        user_id=user_1_id,
        contact_id=c1_id,
        name="Bad Hour",
        frequency=AutomationFrequency.ONCE,
        timezone="UTC",
        start_at=now,
        run_time_hour=25,
    )
    db_session.add(bad_hour)
    with pytest.raises(IntegrityError):
        await db_session.commit()
    await db_session.rollback()


def test_automation_schemas_and_timezone_validation():
    now_ist = datetime(2026, 12, 5, 10, 0, tzinfo=timezone(timedelta(hours=5, minutes=30)))

    once_schema = AutomationCreate(
        name="One Time Reminder",
        contact_id=1,
        frequency=AutomationFrequency.ONCE,
        timezone="Asia/Kolkata",
        start_at=now_ist,
    )
    assert once_schema.start_at.tzinfo == timezone.utc
    assert once_schema.start_at.hour == 4 and once_schema.start_at.minute == 30

    daily_schema = AutomationCreate(
        name="Daily Check",
        contact_id=1,
        frequency=AutomationFrequency.DAILY,
        timezone="UTC",
        start_at=now_ist,
        end_at=now_ist + timedelta(days=7),
    )
    assert daily_schema.end_at > daily_schema.start_at

    weekly_schema = AutomationCreate(
        name="Weekly Sync",
        contact_id=1,
        frequency=AutomationFrequency.WEEKLY,
        timezone="America/New_York",
        start_at=now_ist,
        days_of_week=[4, 0, 4],
    )
    assert weekly_schema.days_of_week == [0, 4]

    monthly_schema = AutomationCreate(
        name="Monthly Billing",
        contact_id=1,
        frequency=AutomationFrequency.MONTHLY,
        timezone="Asia/Kolkata",
        start_at=now_ist,
        day_of_month=15,
    )
    assert monthly_schema.day_of_month == 15

    with pytest.raises(ValidationError):
        AutomationCreate(
            name="Bad TZ",
            contact_id=1,
            frequency=AutomationFrequency.ONCE,
            timezone="Invalid/MarsZone",
            start_at=now_ist,
        )

    with pytest.raises(ValidationError):
        AutomationCreate(
            name="Bad Weekly",
            contact_id=1,
            frequency=AutomationFrequency.WEEKLY,
            timezone="Asia/Kolkata",
            start_at=now_ist,
        )

    with pytest.raises(ValidationError):
        AutomationCreate(
            name="Bad Monthly",
            contact_id=1,
            frequency=AutomationFrequency.MONTHLY,
            timezone="Asia/Kolkata",
            start_at=now_ist,
        )

    with pytest.raises(ValidationError):
        AutomationCreate(
            name="Bad Range",
            contact_id=1,
            frequency=AutomationFrequency.DAILY,
            timezone="Asia/Kolkata",
            start_at=now_ist,
            end_at=now_ist,
        )

    with pytest.raises(ValidationError):
        AutomationJobLeaseAcquire(lease_owner="w1", lease_duration_seconds=5)

    job_create = AutomationJobCreate(
        automation_id=uuid.uuid4(),
        contact_id=1,
        scheduled_for=now_ist,
        idempotency_key="auto:2026-12-05T04:30:00Z",
    )
    assert job_create.scheduled_for.tzinfo == timezone.utc
    assert AutomationUpdate(status=AutomationStatus.PAUSED).status == AutomationStatus.PAUSED


def test_sqlite_and_postgresql_ddl_compatibility():
    pg_dialect = postgresql.dialect()
    sqlite_dialect = sqlite.dialect()

    for model in (Automation, AutomationJob):
        pg_ddl = str(CreateTable(model.__table__).compile(dialect=pg_dialect))
        sq_ddl = str(CreateTable(model.__table__).compile(dialect=sqlite_dialect))

        assert "UUID" in pg_ddl
        assert "TIMESTAMP WITH TIME ZONE" in pg_ddl
        assert "CREATE TABLE" in sq_ddl

        for idx in model.__table__.indexes:
            pg_idx = str(CreateIndex(idx).compile(dialect=pg_dialect))
            sq_idx = str(CreateIndex(idx).compile(dialect=sqlite_dialect))
            assert pg_idx.startswith("CREATE ") and "INDEX" in pg_idx
            assert sq_idx.startswith("CREATE ") and "INDEX" in sq_idx
