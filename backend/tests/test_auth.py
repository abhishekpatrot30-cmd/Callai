import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

@pytest.mark.asyncio
async def test_user_registration_and_login(client: AsyncClient):
    # 1. Register a new user
    register_payload = {
        "email": "priya.sharma@example.com",
        "password": "SecurePassword123!",
        "full_name": "Priya Sharma",
        "phone": "+919876543210",
        "preferred_language": "hi"
    }
    res = await client.post("/api/v1/auth/register", json=register_payload)
    assert res.status_code == 201, res.text
    data = res.json()
    assert "access_token" in data
    assert "refresh_token" in data
    assert data["user"]["email"] == "priya.sharma@example.com"
    assert data["user"]["preferred_language"] == "hi"

    # 2. Duplicate registration should fail
    dup_res = await client.post("/api/v1/auth/register", json=register_payload)
    assert dup_res.status_code == 400
    assert "already exists" in dup_res.json()["detail"]

    # 3. Login with correct credentials
    login_res = await client.post("/api/v1/auth/login", json={
        "email": "priya.sharma@example.com",
        "password": "SecurePassword123!"
    })
    assert login_res.status_code == 200
    login_data = login_res.json()
    assert "access_token" in login_data
    token = login_data["access_token"]

    # 4. Login with incorrect password should fail
    bad_login = await client.post("/api/v1/auth/login", json={
        "email": "priya.sharma@example.com",
        "password": "WrongPassword!"
    })
    assert bad_login.status_code == 401

    # 5. Get personal profile
    me_res = await client.get("/api/v1/profile/me", headers={"Authorization": f"Bearer {token}"})
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "priya.sharma@example.com"


@pytest.mark.asyncio
async def test_refresh_token_validation_and_whitespace_phone(client: AsyncClient):
    from backend.app.core.security import create_refresh_token

    # Refresh token with missing or non-numeric sub returns 401 cleanly (not 500)
    bad_sub_token = create_refresh_token({"sub": "not-an-int"})
    res_bad = await client.post("/api/v1/auth/refresh", json={"refresh_token": bad_sub_token})
    assert res_bad.status_code == 401

    missing_sub_token = create_refresh_token({})
    res_missing = await client.post("/api/v1/auth/refresh", json={"refresh_token": missing_sub_token})
    assert res_missing.status_code == 401

    # Whitespace-only phone normalizes to None instead of invalid "+"
    reg_res = await client.post("/api/v1/auth/register", json={
        "email": "nophone.user@example.com",
        "password": "SecurePassword123!",
        "full_name": "No Phone User",
        "phone": "   ",
        "preferred_language": "en"
    })
    assert reg_res.status_code == 201, reg_res.text
    assert reg_res.json()["user"]["phone"] is None


@pytest.mark.asyncio
async def test_https_email_dispatch_and_unconfigured_fallback(monkeypatch):
    import httpx
    from backend.app.core.config import settings
    from backend.app.services.communication_service import CommunicationService

    # 1. Without an HTTPS email key configured, falls back cleanly without sending over network
    monkeypatch.setattr(settings, "RESEND_API_KEY", "")
    monkeypatch.setattr(settings, "BREVO_API_KEY", "")
    monkeypatch.setattr(settings, "SENDGRID_API_KEY", "")
    sent_unconfigured = await CommunicationService.send_email_verification(
        "user@example.com", "654321", "Priya Sharma"
    )
    assert sent_unconfigured is False

    # 2. With RESEND_API_KEY configured, constructs and posts transactional email over HTTPS
    captured = {}

    class _FakeResponse:
        status_code = 200
        text = '{"id":"re_test"}'

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            captured["url"] = url
            captured["headers"] = headers
            captured["json"] = json
            return _FakeResponse()

    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key")
    monkeypatch.setattr(settings, "EMAIL_FROM", "no-reply@callmate.ai")
    monkeypatch.setattr(settings, "EMAIL_FROM_NAME", "CallMate AI")
    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)

    sent_live = await CommunicationService.send_email_verification(
        "recipient@example.com", "987654", "Ananya", purpose="password_reset"
    )
    assert sent_live is True
    assert captured["url"] == "https://api.resend.com/emails"
    assert captured["json"]["to"] == ["recipient@example.com"]
    assert "Password Reset" in captured["json"]["subject"]
    assert "987654" in captured["json"]["text"]
    assert "987654" in captured["json"]["html"]


