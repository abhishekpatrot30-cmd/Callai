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
        gather_res = await client.post(
            f"/api/v1/webhooks/telephony/inbound/gather?call_log_id={log_row.id}",
            data={"SpeechResult": "Please confirm my appointment at 4 PM"},
        )
        assert gather_res.status_code == 200
        assert "<Say" in gather_res.text

        await db_session.refresh(log_row)
        assert log_row.status == CallStatus.COMPLETED
        assert "appointment at 4 PM" in (log_row.transcript or "")

        # Owner received inbound notification; User B did not
        notif_a = await client.get("/api/v1/notifications", headers=headers_a)
        assert notif_a.json()["total"] >= 2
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
