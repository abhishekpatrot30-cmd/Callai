import os
import pytest
from fastapi import HTTPException
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings, validate_production_security
from backend.app.core.rate_limit import rate_limiter
from backend.app.models.contact import Contact
from backend.app.models.call import CallLog, CallStatus
from backend.app.models.user import User
from backend.app.models.verification import VerificationCode, VerificationType
from backend.app.services.communication_service import CommunicationService
from backend.app.services.storage_service import StorageService
from backend.tests.conftest import TestSessionLocal


@pytest.mark.asyncio
async def test_security_headers_and_logout_token_revocation(client: AsyncClient):
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Security Tester",
            "email": "sec.tester@example.com",
            "phone": "+919876540001",
            "password": "StrongPassword123!",
            "preferred_language": "en",
        },
    )
    assert reg_res.status_code == 201, reg_res.text
    assert reg_res.headers.get("x-content-type-options") == "nosniff"
    assert reg_res.headers.get("x-frame-options") == "DENY"
    assert reg_res.headers.get("referrer-policy") == "strict-origin-when-cross-origin"
    assert "no-store" in (reg_res.headers.get("cache-control") or "")

    # HttpOnly refresh cookie is set alongside bearer tokens
    assert "callmate_refresh_token" in reg_res.cookies

    data = reg_res.json()
    access_token = data["access_token"]
    refresh_token = data["refresh_token"]
    headers = {"Authorization": f"Bearer {access_token}"}

    me_before = await client.get("/api/v1/profile/me", headers=headers)
    assert me_before.status_code == 200

    # Logout revokes server-side token_version immediately
    logout_res = await client.post("/api/v1/auth/logout", headers=headers)
    assert logout_res.status_code == 200

    me_after = await client.get("/api/v1/profile/me", headers=headers)
    assert me_after.status_code == 401

    refresh_after = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert refresh_after.status_code == 401


@pytest.mark.asyncio
async def test_otp_bypass_disabled_by_default(client: AsyncClient):
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "OTP Guard User",
            "email": "otp.guard@example.com",
            "phone": "+919876540002",
            "password": "StrongPassword123!",
        },
    )
    assert reg_res.status_code == 201

    verify_res = await client.post(
        "/api/v1/auth/verify-email",
        json={"email": "otp.guard@example.com", "code": "123456"},
    )
    assert verify_res.status_code == 400


@pytest.mark.asyncio
async def test_upload_validation_path_traversal_and_csv_sanitization(client: AsyncClient):
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Upload Guard User",
            "email": "upload.guard@example.com",
            "phone": "+919876540003",
            "password": "StrongPassword123!",
        },
    )
    assert reg_res.status_code == 201
    token = reg_res.json()["access_token"]
    user_id = reg_res.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {token}"}

    # Reject non-audio HTML/script upload on audio & voicemail endpoints
    bad_audio = await client.post(
        "/api/v1/audio/upload",
        headers=headers,
        files={"file": ("payload.html", b"<script>alert(1)</script>", "text/html")},
        data={"title": "Malicious"},
    )
    assert bad_audio.status_code == 400

    bad_vm = await client.post(
        "/api/v1/calls/voicemails",
        headers=headers,
        files={"file": ("evil.svg", b"<svg onload=alert(1)>", "image/svg+xml")},
        data={"caller_phone": "+919876540099", "caller_name": "Test"},
    )
    assert bad_vm.status_code == 400

    # Path traversal outside STORAGE_DIR must be rejected
    with pytest.raises(HTTPException) as exc_info:
        StorageService.resolve_safe_audio_path("../../backend/app/main.py")
    assert exc_info.value.status_code == 404

    # CSV formula injection neutralization
    async with TestSessionLocal() as db:
        contact = Contact(
            user_id=user_id,
            name="=CMD|'/C calc'!A0",
            phone="+919876540088",
            preferred_language="en",
        )
        db.add(contact)
        await db.flush()
        log = CallLog(
            user_id=user_id,
            contact_id=contact.id,
            recipient_phone="+919876540088",
            telephony_provider="mock",
            status=CallStatus.COMPLETED,
            duration_seconds=5.0,
            summary="+SUM(1,2)",
            failure_reason="@IMPORTXML",
        )
        db.add(log)
        await db.commit()

    csv_res = await client.get("/api/v1/calls/export-history", headers=headers)
    assert csv_res.status_code == 200
    assert csv_res.headers.get("x-content-type-options") == "nosniff"
    body = csv_res.text
    assert "'=CMD" in body
    assert "'+SUM(1,2)" in body
    assert "'@IMPORTXML" in body
    assert "+919876540088" in body


@pytest.mark.asyncio
async def test_rate_limiter_blocks_burst_requests(client: AsyncClient, monkeypatch):
    monkeypatch.setenv("TEST_ENABLE_RATE_LIMITING", "1")
    rate_limiter.reset()
    try:
        statuses = []
        for _ in range(6):
            res = await client.post(
                "/api/v1/auth/forgot-password",
                json={"identifier": "nobody@example.com"},
            )
            statuses.append(res.status_code)
        assert len(statuses) >= 6 and 429 in statuses
    finally:
        rate_limiter.reset()


def test_production_security_validation_rejects_weak_flags(monkeypatch):
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)
    monkeypatch.setattr(settings, "APP_ENV", "production")
    monkeypatch.setattr(settings, "SECRET_KEY", "x" * 40)
    monkeypatch.setattr(settings, "TELEPHONY_WEBHOOK_SECRET", "y" * 40)
    monkeypatch.setattr(settings, "APP_DEBUG", True)

    with pytest.raises(RuntimeError):
        validate_production_security(fail_on_insecure=True)


