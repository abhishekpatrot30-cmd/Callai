import logging
import os
import re
from datetime import datetime, timezone, timedelta
from typing import Optional
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, or_

from backend.app.core.database import get_db
from backend.app.core.rate_limit import rate_limit_dependency
from backend.app.core.security import (
    verify_password,
    get_password_hash,
    create_access_token,
    create_refresh_token,
    decode_token
)
from backend.app.core.config import settings
from backend.app.api.deps import REFRESH_COOKIE_NAME, get_current_user
from backend.app.models.user import User, UserRole, UserStatus
from backend.app.models.verification import VerificationType
from backend.app.schemas.auth import (
    UserRegister,
    UserLogin,
    TokenResponse,
    TokenRefreshRequest,
    EmailVerificationRequest,
    ResendEmailVerificationRequest,
    PhoneVerificationRequest,
    ResendPhoneOtpRequest,
    ForgotPasswordRequest,
    ResetPasswordConfirmRequest,
    OnboardingRequest,
    OtpLoginRequest,
    OtpLoginVerifyRequest,
    GoogleOAuthRequest,
)
from backend.app.services.audit_service import AuditService
from backend.app.services.communication_service import CommunicationService

logger = logging.getLogger(__name__)
router = APIRouter()


async def _ensure_user_phone_route(
    db: AsyncSession,
    user: User,
    *,
    is_active_override: Optional[bool] = None,
) -> None:
    """Automatically connects the authenticated user's personal or server Twilio line for inbound AI handling & live display."""
    server_from = (settings.TELEPHONY_FROM_NUMBER or "").strip()
    if server_from == "+918000000000":
        server_from = ""
    raw_target = (user.phone or "").strip() or (server_from if is_active_override else "")
    if not raw_target:
        return
    try:
        from backend.app.models.intelligence import InboundRoute
        from backend.app.schemas.contact import normalize_phone_number
        from backend.app.core.languages import normalize_language_code

        norm_phone = normalize_phone_number(raw_target)
        existing = (
            await db.execute(select(InboundRoute).where(InboundRoute.user_id == user.id))
        ).scalars().first()
        if existing:
            changed = False
            if not existing.handoff_phone_number:
                existing.handoff_phone_number = norm_phone
                changed = True
            if is_active_override is not None and existing.is_active != is_active_override:
                existing.is_active = is_active_override
                changed = True
            if changed:
                await db.commit()
            return

        taken = (
            await db.execute(select(InboundRoute).where(InboundRoute.phone_number == norm_phone))
        ).scalars().first()
        if taken:
            return

        route = InboundRoute(
            user_id=user.id,
            phone_number=norm_phone,
            language=normalize_language_code(user.preferred_language or "en"),
            handoff_phone_number=norm_phone,
            answer_mode="AI_AFTER_RING",
            ring_timeout_seconds=15,
            voicemail_enabled=True,
            enable_recording=False,
            ai_disclosure_enabled=True,
            is_active=True if is_active_override is None else bool(is_active_override),
        )
        db.add(route)
        await db.commit()
    except Exception as exc:
        logger.debug("Auto-link user phone route skipped for user %s: %s", user.id, exc)


def _is_secure_cookie_request(request: Request) -> bool:
    if settings.COOKIE_SECURE or settings.FORCE_HTTPS or settings.APP_ENV.lower() == "production":
        return True
    if request.url.scheme == "https":
        return True
    if settings.TRUST_PROXY_HEADERS and (request.headers.get("X-Forwarded-Proto") or "").lower() == "https":
        return True
    return False


def _set_auth_cookies(
    response: Response,
    request: Request,
    access_token: str,
    refresh_token: str,
    refresh_days: Optional[int] = None,
) -> None:
    secure = _is_secure_cookie_request(request)
    response.set_cookie(
        key=REFRESH_COOKIE_NAME,
        value=refresh_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        path="/api/v1/auth/refresh",
        max_age=(refresh_days or settings.REFRESH_TOKEN_EXPIRE_DAYS) * 86400,
    )


def _clear_auth_cookies(response: Response) -> None:
    response.delete_cookie(key=REFRESH_COOKIE_NAME, path="/api/v1/auth/refresh")

def normalize_phone(phone: Optional[str]) -> Optional[str]:
    """Standardize Indian and international phone numbers into E.164-style format."""
    if not phone:
        return None
    cleaned = re.sub(r"[\s\-\(\)]", "", phone.strip())
    if not cleaned:
        return None
    if cleaned.startswith("+"):
        return cleaned if len(cleaned) > 1 else None
    if len(cleaned) == 10 and cleaned.isdigit():
        return f"+91{cleaned}"
    if cleaned.startswith("0") and len(cleaned) == 11 and cleaned.isdigit():
        return f"+91{cleaned[1:]}"
    if cleaned.startswith("91") and len(cleaned) == 12 and cleaned.isdigit():
        return f"+{cleaned}"
    return f"+{cleaned}"

