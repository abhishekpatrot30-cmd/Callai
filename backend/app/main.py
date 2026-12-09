import asyncio
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.httpsredirect import HTTPSRedirectMiddleware
from fastapi.middleware.trustedhost import TrustedHostMiddleware

from fastapi.responses import JSONResponse
import logging

_REPO_ROOT = Path(__file__).resolve().parents[2]
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.app.core.config import settings, validate_production_security
from backend.app.core.database import init_db, engine
from backend.app.services.ai_providers import AIInvalidInputError
from backend.app.services.storage_service import StorageService
from backend.app.worker.scheduler import run_scheduler_loop

from backend.app.api.v1.auth import router as auth_router
from backend.app.api.v1.profile import router as profile_router
from backend.app.api.v1.contacts import router as contacts_router
from backend.app.api.v1.messages import router as messages_router
from backend.app.api.v1.audio import router as audio_router
from backend.app.api.v1.calls import router as calls_router
from backend.app.api.v1.analytics import router as analytics_router
from backend.app.api.v1.webhooks import router as webhooks_router
from backend.app.api.v1.dashboard import router as dashboard_router
from backend.app.api.v1.automations import router as automations_router
from backend.app.api.v1.assistant import router as assistant_router
from backend.app.api.v1.conversations import router as conversations_router
from backend.app.api.v1.notifications import router as notifications_router
from backend.app.api.v1.workspaces import router as workspaces_router
from backend.app.api.v1.subscriptions import router as subscriptions_router
from backend.app.api.v1.usage import router as usage_router

logger = logging.getLogger(__name__)

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup: Validate production secrets, ensure DB tables exist and storage folder ready
    validate_production_security(fail_on_insecure=True)
    await init_db()
    StorageService.ensure_storage_dir()
    
    # Launch background scheduler task
    scheduler_task = asyncio.create_task(run_scheduler_loop(poll_interval_seconds=15))
    try:
        yield
    finally:
        # Clean Shutdown
        scheduler_task.cancel()
        try:
            await scheduler_task
        except asyncio.CancelledError:
            pass
        await engine.dispose()

_is_prod = settings.APP_ENV.lower() == "production"
_expose_docs = (not _is_prod) or settings.ENABLE_API_DOCS

app = FastAPI(
    title=settings.APP_NAME,
    description="CallMate AI — Production API for Personal AI Call Assistant in India",
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _expose_docs else None,
    redoc_url="/redoc" if _expose_docs else None,
    openapi_url="/openapi.json" if _expose_docs else None,
)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("X-DNS-Prefetch-Control", "off")
    response.headers.setdefault("Permissions-Policy", "microphone=(), camera=(), geolocation=()")

    is_https = (
        request.url.scheme == "https"
        or (settings.TRUST_PROXY_HEADERS and (request.headers.get("X-Forwarded-Proto") or "").lower() == "https")
    )
    if (_is_prod or is_https) and not os.environ.get("PYTEST_CURRENT_TEST"):
        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=63072000; includeSubDomains; preload",
        )

    path = request.url.path or ""
    if "/auth/" in path or path.endswith("/profile/export"):
        response.headers.setdefault("Cache-Control", "no-store, no-cache, must-revalidate")
        response.headers.setdefault("Pragma", "no-cache")

    return response


if settings.FORCE_HTTPS and not os.environ.get("PYTEST_CURRENT_TEST"):
    app.add_middleware(HTTPSRedirectMiddleware)

if _is_prod and not os.environ.get("PYTEST_CURRENT_TEST"):
    _host_candidates = set(settings.ALLOWED_HOSTS)
    for _u in (
        settings.FRONTEND_URL,
        settings.BACKEND_PUBLIC_URL,
        os.getenv("RENDER_EXTERNAL_URL", ""),
        *settings.BACKEND_CORS_ORIGINS,
    ):
        _parsed = urlparse(_u or "")
        if _parsed.hostname:
            _host_candidates.add(_parsed.hostname)
    _render_host = (os.getenv("RENDER_EXTERNAL_HOSTNAME") or "").strip()
    if _render_host:
        _host_candidates.add(_render_host)
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=sorted(_host_candidates))

@app.exception_handler(AIInvalidInputError)
async def ai_invalid_input_handler(request, exc: AIInvalidInputError):
    return JSONResponse(
        status_code=exc.status_code or 400,
        content={"detail": str(exc)},
    )