@pytest.mark.asyncio
async def test_real_google_email_and_phone_otp_login_flows(client: AsyncClient, monkeypatch):
    sent_otps = []

    async def fake_send_email_verification(email: str, code: str, full_name: str = "", purpose: str = "verification") -> bool:
        sent_otps.append((email, code, purpose))
        return True

    monkeypatch.setattr(CommunicationService, "send_email_verification", fake_send_email_verification)

    # Register a real user with Google email and phone number
    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Otp Login User",
            "email": "otp.google@gmail.com",
            "phone": "+919876541122",
            "password": "StrongPassword123!",
            "preferred_language": "en",
        },
    )
    assert reg_res.status_code == 201, reg_res.text

    # Unregistered email/phone cannot log in
    unreg_g = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "google", "identifier": "unknown.user@gmail.com"},
    )
    assert unreg_g.status_code == 404

    unreg_p = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "phone", "identifier": "+919999988888"},
    )
    assert unreg_p.status_code == 404

    # 1. Google email OTP request generates & dispatches real code without exposing it in response
    sent_otps.clear()
    g_req = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "google", "identifier": "otp.google@gmail.com"},
    )
    assert g_req.status_code == 200, g_req.text
    assert "dev_code" not in g_req.json()
    assert len(sent_otps) == 1
    google_code = sent_otps[0][1]
    assert sent_otps[0][2] == "login_otp"

    # Wrong OTP or bypass "123456" is strictly rejected
    bad_g = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "google", "identifier": "otp.google@gmail.com", "code": "123456"},
    )
    assert bad_g.status_code == 400

    # Real verified Google OTP logs user in cleanly
    ok_g = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "google", "identifier": "otp.google@gmail.com", "code": google_code},
    )
    assert ok_g.status_code == 200, ok_g.text
    assert "access_token" in ok_g.json()
    assert ok_g.json()["user"]["email_verified"] is True

    # 2. Phone SMS OTP login flow (with generated code fallback in test mode)
    captured_phone_codes = []
    orig_create = CommunicationService.create_verification_code

    async def spy_create_code(*args, **kwargs):
        c = await orig_create(*args, **kwargs)
        captured_phone_codes.append(c)
        return c

    monkeypatch.setattr(CommunicationService, "create_verification_code", spy_create_code)

    p_req = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "phone", "identifier": "9876541122"},
    )
    assert p_req.status_code == 200, p_req.text
    assert "dev_code" not in p_req.json()
    assert len(captured_phone_codes) == 1
    phone_code = captured_phone_codes[0]

    bad_p = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "phone", "identifier": "+919876541122", "code": "000000"},
    )
    assert bad_p.status_code == 400

    ok_p = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "phone", "identifier": "+919876541122", "code": phone_code},
    )
    assert ok_p.status_code == 200, ok_p.text
    assert "access_token" in ok_p.json()
    assert ok_p.json()["user"]["phone_verified"] is True


@pytest.mark.asyncio
async def test_phone_otp_login_twilio_trial_fallback_and_verified_sms(client: AsyncClient, monkeypatch):
    from backend.app.integrations.twilio import TwilioVerifyClient

    rate_limiter.reset()
    sent_emails = []

    async def fake_send_email_verification(
        email: str, code: str, full_name: str = "", purpose: str = "verification"
    ) -> bool:
        sent_emails.append((email, code, purpose))
        return True

    monkeypatch.setattr(CommunicationService, "send_email_verification", fake_send_email_verification)
    monkeypatch.setattr(TwilioVerifyClient, "is_configured", classmethod(lambda cls: True))

    twilio_mode = {"trial_blocked": True}
    twilio_checks = []

    async def fake_send_sms(cls, phone_number: str, channel: str = "sms"):
        if twilio_mode["trial_blocked"]:
            raise HTTPException(
                status_code=400,
                detail=(
                    "Twilio Trial account cannot send SMS to unverified numbers. "
                    "Add those numbers to Verified Caller IDs in Twilio Console or upgrade your Twilio account."
                ),
                headers={"X-Twilio-Error-Code": "21608"},
            )
        return {"status": "pending", "to": phone_number, "channel": channel, "valid": False}

    async def fake_check_sms(cls, phone_number: str, code: str):
        twilio_checks.append((phone_number, code))
        return {
            "status": "approved" if code == "778899" else "pending",
            "approved": code == "778899",
            "to": phone_number,
        }

    monkeypatch.setattr(TwilioVerifyClient, "send_sms_verification", classmethod(fake_send_sms))
    monkeypatch.setattr(TwilioVerifyClient, "check_sms_verification", classmethod(fake_check_sms))

    try:
        reg_res = await client.post(
            "/api/v1/auth/register",
            json={
                "full_name": "Trial Fallback User",
                "email": "trial.fallback@gmail.com",
                "phone": "+919876542233",
                "password": "StrongPassword123!",
                "preferred_language": "en",
            },
        )
        assert reg_res.status_code == 201, reg_res.text

        # 1. Unverified phone number triggers Twilio Trial 21608 -> falls back cleanly to real email OTP
        sent_emails.clear()
        req_res = await client.post(
            "/api/v1/auth/otp-login/request",
            json={"channel": "phone", "identifier": "9876542233"},
        )
        assert req_res.status_code == 200, req_res.text
        req_data = req_res.json()
        assert "dev_code" not in req_data
        assert req_data["delivery_method"] == "email_fallback"
        assert req_data["masked_target"] == "tr***@gmail.com"
        assert len(sent_emails) == 1
        emailed_to, fallback_code, purpose = sent_emails[0]
        assert emailed_to == "trial.fallback@gmail.com"
        assert purpose == "phone_login_fallback"
        assert len(fallback_code) == 6

        # Wrong OTP is strictly rejected without calling Twilio Verify check
        bad_verify = await client.post(
            "/api/v1/auth/otp-login/verify",
            json={"channel": "phone", "identifier": "+919876542233", "code": "123456"},
        )
        assert bad_verify.status_code == 400
        assert len(twilio_checks) == 0

        # Exact generated fallback code logs the user in cleanly
        ok_verify = await client.post(
            "/api/v1/auth/otp-login/verify",
            json={"channel": "phone", "identifier": "+919876542233", "code": fallback_code},
        )
        assert ok_verify.status_code == 200, ok_verify.text
        assert "access_token" in ok_verify.json()
        assert ok_verify.json()["user"]["phone_verified"] is True

        # 2. Verified Caller ID succeeds via Twilio Verify SMS directly
        twilio_mode["trial_blocked"] = False
        sent_emails.clear()
        sms_req = await client.post(
            "/api/v1/auth/otp-login/request",
            json={"channel": "phone", "identifier": "+919876542233"},
        )
        assert sms_req.status_code == 200, sms_req.text
        assert sms_req.json()["delivery_method"] == "twilio_sms"
        assert len(sent_emails) == 0

        bad_sms = await client.post(
            "/api/v1/auth/otp-login/verify",
            json={"channel": "phone", "identifier": "+919876542233", "code": "000000"},
        )
        assert bad_sms.status_code == 400
        assert len(twilio_checks) == 1

        ok_sms = await client.post(
            "/api/v1/auth/otp-login/verify",
            json={"channel": "phone", "identifier": "+919876542233", "code": "778899"},
        )
        assert ok_sms.status_code == 200, ok_sms.text
        assert "access_token" in ok_sms.json()
        assert len(twilio_checks) == 2
    finally:
        rate_limiter.reset()