def serialize_user(user: User) -> dict:
    """Format user data for API responses (always user-scoped, no admin UI roles)."""
    return {
        "id": user.id,
        "email": user.email,
        "phone": user.phone,
        "full_name": user.full_name,
        "role": "user",
        "custom_role": None,
        "allowed_modules": None,
        "status": user.status.value if hasattr(user.status, "value") else str(user.status),
        "is_verified": user.is_verified,
        "email_verified": getattr(user, "email_verified", False),
        "phone_verified": getattr(user, "phone_verified", False),
        "onboarding_completed": getattr(user, "onboarding_completed", False),
        "preferred_language": user.preferred_language,
        "preferred_voice": getattr(user, "preferred_voice", "alloy"),
        "timezone": user.timezone,
        "notification_preferences": user.notification_preferences,
        "allow_profile_sharing": getattr(user, "allow_profile_sharing", False),
        "created_at": user.created_at.isoformat() if user.created_at else None,
        "last_login_at": user.last_login_at.isoformat() if user.last_login_at else None
    }

@router.post(
    "/register",
    response_model=TokenResponse,
    status_code=status.HTTP_201_CREATED,
    dependencies=[Depends(rate_limit_dependency("auth_register", max_requests=5, window_seconds=60))],
)
async def register(
    user_in: UserRegister,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    # 1. Duplicate email check
    email_clean = user_in.email.strip().lower()
    res_email = await db.execute(select(User).where(User.email == email_clean))
    if res_email.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="An account with this email address already exists."
        )

    # 2. Duplicate phone check
    norm_phone = normalize_phone(user_in.phone)
    if norm_phone:
        res_phone = await db.execute(select(User).where(User.phone == norm_phone))
        if res_phone.scalars().first():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="An account with this mobile number already exists."
            )

    now = datetime.now(timezone.utc)
    new_user = User(
        email=email_clean,
        phone=norm_phone,
        hashed_password=get_password_hash(user_in.password),
        full_name=user_in.full_name.strip(),
        preferred_language=user_in.preferred_language,
        preferred_voice=user_in.preferred_voice or "alloy",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=False,
        email_verified=False,
        phone_verified=False,
        onboarding_completed=False,
        created_at=now,
        last_login_at=now
    )
    db.add(new_user)
    await db.commit()
    await db.refresh(new_user)

    # 3. Create initial email verification code & phone OTP (dispatch email in background for instant signup speed)
    try:
        email_code = await CommunicationService.create_verification_code(
            db=db,
            user_id=new_user.id,
            target=new_user.email,
            v_type=VerificationType.EMAIL_VERIFICATION,
            expiry_minutes=15,
            cooldown_seconds=0
        )

        async def _send_reg_email_bg(to_email: str, code_val: str, name_val: str) -> None:
            try:
                await CommunicationService.send_email_verification(to_email, code_val, name_val)
            except Exception as bg_exc:
                logger.warning("Background verification email dispatch note for %s: %s", to_email, bg_exc)

        background_tasks.add_task(_send_reg_email_bg, new_user.email, email_code, new_user.full_name)

        if new_user.phone:
            await CommunicationService.dispatch_phone_otp(
                db=db,
                user_id=new_user.id,
                phone=new_user.phone,
                fallback_email=new_user.email,
                full_name=new_user.full_name,
                expiry_minutes=10,
                cooldown_seconds=0,
                allow_unconfigured_local=True,
            )
    except Exception as e:
        # Non-fatal if notification dispatch encounters an error during test/mock
        logger.warning(f"Failed to dispatch initial verification code: {e}")

    await AuditService.log_action(
        db=db,
        action="USER_REGISTERED",
        actor_id=new_user.id,
        actor_email=new_user.email,
        target_type="USER",
        target_id=str(new_user.id),
        details="User registered account successfully"
    )

    tv = getattr(new_user, "token_version", 1) or 1
    access_token = create_access_token({"sub": str(new_user.id), "role": new_user.role.value, "tv": tv})
    refresh_token = create_refresh_token({"sub": str(new_user.id), "tv": tv})
    _set_auth_cookies(response, request, access_token, refresh_token)

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(new_user)
    )

