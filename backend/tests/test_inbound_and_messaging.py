import base64
import hashlib
import hmac
import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models import CallLog, CallStatus
from backend.app.services.telephony_service import TelephonyService


async def _register_user(client: AsyncClient, email: str, full_name: str):
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": full_name, "preferred_language": "en"},
    )
    assert res.status_code == 201
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_inbound_calling_webhook_security_routing_and_gather(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"inb.a.{uuid.uuid4().hex[:6]}@example.com", "Inbound Owner A")
    headers_b, _ = await _register_user(client, f"inb.b.{uuid.uuid4().hex[:6]}@example.com", "Inbound Owner B")

    await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "AnanyaCaller", "phone": "+919845778899", "preferred_language": "kn"},
    )

    did_number = f"+918040{str(uuid.uuid4().int)[:6]}"
    r_res = await client.post(
        "/api/v1/assistant/inbound-routes",
        headers=headers_a,
        json={
            "phone_number": did_number,
            "language": "kn",
            "greeting_kn": "ನಮಸ್ಕಾರ, ಇದು ಅನನ್ಯ ಸಹಾಯವಾಣಿ.",
        },
    )
    assert r_res.status_code == 201
    route_id = r_res.json()["id"]

    # Duplicate DID across accounts rejected with 409; cross-user delete -> 404
    dup = await client.post(
        "/api/v1/assistant/inbound-routes",
        headers=headers_b,
        json={"phone_number": did_number, "language": "en"},
    )
    assert dup.status_code == 409
    assert (await client.delete(f"/api/v1/assistant/inbound-routes/{route_id}", headers=headers_b)).status_code == 404

    # Production requires valid X-Twilio-Signature on /telephony/inbound
    orig_env = settings.APP_ENV
    orig_token = settings.TELEPHONY_AUTH_TOKEN
    try:
        settings.APP_ENV = "production"
        settings.TELEPHONY_AUTH_TOKEN = "inbound_test_secret_123"
        form_params = {
            "CallSid": f"CA_inb_{uuid.uuid4().hex[:10]}",
            "To": did_number,
            "From": "+919845778899",
        }
        unauth = await client.post("/api/v1/webhooks/telephony/inbound", data=form_params)
        assert unauth.status_code == 401

        public_url = "https://api.callmate.example/api/v1/webhooks/telephony/inbound"
        concatenated = public_url + "".join(f"{k}{form_params[k]}" for k in sorted(form_params.keys()))
        sig = base64.b64encode(
            hmac.new(b"inbound_test_secret_123", concatenated.encode("utf-8"), hashlib.sha1).digest()
        ).decode("utf-8")

        ok_in = await client.post(
            "/api/v1/webhooks/telephony/inbound",
            data=form_params,
            headers={
                "X-Forwarded-Proto": "https",
                "X-Forwarded-Host": "api.callmate.example",
                "X-Twilio-Signature": sig,
            },
        )
        assert ok_in.status_code == 200
        assert "<Gather" in ok_in.text
        assert "kn-IN" in ok_in.text

        # Find recorded inbound CallLog -> test /telephony/inbound/gather
        log_row = (
            await db_session.execute(
                select(CallLog).where(
                    CallLog.user_id == user_a["id"],
                    CallLog.telephony_call_sid == form_params["CallSid"],
                )
            )
        ).scalars().first()
        assert log_row is not None
        assert log_row.telephony_provider == "twilio_inbound"

        settings.APP_ENV = "development"
        assert "conversation_id=" in ok_in.text
        gather_url = ok_in.text.split('action="')[1].split('"')[0].replace("&amp;", "&")
        gather_path = gather_url.split("/api/v1/webhooks")[-1]
        gather_res = await client.post(
            f"/api/v1/webhooks{gather_path}",
            data={"SpeechResult": "Please confirm my appointment at 4 PM"},
        )
        assert gather_res.status_code == 200
        assert "<Say" in gather_res.text
        assert "<Gather" in gather_res.text

        # Second turn closing cleanly triggers Hangup
        gather_res_2 = await client.post(
            f"/api/v1/webhooks/telephony/inbound/gather?call_log_id={log_row.id}&turn=2",
            data={"SpeechResult": "Thank you, goodbye"},
        )
        assert gather_res_2.status_code == 200
        assert "<Hangup/>" in gather_res_2.text

        await db_session.refresh(log_row)
        assert log_row.status == CallStatus.COMPLETED
        assert "appointment at 4 PM" in (log_row.transcript or "")

        # Verify a voice Conversation was persisted for User A
        convs_a = await client.get("/api/v1/conversations", headers=headers_a)
        assert convs_a.status_code == 200
        assert any(c.get("channel") == "voice" for c in convs_a.json())

        # Verify outbound TwiML + interactive outbound gather capture
        dial_res = await client.post(
            "/api/v1/calls/schedule",
            headers=headers_a,
            json={
                "contact_id": (await client.get("/api/v1/contacts", headers=headers_a)).json()[0]["id"],
                "scheduled_time": "2030-01-01T10:00:00Z",
                "language": "en",
                "consent_confirmed": True,
            },
        )
        assert dial_res.status_code == 201
        sched_id = dial_res.json()["id"]
        twiml_out = await client.get(f"/api/v1/webhooks/telephony/twiml/{sched_id}")
        assert twiml_out.status_code == 200
        assert "outbound/gather" in twiml_out.text
        out_gather = await client.post(
            f"/api/v1/webhooks/telephony/outbound/gather?schedule_id={sched_id}&turn=1",
            data={"SpeechResult": "Yes, I confirm tomorrow morning"},
        )
        assert out_gather.status_code == 200
        assert "<Say" in out_gather.text

        # Owner received inbound + outbound notifications; User B did not
        notif_a = await client.get("/api/v1/notifications", headers=headers_a)
        assert notif_a.json()["total"] >= 3
        assert (await client.get("/api/v1/notifications", headers=headers_b)).json()["total"] == 0
    finally:
        settings.APP_ENV = orig_env
        settings.TELEPHONY_AUTH_TOKEN = orig_token