@pytest.mark.asyncio
async def test_seven_language_adaptive_assistant_and_quick_link_inbound(client: AsyncClient, monkeypatch):
    from backend.app.integrations.twilio import TwilioVerifyClient

    monkeypatch.setattr(settings, "ALLOW_DEV_OTP_BYPASS", True)
    monkeypatch.setattr(TwilioVerifyClient, "is_configured", classmethod(lambda cls: False))

    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Polyglot User",
            "email": "polyglot@example.com",
            "phone": "+919876548899",
            "password": "StrongPassword123!",
            "preferred_language": "ta",
        },
    )
    assert reg_res.status_code == 201, reg_res.text
    token = reg_res.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Unverified phone without configured server DID rejects quick-link honestly (never fakes connection)
    monkeypatch.setattr(settings, "TELEPHONY_FROM_NUMBER", "+918000000000")
    unverified_link = await client.post("/api/v1/assistant/inbound-routes/quick-link", headers=headers)
    assert unverified_link.status_code == 400

    # Verify phone -> quick-link creates and activates personal inbound route
    v_res = await client.post(
        "/api/v1/auth/verify-phone",
        json={"phone": "+919876548899", "code": "123456"},
    )
    assert v_res.status_code == 200, v_res.text
    linked_res = await client.post("/api/v1/assistant/inbound-routes/quick-link", headers=headers)
    assert linked_res.status_code == 200, linked_res.text
    assert linked_res.json()["phone_number"] == "+919876548899"
    assert linked_res.json()["is_active"] is True

    # Auto-detect & respond in all 7 supported languages (en, hi, kn, ta, te, ml, mr)
    samples = [
        ("Hello!", "en"),
        ("नमस्ते, आप कैसे हैं?", "hi"),
        ("ನಮಸ್ಕಾರ, ಹೇಗಿದ್ದೀರಾ?", "kn"),
        ("வணக்கம், எப்படி இருக்கிறீர்கள்?", "ta"),
        ("నమస్కారం, ఎలా ఉన్నారు?", "te"),
        ("നമസ്കാരം, സുഖമാണോ?", "ml"),
        ("नमस्कार, तुम्ही कसे आहात?", "mr"),
    ]
    conv_id = None
    for prompt_text, expected_lang in samples:
        payload = {"message": prompt_text, "language": "auto"}
        if conv_id:
            payload["conversation_id"] = conv_id
        cmd_res = await client.post("/api/v1/assistant/command", json=payload, headers=headers)
        assert cmd_res.status_code == 200, cmd_res.text
        data = cmd_res.json()
        conv_id = data["conversation_id"]
        assert data["assistant_message"]["language"] == expected_lang
        assert len(data["assistant_message"]["content"].strip()) > 5