@pytest.mark.asyncio
async def test_superadmin_notified_on_register_and_login(client: AsyncClient, monkeypatch):
    import httpx
    from backend.app.core.config import settings

    sent_emails = []

    class _FakeResponse:
        status_code = 200
        text = '{"id":"re_reg"}'

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def post(self, url, headers=None, json=None):
            sent_emails.append({"url": url, "json": json})
            return _FakeResponse()

    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_test_key")
    monkeypatch.setattr(settings, "EMAIL_FROM", "no-reply@callmate.ai")
    monkeypatch.setattr(settings, "SUPERADMIN_EMAIL", "superadmin@example.com")
    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)

    # 1. Register sends verification email to user ONLY, never leaking registration details to admin
    reg_res = await client.post("/api/v1/auth/register", json={
        "email": "notify.user@example.com",
        "password": "SecurePassword123!",
        "full_name": "Notify User",
        "phone": "+919876512345",
        "preferred_language": "en"
    })
    assert reg_res.status_code == 201, reg_res.text

    user_verifications = [m for m in sent_emails if "notify.user@example.com" in m["json"]["to"]]
    assert len(user_verifications) >= 1
    reg_admin_alerts = [
        m for m in sent_emails
        if "superadmin@example.com" in m["json"]["to"] and "New User Registration" in m["json"]["subject"]
    ]
    assert len(reg_admin_alerts) == 0

    # 2. Login does NOT expose user login details to admin mailbox
    login_res = await client.post("/api/v1/auth/login", json={
        "identifier": "notify.user@example.com",
        "password": "SecurePassword123!"
    })
    assert login_res.status_code == 200, login_res.text

    login_admin_alerts = [
        m for m in sent_emails
        if "superadmin@example.com" in m["json"]["to"] and "User Login Alert" in m["json"]["subject"]
    ]
    assert len(login_admin_alerts) == 0


@pytest.mark.asyncio
async def test_resend_phone_otp_succeeds_immediately_in_dev(client: AsyncClient):
    reg_res = await client.post("/api/v1/auth/register", json={
        "email": "otp.retry@example.com",
        "password": "SecurePassword123!",
        "full_name": "OTP Retry User",
        "phone": "+919876598765",
        "preferred_language": "en"
    })
    assert reg_res.status_code == 201

    # Immediate resend right after registration succeeds (no 429 in development mode)
    resend_res = await client.post("/api/v1/auth/resend-phone-otp", json={
        "phone": "+919876598765"
    })
    assert resend_res.status_code == 200, resend_res.text
    assert resend_res.json().get("dev_code") is not None


@pytest.mark.asyncio
async def test_twilio_verify_client_send_and_check(monkeypatch):
    from types import SimpleNamespace
    from fastapi import HTTPException
    from backend.app.core.config import settings
    from backend.app.integrations.twilio import TwilioVerifyClient

    # Placeholder service SID is treated as unconfigured
    monkeypatch.setattr(settings, "TWILIO_ACCOUNT_SID", "AC1234567890abcdef1234567890abcd")
    monkeypatch.setattr(settings, "TWILIO_AUTH_TOKEN", "test_auth_token")
    monkeypatch.setattr(settings, "TWILIO_VERIFY_SERVICE_SID", "VAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")
    assert TwilioVerifyClient.is_configured() is False

    # Valid Verify Service SID enables client
    monkeypatch.setattr(settings, "TWILIO_VERIFY_SERVICE_SID", "VA1234567890abcdef1234567890abcd")
    assert TwilioVerifyClient.is_configured() is True

    calls = {}

    class FakeVerifications:
        def create(self, channel: str, to: str):
            calls["send"] = {"channel": channel, "to": to}
            return SimpleNamespace(
                sid="VE123",
                service_sid="VA1234567890abcdef1234567890abcd",
                to=to,
                channel=channel,
                status="pending",
                valid=False,
            )

    class FakeVerificationChecks:
        def create(self, to: str, code: str):
            calls["check"] = {"to": to, "code": code}
            approved = code == "654321"
            return SimpleNamespace(
                sid="VE123",
                service_sid="VA1234567890abcdef1234567890abcd",
                to=to,
                channel="sms",
                status="approved" if approved else "pending",
                valid=approved,
            )

    class FakeClient:
        def __init__(self, sid: str, token: str):
            calls["auth"] = (sid, token)
            self.verify = SimpleNamespace(
                v2=SimpleNamespace(
                    services=lambda s_sid: SimpleNamespace(
                        verifications=FakeVerifications(),
                        verification_checks=FakeVerificationChecks(),
                    )
                )
            )

    monkeypatch.setattr("backend.app.integrations.twilio.verify.Client", FakeClient)

    send_res = await TwilioVerifyClient.send_sms_verification("+919876543210")
    assert send_res["status"] == "pending"
    assert calls["send"] == {"channel": "sms", "to": "+919876543210"}

    ok_res = await TwilioVerifyClient.check_sms_verification("+919876543210", "654321")
    assert ok_res["status"] == "approved"
    assert ok_res["valid"] is True
    assert ok_res["approved"] is True

    bad_res = await TwilioVerifyClient.check_sms_verification("+919876543210", "000000")
    assert bad_res["approved"] is False

    # Missing config raises HTTP 503 instead of KeyError
    monkeypatch.setattr(settings, "TWILIO_VERIFY_SERVICE_SID", "")
    try:
        await TwilioVerifyClient.send_sms_verification("+919876543210")
        assert False, "Expected HTTPException when Twilio Verify is unconfigured"
    except HTTPException as exc:
        assert exc.status_code == 503