@router.post(
    "/login",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("auth_login", max_requests=10, window_seconds=60))],
)
async def login(
    credentials: UserLogin,
    request: Request,
    response: Response,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
):
    # Support either 'identifier' (which can be email or phone) or legacy 'email'
    raw_id = (credentials.identifier or credentials.email or "").strip()
    if not raw_id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email address or mobile number is required."
        )

    user: Optional[User] = None
    if "@" in raw_id:
        res = await db.execute(select(User).where(User.email == raw_id.lower()))
        user = res.scalars().first()
    else:
        # Check by phone (raw and normalized)
        norm_phone = normalize_phone(raw_id)
        res = await db.execute(select(User).where(or_(User.phone == raw_id, User.phone == norm_phone)))
        user = res.scalars().first()

    if not user or not verify_password(credentials.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email, mobile number, or password.",
            headers={"WWW-Authenticate": "Bearer"}
        )

    if user.status == UserStatus.SUSPENDED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been suspended. Please contact support."
        )

    user.last_login_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(user)
    await _ensure_user_phone_route(db, user)

    # If remember_me is true, issue extended refresh token
    refresh_delta = timedelta(days=30) if credentials.remember_me else None
    tv = getattr(user, "token_version", 1) or 1

    access_token = create_access_token({"sub": str(user.id), "role": user.role.value, "tv": tv})
    refresh_token = create_refresh_token({"sub": str(user.id), "tv": tv}, expires_delta=refresh_delta)
    _set_auth_cookies(
        response,
        request,
        access_token,
        refresh_token,
        refresh_days=30 if credentials.remember_me else None,
    )

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(user)
    )

@router.post(
    "/refresh",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("auth_refresh", max_requests=20, window_seconds=60))],
)
async def refresh_token(
    request: Request,
    response: Response,
    payload_in: Optional[TokenRefreshRequest] = None,
    db: AsyncSession = Depends(get_db),
):
    raw_refresh = (payload_in.refresh_token if payload_in and payload_in.refresh_token else None) or request.cookies.get(REFRESH_COOKIE_NAME)
    if not raw_refresh:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing refresh token."
        )

    payload = decode_token(raw_refresh)
    if not payload or payload.get("type") != "refresh":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token."
        )

    user_id_str = payload.get("sub")
    if not user_id_str:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token."
        )
    try:
        user_id = int(user_id_str)
    except (TypeError, ValueError):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid refresh token."
        )

    res = await db.execute(select(User).where(User.id == user_id))
    user = res.scalars().first()

    if not user or user.status == UserStatus.SUSPENDED:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account inactive or not found."
        )

    user_tv = getattr(user, "token_version", 1) or 1
    token_tv = payload.get("tv")
    if token_tv is not None and token_tv != user_tv:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Refresh token has been revoked. Please log in again."
        )

    access_token = create_access_token({"sub": str(user.id), "role": user.role.value, "tv": user_tv})
    new_refresh = create_refresh_token({"sub": str(user.id), "tv": user_tv})
    _set_auth_cookies(response, request, access_token, new_refresh)

    return TokenResponse(
        access_token=access_token,
        refresh_token=new_refresh,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(user)
    )

@router.post(
    "/verify-email",
    dependencies=[Depends(rate_limit_dependency("auth_verify_email", max_requests=10, window_seconds=60))],
)
async def verify_email(payload: EmailVerificationRequest, db: AsyncSession = Depends(get_db)):
    email_clean = payload.email.strip().lower()
    res = await db.execute(select(User).where(User.email == email_clean))
    user = res.scalars().first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User account not found.")

    await CommunicationService.verify_code(
        db=db,
        user_id=user.id,
        target=email_clean,
        v_type=VerificationType.EMAIL_VERIFICATION,
        candidate_code=payload.code
    )

    user.email_verified = True
    user.is_verified = True
    await db.commit()
    await db.refresh(user)

    await AuditService.log_action(
        db=db,
        action="EMAIL_VERIFIED",
        actor_id=user.id,
        actor_email=user.email,
        target_type="USER",
        target_id=str(user.id),
        details="User verified email address"
    )

    return {
        "message": "Email address verified successfully.",
        "email_verified": True,
        "user": serialize_user(user)
    }