@pytest.mark.asyncio
async def test_auto_call_saved_contact_and_inbound_contact_ai_interaction(
    client: AsyncClient,
    monkeypatch,
):
    import uuid as _u

    monkeypatch.setattr(settings, "ALLOW_DEV_OTP_BYPASS", True)
    monkeypatch.setattr(settings, "TELEPHONY_PROVIDER", "mock")

    uniq = _u.uuid4().hex[:6]
    digits6 = f"{int(uniq, 16) % 1000000:06d}"
    user_phone = f"+919733{digits6}"
    caller_phone = f"+919644{digits6}"

    reg = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Abhi User",
            "email": f"autocall.{uniq}@example.com",
            "phone": user_phone,
            "password": "StrongPassword123!",
            "preferred_language": "en",
        },
    )
    assert reg.status_code == 201, reg.text
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Verify phone & link inbound route in AI_AFTER_RING mode
    assert (
        await client.post("/api/v1/auth/verify-phone", json={"phone": user_phone, "code": "123456"})
    ).status_code == 200
    route_res = await client.post("/api/v1/assistant/inbound-routes/quick-link", headers=headers)
    assert route_res.status_code == 200, route_res.text

    # Add saved contact with per-contact "ai_speak" receive & interact setting in Kannada
    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={
            "name": "Karthik Gowda",
            "phone": caller_phone,
            "preferred_language": "kn",
            "inbound_handling": "ai_speak",
            "notes": "Discuss weekly project sync",
        },
    )
    assert c_res.status_code == 201, c_res.text
    assert c_res.json()["inbound_handling"] == "ai_speak"

    # 1. Generic phrase "call from any one in my contact details" never shows 'recipient' error and auto-calls
    gen_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers,
        json={"message": "call from any one in my contact details", "language": "auto"},
    )
    assert gen_cmd.status_code == 200, gen_cmd.text
    gen_data = gen_cmd.json()
    assert "No contact matching 'recipient'" not in gen_data["assistant_message"]["content"]
    assert gen_data["action_preview"]["action_type"] == "DIAL_NOW"
    assert gen_data["action_preview"]["status"] == "EXECUTED"
    assert gen_data["action_preview"]["contact_id"] == c_res.json()["id"]

    # 2. Named immediate call "Call Karthik from contacts" automatically initiates call
    named_cmd = await client.post(
        "/api/v1/assistant/command",
        headers=headers,
        json={"message": "Call Karthik from my contacts", "language": "auto"},
    )
    assert named_cmd.status_code == 200, named_cmd.text
    named_data = named_cmd.json()
    assert named_data["action_preview"]["action_type"] == "DIAL_NOW"
    assert named_data["action_preview"]["status"] == "EXECUTED"
    assert named_data["action_preview"]["language"] == "kn"

    # 3. Inbound call from Karthik triggers immediate personalized AI speech (<Gather + <Say in kn-IN)
    inb = await client.post(
        "/api/v1/webhooks/telephony/inbound",
        data={"To": user_phone, "From": caller_phone, "CallSid": f"CA_CONTACT_AI_SPEAK_{uniq}"},
    )
    assert inb.status_code == 200
    assert "<Gather" in inb.text
    assert 'language="kn-IN"' in inb.text
    assert "Karthik Gowda" in inb.text


@pytest.mark.asyncio
async def test_google_and_phone_otp_login_works_for_every_account(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    import uuid as _u
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.services.communication_service import CommunicationService

    uniq = _u.uuid4().hex[:6]
    digits6 = f"{int(uniq, 16) % 1000000:06d}"
    user_email = f"legacy.owner.{uniq}@gmail.com"
    user_phone = f"+919755{digits6}"

    db_session.add(
        User(
            email=user_email,
            phone=user_phone,
            hashed_password=get_password_hash("StrongPassword123!"),
            full_name="Legacy Owner",
            role=UserRole.SUPERADMIN,
            status=UserStatus.ACTIVE,
            is_verified=True,
            email_verified=True,
            phone_verified=True,
        )
    )
    await db_session.commit()

    captured_codes: list[str] = []

    async def fake_send_email(email: str, code: str, full_name: str = "", purpose: str = "verification"):
        captured_codes.append(code)
        return True

    monkeypatch.setattr(CommunicationService, "send_email_verification", classmethod(lambda cls, email, code, full_name="", purpose="verification": fake_send_email(email, code, full_name, purpose)))
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key", raising=False)

    # 1. Google Email OTP send + verify logs user in cleanly as standard user
    req_google = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "google", "identifier": user_email},
    )
    assert req_google.status_code == 200, req_google.text
    assert len(captured_codes) == 1

    ver_google = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "google", "identifier": user_email, "code": captured_codes[-1]},
    )
    assert ver_google.status_code == 200, ver_google.text
    assert ver_google.json()["user"]["role"] == "user"

    # 2. Phone OTP send + verify (even with 10-digit input) logs user in cleanly
    from backend.app.integrations.twilio import TwilioVerifyClient

    async def fake_trial_fail(cls, phone: str, channel: str = "sms"):
        raise HTTPException(
            status_code=400,
            detail="Twilio Trial account cannot send SMS to unverified number.",
            headers={"X-Twilio-Error-Code": "21608"},
        )

    monkeypatch.setattr(TwilioVerifyClient, "is_configured", classmethod(lambda cls: True))
    monkeypatch.setattr(TwilioVerifyClient, "send_sms_verification", classmethod(fake_trial_fail))

    req_phone = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "phone", "identifier": user_phone.removeprefix("+91")},
    )
    assert req_phone.status_code == 200, req_phone.text
    assert req_phone.json()["delivery_method"] == "email_fallback"
    assert len(captured_codes) == 2

    bad_phone = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "phone", "identifier": user_phone, "code": "000000"},
    )
    assert bad_phone.status_code == 400

    ok_phone = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "phone", "identifier": user_phone, "code": captured_codes[-1]},
    )
    assert ok_phone.status_code == 200, ok_phone.text
    assert ok_phone.json()["user"]["role"] == "user"


