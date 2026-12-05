import uuid
from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models import AutomationJob, AutomationJobStatus, CallLog, CallStatus
from backend.app.worker.automation_worker import dispatch_due_automation_jobs


async def _register_user(client: AsyncClient, email: str, full_name: str):
    res = await client.post(
        "/api/v1/auth/register",
        json={
            "email": email,
            "password": "Password123!",
            "full_name": full_name,
            "preferred_language": "en",
        },
    )
    assert res.status_code == 201
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_automation_api_crud_pagination_approval_and_real_metrics(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"api.a.{uuid.uuid4().hex[:6]}@example.com", "API User A")

    # 1. Metrics start strictly at zero
    m0 = await client.get("/api/v1/automations/metrics", headers=headers_a)
    assert m0.status_code == 200
    m0_data = m0.json()
    assert m0_data["total_automations"] == 0
    assert m0_data["total_jobs"] == 0
    assert m0_data["success_rate_percent"] == 0.0
    assert m0_data["total_call_duration_minutes"] == 0.0

    # 2. Setup contact & message
    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "Meera Iyer", "phone": "+919880112233", "preferred_language": "kn"},
    )
    assert c_res.status_code == 201
    contact_id = c_res.json()["id"]

    msg_res = await client.post(
        "/api/v1/messages",
        headers=headers_a,
        json={
            "title": "Daily Medicine Check",
            "content": "ನಮಸ್ಕಾರ ಮೀರಾ, ದಯವಿಟ್ಟು ಔಷಧಿ ತೆಗೆದುಕೊಳ್ಳಿ.",
            "language": "kn",
            "tone": "polite",
        },
    )
    assert msg_res.status_code == 201
    message_id = msg_res.json()["id"]

    start_future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    # 3. Create without upfront confirmation -> PAUSED & unapproved
    create_res = await client.post(
        "/api/v1/automations",
        headers=headers_a,
        json={
            "name": "Daily Morning Meds",
            "contact_id": contact_id,
            "message_id": message_id,
            "frequency": "DAILY",
            "timezone": "Asia/Kolkata",
            "language": "kn",
            "voice_identifier": "kannada_female",
            "start_at": start_future,
            "run_time_hour": 9,
            "run_time_minute": 30,
            "max_retries": 3,
            "retry_delay_seconds": 60,
            "idempotency_key": "meds-daily-api-001",
            "confirm_execution": False,
        },
    )
    assert create_res.status_code == 201
    auto_data = create_res.json()
    auto_id = auto_data["id"]
    assert auto_data["is_approved"] is False
    assert auto_data["status"] == "PAUSED"
    assert auto_data["contact"]["id"] == contact_id
    assert auto_data["message"]["id"] == message_id

    # Duplicate idempotency key -> 409 Conflict
    dup_idem = await client.post(
        "/api/v1/automations",
        headers=headers_a,
        json={
            "name": "Daily Morning Meds Copy",
            "contact_id": contact_id,
            "frequency": "DAILY",
            "timezone": "Asia/Kolkata",
            "start_at": start_future,
            "run_time_hour": 9,
            "run_time_minute": 30,
            "idempotency_key": "meds-daily-api-001",
        },
    )
    assert dup_idem.status_code == 409

    # Duplicate overlapping schedule without idempotency key -> 409 Conflict
    dup_sched = await client.post(
        "/api/v1/automations",
        headers=headers_a,
        json={
            "name": "Daily Morning Meds Overlap",
            "contact_id": contact_id,
            "frequency": "DAILY",
            "timezone": "Asia/Kolkata",
            "start_at": start_future,
            "run_time_hour": 9,
            "run_time_minute": 30,
        },
    )
    assert dup_sched.status_code == 409

    # Cannot resume unapproved automation
    assert (await client.post(f"/api/v1/automations/{auto_id}/resume", headers=headers_a)).status_code == 400
    assert (
        await client.post(
            f"/api/v1/automations/{auto_id}/approve",
            headers=headers_a,
            json={"confirmed": False},
        )
    ).status_code == 400

    # Approve with confirmed=True -> ACTIVE + initial PENDING job
    approve_res = await client.post(
        f"/api/v1/automations/{auto_id}/approve",
        headers=headers_a,
        json={"confirmed": True, "approval_notes": "Reviewed script and timing"},
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["is_approved"] is True
    assert approve_res.json()["status"] == "ACTIVE"

    jobs_res = await client.get(f"/api/v1/automations/{auto_id}/jobs", headers=headers_a)
    assert jobs_res.status_code == 200
    assert jobs_res.json()["total"] == 1
    assert jobs_res.json()["items"][0]["status"] == "PENDING"
    assert jobs_res.json()["items"][0]["call_schedule_id"] is not None

    # Pause & Resume
    assert (await client.post(f"/api/v1/automations/{auto_id}/pause", headers=headers_a)).json()["status"] == "PAUSED"
    assert (await client.post(f"/api/v1/automations/{auto_id}/resume", headers=headers_a)).json()["status"] == "ACTIVE"

    # Second confirmed WEEKLY automation for pagination + filtering
    weekly_res = await client.post(
        "/api/v1/automations",
        headers=headers_a,
        json={
            "name": "Weekly Clinic Sync",
            "contact_id": contact_id,
            "frequency": "WEEKLY",
            "timezone": "Asia/Kolkata",
            "start_at": start_future,
            "run_time_hour": 14,
            "run_time_minute": 0,
            "days_of_week": [1, 4],
            "confirm_execution": True,
        },
    )
    assert weekly_res.status_code == 201
    weekly_id = weekly_res.json()["id"]

    page_1 = await client.get("/api/v1/automations?skip=0&limit=1", headers=headers_a)
    assert page_1.status_code == 200
    assert page_1.json()["total"] == 2
    assert page_1.json()["has_more"] is True
    assert len(page_1.json()["items"]) == 1

    filtered = await client.get("/api/v1/automations?frequency_filter=WEEKLY", headers=headers_a)
    assert filtered.status_code == 200
    assert filtered.json()["total"] == 1
    assert filtered.json()["items"][0]["id"] == weekly_id
    assert (await client.get("/api/v1/automations?status_filter=BOGUS", headers=headers_a)).status_code == 400

    # Mark weekly job completed with 90s duration and verify real metrics
    weekly_jobs = await client.get(f"/api/v1/automations/{weekly_id}/jobs", headers=headers_a)
    w_job_uuid = uuid.UUID(weekly_jobs.json()["items"][0]["id"])
    w_job_row = (await db_session.execute(select(AutomationJob).where(AutomationJob.id == w_job_uuid))).scalars().first()
    comp_log = CallLog(
        user_id=user_a["id"],
        schedule_id=w_job_row.call_schedule_id,
        contact_id=contact_id,
        recipient_phone="+919880112233",
        telephony_provider="mock",
        telephony_call_sid=f"CA_comp_{uuid.uuid4().hex[:8]}",
        status=CallStatus.COMPLETED,
        duration_seconds=90.0,
    )
    db_session.add(comp_log)
    await db_session.flush()
    w_job_row.status = AutomationJobStatus.COMPLETED
    w_job_row.call_log_id = comp_log.id
    await db_session.commit()

    metrics_res = await client.get("/api/v1/automations/metrics", headers=headers_a)
    assert metrics_res.status_code == 200
    m_data = metrics_res.json()
    assert m_data["total_automations"] == 2
    assert m_data["active_automations"] == 2
    assert m_data["completed_jobs"] == 1
    assert m_data["pending_jobs"] == 1
    assert m_data["total_call_duration_minutes"] == 1.5

    # Cancel automation
    assert (await client.delete(f"/api/v1/automations/{auto_id}", headers=headers_a)).status_code == 200
    assert (await client.get(f"/api/v1/automations/{auto_id}", headers=headers_a)).json()["status"] == "CANCELLED"
    assert (await client.delete(f"/api/v1/automations/{weekly_id}", headers=headers_a)).status_code == 200


@pytest.mark.asyncio
async def test_automation_dashboard_and_analytics_sync(
    client: AsyncClient,
    db_session: AsyncSession,
):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_window = settings.ENFORCE_CALLING_WINDOW
    settings.TELEPHONY_PROVIDER = "mock"
    settings.ENFORCE_CALLING_WINDOW = False
    try:
        headers_a, _ = await _register_user(client, f"dash.a.{uuid.uuid4().hex[:6]}@example.com", "Dash Owner A")
        headers_b, _ = await _register_user(client, f"dash.b.{uuid.uuid4().hex[:6]}@example.com", "Dash Owner B")

        c_a = await client.post(
            "/api/v1/contacts",
            headers=headers_a,
            json={"name": "Dash Contact", "phone": "+919811122233"},
        )
        contact_a_id = c_a.json()["id"]

        due_iso = (datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat()
        create_auto = await client.post(
            "/api/v1/automations",
            headers=headers_a,
            json={
                "name": "Dash Sync Rule",
                "contact_id": contact_a_id,
                "frequency": "ONCE",
                "timezone": "Asia/Kolkata",
                "language": "hi",
                "start_at": due_iso,
                "confirm_execution": True,
            },
        )
        assert create_auto.status_code == 201

        dash_before = await client.get("/api/v1/dashboard/overview", headers=headers_a)
        assert dash_before.json()["statistics"]["upcoming_calls"] == 1
        dash_b = await client.get("/api/v1/dashboard/overview", headers=headers_b)
        assert dash_b.json()["statistics"]["upcoming_calls"] == 0

        await dispatch_due_automation_jobs(db_session, worker_id="worker-dash-api")

        dash_after = await client.get("/api/v1/dashboard/overview", headers=headers_a)
        assert dash_after.json()["statistics"]["completed_calls"] == 1
        analytics_a = await client.get("/api/v1/analytics/summary", headers=headers_a)
        assert analytics_a.json()["total_calls_all_time"] == 1
        assert any(item["language"] == "hi" for item in analytics_a.json()["language_distribution"])

        analytics_b = await client.get("/api/v1/analytics/summary", headers=headers_b)
        assert analytics_b.json()["total_calls_all_time"] == 0
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.ENFORCE_CALLING_WINDOW = orig_window
