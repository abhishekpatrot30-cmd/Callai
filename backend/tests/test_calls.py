import hmac
import json
import hashlib
import pytest
from datetime import datetime, timedelta, timezone
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models.call import CallSchedule, CallLog, CallStatus
from backend.app.models.telephony import CallAttempt
from backend.app.services.telephony_service import TelephonyService
from backend.app.worker.scheduler import process_due_scheduled_calls

@pytest.mark.asyncio
async def test_call_scheduling_and_metrics(client: AsyncClient):
    # 1. Register User
    reg = await client.post("/api/v1/auth/register", json={
        "email": "caller.test@example.com",
        "password": "Password123!",
        "full_name": "Call Tester",
        "preferred_language": "en"
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Check metrics initially: MUST be zero (no fake data)
    metrics_initial = await client.get("/api/v1/calls/metrics", headers=headers)
    assert metrics_initial.status_code == 200
    m_data = metrics_initial.json()
    assert m_data["total_calls"] == 0
    assert m_data["scheduled_pending"] == 0
    assert m_data["success_rate_percent"] == 0.0

    # 3. Create a contact
    c_res = await client.post("/api/v1/contacts", headers=headers, json={
        "name": "Dr. Ananya",
        "phone": "+919123456789"
    })
    contact_id = c_res.json()["id"]

    # 4. Schedule a call for tomorrow
    future_time = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
    sched_res = await client.post("/api/v1/calls/schedule", headers=headers, json={
        "contact_id": contact_id,
        "scheduled_time": future_time,
        "language": "en",
        "voice_identifier": "alloy"
    })
    assert sched_res.status_code == 201
    schedule_id = sched_res.json()["id"]
    assert sched_res.json()["status"] == "SCHEDULED"

    # 5. Prevent duplicate scheduling at exact same time
    dup_sched = await client.post("/api/v1/calls/schedule", headers=headers, json={
        "contact_id": contact_id,
        "scheduled_time": future_time,
        "language": "en",
        "voice_identifier": "alloy"
    })
    assert dup_sched.status_code == 400
    assert "already scheduled" in dup_sched.json()["detail"]

    # 6. Verify metrics now reflect 1 pending scheduled call
    metrics_updated = await client.get("/api/v1/calls/metrics", headers=headers)
    assert metrics_updated.json()["scheduled_pending"] == 1

    # 7. Cancel schedule
    cancel_res = await client.delete(f"/api/v1/calls/schedules/{schedule_id}", headers=headers)
    assert cancel_res.status_code == 200
    
    # 8. Verify status is CANCELLED
    sched_list = await client.get("/api/v1/calls/schedules", headers=headers)
    assert sched_list.json()[0]["status"] == "CANCELLED"

    # 9. Test Live Call Completion and Automatic Transcript Logging
    live_res = await client.post("/api/v1/calls/live-complete", headers=headers, json={
        "contact_id": contact_id,
        "recipient_phone": "+919123456789",
        "duration_seconds": 32.5,
        "transcript": "Caller: I would like to book a consultation for tomorrow. Assistant: Confirmed.",
        "status": "COMPLETED"
    })
    assert live_res.status_code == 201
    live_data = live_res.json()
    assert live_data["recipient_phone"] == "+919123456789"
    assert live_data["duration_seconds"] == 32.5
    assert live_data["status"] == "COMPLETED"
    assert "Caller" in live_data["transcript"]
    assert live_data["summary"] is not None

    # 10. Check call history contains this live completed call
    history_res = await client.get("/api/v1/calls/history", headers=headers)
    assert history_res.status_code == 200
    assert len(history_res.json()) >= 1
    assert history_res.json()[0]["id"] == live_data["id"]

    # 11. Check updated metrics reflect 1 completed call with duration
    metrics_final = await client.get("/api/v1/calls/metrics", headers=headers)
    m_final = metrics_final.json()
    assert m_final["completed_calls"] == 1
    assert m_final["total_calls"] == 1
    assert m_final["success_rate_percent"] == 100.0
    assert m_final["total_duration_minutes"] > 0

    # 12. Test Comprehensive Call Detail Endpoint
    detail_res = await client.get(f"/api/v1/calls/history/{live_data['id']}", headers=headers)
    assert detail_res.status_code == 200
    detail_data = detail_res.json()
    assert detail_data["id"] == live_data["id"]
    assert detail_data["duration_seconds"] == 32.5
    assert detail_data["status"] == "COMPLETED"

    # 13. Test Call History CSV Export
    export_res = await client.get("/api/v1/calls/export-history", headers=headers)
    assert export_res.status_code == 200
    assert export_res.headers["content-type"].startswith("text/csv")
    assert "Call ID" in export_res.text
    assert "+919123456789" in export_res.text

    # 14. Test Reschedule Scheduled Call
    new_future_time = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    resched_res = await client.post(
        f"/api/v1/calls/schedules/{schedule_id}/reschedule",
        headers=headers,
        json={
            "scheduled_time": new_future_time,
            "timezone": "Asia/Kolkata",
            "reason": "Client requested postponement"
        }
    )
    assert resched_res.status_code == 200
    resched_data = resched_res.json()
    assert resched_data["status"] == "SCHEDULED"
    assert resched_data["timezone"] == "Asia/Kolkata"

    # 15. Test Telephony Webhook Callback
    webhook_res = await client.post(
        "/api/v1/webhooks/telephony/callback",
        json={
            "schedule_id": schedule_id,
            "CallSid": "CA_test_telephony_sid_9988",
            "CallStatus": "completed",
            "CallDuration": "45"
        }
    )
    assert webhook_res.status_code == 200
    wh_data = webhook_res.json()
    assert wh_data["status"] == "processed"
    assert wh_data["raw_status"] == "COMPLETED"


@pytest.mark.asyncio
async def test_consent_enforcement_and_user_isolation(client: AsyncClient):
    # Register User A and User B
    reg_a = await client.post("/api/v1/auth/register", json={
        "email": "consent.a@example.com",
        "password": "Password123!",
        "full_name": "Consent User A",
        "preferred_language": "en",
    })
    headers_a = {"Authorization": f"Bearer {reg_a.json()['access_token']}"}

    reg_b = await client.post("/api/v1/auth/register", json={
        "email": "consent.b@example.com",
        "password": "Password123!",
        "full_name": "Consent User B",
        "preferred_language": "hi",
    })
    headers_b = {"Authorization": f"Bearer {reg_b.json()['access_token']}"}

    # Both create a contact with the same phone number
    c_a = await client.post("/api/v1/contacts", headers=headers_a, json={
        "name": "Shared Number A",
        "phone": "+919900112233",
    })
    contact_a_id = c_a.json()["id"]

    c_b = await client.post("/api/v1/contacts", headers=headers_b, json={
        "name": "Shared Number B",
        "phone": "+919900112233",
    })
    contact_b_id = c_b.json()["id"]

    # User A revokes outbound call consent
    revoke_res = await client.post("/api/v1/calls/consent", headers=headers_a, json={
        "contact_id": contact_a_id,
        "status": "REVOKED",
        "proof_notes": "Recipient opted out",
    })
    assert revoke_res.status_code == 201
    assert revoke_res.json()["status"] == "REVOKED"

    # User A cannot schedule or dial-now for revoked contact
    future_iso = (datetime.now(timezone.utc) + timedelta(hours=4)).isoformat()
    blocked_sched = await client.post("/api/v1/calls/schedule", headers=headers_a, json={
        "contact_id": contact_a_id,
        "scheduled_time": future_iso,
        "language": "en",
        "voice_identifier": "alloy",
    })
    assert blocked_sched.status_code == 403

    blocked_dial = await client.post("/api/v1/calls/dial-now", headers=headers_a, json={
        "contact_id": contact_a_id,
        "language": "en",
        "voice_identifier": "alloy",
    })
    assert blocked_dial.status_code == 403

    # User B remains completely isolated and CAN still schedule the same phone number
    ok_b = await client.post("/api/v1/calls/schedule", headers=headers_b, json={
        "contact_id": contact_b_id,
        "scheduled_time": future_iso,
        "language": "hi",
        "voice_identifier": "hindi_male",
    })
    assert ok_b.status_code == 201
    b_sched_id = ok_b.json()["id"]

    # User A cannot update/reschedule/cancel User B's schedule or log live call against User B's contact
    assert (await client.patch(f"/api/v1/calls/schedules/{b_sched_id}", headers=headers_a, json={"language": "kn"})).status_code == 404
    assert (await client.delete(f"/api/v1/calls/schedules/{b_sched_id}", headers=headers_a)).status_code == 404
    assert (await client.post("/api/v1/calls/live-complete", headers=headers_a, json={
        "contact_id": contact_b_id,
        "recipient_phone": "+919900112233",
        "duration_seconds": 10,
        "transcript": "Test isolation",
    })).status_code == 404


@pytest.mark.asyncio
async def test_scheduler_mock_completion_twiml_retry_and_webhooks(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    original_provider = settings.TELEPHONY_PROVIDER
    original_env = settings.APP_ENV
    settings.TELEPHONY_PROVIDER = "mock"
    try:
        reg = await client.post("/api/v1/auth/register", json={
            "email": "sched.worker@example.com",
            "password": "Password123!",
            "full_name": "Worker Tester",
            "preferred_language": "kn",
        })
        headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

        c_res = await client.post("/api/v1/contacts", headers=headers, json={
            "name": "Raghavendra Rao",
            "phone": "+919845012345",
            "preferred_language": "kn",
        })
        contact_id = c_res.json()["id"]

        msg_res = await client.post("/api/v1/messages", headers=headers, json={
            "title": "Kannada Reminder",
            "content": "ನಮಸ್ಕಾರ ರಾಘವೇಂದ್ರ, ನಾಳೆ ಬೆಳಿಗ್ಗೆ ಮೀಟಿಂಗ್ ಇದೆ.",
            "language": "kn",
            "tone": "polite",
        })
        message_id = msg_res.json()["id"]

        # Schedule a call due now (within the allowed -2 min window)
        due_time = (datetime.now(timezone.utc) - timedelta(seconds=10)).isoformat()
        sched_res = await client.post("/api/v1/calls/schedule", headers=headers, json={
            "contact_id": contact_id,
            "message_id": message_id,
            "scheduled_time": due_time,
            "language": "kn",
            "voice_identifier": "kannada_female",
        })
        assert sched_res.status_code == 201
        sched_id = sched_res.json()["id"]

        # Verify TwiML endpoint renders valid XML for kn-IN
        twiml_res = await client.get(f"/api/v1/webhooks/telephony/twiml/{sched_id}")
        assert twiml_res.status_code == 200
        assert "application/xml" in twiml_res.headers["content-type"]
        assert 'language="kn-IN"' in twiml_res.text

        # Execute scheduler pass with injected test DB session -> completes mock call cleanly
        processed = await process_due_scheduled_calls(db_session)
        assert processed >= 1

        sched_row = (await db_session.execute(select(CallSchedule).where(CallSchedule.id == sched_id))).scalars().first()
        assert sched_row.status == CallStatus.COMPLETED
        assert sched_row.attempts_count == 1

        log_row = (await db_session.execute(select(CallLog).where(CallLog.schedule_id == sched_id))).scalars().first()
        assert log_row is not None
        assert log_row.telephony_provider == "mock"
        assert log_row.language == "kn"

        attempt_row = (await db_session.execute(select(CallAttempt).where(CallAttempt.schedule_id == sched_id))).scalars().first()
        assert attempt_row is not None
        assert attempt_row.status == "COMPLETED"
        assert attempt_row.ended_at is not None

        # Completed schedules with a CallLog must NOT be rescheduled in place
        bad_resched = await client.post(
            f"/api/v1/calls/schedules/{sched_id}/reschedule",
            headers=headers,
            json={"scheduled_time": (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()},
        )
        assert bad_resched.status_code == 400

        # Retrying from history creates a new schedule preserving language & voice_identifier
        retry_res = await client.post(f"/api/v1/calls/history/{log_row.id}/retry", headers=headers)
        assert retry_res.status_code == 200
        retry_data = retry_res.json()
        assert retry_data["language"] == "kn"
        assert retry_data["voice_identifier"] == "kannada_female"
        assert retry_data["rescheduled_from_id"] == sched_id

        # Verify retryable failure triggers QUEUED backoff instead of immediate terminal FAILED
        async def _fake_fail(*args, **kwargs):
            return {"success": False, "error": "Temporary carrier 503", "provider": "twilio", "retryable": True}

        monkeypatch.setattr(TelephonyService, "initiate_call", _fake_fail)
        await process_due_scheduled_calls(db_session)

        retry_sched = (
            await db_session.execute(select(CallSchedule).where(CallSchedule.id == retry_data["id"]))
        ).scalars().first()
        assert retry_sched.status == CallStatus.QUEUED
        assert retry_sched.attempts_count == 1
        assert retry_sched.next_retry_at is not None

        # Verify immediate dial-now & production webhook signature enforcement
        monkeypatch.undo()
        dial_res = await client.post("/api/v1/calls/dial-now", headers=headers, json={
            "contact_id": contact_id,
            "message_id": message_id,
            "language": "kn",
            "voice_identifier": "kannada_female",
        })
        assert dial_res.status_code == 201
        dial_data = dial_res.json()
        assert dial_data["status"] == "COMPLETED"

        settings.APP_ENV = "production"
        wh_payload = json.dumps({
            "CallSid": dial_data["telephony_session_id"],
            "CallStatus": "completed",
            "CallDuration": "19",
        }).encode("utf-8")
        missing_sig_res = await client.post(
            "/api/v1/webhooks/telephony/callback",
            content=wh_payload,
            headers={"Content-Type": "application/json"},
        )
        assert missing_sig_res.status_code == 401

        valid_sig = hmac.new(
            settings.TELEPHONY_WEBHOOK_SECRET.encode("utf-8"),
            wh_payload,
            hashlib.sha256,
        ).hexdigest()
        signed_wh_res = await client.post(
            "/api/v1/webhooks/telephony/callback",
            content=wh_payload,
            headers={"Content-Type": "application/json", "X-CallMate-Signature": valid_sig},
        )
        assert signed_wh_res.status_code == 200
    finally:
        settings.TELEPHONY_PROVIDER = original_provider
        settings.APP_ENV = original_env