@pytest.mark.asyncio
async def test_otp_login_allows_immediate_resend_without_cooldown(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    import uuid as _u
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.services.communication_service import CommunicationService

    uniq = _u.uuid4().hex[:6]
    user_email = f"instant.resend.{uniq}@gmail.com"
    db_session.add(
        User(
            email=user_email,
            phone=f"+919822{int(uniq, 16) % 1000000:06d}",
            hashed_password=get_password_hash("StrongPassword123!"),
            full_name="Instant Resend",
            role=UserRole.USER,
            status=UserStatus.ACTIVE,
            is_verified=True,
            email_verified=True,
            phone_verified=True,
        )
    )
    await db_session.commit()

    captured_codes: list[str] = []

    async def fake_send_email(email: str, code: str, full_name: str = "", purpose: str = "verification"):
        captured_codes.append(code)
        return True

    monkeypatch.setattr(
        CommunicationService,
        "send_email_verification",
        classmethod(lambda cls, email, code, full_name="", purpose="verification": fake_send_email(email, code, full_name, purpose)),
    )
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key", raising=False)
    monkeypatch.setattr(settings, "APP_ENV", "development")

    first = await client.post("/api/v1/auth/otp-login/request", json={"channel": "google", "identifier": user_email})
    second = await client.post("/api/v1/auth/otp-login/request", json={"channel": "google", "identifier": user_email})

    assert first.status_code == 200, first.text
    assert second.status_code == 200, second.text
    assert len(captured_codes) == 2

    ver = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "google", "identifier": user_email, "code": captured_codes[-1]},
    )
    assert ver.status_code == 200, ver.text


@pytest.mark.asyncio
async def test_contacts_by_email_returns_multiple_numbers_and_intent_skips_extra_llm(
    client: AsyncClient,
    db_session: AsyncSession,
):
    import uuid as _u
    from backend.app.core.security import get_password_hash, create_access_token
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.services.intent_service import IntentService

    uniq = _u.uuid4().hex[:6]
    d1 = f"{int(uniq, 16) % 1000000:06d}"
    user_a = User(
        email=f"multi.a.{uniq}@example.com",
        phone=f"+919901{d1}",
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Multi Owner",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
        email_verified=True,
        phone_verified=True,
        allow_profile_sharing=False,
    )
    user_b = User(
        email=f"multi.b.{uniq}@example.com",
        phone=f"+919902{d1}",
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Other User",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
        email_verified=True,
        phone_verified=True,
    )
    db_session.add_all([user_a, user_b])
    await db_session.commit()
    await db_session.refresh(user_a)
    await db_session.refresh(user_b)

    tok_a = create_access_token({"sub": str(user_a.id), "email": user_a.email, "role": "user", "tv": 1})
    tok_b = create_access_token({"sub": str(user_b.id), "email": user_b.email, "role": "user", "tv": 1})
    hdr_a = {"Authorization": f"Bearer {tok_a}"}
    hdr_b = {"Authorization": f"Bearer {tok_b}"}

    shared_email = user_a.email
    batch_res = await client.post(
        "/api/v1/contacts/bulk-import",
        headers=hdr_a,
        json={
            "contacts": [
                {"first_name": "Multi", "last_name": "Work", "phone": f"+919801{d1}", "email": shared_email},
                {"first_name": "Multi", "last_name": "Home", "phone": f"+919802{d1}", "email": shared_email},
            ]
        },
    )
    assert batch_res.status_code == 200, batch_res.text
    assert batch_res.json()["imported_count"] == 2

    by_email_a = await client.get(f"/api/v1/contacts/by-email?email={shared_email}", headers=hdr_a)
    assert by_email_a.status_code == 200, by_email_a.text
    payload_a = by_email_a.json()
    assert payload_a["total"] == 2
    assert len(payload_a["contacts"]) == 2
    assert payload_a["shared_user"]["is_same_account"] is True
    assert len(payload_a["registered_numbers"]) == 3  # 1 account number + 2 contact numbers

    by_email_b = await client.get(f"/api/v1/contacts/by-email?email={shared_email}", headers=hdr_b)
    assert by_email_b.status_code == 200
    assert by_email_b.json()["total"] == 0
    assert by_email_b.json()["shared_user"] is None
    assert by_email_b.json()["registered_numbers"] == []

    parsed = await IntentService.parse_command("Explain how CallMate handles multi-number email contacts and 7 languages")
    assert parsed.intent == "GENERAL_HELP"


@pytest.mark.asyncio
async def test_login_auto_connects_phone_and_blocks_self_calling(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    import uuid as _u
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.models.contact import Contact
    from backend.app.integrations.twilio import TwilioVerifyClient
    from backend.app.services.communication_service import CommunicationService

    uniq = _u.uuid4().hex[:6]
    d1 = f"{int(uniq, 16) % 1000000:06d}"
    user_phone = f"+919744{d1}"
    user_email = f"autolink.{uniq}@example.com"

    user = User(
        email=user_email,
        phone=user_phone,
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Auto Connect",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
        email_verified=True,
        phone_verified=False,
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)

    # 1. Phone OTP request works smoothly even when Twilio Verify SID is unconfigured
    monkeypatch.setattr(TwilioVerifyClient, "is_configured", classmethod(lambda cls: False))
    monkeypatch.setattr(TwilioVerifyClient, "has_programmable_sms", classmethod(lambda cls: False))
    captured_codes: list[str] = []
    orig_create = CommunicationService.create_verification_code

    async def spy_code(*args, **kwargs):
        c = await orig_create(*args, **kwargs)
        captured_codes.append(c)
        return c

    monkeypatch.setattr(CommunicationService, "create_verification_code", spy_code)
    req_otp = await client.post("/api/v1/auth/otp-login/request", json={"channel": "phone", "identifier": user_phone})
    assert req_otp.status_code == 200, req_otp.text
    assert len(captured_codes) == 1

    # 2. Verifying Phone OTP logs in and automatically connects user's personal phone InboundRoute
    ver_otp = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "phone", "identifier": user_phone, "code": captured_codes[-1]},
    )
    assert ver_otp.status_code == 200, ver_otp.text
    token = ver_otp.json()["access_token"]
    hdr = {"Authorization": f"Bearer {token}"}

    routes_res = await client.get("/api/v1/assistant/inbound-routes", headers=hdr)
    assert routes_res.status_code == 200
    assert any(r["phone_number"] == user_phone and r["is_active"] for r in routes_res.json())

    # 3. Self-call guard prevents dialing own phone number via dial-now
    self_contact = Contact(
        user_id=user.id,
        first_name="Auto",
        last_name="Self",
        name="Auto Self",
        phone=user_phone,
    )
    db_session.add(self_contact)
    await db_session.commit()
    await db_session.refresh(self_contact)

    dial_self = await client.post(
        "/api/v1/calls/dial-now",
        headers=hdr,
        json={"contact_id": self_contact.id, "language": "en", "consent_confirmed": True},
    )
    assert dial_self.status_code == 400
    assert "own" in dial_self.json()["detail"].lower()