@router.post(
    "/resend-email-verification",
    dependencies=[Depends(rate_limit_dependency("auth_resend_email", max_requests=5, window_seconds=60))],
)
async def resend_email_verification(payload: ResendEmailVerificationRequest, db: AsyncSession = Depends(get_db)):
    email_clean = payload.email.strip().lower()
    res = await db.execute(select(User).where(User.email == email_clean))
    user = res.scalars().first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User account not found.")

    if getattr(user, "email_verified", False):
        return {"message": "Email is already verified."}

    is_test = bool(os.environ.get("PYTEST_CURRENT_TEST"))
    is_dev = getattr(settings, "APP_ENV", "development").lower() != "production"
    expose_dev_code = is_dev and (
        bool(getattr(settings, "ALLOW_DEV_OTP_BYPASS", False))
        or is_test
    )
    code = await CommunicationService.create_verification_code(
        db=db,
        user_id=user.id,
        target=email_clean,
        v_type=VerificationType.EMAIL_VERIFICATION,
        expiry_minutes=15,
        cooldown_seconds=0 if (is_dev or is_test) else 30
    )
    try:
        sent = await CommunicationService.send_email_verification(user.email, code, user.full_name)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Could not deliver verification email right now: {exc}",
        ) from exc

    if not sent and not os.environ.get("PYTEST_CURRENT_TEST") and not expose_dev_code:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Email verification delivery is not configured (set RESEND_API_KEY, BREVO_API_KEY, or SENDGRID_API_KEY).",
        )

    msg = "A new verification code has been dispatched to your email."
    if expose_dev_code:
        msg = f"A new verification code has been dispatched to your email. (Verification Code: {code})"

    return {
        "message": msg,
        "dev_code": code if expose_dev_code else None
    }

@router.post(
    "/verify-phone",
    dependencies=[Depends(rate_limit_dependency("auth_verify_phone", max_requests=10, window_seconds=60))],
)
async def verify_phone(payload: PhoneVerificationRequest, db: AsyncSession = Depends(get_db)):
    norm_phone = normalize_phone(payload.phone)
    res = await db.execute(select(User).where(or_(User.phone == payload.phone.strip(), User.phone == norm_phone)))
    user = res.scalars().first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User with this phone number not found.")

    target_phone = user.phone or norm_phone or payload.phone.strip()
    await CommunicationService.verify_phone_otp(
        db=db,
        user_id=user.id,
        phone=target_phone,
        candidate_code=payload.code,
        allow_dev_bypass=True,
    )

    user.phone_verified = True
    await db.commit()
    await db.refresh(user)

    await AuditService.log_action(
        db=db,
        action="PHONE_VERIFIED",
        actor_id=user.id,
        actor_email=user.email,
        target_type="USER",
        target_id=str(user.id),
        details="User verified mobile number"
    )

    return {
        "message": "Mobile number verified successfully.",
        "phone_verified": True,
        "user": serialize_user(user)
    }

@router.post(
    "/resend-phone-otp",
    dependencies=[Depends(rate_limit_dependency("auth_resend_phone", max_requests=5, window_seconds=60))],
)
async def resend_phone_otp(payload: ResendPhoneOtpRequest, db: AsyncSession = Depends(get_db)):
    norm_phone = normalize_phone(payload.phone)
    res = await db.execute(select(User).where(or_(User.phone == payload.phone.strip(), User.phone == norm_phone)))
    user = res.scalars().first()
    if not user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User with this phone number not found.")

    is_test = bool(os.environ.get("PYTEST_CURRENT_TEST"))
    is_dev = getattr(settings, "APP_ENV", "development").lower() != "production"
    expose_dev_code = is_dev and (
        bool(getattr(settings, "ALLOW_DEV_OTP_BYPASS", False))
        or is_test
    )
    target_phone = user.phone or norm_phone or payload.phone.strip()
    dispatch = await CommunicationService.dispatch_phone_otp(
        db=db,
        user_id=user.id,
        phone=target_phone,
        fallback_email=user.email,
        full_name=user.full_name,
        expiry_minutes=10,
        cooldown_seconds=0 if (is_dev or is_test) else 30,
        allow_unconfigured_local=is_dev,
    )
    delivery_method = dispatch["delivery_method"]
    code = dispatch["code"]

    if delivery_method == "email_fallback":
        msg = (
            f"Twilio Trial SMS cannot reach unverified numbers, so a new 6-digit OTP was emailed to "
            f"{_mask_otp_target('google', user.email)}."
        )
        return {"message": msg, "delivery_method": delivery_method, "dev_code": None}

    if delivery_method == "twilio_sms":
        msg = "A new verification OTP has been dispatched via SMS to your mobile number."
        return {"message": msg, "delivery_method": delivery_method, "dev_code": None}

    msg = "A new verification OTP has been dispatched to your mobile number."
    if expose_dev_code:
        msg = f"A new verification OTP has been dispatched to your mobile number. (OTP: {code})"

    return {
        "message": msg,
        "delivery_method": delivery_method,
        "dev_code": code if expose_dev_code else None
    }

