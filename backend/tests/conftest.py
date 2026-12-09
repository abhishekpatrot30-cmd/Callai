import sys
import os
from pathlib import Path

# Ensure project root is in sys.path regardless of how pytest is invoked
root_dir = Path(__file__).resolve().parent.parent.parent
if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))

import pytest_asyncio
import asyncio
from typing import AsyncGenerator
from httpx import AsyncClient, ASGITransport
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker

from backend.app.core.database import Base, get_db
import backend.app.models  # Ensure all models are registered in Base.metadata
from backend.app.main import app
from backend.app.core.config import settings
from backend.app.services.ai_provider_manager import ai_provider_manager

TEST_DB_URL = "sqlite+aiosqlite:///./test_callmate.db"

test_engine = create_async_engine(
    TEST_DB_URL,
    echo=False,
    connect_args={"check_same_thread": False}
)

TestSessionLocal = async_sessionmaker(
    bind=test_engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False
)

@pytest_asyncio.fixture(scope="session", autouse=True)
async def setup_test_db():
    # Disable outbound email APIs, Twilio Verify, commercial Twilio Calls, and external AI keys during automated tests
    original_resend_key = settings.RESEND_API_KEY
    original_brevo_key = settings.BREVO_API_KEY
    original_sendgrid_key = settings.SENDGRID_API_KEY
    original_twilio_verify_sid = settings.TWILIO_VERIFY_SERVICE_SID
    original_telephony_provider = settings.TELEPHONY_PROVIDER
    original_telephony_sid = settings.TELEPHONY_ACCOUNT_SID
    original_telephony_token = settings.TELEPHONY_AUTH_TOKEN
    original_openai_key = settings.OPENAI_API_KEY
    original_gemini_key = settings.GEMINI_API_KEY
    original_anthropic_key = settings.ANTHROPIC_API_KEY
    original_ai_provider = settings.AI_PROVIDER

    settings.RESEND_API_KEY = ""
    settings.BREVO_API_KEY = ""
    settings.SENDGRID_API_KEY = ""
    settings.TWILIO_VERIFY_SERVICE_SID = ""
    settings.TELEPHONY_PROVIDER = "mock"
    settings.TELEPHONY_ACCOUNT_SID = ""
    settings.TELEPHONY_AUTH_TOKEN = ""
    settings.OPENAI_API_KEY = ""
    settings.GEMINI_API_KEY = ""
    settings.ANTHROPIC_API_KEY = ""
    settings.AI_PROVIDER = "auto"
    ai_provider_manager.reset_state()
    from backend.app.services.communication_service import CommunicationService
    CommunicationService._brevo_sender_cache.clear()

    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
        await conn.run_sync(Base.metadata.create_all)
    yield
    settings.RESEND_API_KEY = original_resend_key
    settings.BREVO_API_KEY = original_brevo_key
    settings.SENDGRID_API_KEY = original_sendgrid_key
    settings.TWILIO_VERIFY_SERVICE_SID = original_twilio_verify_sid
    settings.TELEPHONY_PROVIDER = original_telephony_provider
    settings.TELEPHONY_ACCOUNT_SID = original_telephony_sid
    settings.TELEPHONY_AUTH_TOKEN = original_telephony_token
    settings.OPENAI_API_KEY = original_openai_key
    settings.GEMINI_API_KEY = original_gemini_key
    settings.ANTHROPIC_API_KEY = original_anthropic_key
    settings.AI_PROVIDER = original_ai_provider
    ai_provider_manager.reset_state()
    async with test_engine.begin() as conn:
        await conn.run_sync(Base.metadata.drop_all)
    await test_engine.dispose()
    if os.path.exists("./test_callmate.db"):
        try:
            os.remove("./test_callmate.db")
        except Exception:
            pass

@pytest_asyncio.fixture
async def db_session() -> AsyncGenerator[AsyncSession, None]:
    async with TestSessionLocal() as session:
        yield session

@pytest_asyncio.fixture
async def client() -> AsyncGenerator[AsyncClient, None]:
    async def override_get_db():
        async with TestSessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = override_get_db
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac
    app.dependency_overrides.clear()
