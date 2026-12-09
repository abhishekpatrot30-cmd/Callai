import os
import hmac
import hashlib
import json
import uuid
import logging
from datetime import datetime, timedelta, timezone
from typing import Dict, Any, Optional, Tuple
from urllib.parse import urlencode
from backend.app.core.config import settings

logger = logging.getLogger(__name__)

# Twilio error codes representing permanent non-retryable failures
PERMANENT_TWILIO_ERROR_CODES = {
    21211,  # Invalid 'To' Phone Number
    21214,  # 'To' phone number cannot be reached
    21217,  # Phone number does not appear to be valid
    21219,  # 'To' phone number not verified (trial account)
    21408,  # Permission to enable an SMS/Voice region not enabled
    21610,  # Attempt to send to unsubscribed recipient (STOP / opt-out)
    21612,  # The 'To' phone number is not currently reachable via carrier
    21614,  # 'To' number is not a valid mobile/callable number
    20003,  # Authentication error / invalid credentials
    20404,  # Resource not found
}


def classify_twilio_failure(status_code: int, response_text: str) -> Tuple[bool, str, Optional[str]]:
    """
    Classifies a Twilio HTTP error response as permanent (non-retryable) vs temporary (retryable).
    Returns (is_permanent, normalized_error_message, error_code_str).
    """
    error_code: Optional[int] = None
    message = response_text[:400]
    try:
        parsed = json.loads(response_text)
        if isinstance(parsed, dict):
            raw_code = parsed.get("code")
            if raw_code is not None:
                error_code = int(raw_code)
            if parsed.get("message"):
                message = str(parsed["message"])[:400]
    except (ValueError, TypeError):
        pass

    if error_code in PERMANENT_TWILIO_ERROR_CODES:
        return True, f"Twilio permanent error ({error_code}): {message}", str(error_code)

    if status_code in (400, 401, 403, 404, 422):
        return True, f"Twilio rejected request ({status_code}): {message}", str(error_code) if error_code else str(status_code)

    if status_code == 429 or status_code >= 500:
        return False, f"Twilio temporary error ({status_code}): {message}", str(error_code) if error_code else str(status_code)

    return False, f"Twilio unexpected status ({status_code}): {message}", str(error_code) if error_code else str(status_code)


