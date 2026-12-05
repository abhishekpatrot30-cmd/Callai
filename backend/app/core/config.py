import json
import logging
import os
from pathlib import Path
from typing import Any, List
from pydantic_settings import BaseSettings, SettingsConfigDict
from pydantic import Field, field_validator

BACKEND_DIR = Path(__file__).resolve().parents[2]
DEV_DEFAULT_SECRET_KEY = "callmate-ai-super-secret-development-key-32-bytes-minimum"
DEV_DEFAULT_WEBHOOK_SECRET = "development-webhook-secret-32-chars"
logger = logging.getLogger(__name__)


class Settings(BaseSettings):
    APP_NAME: str = "CallMate AI"
    APP_ENV: str = "development"
    APP_DEBUG: bool = True
    API_V1_STR: str = "/api/v1"
    
    # Security
    SECRET_KEY: str = Field(default=DEV_DEFAULT_SECRET_KEY)
    ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 60
    REFRESH_TOKEN_EXPIRE_DAYS: int = 7
    
    # CORS
    FRONTEND_URL: str = "http://localhost:3000"
    BACKEND_PUBLIC_URL: str = ""
    BACKEND_CORS_ORIGINS: List[str] = [
        "http://localhost:3000",
        "http://127.0.0.1:3000",
        "http://localhost:8000",
        "http://127.0.0.1:8000"
    ]
    
    # Database (resolved inside backend/ when relative SQLite path is used)
    DATABASE_URL: str = f"sqlite+aiosqlite:///{(BACKEND_DIR / 'callmate.db').as_posix()}"
    
    # Super Administrator Bootstrap
    SUPERADMIN_EMAIL: str = "abhishekpatrot30@gmail.com"
    SUPERADMIN_PASSWORD: str = "Abhi@1234"
    SUPERADMIN_NAME: str = "Abhishek Patrot"
    
    # AI Provider
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    GEMINI_API_KEY: str = ""
    DEFAULT_TTS_VOICE: str = "alloy"
    
    # Telephony Provider
    TELEPHONY_PROVIDER: str = "mock"
    TELEPHONY_ACCOUNT_SID: str = ""
    TELEPHONY_AUTH_TOKEN: str = ""
    TELEPHONY_FROM_NUMBER: str = "+918000000000"
    TELEPHONY_WEBHOOK_SECRET: str = DEV_DEFAULT_WEBHOOK_SECRET

    # Twilio Verify v2 (SMS OTP Verification)
    TWILIO_ACCOUNT_SID: str = ""
    TWILIO_AUTH_TOKEN: str = ""
    TWILIO_VERIFY_SERVICE_SID: str = ""

    # Email / SMTP Delivery
    SMTP_HOST: str = ""
    SMTP_PORT: int = 587
    SMTP_USERNAME: str = ""
    SMTP_PASSWORD: str = ""
    SMTP_FROM_EMAIL: str = ""
    SMTP_FROM_NAME: str = "CallMate AI"
    SMTP_USE_TLS: bool = True
    SMTP_USE_SSL: bool = False
    
    # Storage (resolved inside backend/ when relative path is used)
    STORAGE_BACKEND: str = "local"
    STORAGE_DIR: str = str((BACKEND_DIR / "storage" / "audio").as_posix())

    # Redis & ARQ Asynchronous Automation Worker
    REDIS_URL: str = "redis://localhost:6379/0"
    AUTOMATION_LEASE_SECONDS: int = 120
    AUTOMATION_POLL_INTERVAL_SECONDS: int = 15
    CALLING_WINDOW_START_HOUR: int = 8
    CALLING_WINDOW_END_HOUR: int = 21
    ENFORCE_CALLING_WINDOW: bool = True

    @field_validator("BACKEND_CORS_ORIGINS", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: Any) -> List[str]:
        if isinstance(value, str):
            trimmed = value.strip()
            if not trimmed:
                return []
            if trimmed.startswith("["):
                return json.loads(trimmed)
            return [origin.strip() for origin in trimmed.split(",") if origin.strip()]
        return value

    @field_validator("DATABASE_URL", mode="before")
    @classmethod
    def resolve_sqlite_path(cls, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            return f"sqlite+aiosqlite:///{(BACKEND_DIR / 'callmate.db').as_posix()}"
        if value.startswith("sqlite+aiosqlite:///./"):
            rel_path = value.replace("sqlite+aiosqlite:///./", "", 1)
            return f"sqlite+aiosqlite:///{(BACKEND_DIR / rel_path).as_posix()}"
        return value

    @field_validator("STORAGE_DIR", mode="before")
    @classmethod
    def resolve_storage_path(cls, value: str) -> str:
        if not isinstance(value, str) or not value.strip():
            return str((BACKEND_DIR / "storage" / "audio").as_posix())
        if not Path(value).is_absolute():
            return str((BACKEND_DIR / value).resolve().as_posix())
        return value
    
    model_config = SettingsConfigDict(
        env_file=str(BACKEND_DIR / ".env"),
        extra="ignore"
    )

settings = Settings()


def validate_production_security(fail_on_insecure: bool = True) -> None:
    """Reject insecure development defaults when booting outside tests in production."""
    if settings.APP_ENV.lower() != "production":
        return
    if os.environ.get("PYTEST_CURRENT_TEST"):
        return

    insecure_fields = []
    if settings.SECRET_KEY in ("", DEV_DEFAULT_SECRET_KEY) or len(settings.SECRET_KEY) < 32:
        insecure_fields.append("SECRET_KEY")
    if settings.TELEPHONY_WEBHOOK_SECRET in ("", DEV_DEFAULT_WEBHOOK_SECRET) or len(settings.TELEPHONY_WEBHOOK_SECRET) < 16:
        insecure_fields.append("TELEPHONY_WEBHOOK_SECRET")

    if insecure_fields:
        msg = f"Insecure production configuration for {', '.join(insecure_fields)}; set strong secrets before running in production."
        if fail_on_insecure:
            raise RuntimeError(msg)
        logger.warning(msg)