@pytest.mark.asyncio
async def test_assistant_email_and_sms_confirmation_dispatches_and_guards(client: AsyncClient):
    headers_a, _ = await _register_user(client, f"msg.a.{uuid.uuid4().hex[:6]}@example.com", "Msg A")
    headers_b, _ = await _register_user(client, f"msg.b.{uuid.uuid4().hex[:6]}@example.com", "Msg B")

    # Even with twilio provider configured, SMS test-mode guard never sends live carrier SMS
    orig_provider = settings.TELEPHONY_PROVIDER
    orig_sid = settings.TELEPHONY_ACCOUNT_SID
    orig_token = settings.TELEPHONY_AUTH_TOKEN
    try:
        settings.TELEPHONY_PROVIDER = "twilio"
        settings.TELEPHONY_ACCOUNT_SID = "AC_test"
        settings.TELEPHONY_AUTH_TOKEN = "token_test"
        sms_test = await TelephonyService.send_sms("+919845001122", "Hello test")
        assert sms_test["provider"] == "mock"
        assert sms_test["status"] == "MOCKED"
    finally:
        settings.TELEPHONY_PROVIDER = orig_provider
        settings.TELEPHONY_ACCOUNT_SID = orig_sid
        settings.TELEPHONY_AUTH_TOKEN = orig_token

    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "Meera Joshi", "phone": "+919845001122", "email": "meera@example.com"},
    )
    contact_id = c_res.json()["id"]

    # 1. Email command requires confirmation before sending
    email_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Send an email to Meera regarding invoice confirmation"},
    )
    assert email_cmd.status_code == 200
    assert email_cmd.json()["action_preview"]["action_type"] == "SEND_EMAIL"
    assert email_cmd.json()["action_preview"]["requires_confirmation"] is True
    assert (await client.get("/api/v1/assistant/dispatches", headers=headers_a)).json() == []

    email_confirm = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": email_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert email_confirm.status_code == 200
    assert email_confirm.json()["created_dispatch_id"] is not None

    # 2. SMS command requires confirmation and respects ConsentRecord revocations
    sms_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Send SMS to Meera about appointment at 5 PM"},
    )
    assert sms_cmd.status_code == 200
    assert sms_cmd.json()["action_preview"]["action_type"] == "SEND_SMS"

    sms_confirm = await client.post(
        "/api/v1/assistant/confirm",
        headers=headers_a,
        json={"message_id": sms_cmd.json()["assistant_message"]["id"], "confirmed": True},
    )
    assert sms_confirm.status_code == 200
    assert sms_confirm.json()["created_dispatch_id"] is not None

    # Dispatches logged strictly for User A
    assert len((await client.get("/api/v1/assistant/dispatches", headers=headers_a)).json()) == 2
    assert len((await client.get("/api/v1/assistant/dispatches", headers=headers_b)).json()) == 0

    # Revoking consent blocks SMS command & execution
    await client.post("/api/v1/calls/consent", headers=headers_a, json={"contact_id": contact_id, "status": "REVOKED"})
    blocked_sms = await client.post(
        "/api/v1/assistant/command",
        headers=headers_a,
        json={"message": "Send SMS to Meera tomorrow"},
    )
    assert blocked_sms.status_code == 200
    assert blocked_sms.json()["action_preview"]["can_execute"] is False
    assert blocked_sms.json()["action_preview"]["consent_status"] == "REVOKED"