class TelephonyService:
    @staticmethod
    def resolve_twilio_credentials() -> tuple[str, str, str]:
        """Resolves Twilio credentials from either TELEPHONY_* or TWILIO_* settings."""
        sid = (settings.TELEPHONY_ACCOUNT_SID or settings.TWILIO_ACCOUNT_SID or "").strip()
        token = (settings.TELEPHONY_AUTH_TOKEN or settings.TWILIO_AUTH_TOKEN or "").strip()
        from_number = (settings.TELEPHONY_FROM_NUMBER or "").strip()
        return sid, token, from_number

    @staticmethod
    def sign_twiml_access(schedule_id: int, expires: int) -> str:
        payload = f"twiml:{schedule_id}:{expires}".encode("utf-8")
        secret = (settings.TELEPHONY_WEBHOOK_SECRET or settings.SECRET_KEY).encode("utf-8")
        return hmac.new(secret, payload, hashlib.sha256).hexdigest()

    @staticmethod
    def sign_generic_twiml_access(msg: str, language: str, voice: str, expires: int) -> str:
        payload = f"twiml_generic:{msg}:{language}:{voice}:{expires}".encode("utf-8")
        secret = (settings.TELEPHONY_WEBHOOK_SECRET or settings.SECRET_KEY).encode("utf-8")
        return hmac.new(secret, payload, hashlib.sha256).hexdigest()

    @staticmethod
    def get_public_base_url() -> str:
        """Returns the externally reachable backend URL for Twilio TwiML and StatusCallback."""
        base = (
            settings.BACKEND_PUBLIC_URL
            or os.getenv("RENDER_EXTERNAL_URL", "")
            or settings.FRONTEND_URL
            or "http://127.0.0.1:8000"
        ).strip()
        return base.rstrip("/")

    @staticmethod
    async def initiate_call(
        to_phone: str,
        message_text: str,
        voice_id: str = "alloy",
        callback_url: str = "",
        language: str = "en",
        schedule_id: Optional[int] = None,
        status_callback_url: str = "",
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Dispatches outbound telephony call using configured provider (Twilio or Mock fallback).
        Distinguishes permanent vs temporary failures so callers never retry invalid/opted-out calls.
        """
        provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()
        is_test_mode = settings.APP_ENV.lower() in ("test", "testing") or bool(os.environ.get("PYTEST_CURRENT_TEST"))
        account_sid, auth_token, from_number = TelephonyService.resolve_twilio_credentials()

        if provider == "twilio" and not is_test_mode:
            if not account_sid or not auth_token or not from_number:
                if settings.APP_ENV.lower() == "production":
                    return {
                        "success": False,
                        "status": "FAILED",
                        "error": "Twilio credentials or TELEPHONY_FROM_NUMBER are not configured.",
                        "provider": "twilio",
                        "retryable": False,
                        "permanent": True,
                        "error_code": "CONFIG_MISSING",
                    }
                logger.warning("Twilio credentials missing in non-production; falling back to mock telephony.")
            else:
                try:
                    import httpx

                    base_url = TelephonyService.get_public_base_url()
                    api_prefix = settings.API_V1_STR.rstrip("/")
                    if callback_url:
                        twiml_url = callback_url
                    elif schedule_id is not None:
                        twiml_expires = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
                        twiml_sig = TelephonyService.sign_twiml_access(schedule_id, twiml_expires)
                        twiml_url = (
                            f"{base_url}{api_prefix}/webhooks/telephony/twiml/{schedule_id}"
                            f"?expires={twiml_expires}&sig={twiml_sig}"
                        )
                    else:
                        msg_slice = (message_text or "")[:500]
                        lang_val = language or "en"
                        voice_val = voice_id or "alloy"
                        twiml_expires = int((datetime.now(timezone.utc) + timedelta(minutes=30)).timestamp())
                        twiml_sig = TelephonyService.sign_generic_twiml_access(
                            msg_slice, lang_val, voice_val, twiml_expires
                        )
                        qs = urlencode({
                            "msg": msg_slice,
                            "language": lang_val,
                            "voice": voice_val,
                            "expires": twiml_expires,
                            "sig": twiml_sig,
                        })
                        twiml_url = f"{base_url}{api_prefix}/webhooks/telephony/twiml?{qs}"

                    webhook_url = status_callback_url or f"{base_url}{api_prefix}/webhooks/telephony/callback"

                    auth = (account_sid, auth_token)
                    url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Calls.json"
                    data = [
                        ("To", to_phone),
                        ("From", from_number),
                        ("Url", twiml_url),
                        ("StatusCallback", webhook_url),
                        ("StatusCallbackMethod", "POST"),
                        ("StatusCallbackEvent", "initiated"),
                        ("StatusCallbackEvent", "ringing"),
                        ("StatusCallbackEvent", "answered"),
                        ("StatusCallbackEvent", "completed"),
                    ]
                    headers = {"Content-Type": "application/x-www-form-urlencoded"}
                    if idempotency_key:
                        headers["Idempotency-Key"] = idempotency_key[:128]

                    async with httpx.AsyncClient(timeout=15.0) as client:
                        resp = await client.post(url, content=urlencode(data), auth=auth, headers=headers)
                        if resp.status_code in (200, 201):
                            call_data = resp.json()
                            return {
                                "success": True,
                                "call_sid": call_data.get("sid"),
                                "status": "QUEUED",
                                "provider": "twilio",
                                "retryable": False,
                                "permanent": False,
                            }
                        is_permanent, err_msg, err_code = classify_twilio_failure(resp.status_code, resp.text)
                        logger.error(f"Twilio API error ({resp.status_code}, permanent={is_permanent}): {err_msg}")
                        return {
                            "success": False,
                            "status": "FAILED",
                            "error": err_msg,
                            "provider": "twilio",
                            "retryable": not is_permanent,
                            "permanent": is_permanent,
                            "error_code": err_code,
                        }
                except Exception as e:
                    logger.error(f"Twilio call dispatch exception: {e}")
                    return {
                        "success": False,
                        "status": "FAILED",
                        "error": f"Twilio dispatch exception: {e}",
                        "provider": "twilio",
                        "retryable": True,
                        "permanent": False,
                        "error_code": "NETWORK_EXCEPTION",
                    }

        # Reliable Mock Provider for development / pilot verification
        if idempotency_key:
            deterministic_suffix = uuid.uuid5(uuid.NAMESPACE_OID, idempotency_key).hex[:24]
            mock_sid = f"CA_{deterministic_suffix}"
        else:
            mock_sid = f"CA_{uuid.uuid4().hex[:24]}"
        return {
            "success": True,
            "call_sid": mock_sid,
            "status": "QUEUED",
            "provider": "mock",
            "retryable": False,
            "permanent": False,
        }

    @staticmethod
    async def send_sms(
        to_phone: str,
        body: str,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Dispatches outbound SMS via Twilio Messages API or mock fallback in dev/test."""
        provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()
        is_test_mode = settings.APP_ENV.lower() in ("test", "testing") or bool(os.environ.get("PYTEST_CURRENT_TEST"))
        account_sid, auth_token, from_number = TelephonyService.resolve_twilio_credentials()

        if provider == "twilio" and not is_test_mode and account_sid and auth_token and from_number:
            try:
                import httpx

                url = f"https://api.twilio.com/2010-04-01/Accounts/{account_sid}/Messages.json"
                data = {"To": to_phone, "From": from_number, "Body": (body or "")[:1600]}
                headers = {"Idempotency-Key": idempotency_key[:128]} if idempotency_key else {}
                async with httpx.AsyncClient(timeout=15.0) as client:
                    resp = await client.post(url, data=data, auth=(account_sid, auth_token), headers=headers)
                    if resp.status_code in (200, 201):
                        payload = resp.json()
                        return {"success": True, "message_sid": payload.get("sid"), "provider": "twilio", "status": "SENT"}
                    is_perm, err_msg, _ = classify_twilio_failure(resp.status_code, resp.text)
                    return {"success": False, "error": err_msg, "permanent": is_perm, "provider": "twilio", "status": "FAILED"}
            except Exception as exc:
                return {"success": False, "error": str(exc), "permanent": False, "provider": "twilio", "status": "FAILED"}

        mock_sid = f"SM_{uuid.uuid4().hex[:24]}"
        return {"success": True, "message_sid": mock_sid, "provider": "mock", "status": "MOCKED"}