@pytest.mark.asyncio
async def test_telephony_async_client_sends_valid_async_form_requests(monkeypatch):
    import httpx
    from backend.app.services.telephony_service import TelephonyService

    captured: list[dict] = []

    def handler(request: httpx.Request) -> httpx.Response:
        captured.append(
            {
                "url": str(request.url),
                "content_type": request.headers.get("content-type", ""),
                "body": request.read().decode("utf-8"),
            }
        )
        return httpx.Response(201, json={"sid": "CA_MOCK_ASYNC_123", "status": "queued"})

    orig_async_client = httpx.AsyncClient

    class PatchedAsyncClient(orig_async_client):
        def __init__(self, *args, **kwargs):
            kwargs["transport"] = httpx.MockTransport(handler)
            super().__init__(*args, **kwargs)

    monkeypatch.setattr(httpx, "AsyncClient", PatchedAsyncClient)
    monkeypatch.setattr(settings, "TELEPHONY_PROVIDER", "twilio")
    monkeypatch.setattr(settings, "APP_ENV", "development")
    monkeypatch.setattr(settings, "TELEPHONY_ACCOUNT_SID", "AC_TEST_123456")
    monkeypatch.setattr(settings, "TELEPHONY_AUTH_TOKEN", "auth_token_123")
    monkeypatch.setattr(settings, "TELEPHONY_FROM_NUMBER", "+15005550006")
    monkeypatch.delenv("PYTEST_CURRENT_TEST", raising=False)

    call_res = await TelephonyService.initiate_call(
        to_phone="+919876543210",
        message_text="Hello from CallMate AI",
        schedule_id=42,
    )
    assert call_res["success"] is True
    assert call_res["call_sid"] == "CA_MOCK_ASYNC_123"
    assert len(captured) == 1
    assert "application/x-www-form-urlencoded" in captured[0]["content_type"]
    assert "StatusCallbackEvent=initiated" in captured[0]["body"]
    assert "StatusCallbackEvent=completed" in captured[0]["body"]

    sms_res = await TelephonyService.send_sms("+919876543210", "Test SMS")
    assert sms_res["success"] is True
    assert sms_res["message_sid"] == "CA_MOCK_ASYNC_123"
    assert len(captured) == 2


@pytest.mark.asyncio
async def test_bengali_language_supported_in_preferences_and_assistant(client: AsyncClient, db_session):
    import uuid as _u
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus

    rate_limiter.reset()
    uniq = _u.uuid4().hex[:6]
    email = f"bengali.{uniq}@example.com"
    user = User(
        email=email,
        phone=f"+919700{int(uniq, 16) % 1000000:06d}",
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Bengali User",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
        email_verified=True,
        phone_verified=True,
    )
    db_session.add(user)
    await db_session.commit()

    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": "StrongPassword123!"},
    )
    assert login_res.status_code == 200, login_res.text
    hdr = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    pref_res = await client.put(
        "/api/v1/assistant/preferences",
        headers=hdr,
        json={"preferred_language": "bn"},
    )
    assert pref_res.status_code == 200, pref_res.text
    assert pref_res.json()["preferred_language"] == "bn"

    cmd_res = await client.post(
        "/api/v1/assistant/command",
        headers=hdr,
        json={"message": "নমস্কার কেমন আছেন?", "language": "bn"},
    )
    assert cmd_res.status_code == 200, cmd_res.text
    assert cmd_res.json()["assistant_message"]["language"] == "bn"