@router.post(
    "/forgot-password",
    dependencies=[Depends(rate_limit_dependency("auth_forgot_pw", max_requests=5, window_seconds=60))],
)
async def forgot_password(payload: ForgotPasswordRequest, db: AsyncSession = Depends(get_db)):
    raw_id = payload.identifier.strip()
    user: Optional[User] = None

    if "@" in raw_id:
        res = await db.execute(select(User).where(User.email == raw_id.lower()))
        user = res.scalars().first()
    else:
        norm_phone = normalize_phone(raw_id)
        res = await db.execute(select(User).where(or_(User.phone == raw_id, User.phone == norm_phone)))
        user = res.scalars().first()

    if user:
        target = user.email if "@" in raw_id else (user.phone or user.email)
        is_test = bool(os.environ.get("PYTEST_CURRENT_TEST"))
        is_dev = getattr(settings, "APP_ENV", "development").lower() != "production"
        try:
            code = await CommunicationService.create_verification_code(
                db=db,
                user_id=user.id,
                target=target,
                v_type=VerificationType.PASSWORD_RESET,
                expiry_minutes=15,
                cooldown_seconds=0 if (is_dev or is_test) else 30
            )
            if "@" in target:
                await CommunicationService.send_email_verification(
                    target, code, user.full_name, purpose="password_reset"
                )
            else:
                await CommunicationService.send_phone_otp(target, code)
        except HTTPException:
            # Re-raise rate limit cooldown
            raise
        except Exception as e:
            logger.warning(f"Failed to dispatch password reset code: {e}")

    return {
        "message": "If an account matches this identifier, a password reset verification code has been dispatched."
    }

@router.post(
    "/reset-password",
    dependencies=[Depends(rate_limit_dependency("auth_reset_pw", max_requests=5, window_seconds=60))],
)
async def reset_password_confirm(payload: ResetPasswordConfirmRequest, db: AsyncSession = Depends(get_db)):
    raw_id = payload.identifier.strip()
    user: Optional[User] = None

    if "@" in raw_id:
        res = await db.execute(select(User).where(User.email == raw_id.lower()))
        user = res.scalars().first()
    else:
        norm_phone = normalize_phone(raw_id)
        res = await db.execute(select(User).where(or_(User.phone == raw_id, User.phone == norm_phone)))
        user = res.scalars().first()

    if not user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid account identifier or reset code."
        )

    target = user.email if "@" in raw_id else (user.phone or user.email)

    await CommunicationService.verify_code(
        db=db,
        user_id=user.id,
        target=target,
        v_type=VerificationType.PASSWORD_RESET,
        candidate_code=payload.code
    )

    user.hashed_password = get_password_hash(payload.new_password)
    user.token_version = (getattr(user, "token_version", 1) or 1) + 1
    await db.commit()

    await AuditService.log_action(
        db=db,
        action="PASSWORD_RESET_COMPLETED",
        actor_id=user.id,
        actor_email=user.email,
        target_type="USER",
        target_id=str(user.id),
        details="User successfully reset their password via verification code"
    )

    return {"message": "Password reset successfully. You can now log in with your new credentials."}

