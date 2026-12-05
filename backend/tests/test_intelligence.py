import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models import CallLog, CallStatus, Notification
from backend.app.services.notification_service import create_notification


async def _register_user(client: AsyncClient, email: str, full_name: str):
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": full_name, "preferred_language": "en"},
    )
    assert res.status_code == 201
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_memory_crud_isolation_and_no_auto_transcript_leak(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"mem.a.{uuid.uuid4().hex[:6]}@example.com", "Memory A")
    headers_b, _ = await _register_user(client, f"mem.b.{uuid.uuid4().hex[:6]}@example.com", "Memory B")

    assert (await client.get("/api/v1/assistant/memory")).status_code == 401

    # Reject unapproved memory
    bad_mem = await client.post(
        "/api/v1/assistant/memory",
        headers=headers_a,
        json={"category": "instruction", "memory_key": "unapproved", "content": "Secret note", "approved_by_user": False},
    )
    assert bad_mem.status_code == 400

    # Create, list, edit, and delete user-approved memory
    m_res = await client.post(
        "/api/v1/assistant/memory",
        headers=headers_a,
        json={"category": "instruction", "memory_key": "greeting_style", "content": "Always greet elders respectfully", "approved_by_user": True},
    )
    assert m_res.status_code == 201
    mem_id = m_res.json()["id"]

    # Cross-user isolation -> 404
    assert (await client.put(f"/api/v1/assistant/memory/{mem_id}", headers=headers_b, json={"content": "Tamper"})).status_code == 404
    assert (await client.delete(f"/api/v1/assistant/memory/{mem_id}", headers=headers_b)).status_code == 404
    assert (await client.get("/api/v1/assistant/memory", headers=headers_b)).json() == []

    upd = await client.put(f"/api/v1/assistant/memory/{mem_id}", headers=headers_a, json={"is_active": False})
    assert upd.status_code == 200
    assert upd.json()["is_active"] is False

    # Private call transcript must NEVER automatically create permanent AssistantMemory rows
    c_res = await client.post("/api/v1/contacts", headers=headers_a, json={"name": "Private Contact", "phone": "+919800112233"})
    contact_id = c_res.json()["id"]
    call_log = CallLog(
        user_id=user_a["id"],
        contact_id=contact_id,
        recipient_phone="+919800112233",
        telephony_provider="mock",
        status=CallStatus.COMPLETED,
        duration_seconds=35.0,
        transcript="Please call back tomorrow after 4 PM to confirm medical lab report.",
    )
    db_session.add(call_log)
    await db_session.commit()
    await db_session.refresh(call_log)

    sum_res = await client.post(f"/api/v1/calls/history/{call_log.id}/summarize", headers=headers_a)
    assert sum_res.status_code == 200
    s_data = sum_res.json()
    assert s_data["follow_up_suggested"] is True
    assert len(s_data["action_items"]) >= 1

    # Search finds the summarized call; User B sees zero matches
    assert len((await client.get("/api/v1/calls/history/search?q=medical", headers=headers_a)).json()) == 1
    assert len((await client.get("/api/v1/calls/history/search?q=medical", headers=headers_b)).json()) == 0

    # Approved memories list still contains only the explicitly added item
    all_mem = (await client.get("/api/v1/assistant/memory", headers=headers_a)).json()
    assert len(all_mem) == 1

    # Revoking consent blocks summarize endpoint (403)
    await client.post("/api/v1/calls/consent", headers=headers_a, json={"contact_id": contact_id, "status": "REVOKED"})
    assert (await client.post(f"/api/v1/calls/history/{call_log.id}/summarize", headers=headers_a)).status_code == 403

    assert (await client.delete(f"/api/v1/assistant/memory/{mem_id}", headers=headers_a)).status_code == 200


@pytest.mark.asyncio
async def test_notifications_and_isolation(client: AsyncClient, db_session: AsyncSession):
    headers_a, user_a = await _register_user(client, f"notif.a.{uuid.uuid4().hex[:6]}@example.com", "Notif A")
    headers_b, _ = await _register_user(client, f"notif.b.{uuid.uuid4().hex[:6]}@example.com", "Notif B")

    assert (await client.get("/api/v1/notifications")).status_code == 401

    n1 = await create_notification(
        db_session,
        user_id=user_a["id"],
        notif_type="AUTOMATION_COMPLETED",
        title="Call Completed",
        message="Follow-up call finished.",
    )
    await create_notification(
        db_session,
        user_id=user_a["id"],
        notif_type="CALL_FAILED",
        title="Retry Needed",
        message="Recipient line busy.",
    )

    list_a = await client.get("/api/v1/notifications", headers=headers_a)
    assert list_a.status_code == 200
    assert list_a.json()["total"] == 2
    assert list_a.json()["unread_count"] == 2

    # User B isolated
    assert (await client.get("/api/v1/notifications", headers=headers_b)).json()["total"] == 0
    assert (await client.post(f"/api/v1/notifications/{n1.id}/read", headers=headers_b)).status_code == 404

    read_one = await client.post(f"/api/v1/notifications/{n1.id}/read", headers=headers_a)
    assert read_one.status_code == 200
    assert read_one.json()["is_read"] is True

    read_all = await client.post("/api/v1/notifications/read-all", headers=headers_a)
    assert read_all.status_code == 200
    assert read_all.json()["marked_read"] == 1
