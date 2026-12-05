import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models import AuditLog, CallLog, CallSchedule, CallStatus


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
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_assistant_requires_authentication(client: AsyncClient):
    random_uuid = str(uuid.uuid4())
    assert (await client.get("/api/v1/assistant/preferences")).status_code == 401
    assert (await client.put("/api/v1/assistant/preferences", json={"preferred_language": "hi"})).status_code == 401
    assert (await client.post("/api/v1/assistant/command", json={"message": "Show my upcoming calls"})).status_code == 401
    assert (
        await client.post("/api/v1/assistant/confirm", json={"message_id": random_uuid, "confirmed": True})
    ).status_code == 401
    assert (await client.get("/api/v1/assistant/conversations")).status_code == 401
    assert (await client.get(f"/api/v1/assistant/conversations/{random_uuid}")).status_code == 401
    assert (await client.delete(f"/api/v1/assistant/conversations/{random_uuid}")).status_code == 401


@pytest.mark.asyncio
async def test_assistant_preferences_command_confirmation_tools_and_isolation(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"asst.a.{uuid.uuid4().hex[:6]}@example.com", "Assistant A")
    headers_b, _ = await _register_user(client, f"asst.b.{uuid.uuid4().hex[:6]}@example.com", "Assistant B")

    # 1. User preferences GET/PUT syncs UserPreference + User profile settings
    pref_get = await client.get("/api/v1/assistant/preferences", headers=headers_a)
    assert pref_get.status_code == 200
    assert pref_get.json()["assistant_name"] == "CallMate"

    pref_put = await client.put(
        "/api/v1/assistant/preferences",
        headers=headers_a,
        json={
            "assistant_name": "Kavya AI",
            "preferred_language": "kn",
            "preferred_voice": "kannada_female",
            "communication_style": "formal",
            "timezone": "Asia/Kolkata",
        },
    )
    assert pref_put.status_code == 200
    assert pref_put.json()["assistant_name"] == "Kavya AI"
    assert pref_put.json()["preferred_language"] == "kn"

    # Create contact Rahul for User A
    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "Rahul Sharma", "phone": "+919845098450", "preferred_language": "kn"},
    )
    assert c_res.status_code == 201
    contact_id = c_res.json()["id"]

    # 2. Command: "Call Rahul tomorrow at 10 AM in Kannada" -> requires confirmation (no CallSchedule created yet)
    cmd_call = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Call Rahul tomorrow at 10 AM in Kannada"},
    )
    assert cmd_call.status_code == 200
    cmd_data = cmd_call.json()
    conv_id = cmd_data["conversation_id"]
    preview = cmd_data["action_preview"]
    assert preview["action_type"] == "SCHEDULE_CALL"
    assert preview["requires_confirmation"] is True
    assert preview["can_execute"] is True
    assert preview["contact_id"] == contact_id
    assert preview["language"] == "kn"

    # Confirm no CallSchedule exists prior to explicit confirmation
    scheds_before = (
        await db_session.execute(select(CallSchedule).where(CallSchedule.user_id == user_a["id"]))
    ).scalars().all()
    assert len(scheds_before) == 0

    # Cross-user tenant isolation: User B cannot confirm User A's message or view User A's conversation or find Rahul
    msg_id = cmd_data["assistant_message"]["id"]
    assert (
        await client.post(
            "/api/v1/assistant/confirm",
            headers=headers_b,
            json={"message_id": msg_id, "confirmed": True},
        )
    ).status_code == 404
    assert (await client.get(f"/api/v1/assistant/conversations/{conv_id}", headers=headers_b)).status_code == 404
    b_find = await client.post(
        "/api/v1/assistant/command",
        headers=headers_b,
        json={"message": "Call Rahul tomorrow at 10 AM in Kannada"},
    )
    assert b_find.status_code == 200
    assert b_find.json()["action_preview"]["can_execute"] is False

    # 3. User A explicitly confirms -> creates CallSchedule + AuditLog
    confirm_res = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": msg_id, "confirmed": True},
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()["action_status"] == "EXECUTED"
    assert confirm_res.json()["created_schedule_id"] is not None

    # Double-confirming must fail (400)
    assert (
        await client.post(
            "/api/v1/assistant/confirm",
            headers=headers_a,
            json={"message_id": msg_id, "confirmed": True},
        )
    ).status_code == 400

    # 4. Upcoming calls command sees the newly confirmed schedule
    upcoming_res = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Show my upcoming calls", "conversation_id": conv_id},
    )
    assert upcoming_res.status_code == 200
    assert len(upcoming_res.json()["action_preview"]["data"]["upcoming_calls"]) == 1

    # 5. Weekly reminder automation command + confirmation
    weekly_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Create a weekly reminder for Rahul", "conversation_id": conv_id},
    )
    assert weekly_cmd.status_code == 200
    w_preview = weekly_cmd.json()["action_preview"]
    assert w_preview["action_type"] == "CREATE_AUTOMATION"
    assert w_preview["frequency"] == "WEEKLY"
    assert w_preview["requires_confirmation"] is True

    w_confirm = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": weekly_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert w_confirm.status_code == 200
    auto_id = w_confirm.json()["created_automation_id"]
    assert auto_id is not None

    # Cancel created automation so it doesn't leak pending jobs into other tests
    await client.delete(f"/api/v1/automations/{auto_id}", headers=headers_a)

    # 6. Explain failed call command reads real failed CallLog
    db_session.add(
        CallLog(
            user_id=user_a["id"],
            contact_id=contact_id,
            recipient_phone="+919845098450",
            telephony_provider="twilio",
            status=CallStatus.FAILED,
            failure_reason="Recipient line busy",
        )
    )
    await db_session.commit()

    fail_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Why did my last call fail?", "conversation_id": conv_id},
    )
    assert fail_cmd.status_code == 200
    assert "Recipient line busy" in fail_cmd.json()["assistant_message"]["content"]

    # 7. Consent revocation blocks assistant scheduling preview and execution
    await client.post("/api/v1/calls/consent", headers=headers_a, json={"contact_id": contact_id, "status": "REVOKED"})
    blocked_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Call Rahul tomorrow at 11 AM in Hindi"},
    )
    assert blocked_cmd.status_code == 200
    assert blocked_cmd.json()["action_preview"]["can_execute"] is False
    assert blocked_cmd.json()["action_preview"]["consent_status"] == "REVOKED"

    # 8. Verify Hindi draft message generation
    draft_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Prepare a follow-up message in Hindi"},
    )
    assert draft_cmd.status_code == 200
    assert draft_cmd.json()["action_preview"]["language"] == "hi"
    assert draft_cmd.json()["action_preview"]["suggested_message_content"]

    # Verify AuditLog entries recorded
    audits = (
        await db_session.execute(select(AuditLog).where(AuditLog.actor_id == user_a["id"]))
    ).scalars().all()
    actions = {a.action for a in audits}
    assert "ASSISTANT_SCHEDULED_CALL" in actions
    assert "ASSISTANT_CREATED_AUTOMATION" in actions