@app.exception_handler(Exception)
async def global_exception_handler(request, exc: Exception):
    logger.error(f"Unhandled server error on {request.method} {request.url.path}: {exc}", exc_info=True)
    detail = (
        "Internal server error"
        if settings.APP_ENV.lower() == "production"
        else f"Backend server exception: {str(exc)}"
    )
    return JSONResponse(
        status_code=500,
        content={"detail": detail}
    )

# CORS Middleware
_extra_origins = [
    o.rstrip("/")
    for o in (
        *settings.BACKEND_CORS_ORIGINS,
        settings.FRONTEND_URL,
        os.getenv("RENDER_EXTERNAL_URL", ""),
    )
    if o and o.strip()
]
cors_origins = list(dict.fromkeys(_extra_origins))
_dev_local_origin_regex = (
    r"^https?://(localhost|127\.0\.0\.1|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$"
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_origin_regex=_dev_local_origin_regex if not _is_prod else None,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=[
        "Authorization",
        "Content-Type",
        "Accept",
        "X-Requested-With",
        "X-CallMate-Signature",
        "X-Twilio-Signature",
    ],
)

# Include API v1 Routers
api_v1 = settings.API_V1_STR.rstrip("/")
app.include_router(auth_router, prefix=f"{api_v1}/auth", tags=["Authentication"])
app.include_router(auth_router, prefix="/api/auth", include_in_schema=False)
app.include_router(auth_router, prefix="/auth", include_in_schema=False)
app.include_router(profile_router, prefix=f"{api_v1}/profile", tags=["User Profile"])
app.include_router(profile_router, prefix="/api/profile", include_in_schema=False)
app.include_router(dashboard_router, prefix=f"{api_v1}/dashboard", tags=["User Dashboard"])
app.include_router(dashboard_router, prefix="/api/dashboard", include_in_schema=False)
app.include_router(contacts_router, prefix=f"{api_v1}/contacts", tags=["Contacts"])
app.include_router(contacts_router, prefix="/api/contacts", include_in_schema=False)
app.include_router(messages_router, prefix=f"{api_v1}/messages", tags=["AI Messages"])
app.include_router(audio_router, prefix=f"{api_v1}/audio", tags=["Audio & Voices"])
app.include_router(calls_router, prefix=f"{api_v1}/calls", tags=["Calls & Schedules"])
app.include_router(calls_router, prefix="/api/calls", include_in_schema=False)
app.include_router(analytics_router, prefix=f"{api_v1}/analytics", tags=["Analytics & Reports"])
app.include_router(webhooks_router, prefix=f"{api_v1}/webhooks", tags=["Webhooks"])
app.include_router(automations_router, prefix=f"{api_v1}/automations", tags=["Smart Automations"])
app.include_router(assistant_router, prefix=f"{api_v1}/assistant", tags=["Personal AI Assistant"])
app.include_router(conversations_router, prefix=f"{api_v1}/conversations", tags=["Conversations"])
app.include_router(notifications_router, prefix=f"{api_v1}/notifications", tags=["Notifications"])
app.include_router(workspaces_router, prefix=f"{api_v1}/workspaces", tags=["Workspaces"])
app.include_router(subscriptions_router, prefix=f"{api_v1}/subscriptions", tags=["Subscriptions"])
app.include_router(usage_router, prefix=f"{api_v1}/usage", tags=["Usage Accounting"])

@app.get("/", include_in_schema=False)
async def root_status():
    return {
        "status": "ok",
        "app": settings.APP_NAME,
        "health": "/health",
    }


@app.get("/health", tags=["System Health"])
@app.get(f"{api_v1}/health", tags=["System Health"])
async def health_check():
    from_num = (settings.TELEPHONY_FROM_NUMBER or "").strip()
    is_real_twilio_num = bool(from_num and from_num != "+918000000000")
    return {
        "status": "healthy",
        "app": settings.APP_NAME,
        "environment": settings.APP_ENV,
        "telephony_provider": settings.TELEPHONY_PROVIDER,
        "telephony_from_number": from_num if is_real_twilio_num else None,
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "backend.app.main:app",
        host="0.0.0.0",
        port=int(os.getenv("PORT", "8000")),
        reload=settings.APP_ENV.lower() != "production",
    )
