from datetime import datetime
from typing import Optional
from pydantic import BaseModel, EmailStr, Field, ConfigDict
from backend.app.core.languages import LANGUAGE_PATTERN
from backend.app.models.user import UserRole, UserStatus

class UserResponse(BaseModel):
    id: int
    email: EmailStr
    full_name: str
    phone: Optional[str] = None
    role: UserRole
    custom_role: Optional[str] = None
    allowed_modules: Optional[str] = None
    status: UserStatus
    is_verified: bool
    email_verified: bool = False
    phone_verified: bool = False
    onboarding_completed: bool = False
    preferred_language: str = "en"
    preferred_voice: str = "alloy"
    timezone: str = "Asia/Kolkata"
    notification_preferences: Optional[str] = None
    allow_profile_sharing: bool = False
    created_at: datetime
    last_login_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)

class UserProfileUpdate(BaseModel):
    full_name: Optional[str] = Field(None, min_length=2, max_length=255)
    phone: Optional[str] = None
    preferred_language: Optional[str] = Field(None, pattern=LANGUAGE_PATTERN)
    preferred_voice: Optional[str] = Field(None, max_length=64)
    timezone: Optional[str] = None
    notification_preferences: Optional[str] = None
    allow_profile_sharing: Optional[bool] = None
    onboarding_completed: Optional[bool] = None

class PasswordChangeRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)
    revoke_other_sessions: bool = False

class AccountDeleteRequest(BaseModel):
    password: str

class AdminUserCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=255)
    email: EmailStr
    phone: Optional[str] = None
    password: str = Field(min_length=8, max_length=128)
    role: UserRole = UserRole.USER
    status: UserStatus = UserStatus.ACTIVE

class AdminUserUpdate(BaseModel):
    full_name: Optional[str] = None
    phone: Optional[str] = None
    status: Optional[UserStatus] = None
    role: Optional[UserRole] = None

class StatusChangeRequest(BaseModel):
    status: UserStatus
    reason: Optional[str] = None

class RoleChangeRequest(BaseModel):
    role: UserRole