@router.post("/onboarding")
async def complete_onboarding(
    payload: OnboardingRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    from backend.app.models.assistant import UserPreference
    from backend.app.models.consent import ConsentRecord

    current_user.preferred_language = payload.preferred_language
    current_user.preferred_voice = payload.preferred_voice
    current_user.onboarding_completed = True

    if payload.allow_profile_sharing is not None:
        current_user.allow_profile_sharing = payload.allow_profile_sharing

    if payload.timezone and payload.timezone.strip():
        tz_clean = payload.timezone.strip()
        current_user.timezone = (
            "Asia/Kolkata"
            if tz_clean.upper() in ("IST", "INDIA STANDARD TIME", "INDIA STANDARD TIME (IST)")
            else tz_clean
        )

    if payload.phone and payload.phone.strip():
        norm_phone = normalize_phone(payload.phone)
        if norm_phone:
            conflict = (
                await db.execute(
                    select(User).where(User.phone == norm_phone, User.id != current_user.id)
                )
            ).scalars().first()
            if conflict:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="This phone number is already linked to another CallMate AI account.",
                )
            current_user.phone = norm_phone

    pref = (
        await db.execute(select(UserPreference).where(UserPreference.user_id == current_user.id))
    ).scalars().first()
    if not pref:
        pref = UserPreference(
            user_id=current_user.id,
            assistant_name="CallMate",
            preferred_language=payload.preferred_language,
            preferred_voice=payload.preferred_voice,
            timezone=current_user.timezone or "Asia/Kolkata",
            custom_instructions=(payload.ai_instructions or "").strip() or None,
        )
        db.add(pref)
    else:
        pref.preferred_language = payload.preferred_language
        pref.preferred_voice = payload.preferred_voice
        if payload.timezone:
            pref.timezone = current_user.timezone or pref.timezone
        if payload.ai_instructions is not None:
            pref.custom_instructions = payload.ai_instructions.strip() or None

    consent_phone = current_user.phone or current_user.email
    client_ip = request.client.host if request.client else None
    for flag, ctype, note in (
        (
            payload.allow_ai_call_answering,
            "AI_INCOMING_ANSWERING",
            "User granted permission during onboarding for CallMate AI to answer unanswered incoming calls.",
        ),
        (
            payload.allow_contacts_access,
            "CONTACTS_PERSONALIZATION",
            "User granted permission during onboarding to store and use contacts for personalized AI call handling.",
        ),
    ):
        if flag is not None and consent_phone:
            db.add(
                ConsentRecord(
                    user_id=current_user.id,
                    phone_number=consent_phone[:32],
                    consent_type=ctype,
                    status="GRANTED" if flag else "REVOKED",
                    consent_channel="WEB_PORTAL",
                    ip_address=client_ip,
                    proof_notes=note,
                )
            )

    await db.commit()
    await db.refresh(current_user)
    await _ensure_user_phone_route(
        db,
        current_user,
        is_active_override=payload.allow_ai_call_answering,
    )

    await AuditService.log_action(
        db=db,
        action="ONBOARDING_COMPLETED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="USER",
        target_id=str(current_user.id),
        details=(
            f"User completed onboarding with language={payload.preferred_language}, "
            f"voice={payload.preferred_voice}, profile_sharing={current_user.allow_profile_sharing}, "
            f"ai_answering={payload.allow_ai_call_answering}"
        ),
    )

    return {
        "message": "Onboarding completed successfully.",
        "user": serialize_user(current_user)
    }

