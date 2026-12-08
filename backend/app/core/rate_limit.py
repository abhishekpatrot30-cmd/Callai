import os
import time
import asyncio
from collections import defaultdict, deque
from typing import Deque, Dict, Optional
from fastapi import HTTPException, Request, status

from backend.app.core.config import settings


def get_client_ip(request: Request) -> str:
    """Extract client IP safely, honoring X-Forwarded-For only when behind a trusted proxy."""
    if settings.TRUST_PROXY_HEADERS:
        xff = (request.headers.get("X-Forwarded-For") or "").strip()
        if xff:
            return xff.split(",")[0].strip()
        x_real = (request.headers.get("X-Real-IP") or "").strip()
        if x_real:
            return x_real
    if request.client and request.client.host:
        return request.client.host
    return "unknown"


class SlidingWindowRateLimiter:
    """In-memory async-safe sliding-window rate limiter for auth and sensitive endpoints."""

    def __init__(self) -> None:
        self._buckets: Dict[str, Deque[float]] = defaultdict(deque)
        self._lock = asyncio.Lock()

    def reset(self) -> None:
        self._buckets.clear()

    async def check(self, key: str, max_requests: int, window_seconds: int) -> None:
        if not settings.ENABLE_RATE_LIMITING:
            return
        if os.environ.get("PYTEST_CURRENT_TEST") and not os.environ.get("TEST_ENABLE_RATE_LIMITING"):
            return

        now = time.monotonic()
        cutoff = now - float(window_seconds)

        async with self._lock:
            dq = self._buckets[key]
            while dq and dq[0] <= cutoff:
                dq.popleft()

            if len(dq) >= max_requests:
                retry_after = max(1, int(dq[0] + float(window_seconds) - now) + 1)
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please wait before trying again.",
                    headers={"Retry-After": str(retry_after)},
                )
            dq.append(now)


rate_limiter = SlidingWindowRateLimiter()


def rate_limit_dependency(scope: str, max_requests: int, window_seconds: int):
    """FastAPI dependency enforcing per-IP sliding-window rate limits."""

    async def _limiter(request: Request) -> None:
        client_ip = get_client_ip(request)
        await rate_limiter.check(f"{scope}:{client_ip}", max_requests=max_requests, window_seconds=window_seconds)

    return _limiter
