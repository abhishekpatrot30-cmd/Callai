import uuid
from datetime import datetime, timedelta, timezone
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models import AuditLog, Contact
from backend.app.services.telephony_service import TelephonyService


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
async def test_automation_endpoints_require_authentication(client: AsyncClient):
    random_id = str(uuid.uuid4())
    assert (await client.get("/api/v1/automations")).status_code == 401
    assert (await client.get("/api/v1/automations/metrics")).status_code == 401
    assert (await client.get("/api/v1/automations/worker-metrics")).status_code == 401
    assert (await client.get(f"/api/v1/automations/{random_id}")).status_code == 401
    assert (await client.post("/api/v1/automations", json={})).status_code == 401
    assert (await client.post(f"/api/v1/automations/{random_id}/approve", json={"confirmed": True})).status_code == 401
    assert (await client.post(f"/api/v1/automations/{random_id}/pause")).status_code == 401
    assert (await client.post(f"/api/v1/automations/{random_id}/resume")).status_code == 401
    assert (await client.delete(f"/api/v1/automations/{random_id}")).status_code == 401
    assert (await client.get(f"/api/v1/automations/{random_id}/jobs")).status_code == 401
    assert (await client.post(f"/api/v1/automations/{random_id}/jobs/{random_id}/retry")).status_code == 401


@pytest.mark.asyncio
async def test_cross_user_tenant_isolation_and_audit_trail(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"sec.a.{uuid.uuid4().hex[:6]}@example.com", "Security A")
    headers_b, _ = await _register_user(client, f"sec.b.{uuid.uuid4().hex[:6]}@example.com", "Security B")

    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "Owner A Contact", "phone": "+919822334455"},
    )
    assert c_res.status_code == 201
    contact_id = c_res.json()["id"]

    future_iso = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    create_res = await client.post(
        "/api/v1/automations",
        headers=headers_a,
        json={
            "name": "Tenant Protected Rule",
            "contact_id": contact_id,
            "frequency": "ONCE",
            "timezone": "Asia/Kolkata",
            "start_at": future_iso,
            "confirm_execution": False,
        },
    )
    assert create_res.status_code == 201
    auto_id = create_res.json()["id"]

    # User B cannot view, approve, pause, resume, delete, inspect jobs, retry, or bind User A's contact
    assert (await client.get(f"/api/v1/automations/{auto_id}", headers=headers_b)).status_code == 404
    assert (await client.post(f"/api/v1/automations/{auto_id}/approve", headers=headers_b, json={"confirmed": True})).status_code == 404
    assert (await client.post(f"/api/v1/automations/{auto_id}/pause", headers=headers_b)).status_code == 404
    assert (await client.post(f"/api/v1/automations/{auto_id}/resume", headers=headers_b)).status_code == 404
    assert (await client.delete(f"/api/v1/automations/{auto_id}", headers=headers_b)).status_code == 404
    assert (await client.get(f"/api/v1/automations/{auto_id}/jobs", headers=headers_b)).status_code == 404
    assert (await client.post(f"/api/v1/automations/{auto_id}/jobs/{uuid.uuid4()}/retry", headers=headers_b)).status_code == 404
    assert (
        await client.post(
            "/api/v1/automations",
            headers=headers_b,
            json={
                "name": "Cross Tenant Theft",
                "contact_id": contact_id,
                "frequency": "ONCE",
                "timezone": "Asia/Kolkata",
                "start_at": future_iso,
            },
        )
    ).status_code == 404

    assert (await client.get("/api/v1/automations/metrics", headers=headers_b)).json()["total_automations"] == 0

    # User A approves, pauses, resumes, and cancels -> verifies all audit events recorded
    assert (await client.post(f"/api/v1/automations/{auto_id}/approve", headers=headers_a, json={"confirmed": True})).status_code == 200
    assert (await client.post(f"/api/v1/automations/{auto_id}/pause", headers=headers_a)).status_code == 200
    assert (await client.post(f"/api/v1/automations/{auto_id}/resume", headers=headers_a)).status_code == 200
    assert (await client.delete(f"/api/v1/automations/{auto_id}", headers=headers_a)).status_code == 200

    audit_res = await db_session.execute(
        select(AuditLog).where(AuditLog.actor_id == user_a["id"], AuditLog.target_type == "AUTOMATION")
    )
    audit_actions = {row.action for row in audit_res.scalars().all()}
    assert "AUTOMATION_CREATED" in audit_actions
    assert "AUTOMATION_APPROVED" in audit_actions
    assert "AUTOMATION_PAUSED" in audit_actions
    assert "AUTOMATION_RESUMED" in audit_actions
    assert "AUTOMATION_CANCELLED" in audit_actions


@pytest.mark.asyncio
async def test_consent_revocation_phone_validation_and_commercial_test_guard(
    client: AsyncClient,
    db_session: AsyncSession,
):
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_sid = settings.TELEPHONY_ACCOUNT_SID
    orig_token = settings.TELEPHONY_AUTH_TOKEN

    try:
        # Even with twilio configured, test mode NEVER places commercial outbound calls
        settings.TELEPHONY_PROVIDER = "twilio"
        settings.TELEPHONY_ACCOUNT_SID = "AC_test_should_not_dial_live"
        settings.TELEPHONY_AUTH_TOKEN = "test_auth_token_123"
        result = await TelephonyService.initiate_call(
            to_phone="+919876543210",
            message_text="Test safety",
            idempotency_key="safe-test-key",
        )
        assert result["success"] is True
        assert result["provider"] == "mock"
        assert result["call_sid"].startswith("CA_")

        headers, _ = await _register_user(client, f"sec.consent.{uuid.uuid4().hex[:6]}@example.com", "Consent Owner")
        c_res = await client.post(
            "/api/v1/contacts",
            headers=headers,
            json={"name": "Opt Out Contact", "phone": "+919700112233"},
        )
        contact_id = c_res.json()["id"]

        revoke_res = await client.post(
            "/api/v1/calls/consent",
            headers=headers,
            json={"contact_id": contact_id, "status": "REVOKED", "proof_notes": "Do not call"},
        )
        assert revoke_res.status_code == 201

        future_iso = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
        blocked_create = await client.post(
            "/api/v1/automations",
            headers=headers,
            json={
                "name": "Blocked By Consent",
                "contact_id": contact_id,
                "frequency": "ONCE",
                "timezone": "Asia/Kolkata",
                "start_at": future_iso,
            },
        )
        assert blocked_create.status_code == 403

        # Re-grant consent and validate invalid phone check
        await client.post("/api/v1/calls/consent", headers=headers, json={"contact_id": contact_id, "status": "GRANTED"})
        c_row = (await db_session.execute(select(Contact).where(Contact.id == contact_id))).scalars().first()
        c_row.phone = "123"
        await db_session.commit()

        bad_phone_create = await client.post(
            "/api/v1/automations",
            headers=headers,
            json={
                "name": "Bad Phone",
                "contact_id": contact_id,
                "frequency": "DAILY",
                "timezone": "Asia/Kolkata",
                "start_at": future_iso,
            },
        )
        assert bad_phone_create.status_code == 400
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.TELEPHONY_ACCOUNT_SID = orig_sid
        settings.TELEPHONY_AUTH_TOKEN = orig_token
