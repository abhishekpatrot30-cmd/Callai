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

    # 8. Verify Hindi draft message generation + context-aware tool & Q&A intents
    draft_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Prepare a follow-up message in Hindi"},
    )
    assert draft_cmd.status_code == 200
    assert draft_cmd.json()["action_preview"]["language"] == "hi"
    assert draft_cmd.json()["action_preview"]["suggested_message_content"]

    contacts_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Show my contacts"},
    )
    assert contacts_cmd.status_code == 200
    assert contacts_cmd.json()["action_preview"]["action_type"] == "LIST_CONTACTS"
    assert len(contacts_cmd.json()["action_preview"]["data"]["contacts"]) == 1

    history_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Show my call history"},
    )
    assert history_cmd.status_code == 200
    assert history_cmd.json()["action_preview"]["action_type"] == "CALL_HISTORY"
    assert len(history_cmd.json()["action_preview"]["data"]["calls"]) == 1

    qa_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "What is my account status?"},
    )
    assert qa_cmd.status_code == 200
    assert qa_cmd.json()["action_preview"]["action_type"] == "HELP"
    assert "Kavya AI" in qa_cmd.json()["assistant_message"]["content"]
    assert "1 ಸಂಪರ್ಕ" in qa_cmd.json()["assistant_message"]["content"]

    qa_en_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "What is my account status?", "language": "en"},
    )
    assert qa_en_cmd.status_code == 200
    assert "Saved Contacts: 1" in qa_en_cmd.json()["assistant_message"]["content"]
    assert "ai_notice" not in (qa_en_cmd.json()["action_preview"]["data"] or {})

    greet_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Hello", "language": "en"},
    )
    assert greet_cmd.status_code == 200
    greet_reply = greet_cmd.json()["assistant_message"]["content"]
    assert "Kavya AI" in greet_reply
    assert "Rahul" not in greet_reply
    assert "Meera" not in greet_reply

    # 9. Prompt actions for Save Memory, Update Preference, and Add Contact (confirmation-gated)
    mem_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Remember that I prefer morning calls after 9 AM"},
    )
    assert mem_cmd.status_code == 200
    assert mem_cmd.json()["action_preview"]["action_type"] == "SAVE_MEMORY"
    assert mem_cmd.json()["action_preview"]["requires_confirmation"] is True
    mem_conf = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": mem_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert mem_conf.status_code == 200
    assert mem_conf.json()["action_status"] == "EXECUTED"

    pref_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Change my language to Hindi"},
    )
    assert pref_cmd.status_code == 200
    assert pref_cmd.json()["action_preview"]["action_type"] == "UPDATE_PREFERENCE"
    pref_conf = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": pref_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert pref_conf.status_code == 200
    assert (await client.get("/api/v1/assistant/preferences", headers=headers_a)).json()["preferred_language"] == "hi"

    addc_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Add contact Kiran +919811122233"},
    )
    assert addc_cmd.status_code == 200
    assert addc_cmd.json()["action_preview"]["action_type"] == "ADD_CONTACT"
    addc_conf = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": addc_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert addc_conf.status_code == 200
    assert addc_conf.json()["action_status"] == "EXECUTED"

    # 10. Usage/plan command & standalone /api/v1/conversations router
    usage_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Show my plan and usage"},
    )
    assert usage_cmd.status_code == 200
    assert usage_cmd.json()["action_preview"]["action_type"] == "GET_USAGE_AND_PLAN"
    assert "AI Tokens:" in usage_cmd.json()["assistant_message"]["content"]

    convs_std = await client.get("/api/v1/conversations", headers=headers_a)
    assert convs_std.status_code == 200
    assert any(c["id"] == conv_id for c in convs_std.json())
    assert (await client.get(f"/api/v1/conversations/{conv_id}", headers=headers_b)).status_code == 404

    # Verify AuditLog entries recorded
    audits = (
        await db_session.execute(select(AuditLog).where(AuditLog.actor_id == user_a["id"]))
    ).scalars().all()
    actions = {a.action for a in audits}
    assert "ASSISTANT_SCHEDULED_CALL" in actions
    assert "ASSISTANT_CREATED_AUTOMATION" in actions


