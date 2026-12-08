import os
import pytest
from fastapi import HTTPException
from httpx import AsyncClient
from sqlalchemy import select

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
        assert 429 in statuses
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


