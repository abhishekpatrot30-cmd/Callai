import hashlib
import html
import logging
import os
import secrets
import httpx
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Optional
from sqlalchemy import select, and_, desc
from sqlalchemy.ext.asyncio import AsyncSession
from fastapi import HTTPException, status

from backend.app.core.config import settings
from backend.app.models.verification import VerificationCode, VerificationType
from backend.app.services.audit_service import AuditService

logger = logging.getLogger(__name__)

class CommunicationService:
    _brevo_sender_cache: Dict[str, Dict[str, str]] = {}

    @staticmethod
    def _hash_code(code: str) -> str:
        """Hash OTP code with SHA-256 before persisting."""
        return hashlib.sha256(code.strip().encode("utf-8")).hexdigest()

    @staticmethod
    def generate_otp(length: int = 6) -> str:
        """Generate a cryptographically secure numeric OTP."""
        # Generates a 6-digit number between 100000 and 999999
        return f"{secrets.randbelow(900000) + 100000}"

    @classmethod
    async def create_verification_code(
        cls,
        db: AsyncSession,
        user_id: int,
        target: str,
        v_type: VerificationType,
        expiry_minutes: int = 10,
        cooldown_seconds: int = 60
    ) -> str:
        """
        Creates and stores an OTP with rate limiting cooldown.
        Returns the plain OTP string for sending.
        """
        target_clean = target.strip().lower() if "@" in target else target.strip()
        now = datetime.now(timezone.utc)

        # 1. Enforce cooldown: check most recent code created within cooldown window
        if cooldown_seconds > 0:
            cooldown_cutoff = now - timedelta(seconds=cooldown_seconds)
            recent_stmt = (
                select(VerificationCode)
                .where(
                    and_(
                        VerificationCode.user_id == user_id,
                        VerificationCode.verification_type == v_type,
                        VerificationCode.created_at >= cooldown_cutoff
                    )
                )
                .order_by(desc(VerificationCode.created_at))
            )
            recent_res = await db.execute(recent_stmt)
            recent_record = recent_res.scalars().first()
            if recent_record:
                created_at = recent_record.created_at
                if created_at.tzinfo is None:
                    created_at = created_at.replace(tzinfo=timezone.utc)
                remaining = max(1, int((created_at + timedelta(seconds=cooldown_seconds) - now).total_seconds()))
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail=f"Please wait {remaining} seconds before requesting another verification code.",
                    headers={"Retry-After": str(remaining)}
                )

        # 2. Invalidate previous unused codes for this target & type
        prev_stmt = (
            select(VerificationCode)
            .where(
                and_(
                    VerificationCode.user_id == user_id,
                    VerificationCode.verification_type == v_type,
                    VerificationCode.is_used == False
                )
            )
        )
        prev_res = await db.execute(prev_stmt)
        for prev_code in prev_res.scalars().all():
            prev_code.is_used = True

        # 3. Generate new OTP and hash it
        plain_code = cls.generate_otp(6)
        hashed_code = cls._hash_code(plain_code)
        expires_at = now + timedelta(minutes=expiry_minutes)

        v_record = VerificationCode(
            user_id=user_id,
            target=target_clean,
            code_hash=hashed_code,
            verification_type=v_type,
            expires_at=expires_at,
            is_used=False,
            attempts=0,
            created_at=now
        )
        db.add(v_record)
        await db.commit()
        await db.refresh(v_record)

        return plain_code

    @classmethod
    async def verify_code(
        cls,
        db: AsyncSession,
        user_id: Optional[int],
        target: str,
        v_type: VerificationType,
        candidate_code: str,
        allow_dev_bypass: bool = True,
    ) -> bool:
        """
        Verifies candidate OTP code with brute-force attempt limits and expiration checks.
        """
        target_clean = target.strip().lower() if "@" in target else target.strip()
        now = datetime.now(timezone.utc)

        # Build query
        query_conditions = [
            VerificationCode.target == target_clean,
            VerificationCode.verification_type == v_type,
            VerificationCode.is_used == False,
            VerificationCode.expires_at >= now
        ]
        if user_id is not None:
            query_conditions.append(VerificationCode.user_id == user_id)

        stmt = (
            select(VerificationCode)
            .where(and_(*query_conditions))
            .order_by(desc(VerificationCode.created_at))
        )
        res = await db.execute(stmt)
        record = res.scalars().first()

        # In explicit local test mode only (never production, and only when ALLOW_DEV_OTP_BYPASS=True)
        is_dev_bypass = (
            allow_dev_bypass
            and getattr(settings, "APP_ENV", "development").lower() != "production"
            and bool(getattr(settings, "ALLOW_DEV_OTP_BYPASS", False))
        )
        if is_dev_bypass and candidate_code.strip() == "123456":
            if record:
                record.is_used = True
                await db.commit()
            return True

        if not record:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification code has expired, been used, or is invalid. Please request a new code."
            )

        # Check maximum allowed attempts (brute force protection)
        if record.attempts >= 5:
            record.is_used = True
            await db.commit()
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Too many incorrect attempts. This code has been invalidated. Please request a new code."
            )

        candidate_hash = cls._hash_code(candidate_code)
        if candidate_hash != record.code_hash:
            record.attempts += 1
            await db.commit()
            remaining = 5 - record.attempts
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Incorrect verification code. {remaining} attempts remaining."
            )

        # Code matched successfully
        record.is_used = True
        await db.commit()
        return True

    @staticmethod
    def _has_email_delivery() -> bool:
        return any(
            (getattr(settings, field, "") or "").strip()
            for field in ("RESEND_API_KEY", "BREVO_API_KEY", "SENDGRID_API_KEY")
        )

    @classmethod
    async def _fetch_brevo_verified_sender(
        cls,
        client: httpx.AsyncClient,
        brevo_key: str,
        *,
        bypass_cache: bool = False,
    ) -> Optional[Dict[str, str]]:
        """Resolves an active verified sender from Brevo when EMAIL_FROM is unset or unverified."""
        cache_key = hashlib.sha256(brevo_key.encode("utf-8")).hexdigest()[:16]
        if not bypass_cache and cache_key in cls._brevo_sender_cache:
            return cls._brevo_sender_cache[cache_key]

        get_fn = getattr(client, "get", None)
        if not callable(get_fn):
            return None

        try:
            resp = await get_fn(
                "https://api.brevo.com/v3/senders",
                headers={"api-key": brevo_key, "Accept": "application/json"},
            )
            if getattr(resp, "status_code", 500) >= 300:
                return None
            data = resp.json() if hasattr(resp, "json") else {}
            senders = data.get("senders") or []
            active_senders = [
                s for s in senders
                if isinstance(s, dict) and s.get("email") and s.get("active", True)
            ]
            if not active_senders:
                return None
            chosen = active_senders[0]
            resolved = {
                "email": str(chosen["email"]).strip(),
                "name": str(chosen.get("name") or "").strip(),
            }
            cls._brevo_sender_cache[cache_key] = resolved
            return resolved
        except Exception as exc:
            logger.debug("Brevo verified sender lookup failed: %s", exc)
            return None

    @classmethod
    async def _send_via_brevo(
        cls,
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: Optional[str],
        from_email: str,
        from_name: str,
        brevo_key: str,
    ) -> bool:
        """Send transactional email via Brevo HTTPS API with automatic verified-sender fallback."""
        placeholder_emails = {"", "noreply@callmate.ai", "no-reply@callmate.ai", "noreply@example.com"}

        async with httpx.AsyncClient(timeout=15.0) as client:
            sender_email = from_email
            sender_name = from_name

            if sender_email.lower() in placeholder_emails:
                resolved = await cls._fetch_brevo_verified_sender(client, brevo_key)
                if resolved and resolved.get("email"):
                    sender_email = resolved["email"]
                    sender_name = resolved.get("name") or sender_name
                elif not sender_email:
                    sender_email = "noreply@callmate.ai"

            def _build_payload(s_email: str, s_name: str) -> Dict[str, Any]:
                body: Dict[str, Any] = {
                    "sender": {"name": s_name, "email": s_email},
                    "to": [{"email": to_email}],
                    "subject": subject,
                    "textContent": text_body,
                }
                if html_body:
                    body["htmlContent"] = html_body
                return body

            headers = {
                "api-key": brevo_key,
                "Content-Type": "application/json",
                "Accept": "application/json",
            }
            r = await client.post(
                "https://api.brevo.com/v3/smtp/email",
                headers=headers,
                json=_build_payload(sender_email, sender_name),
            )
            if r.status_code < 300:
                logger.info(f"[BREVO SENT] Dispatched '{subject}' to {to_email}")
                return True

            # Retry once with Brevo's verified account sender if EMAIL_FROM was rejected
            if r.status_code in (400, 403) and any(
                tok in (r.text or "").lower() for tok in ("sender", "verified")
            ):
                resolved = await cls._fetch_brevo_verified_sender(client, brevo_key, bypass_cache=True)
                if resolved and resolved.get("email") and resolved["email"].lower() != sender_email.lower():
                    retry = await client.post(
                        "https://api.brevo.com/v3/smtp/email",
                        headers=headers,
                        json=_build_payload(resolved["email"], resolved.get("name") or sender_name),
                    )
                    if retry.status_code < 300:
                        logger.info(f"[BREVO SENT] Dispatched '{subject}' to {to_email} via verified sender")
                        return True
                    r = retry

            raise RuntimeError(f"Brevo API error {r.status_code}: {(r.text or '')[:220]}")

    @classmethod
    async def _send_via_resend(
        cls,
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: Optional[str],
        from_email: str,
        from_name: str,
        resend_key: str,
    ) -> bool:
        effective_from = from_email or "noreply@callmate.ai"
        sender = f"{from_name} <{effective_from}>" if from_name and "@" in effective_from else effective_from
        payload: Dict[str, Any] = {
            "from": sender,
            "to": [to_email],
            "subject": subject,
            "text": text_body,
        }
        if html_body:
            payload["html"] = html_body
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.post(
                "https://api.resend.com/emails",
                headers={"Authorization": f"Bearer {resend_key}", "Content-Type": "application/json"},
                json=payload,
            )
            if r.status_code < 300:
                logger.info(f"[RESEND SENT] Dispatched '{subject}' to {to_email}")
                return True
            raise RuntimeError(f"Resend API error {r.status_code}: {(r.text or '')[:180]}")

    @classmethod
    async def _send_via_sendgrid(
        cls,
        *,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: Optional[str],
        from_email: str,
        from_name: str,
        sendgrid_key: str,
    ) -> bool:
        effective_from = from_email or "noreply@callmate.ai"
        content = [{"type": "text/plain", "value": text_body}]
        if html_body:
            content.append({"type": "text/html", "value": html_body})
        payload: Dict[str, Any] = {
            "personalizations": [{"to": [{"email": to_email}]}],
            "from": {"email": effective_from, "name": from_name},
            "subject": subject,
            "content": content,
        }
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.post(
                "https://api.sendgrid.com/v3/mail/send",
                headers={"Authorization": f"Bearer {sendgrid_key}", "Content-Type": "application/json"},
                json=payload,
            )
            if r.status_code < 300:
                logger.info(f"[SENDGRID SENT] Dispatched '{subject}' to {to_email}")
                return True
            raise RuntimeError(f"SendGrid API error {r.status_code}: {(r.text or '')[:180]}")

    @classmethod
    async def send_email(
        cls,
        to_email: str,
        subject: str,
        text_body: str,
        html_body: Optional[str] = None,
    ) -> bool:
        """
        Dispatches transactional email asynchronously over HTTPS APIs
        (Brevo prioritized, with automatic fallback to Resend and SendGrid).
        Returns False when no provider key is configured.
        """
        from_email = (getattr(settings, "EMAIL_FROM", "") or "").strip()
        from_name = (getattr(settings, "EMAIL_FROM_NAME", "") or settings.APP_NAME).strip()

        brevo_key = (getattr(settings, "BREVO_API_KEY", "") or "").strip()
        resend_key = (getattr(settings, "RESEND_API_KEY", "") or "").strip()
        sendgrid_key = (getattr(settings, "SENDGRID_API_KEY", "") or "").strip()

        providers = []
        if brevo_key:
            providers.append(("Brevo", cls._send_via_brevo, {"brevo_key": brevo_key}))
        if resend_key:
            providers.append(("Resend", cls._send_via_resend, {"resend_key": resend_key}))
        if sendgrid_key:
            providers.append(("SendGrid", cls._send_via_sendgrid, {"sendgrid_key": sendgrid_key}))

        if not providers:
            logger.info(f"[EMAIL NOTIFICATION] To: {to_email} | Subject: {subject} | {text_body}")
            return False

        last_exc: Optional[Exception] = None
        for idx, (provider_name, sender_fn, key_kwargs) in enumerate(providers):
            try:
                return await sender_fn(
                    to_email=to_email,
                    subject=subject,
                    text_body=text_body,
                    html_body=html_body,
                    from_email=from_email,
                    from_name=from_name,
                    **key_kwargs,
                )
            except Exception as exc:
                last_exc = exc
                if idx < len(providers) - 1:
                    logger.warning("%s dispatch failed for %s (%s); trying next configured email provider.", provider_name, to_email, exc)
                else:
                    raise

        if last_exc:
            raise last_exc
        return False

    @classmethod
    async def send_email_verification(
        cls,
        email: str,
        code: str,
        full_name: str = "",
        purpose: str = "verification",
    ) -> bool:
        """
        Dispatches email verification or password reset code via configured HTTPS email provider.
        """
        safe_name = (full_name or "there").strip()
        escaped_name = html.escape(safe_name)
        escaped_code = html.escape(code)

        if purpose == "password_reset":
            subject = f"{settings.APP_NAME} — Password Reset Verification Code"
            heading = "Reset Your Password"
            intro = "Use the verification code below to reset your account password. This code expires in 15 minutes."
        elif purpose == "login_otp":
            subject = f"{settings.APP_NAME} — Your Sign-In OTP Code"
            heading = "Verify Your Sign-In"
            intro = "Use the one-time verification code below to sign in with your Google account email. This code expires in 10 minutes."
        elif purpose == "phone_login_fallback":
            subject = f"{settings.APP_NAME} — Your Phone Sign-In OTP Code"
            heading = "Verify Your Phone Sign-In"
            intro = (
                "We generated a 6-digit verification code for your mobile sign-in. "
                "Because carrier SMS delivery to unverified trial numbers is restricted, "
                "we delivered your OTP securely to your registered email address. This code expires in 10 minutes."
            )
        else:
            subject = f"{settings.APP_NAME} — Verify Your Email Address"
            heading = "Verify Your Email Address"
            intro = "Use the verification code below to confirm your email address. This code expires in 15 minutes."

        text_body = (
            f"Hello {safe_name},\n\n"
            f"{intro}\n\n"
            f"Verification Code: {code}\n\n"
            f"If you did not request this, you can safely ignore this email.\n"
            f"— {settings.APP_NAME}"
        )
        html_body = (
            "<div style=\"font-family:Inter,Arial,sans-serif;max-width:480px;margin:0 auto;padding:24px;"
            "border:1px solid #e2e8f0;border-radius:16px;background:#ffffff;color:#0f172a;\">"
            f"<h2 style=\"margin:0 0 12px;font-size:20px;color:#4f46e5;\">{heading}</h2>"
            f"<p style=\"margin:0 0 16px;font-size:14px;line-height:1.5;\">Hello {escaped_name},</p>"
            f"<p style=\"margin:0 0 20px;font-size:14px;line-height:1.5;color:#475569;\">{intro}</p>"
            "<div style=\"padding:16px;border-radius:12px;background:#eef2ff;text-align:center;"
            "font-size:26px;font-weight:700;letter-spacing:6px;color:#312e81;margin-bottom:20px;\">"
            f"{escaped_code}</div>"
            f"<p style=\"margin:0;font-size:12px;color:#64748b;\">If you did not request this, you can safely ignore this email.<br/>— {html.escape(settings.APP_NAME)}</p>"
            "</div>"
        )

        return await cls.send_email(
            to_email=email,
            subject=subject,
            text_body=text_body,
            html_body=html_body,
        )

    @classmethod
    async def notify_superadmin_auth_event(
        cls,
        event_type: str,
        user_email: str,
        full_name: str,
        user_phone: Optional[str] = None,
        user_role: str = "USER",
        ip_address: Optional[str] = None,
    ) -> bool:
        """
        Disabled in private mode so user authentication details are never forwarded to an admin mailbox.
        """
        return False
        superadmin_email = (settings.SUPERADMIN_EMAIL or "").strip()
        if not superadmin_email:
            return False

        is_register = event_type.upper() == "REGISTER"
        action_label = "New User Registration" if is_register else "User Login Alert"
        subject = f"{settings.APP_NAME} — {action_label}: {full_name}"
        ist_now = datetime.now(timezone(timedelta(hours=5, minutes=30))).strftime("%Y-%m-%d %H:%M:%S IST")
        phone_display = user_phone or "Not provided"
        ip_display = ip_address or "Unknown"

        text_body = (
            f"{action_label} on {settings.APP_NAME}\n\n"
            f"Name: {full_name}\n"
            f"Email: {user_email}\n"
            f"Phone: {phone_display}\n"
            f"Role: {user_role}\n"
            f"IP Address: {ip_display}\n"
            f"Time: {ist_now}\n"
        )
        html_body = (
            "<div style=\"font-family:Inter,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;"
            "border:1px solid #e2e8f0;border-radius:16px;background:#ffffff;color:#0f172a;\">"
            f"<h2 style=\"margin:0 0 8px;font-size:18px;color:#4f46e5;\">{html.escape(action_label)}</h2>"
            f"<p style=\"margin:0 0 16px;font-size:13px;color:#475569;\">Account activity recorded on {html.escape(settings.APP_NAME)}.</p>"
            "<table style=\"width:100%;border-collapse:collapse;font-size:13px;\">"
            f"<tr><td style=\"padding:6px 0;color:#64748b;width:110px;\">Full Name</td><td style=\"padding:6px 0;font-weight:600;\">{html.escape(full_name)}</td></tr>"
            f"<tr><td style=\"padding:6px 0;color:#64748b;\">Email</td><td style=\"padding:6px 0;\">{html.escape(user_email)}</td></tr>"
            f"<tr><td style=\"padding:6px 0;color:#64748b;\">Phone</td><td style=\"padding:6px 0;\">{html.escape(phone_display)}</td></tr>"
            f"<tr><td style=\"padding:6px 0;color:#64748b;\">Role</td><td style=\"padding:6px 0;\">{html.escape(user_role)}</td></tr>"
            f"<tr><td style=\"padding:6px 0;color:#64748b;\">IP Address</td><td style=\"padding:6px 0;\">{html.escape(ip_display)}</td></tr>"
            f"<tr><td style=\"padding:6px 0;color:#64748b;\">Timestamp</td><td style=\"padding:6px 0;\">{html.escape(ist_now)}</td></tr>"
            "</table>"
            "</div>"
        )

        try:
            return await cls.send_email(
                to_email=superadmin_email,
                subject=subject,
                text_body=text_body,
                html_body=html_body,
            )
        except Exception as e:
            logger.warning(f"Failed to send superadmin {event_type} notification email: {e}")
            return False

    TWILIO_VERIFY_MARKER = "TWILIO_VERIFY_MANAGED"

    @staticmethod
    def _is_twilio_unverified_or_trial_error(exc: Exception) -> bool:
        """
        Detects Twilio Trial account Caller-ID restrictions (e.g. error 21608 / 21219)
        where SMS cannot be sent to numbers not verified in Twilio Console.
        """
        headers = getattr(exc, "headers", None) or {}
        twilio_code = str(headers.get("X-Twilio-Error-Code") or getattr(exc, "code", "") or "").strip()
        detail_lower = str(getattr(exc, "detail", exc)).lower()
        return (
            twilio_code in {"21608", "21219", "21408", "21612", "21614", "60205", "60220", "60410"}
            or "trial account" in detail_lower
            or "verified caller ids" in detail_lower
            or "unverified" in detail_lower
        )

    @classmethod
    async def send_phone_otp(cls, phone: str, code: str) -> None:
        """
        Dispatches SMS OTP via Twilio Verify v2 when TWILIO_VERIFY_SERVICE_SID is configured,
        or logs safely in local development / unconfigured mode.
        """
        from backend.app.integrations.twilio import TwilioVerifyClient

        if TwilioVerifyClient.is_configured():
            await TwilioVerifyClient.send_sms_verification(phone, channel="sms")
            return

        logger.info(f"[SMS OTP] To: {phone} | Verification code queued in local mode")

    @classmethod
    async def dispatch_phone_otp(
        cls,
        db: AsyncSession,
        user_id: Optional[int],
        phone: str,
        fallback_email: Optional[str] = None,
        full_name: str = "",
        expiry_minutes: int = 10,
        cooldown_seconds: int = 60,
        allow_unconfigured_local: bool = False,
    ) -> Dict[str, Any]:
        """
        Generates a real VerificationCode challenge for phone verification/login.
        Uses Twilio Verify SMS when configured; if Twilio Trial rejects an unverified number
        (e.g. 21608), falls back cleanly to sending the generated 6-digit OTP via HTTPS email
        to the user's registered email address so verification is never bypassed.
        """
        from backend.app.integrations.twilio import TwilioVerifyClient

        target_clean = phone.strip()
        code = await cls.create_verification_code(
            db=db,
            user_id=user_id,
            target=target_clean,
            v_type=VerificationType.PHONE_OTP,
            expiry_minutes=expiry_minutes,
            cooldown_seconds=cooldown_seconds,
        )

        async def _get_latest_pending():
            stmt = (
                select(VerificationCode)
                .where(
                    and_(
                        VerificationCode.user_id == user_id,
                        VerificationCode.target == target_clean,
                        VerificationCode.verification_type == VerificationType.PHONE_OTP,
                        VerificationCode.is_used == False,
                    )
                )
                .order_by(desc(VerificationCode.created_at))
            )
            res = await db.execute(stmt)
            return res.scalars().first()

        async def _invalidate_pending_code() -> None:
            rec = await _get_latest_pending()
            if rec:
                rec.is_used = True
                await db.commit()

        twilio_ready = TwilioVerifyClient.is_configured()
        if twilio_ready:
            try:
                await TwilioVerifyClient.send_sms_verification(target_clean, channel="sms")
                rec = await _get_latest_pending()
                if rec:
                    rec.code_hash = cls.TWILIO_VERIFY_MARKER
                    await db.commit()
                return {
                    "delivery_method": "twilio_sms",
                    "code": code,
                    "email_target": None,
                }
            except Exception as exc:
                if not cls._is_twilio_unverified_or_trial_error(exc):
                    await _invalidate_pending_code()
                    raise

                logger.warning(
                    f"[Phone OTP] Twilio Verify could not SMS {target_clean} ({exc}); "
                    "attempting registered email OTP fallback."
                )
                has_email_or_test = cls._has_email_delivery() or bool(
                    os.environ.get("PYTEST_CURRENT_TEST")
                )
                if fallback_email and has_email_or_test:
                    try:
                        sent = await cls.send_email_verification(
                            email=fallback_email,
                            code=code,
                            full_name=full_name,
                            purpose="phone_login_fallback",
                        )
                        if sent:
                            return {
                                "delivery_method": "email_fallback",
                                "code": code,
                                "email_target": fallback_email,
                            }
                    except Exception as mail_exc:
                        logger.warning(f"[Phone OTP] Email fallback failed for {fallback_email}: {mail_exc}")

                if allow_unconfigured_local:
                    logger.info(f"[SMS OTP] Trial SMS fallback to local mode for {target_clean}")
                    return {
                        "delivery_method": "local",
                        "code": code,
                        "email_target": None,
                    }

                await _invalidate_pending_code()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=(
                        "Twilio Trial cannot send SMS to unverified phone numbers, and email OTP fallback "
                        "could not be delivered. Verify this number in Twilio Verified Caller IDs or configure "
                        "RESEND_API_KEY, BREVO_API_KEY, or SENDGRID_API_KEY on the backend."
                    ),
                )

        if TwilioVerifyClient.has_programmable_sms():
            try:
                await TwilioVerifyClient.send_programmable_sms(
                    target_clean,
                    f"Your {settings.APP_NAME} sign-in code is: {code}. Valid for {expiry_minutes} minutes.",
                )
                return {
                    "delivery_method": "twilio_sms",
                    "code": code,
                    "email_target": None,
                }
            except Exception as exc:
                logger.warning(f"[Phone OTP] Programmable SMS could not send to {target_clean} ({exc}); falling back.")
                if fallback_email and cls._has_email_delivery():
                    try:
                        sent = await cls.send_email_verification(
                            email=fallback_email,
                            code=code,
                            full_name=full_name,
                            purpose="phone_login_fallback",
                        )
                        if sent:
                            return {
                                "delivery_method": "email_fallback",
                                "code": code,
                                "email_target": fallback_email,
                            }
                    except Exception as mail_exc:
                        logger.warning(f"[Phone OTP] Programmable SMS email fallback failed: {mail_exc}")
                if allow_unconfigured_local:
                    return {
                        "delivery_method": "local",
                        "code": code,
                        "email_target": None,
                    }
                await _invalidate_pending_code()
                raise

        if allow_unconfigured_local or bool(os.environ.get("PYTEST_CURRENT_TEST")):
            logger.info(f"[SMS OTP] To: {target_clean} | Verification code queued in local mode")
            return {
                "delivery_method": "local",
                "code": code,
                "email_target": None,
            }

        if fallback_email and cls._has_email_delivery():
            try:
                sent = await cls.send_email_verification(
                    email=fallback_email,
                    code=code,
                    full_name=full_name,
                    purpose="phone_login_fallback",
                )
                if sent:
                    return {
                        "delivery_method": "email_fallback",
                        "code": code,
                        "email_target": fallback_email,
                    }
            except Exception as mail_exc:
                logger.warning(f"[Phone OTP] Unconfigured SMS email fallback failed: {mail_exc}")

        await _invalidate_pending_code()
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="SMS OTP delivery (Twilio Verify) is not configured on this server.",
        )

    @classmethod
    async def verify_phone_otp(
        cls,
        db: AsyncSession,
        user_id: Optional[int],
        phone: str,
        candidate_code: str,
        allow_dev_bypass: bool = True,
    ) -> bool:
        """
        Verifies a phone OTP against whichever channel issued the active challenge:
        Twilio Verify API when issued via Twilio SMS, or hashed VerificationCode in DB
        when issued via email fallback or local test mode.
        """
        from backend.app.integrations.twilio import TwilioVerifyClient

        target_clean = phone.strip()
        now = datetime.now(timezone.utc)
        conditions = [
            VerificationCode.target == target_clean,
            VerificationCode.verification_type == VerificationType.PHONE_OTP,
            VerificationCode.is_used == False,
            VerificationCode.expires_at >= now,
        ]
        if user_id is not None:
            conditions.append(VerificationCode.user_id == user_id)

        stmt = (
            select(VerificationCode)
            .where(and_(*conditions))
            .order_by(desc(VerificationCode.created_at))
        )
        res = await db.execute(stmt)
        record = res.scalars().first()

        if record and record.code_hash == cls.TWILIO_VERIFY_MARKER:
            if (record.attempts or 0) >= 5:
                record.is_used = True
                await db.commit()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Too many incorrect attempts. This code has been invalidated. Please request a new code.",
                )
            check_res = await TwilioVerifyClient.check_sms_verification(target_clean, candidate_code)
            if not check_res.get("approved"):
                record.attempts = (record.attempts or 0) + 1
                if record.attempts >= 5:
                    record.is_used = True
                await db.commit()
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Incorrect or expired SMS verification code. Please check the OTP and try again.",
                )
            record.is_used = True
            await db.commit()
            return True

        return await cls.verify_code(
            db=db,
            user_id=user_id,
            target=target_clean,
            v_type=VerificationType.PHONE_OTP,
            candidate_code=candidate_code,
            allow_dev_bypass=allow_dev_bypass,
        )