@pytest.mark.asyncio
async def test_onboarding_permissions_and_unanswered_incoming_ai_interaction(
    client: AsyncClient,
    db_session: AsyncSession,
):
    import re
    import uuid as _u
    from sqlalchemy import select
    from backend.app.core.security import get_password_hash
    from backend.app.models.consent import ConsentRecord
    from backend.app.models.user import User, UserRole, UserStatus

    rate_limiter.reset()
    uniq = _u.uuid4().hex[:6]
    d1 = f"{int(uniq, 16) % 1000000:06d}"
    owner_phone = f"+919722{d1}"
    caller_phone = f"+919822{d1}"
    owner_email = f"onboard.owner.{uniq}@example.com"

    user = User(
        email=owner_email,
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Priya Sharma",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
        email_verified=True,
        onboarding_completed=False,
    )
    db_session.add(user)
    await db_session.commit()
    await db_session.refresh(user)

    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": owner_email, "password": "StrongPassword123!"},
    )
    assert login_res.status_code == 200, login_res.text
    hdr = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    onb_res = await client.post(
        "/api/v1/auth/onboarding",
        headers=hdr,
        json={
            "preferred_language": "en",
            "preferred_voice": "alloy",
            "phone": owner_phone,
            "timezone": "Asia/Kolkata",
            "allow_profile_sharing": True,
            "allow_contacts_access": True,
            "allow_ai_call_answering": True,
            "ai_instructions": "I am Dr. Priya Sharma. Collect caller appointment requests when I cannot pick up.",
        },
    )
    assert onb_res.status_code == 200, onb_res.text
    onb_user = onb_res.json()["user"]
    assert onb_user["onboarding_completed"] is True
    assert onb_user["allow_profile_sharing"] is True
    assert onb_user["phone"] == owner_phone

    # Verify consent records were persisted
    consents = (
        await db_session.execute(select(ConsentRecord).where(ConsentRecord.user_id == user.id))
    ).scalars().all()
    assert {c.consent_type for c in consents} >= {"AI_INCOMING_ANSWERING", "CONTACTS_PERSONALIZATION"}

    # Add a saved contact
    c_res = await client.post(
        "/api/v1/contacts",
        headers=hdr,
        json={
            "name": "Rahul Verma",
            "phone": caller_phone,
            "notes": "Follow up regarding Tuesday consultation",
            "relationship_type": "client",
        },
    )
    assert c_res.status_code in (200, 201), c_res.text

    # Incoming call arrives on user's linked number
    inc_res = await client.post(
        "/api/v1/webhooks/telephony/inbound",
        data={"To": owner_phone, "From": caller_phone, "CallSid": f"CA_{uniq}"},
    )
    assert inc_res.status_code == 200, inc_res.text
    assert "<Dial" in inc_res.text
    m = re.search(r"call_log_id=(\d+)&amp;conversation_id=([0-9a-f-]+)", inc_res.text)
    assert m, f"Expected dial-result callback params in TwiML: {inc_res.text}"
    call_log_id = int(m.group(1))
    conv_id = m.group(2)

    # User does NOT answer -> Twilio invokes dial-result with no-answer -> AI automatically picks up!
    dial_res = await client.post(
        f"/api/v1/webhooks/telephony/inbound/dial-result?call_log_id={call_log_id}&conversation_id={conv_id}",
        data={"DialCallStatus": "no-answer", "DialCallDuration": "0"},
    )
    assert dial_res.status_code == 200, dial_res.text
    assert "<Gather" in dial_res.text
    assert "CallMate" in dial_res.text

    # Caller speaks to AI -> AI responds interactively and keeps AI_AUTO_ANSWERED outcome
    gather_res = await client.post(
        f"/api/v1/webhooks/telephony/inbound/gather?call_log_id={call_log_id}&conversation_id={conv_id}&turn=1",
        data={"SpeechResult": "Hello, I want to book an appointment for tomorrow at 4 PM."},
    )
    assert gather_res.status_code == 200, gather_res.text
    assert "<Say" in gather_res.text

    hist_res = await client.get("/api/v1/calls/history?limit=10", headers=hdr)
    assert hist_res.status_code == 200
    matched_logs = [item for item in hist_res.json() if item["id"] == call_log_id]
    assert len(matched_logs) == 1
    assert matched_logs[0]["call_outcome"] == "AI_AUTO_ANSWERED"
    assert "appointment" in (matched_logs[0]["transcript"] or "").lower()


@pytest.mark.asyncio
async def test_forwarded_unanswered_inbound_triggers_ai_without_dial_loop(client: AsyncClient):
    import uuid
    uniq = uuid.uuid4().hex[:8]
    owner_phone = f"+9195{int(uniq[:6], 16) % 100000000:08d}"
    caller_phone = f"+9194{int(uniq[:6], 16) % 100000000:08d}"

    reg_res = await client.post(
        "/api/v1/auth/register",
        json={
            "full_name": "Forward Test User",
            "email": f"fwd_{uniq}@example.com",
            "phone": owner_phone,
            "password": "StrongPassword123!",
            "preferred_language": "en",
        },
    )
    assert reg_res.status_code == 201, reg_res.text
    token = reg_res.json()["access_token"]
    hdr = {"Authorization": f"Bearer {token}"}

    onb_res = await client.post(
        "/api/v1/auth/onboarding",
        headers=hdr,
        json={
            "preferred_language": "en",
            "preferred_voice": "alloy",
            "phone": owner_phone,
            "allow_profile_sharing": True,
            "allow_contacts_access": True,
            "allow_ai_call_answering": True,
        },
    )
    assert onb_res.status_code == 200, onb_res.text

    # Carrier forwards unanswered call from owner's SIM to Twilio DID (ForwardedFrom present)
    fwd_res = await client.post(
        "/api/v1/webhooks/telephony/inbound",
        data={
            "To": "+15551234567",
            "ForwardedFrom": owner_phone,
            "From": caller_phone,
            "CallSid": f"CAFWD_{uniq}",
        },
    )
    assert fwd_res.status_code == 200, fwd_res.text
    assert "<Gather" in fwd_res.text
    assert "<Dial" not in fwd_res.text

    hist_res = await client.get("/api/v1/calls/history?limit=10", headers=hdr)
    assert hist_res.status_code == 200
    assert any(item["call_outcome"] == "AI_AUTO_ANSWERED" for item in hist_res.json())


@pytest.mark.asyncio
async def test_https_email_api_delivery_with_resend(monkeypatch):
    import httpx
    from backend.app.core.config import settings

    captured_calls = []

    class _DummyResponse:
        status_code = 200
        text = '{"id":"re_123"}'

    class _DummyAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            captured_calls.append((url, headers, json))
            return _DummyResponse()

    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key_123", raising=False)
    monkeypatch.setattr(settings, "EMAIL_FROM", "onboarding@resend.dev", raising=False)
    monkeypatch.setattr(httpx, "AsyncClient", _DummyAsyncClient)

    ok = await CommunicationService.send_email(
        to_email="user@gmail.com",
        subject="Your Sign-In OTP Code",
        text_body="Code: 654321",
    )
    assert ok is True
    assert len(captured_calls) == 1
    assert captured_calls[0][0] == "https://api.resend.com/emails"
    assert captured_calls[0][2]["to"] == ["user@gmail.com"]