@router.post("/logout")
async def logout_user(
    response: Response,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Revokes active user JWT sessions, clears cookies, and logs termination."""
    current_user.token_version = (getattr(current_user, "token_version", 1) or 1) + 1
    await db.commit()
    await AuditService.log_action(
        db=db,
        action="USER_LOGOUT",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="USER",
        target_id=str(current_user.id),
        details="User logged out and revoked active tokens",
    )
    _clear_auth_cookies(response)
    return {"message": "Successfully logged out."}


async def _find_user_by_phone(db: AsyncSession, raw_phone: str) -> Optional[User]:
    cleaned = raw_phone.strip()
    norm_phone = normalize_phone(cleaned)
    digits = re.sub(r"\D", "", norm_phone or cleaned)
    stmt = select(User).where(or_(User.phone == cleaned, User.phone == norm_phone))
    user = (await db.execute(stmt)).scalars().first()
    if user:
        return user
    if len(digits) >= 10:
        suffix = digits[-10:]
        matches = (
            await db.execute(select(User).where(User.phone.ilike(f"%{suffix}")).limit(2))
        ).scalars().all()
        if len(matches) == 1:
            return matches[0]
    return None


def _mask_otp_target(channel: str, value: str) -> str:
    if channel == "google" and "@" in value:
        local, domain = value.split("@", 1)
        prefix = local[:2] if len(local) >= 2 else local[:1]
        return f"{prefix}***@{domain}"
    cleaned = value.strip()
    if len(cleaned) >= 4:
        return f"{'*' * max(4, len(cleaned) - 4)}{cleaned[-4:]}"
    return cleaned


@router.post(
    "/otp-login/request",
    dependencies=[Depends(rate_limit_dependency("auth_otp_login_req", max_requests=15, window_seconds=60))],
)
async def request_otp_login(
    payload: OtpLoginRequest,
    db: AsyncSession = Depends(get_db),
):
    """Generates and dispatches a real 6-digit OTP to the user's Google email or mobile number for login."""
    channel = payload.channel
    raw_id = payload.identifier.strip()
    is_test = bool(os.environ.get("PYTEST_CURRENT_TEST"))
    is_dev = getattr(settings, "APP_ENV", "development").lower() != "production"

    if channel in ("google", "email"):
        email_clean = raw_id.lower()
        if "@" not in email_clean or "." not in email_clean.split("@", 1)[1]:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Please enter a valid email address.",
            )
        res = await db.execute(select(User).where(User.email == email_clean))
        user = res.scalars().first()
        if not user:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="No registered account found for this email. Please register first.",
            )
        if user.status == UserStatus.SUSPENDED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been suspended. Please contact support.",
            )

        code = await CommunicationService.create_verification_code(
            db=db,
            user_id=user.id,
            target=user.email,
            v_type=VerificationType.EMAIL_VERIFICATION,
            expiry_minutes=10,
            cooldown_seconds=0 if (is_dev or is_test) else 30,
        )
        try:
            sent = await CommunicationService.send_email_verification(
                user.email, code, user.full_name, purpose="login_otp"
            )
        except Exception as exc:
            logger.warning("Google OTP email dispatch failed for %s: %s", user.email, exc)
            from backend.app.models.verification import VerificationCode
            from sqlalchemy import update as _sa_update
            await db.execute(
                _sa_update(VerificationCode)
                .where(
                    VerificationCode.user_id == user.id,
                    VerificationCode.verification_type == VerificationType.EMAIL_VERIFICATION,
                    VerificationCode.is_used.is_(False),
                )
                .values(is_used=True)
            )
            await db.commit()
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"Could not deliver OTP email right now ({exc}). Verify RESEND_API_KEY, BREVO_API_KEY, or SENDGRID_API_KEY.",
            ) from exc

        if not sent and not is_test:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Email OTP delivery is not configured on this server (set RESEND_API_KEY, BREVO_API_KEY, or SENDGRID_API_KEY).",
            )

        return {
            "message": f"A 6-digit sign-in code has been sent to {_mask_otp_target('google', user.email)}.",
            "channel": "google",
            "masked_target": _mask_otp_target("google", user.email),
        }

    # Phone OTP flow
    norm_phone = normalize_phone(raw_id)
    digits_only = re.sub(r"\D", "", norm_phone or "")
    if not norm_phone or len(digits_only) < 10:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please enter a valid 10-digit or E.164 mobile number.",
        )

    user = await _find_user_by_phone(db, raw_id)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No registered account found for this mobile number. Please register first.",
        )
    if user.status == UserStatus.SUSPENDED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been suspended. Please contact support.",
        )

    target_phone = user.phone or norm_phone
    dispatch = await CommunicationService.dispatch_phone_otp(
        db=db,
        user_id=user.id,
        phone=target_phone,
        fallback_email=user.email,
        full_name=user.full_name,
        expiry_minutes=10,
        cooldown_seconds=0 if (is_dev or is_test) else 30,
        allow_unconfigured_local=(is_test or bool(getattr(settings, "ALLOW_DEV_OTP_BYPASS", False))),
    )
    delivery_method = dispatch["delivery_method"]
    if delivery_method == "email_fallback":
        masked_email = _mask_otp_target("google", user.email)
        return {
            "message": (
                f"We sent a 6-digit sign-in code to your email ({masked_email})."
            ),
            "channel": "phone",
            "delivery_method": "email_fallback",
            "masked_target": masked_email,
        }

    masked_phone = _mask_otp_target("phone", target_phone)
    return {
        "message": f"A 6-digit sign-in code has been sent to {masked_phone}.",
        "channel": "phone",
        "delivery_method": delivery_method,
        "masked_target": masked_phone,
    }


@router.post(
    "/otp-login/verify",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("auth_otp_login_verify", max_requests=10, window_seconds=60))],
)
async def verify_otp_login(
    payload: OtpLoginVerifyRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """Verifies the real OTP generated/sent to the user and issues login tokens only upon verification."""
    channel = payload.channel
    raw_id = payload.identifier.strip()

    user: Optional[User] = None
    if channel in ("google", "email"):
        email_clean = raw_id.lower()
        res = await db.execute(select(User).where(User.email == email_clean))
        user = res.scalars().first()
    else:
        user = await _find_user_by_phone(db, raw_id)

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid account or verification code.",
        )
    if user.status == UserStatus.SUSPENDED:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your account has been suspended. Please contact support.",
        )

    if channel in ("google", "email"):
        await CommunicationService.verify_code(
            db=db,
            user_id=user.id,
            target=user.email,
            v_type=VerificationType.EMAIL_VERIFICATION,
            candidate_code=payload.code,
            allow_dev_bypass=False,
        )
        user.email_verified = True
        user.is_verified = True
    else:
        target_phone = user.phone or normalize_phone(raw_id) or raw_id
        await CommunicationService.verify_phone_otp(
            db=db,
            user_id=user.id,
            phone=target_phone,
            candidate_code=payload.code,
            allow_dev_bypass=False,
        )
        user.phone_verified = True
        user.is_verified = True

    user.last_login_at = datetime.now(timezone.utc)
    await db.commit()
    await db.refresh(user)
    await _ensure_user_phone_route(db, user)

    await AuditService.log_action(
        db=db,
        action="OTP_LOGIN_VERIFIED",
        actor_id=user.id,
        actor_email=user.email,
        target_type="USER",
        target_id=str(user.id),
        details=f"Verified OTP login via {channel}",
    )

    refresh_delta = timedelta(days=30) if payload.remember_me else None
    tv = getattr(user, "token_version", 1) or 1
    access_token = create_access_token({"sub": str(user.id), "role": user.role.value, "tv": tv})
    refresh_token = create_refresh_token({"sub": str(user.id), "tv": tv}, expires_delta=refresh_delta)
    _set_auth_cookies(
        response,
        request,
        access_token,
        refresh_token,
        refresh_days=30 if payload.remember_me else None,
    )

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(user),
    )