@pytest.mark.asyncio
async def test_ai_service_gemini_provider_and_fallback(monkeypatch):
    from backend.app.core.config import settings
    from backend.app.services import ai_service as ai_mod
    from backend.app.services.ai_service import AIService

    captured_requests = []

    class _FakeResponse:
        def __init__(self, status_code: int, payload: dict, text: str = ""):
            self.status_code = status_code
            self._payload = payload
            self.text = text

        def json(self):
            return self._payload

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, exc_type, exc, tb):
            return False

        async def post(self, url, headers=None, json=None):
            captured_requests.append({"url": url, "headers": headers or {}, "json": json or {}})
            if len(captured_requests) == 1:
                return _FakeResponse(
                    200,
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [
                                        {
                                            "text": '{"title": "Clinic Reminder", "content": "Hello Rahul, reminder for 10 AM."}'
                                        }
                                    ]
                                }
                            }
                        ]
                    },
                )
            if len(captured_requests) == 2:
                return _FakeResponse(
                    200,
                    {
                        "candidates": [
                            {
                                "content": {
                                    "parts": [{"text": "You have 1 saved contact and 0 upcoming calls."}]
                                }
                            }
                        ]
                    },
                )
            return _FakeResponse(429, {}, text='{"error": {"status": "RESOURCE_EXHAUSTED"}}')

    monkeypatch.setattr(ai_mod, "_llm_external_calls_allowed", lambda allow_in_test=False: True)
    monkeypatch.setattr(ai_mod.httpx, "AsyncClient", _FakeAsyncClient)
    ai_mod.ai_provider_manager.reset_state()
    monkeypatch.setattr(settings, "AI_PROVIDER", "auto")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "AQ.test_gemini_key_value")
    monkeypatch.setattr(settings, "GEMINI_MODEL", "gemini-3.5-flash-lite")
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "")

    suggestion = await AIService.generate_message_suggestion(
        intent="Appointment reminder at 10 AM",
        language="en",
        tone="polite",
        recipient_name="Rahul",
    )
    assert suggestion["ai_provider"] == "gemini"
    assert suggestion["suggested_title"] == "Clinic Reminder"
    assert "Hello Rahul" in suggestion["suggested_content"]

    qa = await AIService.answer_general_question(
        "How many contacts do I have?",
        user_context={"contacts_count": 1, "upcoming_calls_count": 0},
    )
    assert qa["ai_provider"] == "gemini"
    assert "1 saved contact" in qa["answer"]

    assert len(captured_requests) == 2
    assert "models/gemini-3.5-flash-lite:generateContent" in captured_requests[0]["url"]
    assert captured_requests[0]["headers"]["x-goog-api-key"] == "AQ.test_gemini_key_value"
    assert captured_requests[1]["json"]["systemInstruction"]["parts"][0]["text"]

    # When Gemini returns 429 and no OpenAI key is configured, falls back cleanly to builtin
    voice_fallback = await AIService.generate_voice_conversation_reply(
        "Please schedule an appointment tomorrow at 10 AM",
        language="en",
        caller_name="Rahul",
    )
    assert voice_fallback["ai_provider"] == "builtin"
    assert "Google Gemini API quota/credits exhausted (HTTP 429)" in (voice_fallback["provider_note"] or "")
    assert "AQ.test_gemini_key_value" not in (voice_fallback["provider_note"] or "")


@pytest.mark.asyncio
async def test_conversational_inquiry_and_run_all_ai_providers(client: AsyncClient):
    # Unauthenticated access to /assistant/ai/run-all must fail
    unauth = await client.post("/api/v1/assistant/ai/run-all", json={"prompt": "Hello"})
    assert unauth.status_code == 401

    headers, _ = await _register_user(client, f"conv.ai.{uuid.uuid4().hex[:6]}@example.com", "Asha Rao")

    # Conversational questions with 'call' should not hijack as missing-contact SCHEDULE_CALL errors
    for question in ("Hi, how are you?", "How can I make a call?"):
        res = await client.post(
            "/api/v1/assistant/command",
            headers=headers,
            json={"message": question, "language": "en"},
        )
        assert res.status_code == 200
        data = res.json()
        assert data["action_preview"]["action_type"] == "HELP"
        assert data["assistant_message"]["action_status"] == "COMPLETED"
        assert "No contact matching" not in data["assistant_message"]["content"]

    run_res = await client.post(
        "/api/v1/assistant/ai/run-all",
        headers=headers,
        json={"prompt": "Say hello", "language": "en"},
    )
    assert run_res.status_code == 200
    body = run_res.json()
    assert "preferred_order" in body
    assert "providers" in body
    assert "results" in body
    assert body["test_reply"]
    assert body["test_provider"]