@pytest.mark.asyncio
async def test_brevo_gmail_otp_priority_and_sender_autoresolve(
    client: AsyncClient,
    db_session: AsyncSession,
    monkeypatch,
):
    import uuid as _u
    import httpx
    from backend.app.core.config import settings
    from backend.app.core.security import get_password_hash
    from backend.app.models.user import User, UserRole, UserStatus
    from backend.app.services.communication_service import CommunicationService

    CommunicationService._brevo_sender_cache.clear()

    uniq = _u.uuid4().hex[:6]
    gmail_addr = f"callmate.user.{uniq}@gmail.com"
    db_session.add(
        User(
            email=gmail_addr,
            phone=f"+919833{int(uniq, 16) % 1000000:06d}",
            hashed_password=get_password_hash("StrongPassword123!"),
            full_name="Gmail OTP User",
            role=UserRole.USER,
            status=UserStatus.ACTIVE,
            is_verified=False,
            email_verified=False,
            phone_verified=False,
        )
    )
    await db_session.commit()

    posted_requests = []

    class _FakeResp:
        def __init__(self, status_code: int, payload: dict):
            self.status_code = status_code
            self._payload = payload
            self.text = str(payload)

        def json(self):
            return self._payload

    class _FakeAsyncClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            return False

        async def get(self, url, headers=None):
            assert url == "https://api.brevo.com/v3/senders"
            assert headers and headers.get("api-key") == "xkeysib-test-brevo-key"
            return _FakeResp(
                200,
                {
                    "senders": [
                        {"id": 1, "name": "CallMate Verified", "email": "verified.sender@gmail.com", "active": True}
                    ]
                },
            )

        async def post(self, url, headers=None, json=None):
            posted_requests.append({"url": url, "headers": headers, "json": json})
            return _FakeResp(201, {"messageId": "<brevo-msg-1>"})

    monkeypatch.setattr(settings, "BREVO_API_KEY", "xkeysib-test-brevo-key")
    monkeypatch.setattr(settings, "RESEND_API_KEY", "re_stale_free_tier_key")
    monkeypatch.setattr(settings, "EMAIL_FROM", "")
    monkeypatch.setattr(settings, "EMAIL_FROM_NAME", "CallMate AI")
    monkeypatch.setattr(httpx, "AsyncClient", _FakeAsyncClient)

    req_res = await client.post(
        "/api/v1/auth/otp-login/request",
        json={"channel": "google", "identifier": gmail_addr},
    )
    assert req_res.status_code == 200, req_res.text
    assert len(posted_requests) == 1
    sent_call = posted_requests[0]
    assert sent_call["url"] == "https://api.brevo.com/v3/smtp/email"
    assert sent_call["headers"]["api-key"] == "xkeysib-test-brevo-key"
    assert sent_call["json"]["sender"]["email"] == "verified.sender@gmail.com"
    assert sent_call["json"]["to"] == [{"email": gmail_addr}]

    import re as _re
    otp_match = _re.search(r"Verification Code:\s*(\d{6})", sent_call["json"]["textContent"])
    assert otp_match is not None
    otp_code = otp_match.group(1)

    verify_res = await client.post(
        "/api/v1/auth/otp-login/verify",
        json={"channel": "google", "identifier": gmail_addr, "code": otp_code},
    )
    assert verify_res.status_code == 200, verify_res.text
    assert verify_res.json()["user"]["email"] == gmail_addr
    assert verify_res.json()["user"]["email_verified"] is True