@router.post(
    "/google",
    response_model=TokenResponse,
    dependencies=[Depends(rate_limit_dependency("auth_google_oauth", max_requests=15, window_seconds=60))],
)
async def google_oauth_login(
    payload: GoogleOAuthRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
):
    """
    Authenticates or registers a verified Google account by verifying the Google OAuth ID token server-side.
    Does not spoof SMS OTP; requires GOOGLE_CLIENT_ID to be configured on the backend.
    """
    import secrets
    import time
    import httpx

    expected_client_id = (getattr(settings, "GOOGLE_CLIENT_ID", "") or "").strip()
    if not expected_client_id:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured on this server (set GOOGLE_CLIENT_ID).",
        )

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            verify_res = await client.get(
                "https://oauth2.googleapis.com/tokeninfo",
                params={"id_token": payload.credential.strip()},
            )
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to verify Google Sign-In token right now.",
        ) from exc

    if verify_res.status_code != 200:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired Google OAuth credential.",
        )

    claims = verify_res.json() if hasattr(verify_res, "json") else {}
    aud = str(claims.get("aud") or "").strip()
    iss = str(claims.get("iss") or "").strip()
    email_verified = str(claims.get("email_verified") or "").lower() == "true" or claims.get("email_verified") is True
    email_clean = str(claims.get("email") or "").strip().lower()
    exp_raw = claims.get("exp")
    try:
        exp_ts = int(exp_raw) if exp_raw is not None else 0
    except (TypeError, ValueError):
        exp_ts = 0

    if aud != expected_client_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google token audience does not match this application.",
        )
    if iss not in ("accounts.google.com", "https://accounts.google.com"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Untrusted Google token issuer.",
        )
    if not email_verified or "@" not in email_clean:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google account email must be verified.",
        )
    if exp_ts and exp_ts < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Google OAuth token has expired.",
        )

    user = (await db.execute(select(User).where(User.email == email_clean))).scalars().first()
    now = datetime.now(timezone.utc)
    if not user:
        display_name = str(claims.get("name") or email_clean.split("@")[0]).strip()[:255] or "CallMate User"
        user = User(
            email=email_clean,
            hashed_password=get_password_hash(secrets.token_urlsafe(32)),
            full_name=display_name,
            role=UserRole.USER,
            status=UserStatus.ACTIVE,
            is_verified=True,
            email_verified=True,
            phone_verified=False,
            onboarding_completed=False,
            created_at=now,
            last_login_at=now,
        )
        db.add(user)
        await db.commit()
        await db.refresh(user)
    else:
        if user.status == UserStatus.SUSPENDED:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your account has been suspended. Please contact support.",
            )
        user.email_verified = True
        user.is_verified = True
        user.last_login_at = now
        await db.commit()
        await db.refresh(user)
        await _ensure_user_phone_route(db, user)

    await AuditService.log_action(
        db=db,
        action="GOOGLE_OAUTH_LOGIN",
        actor_id=user.id,
        actor_email=user.email,
        target_type="USER",
        target_id=str(user.id),
        details="User authenticated via verified Google OAuth ID token",
    )

    refresh_delta = timedelta(days=30) if payload.remember_me else None
    tv = getattr(user, "token_version", 1) or 1
    access_token = create_access_token({"sub": str(user.id), "role": user.role.value, "tv": tv})
    refresh_token = create_refresh_token({"sub": str(user.id), "tv": tv}, expires_delta=refresh_delta)
    _set_auth_cookies(
        response,
        request,
        access_token,
        refresh_token,
        refresh_days=30 if payload.remember_me else None,
    )

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        expires_in=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        user=serialize_user(user),
    )