@pytest.mark.asyncio
async def test_unanswered_inbound_auto_pickup_and_voicemail_storage(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register_user(client, f"vm.a.{uuid.uuid4().hex[:6]}@example.com", "Voicemail Owner A")
    headers_b, _ = await _register_user(client, f"vm.b.{uuid.uuid4().hex[:6]}@example.com", "Voicemail Owner B")

    did_number = f"+918040{str(uuid.uuid4().int)[:6]}"
    owner_phone = "+919845001122"
    route_res = await client.post(
        "/api/v1/assistant/inbound-routes",
        headers=headers_a,
        json={
            "phone_number": did_number,
            "language": "en",
            "handoff_phone_number": owner_phone,
            "answer_mode": "AI_AFTER_RING",
            "ring_timeout_seconds": 15,
            "voicemail_enabled": True,
        },
    )
    assert route_res.status_code == 201
    assert route_res.json()["answer_mode"] == "AI_AFTER_RING"
    assert route_res.json()["ring_timeout_seconds"] == 15

    # 1. Incoming call rings owner first with timeout=15
    inb = await client.post(
        "/api/v1/webhooks/telephony/inbound",
        data={"CallSid": f"CA_ring_{uuid.uuid4().hex[:8]}", "To": did_number, "From": "+919900112233"},
    )
    assert inb.status_code == 200
    assert '<Dial timeout="15"' in inb.text
    assert owner_phone in inb.text
    dial_action = inb.text.split('action="')[1].split('"')[0].replace("&amp;", "&")
    dial_path = dial_action.split("/api/v1/webhooks")[-1]

    # 2. Owner does not answer -> AI automatically picks up and greets warmly + offers Gather/Record
    no_ans = await client.post(
        f"/api/v1/webhooks{dial_path}",
        data={"DialCallStatus": "no-answer", "DialCallDuration": "0"},
    )
    assert no_ans.status_code == 200
    assert "<Gather" in no_ans.text
    assert "<Record" in no_ans.text

    # 3. Caller leaves voicemail recording -> persisted on CallLog & visible in /calls/voicemails
    rec_action = no_ans.text.split('<Record action="')[1].split('"')[0].replace("&amp;", "&")
    rec_path = rec_action.split("/api/v1/webhooks")[-1]
    vm_res = await client.post(
        f"/api/v1/webhooks{rec_path}",
        data={
            "RecordingUrl": "https://api.twilio.com/2010-04-01/Accounts/ACtest/Recordings/RE123",
            "RecordingSid": "RE123",
            "RecordingDuration": "12",
            "TranscriptionText": "Hi, please call me back regarding Monday morning meeting.",
        },
    )
    assert vm_res.status_code == 200
    assert "<Hangup/>" in vm_res.text

    # 4. Also test uploading/saving direct voicemail audio via /api/v1/calls/voicemails
    upload_res = await client.post(
        "/api/v1/calls/voicemails",
        headers=headers_a,
        data={
            "caller_phone": "+919900112234",
            "caller_name": "Kiran",
            "language": "en",
            "transcript_hint": "Please confirm our clinic appointment for tomorrow.",
        },
        files={"file": ("vm.wav", b"RIFFtestaudio1234", "audio/wav")},
    )
    assert upload_res.status_code == 201
    uploaded = upload_res.json()
    assert uploaded["voicemail_saved"] is True
    assert uploaded["audio_asset_id"] is not None
    assert "clinic appointment" in (uploaded["transcript"] or "")

    # Owner A sees both voicemails; Owner B sees none (tenant isolation)
    list_a = await client.get("/api/v1/calls/voicemails", headers=headers_a)
    assert list_a.status_code == 200
    assert len(list_a.json()) >= 2
    list_b = await client.get("/api/v1/calls/voicemails", headers=headers_b)
    assert list_b.status_code == 200
    assert len(list_b.json()) == 0
