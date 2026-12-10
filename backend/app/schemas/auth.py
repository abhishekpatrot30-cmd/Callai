from typing import Literal, Optional
from pydantic import BaseModel, EmailStr, Field
from backend.app.core.languages import LANGUAGE_PATTERN

class UserRegister(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: EmailStr
    phone: Optional[str] = None
    password: str = Field(min_length=8, max_length=128)
    preferred_language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    preferred_voice: Optional[str] = Field(default="alloy", max_length=64)

class UserLogin(BaseModel):
    # identifier accepts either email or phone number
    identifier: Optional[str] = None
    email: Optional[str] = None
    password: str
    remember_me: bool = False

class TokenResponse(BaseModel):
    access_token: str
    refresh_token: str
    token_type: str = "bearer"
    expires_in: int
    user: dict

class TokenRefreshRequest(BaseModel):
    refresh_token: Optional[str] = None

class EmailVerificationRequest(BaseModel):
    email: EmailStr
    code: str = Field(min_length=4, max_length=32)

class ResendEmailVerificationRequest(BaseModel):
    email: EmailStr

class PhoneVerificationRequest(BaseModel):
    phone: str = Field(min_length=10, max_length=32)
    code: str = Field(min_length=4, max_length=32)

class ResendPhoneOtpRequest(BaseModel):
    phone: str = Field(min_length=10, max_length=32)

class ForgotPasswordRequest(BaseModel):
    identifier: str = Field(min_length=3, max_length=255)

class ResetPasswordConfirmRequest(BaseModel):
    identifier: str
    code: str = Field(min_length=4, max_length=32)
    new_password: str = Field(min_length=8, max_length=128)

class OnboardingRequest(BaseModel):
    preferred_language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    preferred_voice: str = Field(default="alloy", max_length=64)
    phone: Optional[str] = Field(default=None, max_length=32)
    timezone: Optional[str] = Field(default=None, max_length=64)
    allow_profile_sharing: Optional[bool] = None
    allow_contacts_access: Optional[bool] = None
    allow_ai_call_answering: Optional[bool] = None
    ai_instructions: Optional[str] = Field(default=None, max_length=1500)


class OtpLoginRequest(BaseModel):
    channel: Literal["google", "email", "phone"]
    identifier: str = Field(min_length=3, max_length=255)


class OtpLoginVerifyRequest(BaseModel):
    channel: Literal["google", "email", "phone"]
    identifier: str = Field(min_length=3, max_length=255)
    code: str = Field(min_length=6, max_length=12, pattern=r"^\d{6,12}$")
    remember_me: bool = False


class GoogleOAuthRequest(BaseModel):
    credential: str = Field(min_length=20, max_length=4096)
    remember_me: bool = False
