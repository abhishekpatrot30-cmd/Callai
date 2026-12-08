import asyncio
import logging
from typing import Any, Dict, Optional

from fastapi import HTTPException, status
from twilio.base.exceptions import TwilioRestException
from twilio.rest import Client

from backend.app.core.config import settings

logger = logging.getLogger(__name__)


def _is_placeholder(value: str) -> bool:
    cleaned = (value or "").strip()
    if not cleaned:
        return True
    # Reject Twilio docs sample SIDs like "VAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    if len(cleaned) > 4 and len(set(cleaned[2:].lower())) <= 1:
        return True
    return False


class TwilioVerifyClient:
    """Async-safe wrapper around Twilio Verify v2 SDK for SMS OTP send & check."""

    @staticmethod
    def _credentials() -> tuple[str, str, str]:
        account_sid = (settings.TWILIO_ACCOUNT_SID or settings.TELEPHONY_ACCOUNT_SID or "").strip()
        auth_token = (settings.TWILIO_AUTH_TOKEN or settings.TELEPHONY_AUTH_TOKEN or "").strip()
        service_sid = (settings.TWILIO_VERIFY_SERVICE_SID or "").strip()
        return account_sid, auth_token, service_sid

    @classmethod
    def is_configured(cls) -> bool:
        account_sid, auth_token, service_sid = cls._credentials()
        return (
            not _is_placeholder(account_sid)
            and bool(auth_token)
            and not _is_placeholder(service_sid)
        )

    @classmethod
    def _build_client(cls) -> tuple[Client, str]:
        account_sid, auth_token, service_sid = cls._credentials()
        if not account_sid or not auth_token or _is_placeholder(service_sid):
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Twilio Verify credentials are not configured.",
            )
        return Client(account_sid, auth_token), service_sid

    @classmethod
    def has_programmable_sms(cls) -> bool:
        account_sid, auth_token, _ = cls._credentials()
        from_num = (settings.TELEPHONY_FROM_NUMBER or "").strip()
        if not from_num or from_num == "+918000000000":
            return False
        return not _is_placeholder(account_sid) and bool(auth_token)

    @classmethod
    async def send_programmable_sms(
        cls,
        to_phone: str,
        body: str,
    ) -> Dict[str, Any]:
        """
        Dispatches an SMS directly via Twilio Programmable Messaging REST API
        when TWILIO_VERIFY_SERVICE_SID is not configured.
        """
        account_sid, auth_token, _ = cls._credentials()
        from_num = (settings.TELEPHONY_FROM_NUMBER or "").strip()
        if _is_placeholder(account_sid) or not auth_token or not from_num or from_num == "+918000000000":
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Twilio Programmable SMS credentials are not configured.",
            )

        client = Client(account_sid, auth_token)

        def _create_sms() -> Any:
            return client.messages.create(to=to_phone, from_=from_num, body=body)

        try:
            msg = await asyncio.to_thread(_create_sms)
            logger.info(f"[TWILIO SMS OTP] Sent SMS to {to_phone} (sid={msg.sid}, status={msg.status})")
            return {"sid": msg.sid, "status": msg.status, "to": to_phone}
        except TwilioRestException as exc:
            logger.warning(f"[TWILIO SMS OTP] Failed to SMS {to_phone} (code={exc.code}): {exc.msg}")
            headers = {"X-Twilio-Error-Code": str(exc.code)} if exc.code is not None else None
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Twilio SMS error: {exc.msg}",
                headers=headers,
            )

    @classmethod
    async def send_sms_verification(
        cls,
        to_phone: str,
        channel: str = "sms",
    ) -> Dict[str, Any]:
        """
        Triggers a Twilio Verify v2 verification challenge (channel='sms').
        Executes blocking SDK I/O inside a worker thread.
        """
        client, service_sid = cls._build_client()

        def _create_verification() -> Any:
            return client.verify.v2.services(service_sid).verifications.create(
                channel=channel,
                to=to_phone,
            )

        try:
            verification = await asyncio.to_thread(_create_verification)
            logger.info(
                f"[TWILIO VERIFY] Verification dispatched to {to_phone} "
                f"(sid={verification.sid}, status={verification.status})"
            )
            return {
                "sid": verification.sid,
                "service_sid": verification.service_sid,
                "to": verification.to,
                "channel": verification.channel,
                "status": verification.status,
                "valid": bool(verification.valid),
            }
        except TwilioRestException as exc:
            logger.warning(f"[TWILIO VERIFY] Failed to send OTP to {to_phone} (code={exc.code}): {exc.msg}")
            headers = {"X-Twilio-Error-Code": str(exc.code)} if exc.code is not None else None
            if exc.code == 21608:
                detail = (
                    f"Twilio Trial account cannot send SMS to unverified number {to_phone}. "
                    "Add this number to Verified Caller IDs in Twilio Console or upgrade your Twilio account."
                )
            elif exc.code == 60200:
                detail = "Invalid phone number for SMS verification. Please use E.164 format (e.g. +919876543210)."
            else:
                detail = f"Twilio SMS verification error: {exc.msg}"
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=detail,
                headers=headers,
            )

    @classmethod
    async def check_sms_verification(
        cls,
        to_phone: str,
        code: str,
    ) -> Dict[str, Any]:
        """
        Checks an OTP code against Twilio Verify v2.
        Returns approved=True when status == 'approved' and valid is True.
        """
        client, service_sid = cls._build_client()
        cleaned_code = code.strip()

        def _check_verification() -> Any:
            return client.verify.v2.services(service_sid).verification_checks.create(
                to=to_phone,
                code=cleaned_code,
            )

        try:
            check = await asyncio.to_thread(_check_verification)
            is_approved = check.status == "approved" and bool(check.valid)
            return {
                "sid": check.sid,
                "service_sid": check.service_sid,
                "to": check.to,
                "channel": check.channel,
                "status": check.status,
                "valid": bool(check.valid),
                "approved": is_approved,
            }
        except TwilioRestException as exc:
            logger.warning(f"[TWILIO VERIFY] Verification check failed for {to_phone}: {exc.msg}")
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Verification code has expired, been used, or is invalid.",
            )