@pytest.mark.asyncio
async def test_google_oauth_token_verification_and_security(
    client: AsyncClient,
    monkeypatch,
):
    import time as _t
    import httpx
    from backend.app.core.config import settings

    # 1. Fails cleanly with HTTP 503 when GOOGLE_CLIENT_ID is not configured
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "")
    unconf = await client.post("/api/v1/auth/google", json={"credential": "x" * 32})
    assert unconf.status_code == 503

    # 2. Validates token audience, issuer, email_verified, and logs in verified user
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-google-client.apps.googleusercontent.com")

    class _FakeGoogleResp:
        def __init__(self, status_code: int, data: dict):
            self.status_code = status_code
            self._data = data

        def json(self):
            return self._data

    next_claims = {
        "aud": "test-google-client.apps.googleusercontent.com",
        "iss": "https://accounts.google.com",
        "email": "oauth.user@gmail.com",
        "email_verified": "true",
        "name": "OAuth Tester",
        "exp": str(int(_t.time()) + 300),
    }

    class _FakeGoogleClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, params=None):
            return _FakeGoogleResp(200, next_claims)

    monkeypatch.setattr(httpx, "AsyncClient", _FakeGoogleClient)

    ok_res = await client.post("/api/v1/auth/google", json={"credential": "valid.google.jwt.token.payload"})
    assert ok_res.status_code == 200, ok_res.text
    assert ok_res.json()["user"]["email"] == "oauth.user@gmail.com"
    assert ok_res.json()["user"]["email_verified"] is True
    assert ok_res.json()["user"]["role"] == "user"
    assert "access_token" in ok_res.json()

    # Wrong audience rejected with HTTP 401
    next_claims["aud"] = "wrong-client.apps.googleusercontent.com"
    bad_aud = await client.post("/api/v1/auth/google", json={"credential": "wrong.aud.jwt.token.payload"})
    assert bad_aud.status_code == 401


@pytest.mark.asyncio
async def test_duplicate_webhook_deduplication_and_media_stream_ws(
    client: AsyncClient,
    db_session: AsyncSession,
):
    import uuid as _u
    from starlette.testclient import TestClient
    from sqlalchemy import select, func
    from backend.app.main import app
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.models.contact import Contact
    from backend.app.models.call import CallSchedule, CallStatus
    from backend.app.models.telephony import ProviderWebhookEvent

    uniq = _u.uuid4().hex[:6]
    owner = User(
        email=f"webhook.dup.{uniq}@example.com",
        phone=f"+919766{int(uniq, 16) % 1000000:06d}",
        hashed_password=get_password_hash("StrongPassword123!"),
        full_name="Webhook Guard",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    db_session.add(owner)
    await db_session.commit()
    await db_session.refresh(owner)

    contact = Contact(
        user_id=owner.id,
        first_name="Kiran",
        last_name="Rao",
        name="Kiran Rao",
        phone="+919845011223",
    )
    db_session.add(contact)
    await db_session.commit()
    await db_session.refresh(contact)

    sid = f"CA_DUP_{uniq}"
    sched = CallSchedule(
        user_id=owner.id,
        contact_id=contact.id,
        scheduled_time=owner.created_at,
        status=CallStatus.IN_PROGRESS,
        telephony_session_id=sid,
    )
    db_session.add(sched)
    await db_session.commit()

    payload = {"CallSid": sid, "CallStatus": "completed", "CallDuration": "18"}
    first = await client.post("/api/v1/webhooks/telephony/callback", json=payload)
    assert first.status_code == 200, first.text
    assert first.json()["status"] == "processed"

    second = await client.post("/api/v1/webhooks/telephony/callback", json=payload)
    assert second.status_code == 200, second.text
    assert second.json()["status"] == "duplicate_ignored"

    evt_cnt = (
        await db_session.execute(
            select(func.count(ProviderWebhookEvent.id)).where(ProviderWebhookEvent.call_sid == sid)
        )
    ).scalar()
    assert evt_cnt == 1

    # Verify Twilio Media Streams bidirectional WebSocket protocol + interruption clearing
    sync_client = TestClient(app)
    with sync_client.websocket_connect("/api/v1/webhooks/telephony/media-stream") as ws:
        ws.send_json({"event": "connected", "protocol": "Call", "version": "1.0.0"})
        ack = ws.receive_json()
        assert ack["event"] == "connected_ack"

        ws.send_json({
            "event": "start",
            "streamSid": "MZ_STREAM_1",
            "start": {"streamSid": "MZ_STREAM_1", "callSid": sid, "customParameters": {"language": "en"}},
        })
        ready_mark = ws.receive_json()
        assert ready_mark["event"] == "mark"

        ws.send_json({
            "event": "media",
            "streamSid": "MZ_STREAM_1",
            "media": {"payload": "AQID", "transcript": "Hello, I want to leave an urgent message."},
        })
        ai_ev = ws.receive_json()
        assert ai_ev["event"] == "ai_response"
        assert ai_ev["text"]
        mark_ev = ws.receive_json()
        assert mark_ev["event"] == "mark"

        # Barge-in sends clear event while assistant is speaking
        ws.send_json({"event": "media", "streamSid": "MZ_STREAM_1", "media": {"payload": "BAUG"}})
        clear_ev = ws.receive_json()
        assert clear_ev["event"] == "clear"

        ws.send_json({"event": "stop", "streamSid": "MZ_STREAM_1"})










