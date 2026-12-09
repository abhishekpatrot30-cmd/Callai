from __future__ import annotations

import asyncio
import json
import logging
import os
import time
from collections import OrderedDict
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from typing import Any, AsyncIterator, Awaitable, Callable, Dict, List, Optional, Tuple

import httpx

from backend.app.core.config import settings
from backend.app.services.ai_providers import (
    AIAuthError,
    AIChatRequest,
    AIChatResponse,
    AIInvalidInputError,
    AIProviderError,
    AIProviderHealth,
    AIProviderTimeoutError,
    AIProviderUnavailableError,
    AIQuotaExhaustedError,
    AIRateLimitError,
    AIStreamChunk,
    BaseAIProvider,
    ClaudeProvider,
    GeminiProvider,
    OpenAIProvider,
    sanitize_ai_error,
    validate_chat_request,
)

logger = logging.getLogger(__name__)

DEFAULT_FALLBACK_ORDER: Tuple[str, ...] = ("openai", "gemini", "claude")


class CircuitState(str, Enum):
    CLOSED = "CLOSED"
    OPEN = "OPEN"
    HALF_OPEN = "HALF_OPEN"


@dataclass
class ProviderCircuitStatus:
    state: CircuitState = CircuitState.CLOSED
    consecutive_failures: int = 0
    opened_at_monotonic: Optional[float] = None
    cooldown_seconds: int = 60
    last_error: Optional[str] = None
    last_latency_ms: Optional[float] = None
    last_checked_at: Optional[datetime] = None
    last_success_at: Optional[datetime] = None


def llm_external_calls_allowed(allow_in_test: bool = False) -> bool:
    if allow_in_test:
        return True
    return not (
        settings.APP_ENV.lower() in ("test", "testing")
        or bool(os.environ.get("PYTEST_CURRENT_TEST"))
    )


class AIProviderManager:
    """
    Coordinates OpenAI -> Gemini -> Claude -> built-in engine fallback with:
    - Distinction between billing/quota exhaustion vs temporary Retry-After rate limits
    - Controlled fallback for 5xx/timeouts and strict pass-through for invalid user input
    - Per-provider circuit breaker with automatic primary recovery on health check
    - Streaming + duplicate response prevention
    """

    def __init__(
        self,
        providers: Optional[Dict[str, BaseAIProvider]] = None,
        *,
        sleep_fn: Optional[Callable[[float], Awaitable[None]]] = None,
        monotonic_fn: Optional[Callable[[], float]] = None,
        client_factory: Optional[Callable[..., httpx.AsyncClient]] = None,
    ):
        self.providers: Dict[str, BaseAIProvider] = providers or {
            "openai": OpenAIProvider(),
            "gemini": GeminiProvider(),
            "claude": ClaudeProvider(),
        }
        self._sleep = sleep_fn or asyncio.sleep
        self._now = monotonic_fn or time.monotonic
        self._client_factory = client_factory
        self._circuits: Dict[str, ProviderCircuitStatus] = {
            name: ProviderCircuitStatus() for name in self.providers
        }
        self._recent_responses: OrderedDict[str, AIChatResponse] = OrderedDict()
        self._in_flight_requests: set[str] = set()
        self._shared_client: Optional[httpx.AsyncClient] = None
        self._shared_client_loop: Optional[Any] = None

    def _get_pooled_client(self, timeout: float) -> Optional[httpx.AsyncClient]:
        if self._client_factory is not None or os.environ.get("PYTEST_CURRENT_TEST"):
            return None
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:
            return None
        if (
            self._shared_client is None
            or getattr(self._shared_client, "is_closed", True)
            or self._shared_client_loop is not loop
        ):
            self._shared_client = httpx.AsyncClient(
                timeout=timeout,
                limits=httpx.Limits(max_connections=20, max_keepalive_connections=10),
            )
            self._shared_client_loop = loop
        return self._shared_client

    def reset_state(self) -> None:
        self._circuits = {name: ProviderCircuitStatus() for name in self.providers}
        self._recent_responses.clear()
        self._in_flight_requests.clear()
        self._shared_client = None
        self._shared_client_loop = None

    def _circuit(self, provider_name: str) -> ProviderCircuitStatus:
        if provider_name not in self._circuits:
            self._circuits[provider_name] = ProviderCircuitStatus()
        return self._circuits[provider_name]

    def get_provider_order(self) -> List[str]:
        pref = (getattr(settings, "AI_PROVIDER", "auto") or "auto").strip().lower()
        if pref == "builtin":
            return []

        base = list(DEFAULT_FALLBACK_ORDER)
        for name in self.providers:
            if name not in base:
                base.append(name)

        if pref in self.providers:
            base.remove(pref)
            base.insert(0, pref)

        return [
            name
            for name in base
            if name in self.providers and self.providers[name].is_configured()
        ]

    def _is_circuit_callable(self, provider_name: str) -> bool:
        c = self._circuit(provider_name)
        if c.state != CircuitState.OPEN or c.opened_at_monotonic is None:
            return True
        elapsed = self._now() - c.opened_at_monotonic
        if elapsed >= max(1, c.cooldown_seconds):
            c.state = CircuitState.HALF_OPEN
            return True
        return False

    def _cooldown_remaining(self, provider_name: str) -> int:
        c = self._circuit(provider_name)
        if c.state != CircuitState.OPEN or c.opened_at_monotonic is None:
            return 0
        rem = c.cooldown_seconds - (self._now() - c.opened_at_monotonic)
        return max(0, int(round(rem)))

    def _record_success(self, provider_name: str, latency_ms: float) -> None:
        c = self._circuit(provider_name)
        c.state = CircuitState.CLOSED
        c.consecutive_failures = 0
        c.opened_at_monotonic = None
        c.last_error = None
        c.last_latency_ms = latency_ms
        now_utc = datetime.now(timezone.utc)
        c.last_checked_at = now_utc
        c.last_success_at = now_utc

    def _record_failure(self, provider_name: str, err: AIProviderError) -> None:
        if not err.trip_circuit:
            return
        c = self._circuit(provider_name)
        c.consecutive_failures += 1
        c.last_error = sanitize_ai_error(str(err))
        c.last_checked_at = datetime.now(timezone.utc)

        threshold = max(1, int(getattr(settings, "AI_CIRCUIT_BREAKER_THRESHOLD", 2) or 2))
        default_cooldown = max(5, int(getattr(settings, "AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS", 60) or 60))

        # Immediate open on quota/auth failures or HALF_OPEN probe failure or threshold reached
        if (
            isinstance(err, (AIQuotaExhaustedError, AIAuthError))
            or c.state == CircuitState.HALF_OPEN
            or c.consecutive_failures >= threshold
        ):
            c.state = CircuitState.OPEN
            c.opened_at_monotonic = self._now()
            c.cooldown_seconds = int(err.cooldown_seconds or default_cooldown)

    async def check_provider_health(self, provider_name: str) -> AIProviderHealth:
        provider = self.providers[provider_name]
        c = self._circuit(provider_name)
        now_utc = datetime.now(timezone.utc)

        if not provider.is_configured():
            c.last_checked_at = now_utc
            return AIProviderHealth(
                provider=provider.name,
                display_name=provider.display_name,
                configured=False,
                model=provider.get_model(),
                circuit_state=CircuitState.CLOSED.value,
                healthy=False,
                consecutive_failures=0,
                cooldown_remaining_seconds=0,
                last_error="API key not configured",
                last_checked_at=now_utc,
                capabilities=provider.get_capabilities(),
            )

        timeout = float(getattr(settings, "AI_HEALTH_TIMEOUT_SECONDS", 5.0) or 5.0)
        client_cls = self._client_factory or httpx.AsyncClient
        try:
            async with client_cls(timeout=timeout) as client:
                ok, latency_ms, err_msg = await provider.health_check(client)
        except Exception as exc:
            ok, latency_ms, err_msg = False, 0.0, f"{provider.display_name} health probe failed ({type(exc).__name__})"

        c.last_checked_at = now_utc
        c.last_latency_ms = latency_ms
        if ok:
            # Automatically restore provider upon successful health check
            self._record_success(provider_name, latency_ms)
        else:
            c.last_error = sanitize_ai_error(err_msg)

        return AIProviderHealth(
            provider=provider.name,
            display_name=provider.display_name,
            configured=True,
            model=provider.get_model(),
            circuit_state=c.state.value,
            healthy=ok,
            latency_ms=latency_ms,
            consecutive_failures=c.consecutive_failures,
            cooldown_remaining_seconds=self._cooldown_remaining(provider_name),
            last_error=c.last_error,
            last_checked_at=c.last_checked_at,
            capabilities=provider.get_capabilities(),
        )

    async def check_all_providers_health(self) -> List[AIProviderHealth]:
        seen = set()
        names: List[str] = []
        for name in list(DEFAULT_FALLBACK_ORDER) + list(self.providers.keys()):
            if name in seen or name not in self.providers:
                continue
            seen.add(name)
            names.append(name)
        return list(await asyncio.gather(*(self.check_provider_health(name) for name in names)))

    async def maybe_recover_primary(self, force: bool = False) -> Optional[AIProviderHealth]:
        order = self.get_provider_order()
        if not order:
            return None
        primary = order[0]
        c = self._circuit(primary)
        if not force and c.state == CircuitState.CLOSED:
            return None
        if not force and c.state == CircuitState.OPEN and self._cooldown_remaining(primary) > 0:
            return None
        return await self.check_provider_health(primary)

    def get_snapshot(self) -> List[AIProviderHealth]:
        items: List[AIProviderHealth] = []
        for name in list(DEFAULT_FALLBACK_ORDER) + [p for p in self.providers if p not in DEFAULT_FALLBACK_ORDER]:
            provider = self.providers[name]
            c = self._circuit(name)
            configured = provider.is_configured()
            healthy = configured and c.state != CircuitState.OPEN
            items.append(
                AIProviderHealth(
                    provider=provider.name,
                    display_name=provider.display_name,
                    configured=configured,
                    model=provider.get_model(),
                    circuit_state=c.state.value,
                    healthy=healthy,
                    latency_ms=c.last_latency_ms,
                    consecutive_failures=c.consecutive_failures,
                    cooldown_remaining_seconds=self._cooldown_remaining(name),
                    last_error=c.last_error,
                    last_checked_at=c.last_checked_at,
                    capabilities=provider.get_capabilities(),
                )
            )
        return items

    def _remember_response(self, request_id: Optional[str], response: AIChatResponse) -> None:
        if not request_id:
            return
        self._recent_responses[request_id] = response
        while len(self._recent_responses) > 128:
            self._recent_responses.popitem(last=False)

    async def _execute_with_retry(
        self,
        provider: BaseAIProvider,
        client: httpx.AsyncClient,
        request: AIChatRequest,
    ) -> AIChatResponse:
        max_retries = max(0, int(getattr(settings, "AI_RATE_LIMIT_MAX_RETRIES", 1) or 0))
        max_wait = max(0.0, float(getattr(settings, "AI_RATE_LIMIT_MAX_WAIT_SECONDS", 5.0) or 5.0))

        attempt = 0
        while True:
            try:
                response = await provider.complete(client, request)
                if request.json_mode:
                    try:
                        parsed = json.loads(response.text)
                    except json.JSONDecodeError as exc:
                        raise AIProviderUnavailableError(
                            provider.name,
                            f"{provider.display_name} returned invalid JSON.",
                        ) from exc
                    if not isinstance(parsed, dict):
                        raise AIProviderUnavailableError(
                            provider.name,
                            f"{provider.display_name} returned non-object JSON.",
                        )
                return response
            except AIInvalidInputError:
                raise
            except AIRateLimitError as exc:
                if attempt < max_retries:
                    attempt += 1
                    delay = exc.retry_after_seconds if exc.retry_after_seconds is not None else 1.0
                    wait_seconds = min(max(0.0, delay), max_wait)
                    if wait_seconds > 0:
                        await self._sleep(wait_seconds)
                    continue
                raise

    async def complete_chat(
        self,
        request: AIChatRequest,
        *,
        allow_in_test: bool = False,
    ) -> Tuple[Optional[AIChatResponse], Optional[str]]:
        validate_chat_request(request)

        if request.request_id:
            cached = self._recent_responses.get(request.request_id)
            if cached is not None:
                return cached, cached.provider_note
            if request.request_id in self._in_flight_requests:
                raise AIInvalidInputError("Duplicate concurrent AI request rejected.", status_code=409)

        if not llm_external_calls_allowed(allow_in_test=allow_in_test):
            return None, None

        order = self.get_provider_order()
        if not order:
            return None, None

        # Attempt automatic primary restoration when cooldown has elapsed
        await self.maybe_recover_primary(force=False)

        timeout = float(request.timeout or getattr(settings, "AI_REQUEST_TIMEOUT_SECONDS", 15.0) or 15.0)
        notes: List[str] = []
        failed_primary: Optional[str] = None
        seen_providers: set[str] = set()

        if request.request_id:
            self._in_flight_requests.add(request.request_id)

        pooled = self._get_pooled_client(timeout)
        client_cls = self._client_factory or httpx.AsyncClient
        try:
            if pooled is not None:
                client = pooled
                for provider_name in order:
                    if provider_name in seen_providers:
                        continue
                    seen_providers.add(provider_name)

                    provider = self.providers[provider_name]
                    if not self._is_circuit_callable(provider_name):
                        rem = self._cooldown_remaining(provider_name)
                        notes.append(f"{provider.display_name} circuit open ({rem}s cooldown).")
                        if failed_primary is None:
                            failed_primary = provider_name
                        continue

                    try:
                        resp = await self._execute_with_retry(provider, client, request)
                        self._record_success(provider_name, resp.latency_ms)
                        resp.failover_from = failed_primary
                        resp.provider_note = None
                        self._remember_response(request.request_id, resp)
                        return resp, None
                    except AIInvalidInputError:
                        raise
                    except AIProviderError as exc:
                        self._record_failure(provider_name, exc)
                        safe_msg = sanitize_ai_error(str(exc))
                        notes.append(safe_msg)
                        if failed_primary is None:
                            failed_primary = provider_name
                        logger.warning("AIProviderManager failover from %s: %s", provider_name, safe_msg)
                        if not exc.should_fallback:
                            raise
                    except Exception as exc:
                        err = AIProviderUnavailableError(
                            provider_name,
                            f"{provider.display_name} request unavailable ({type(exc).__name__}).",
                        )
                        self._record_failure(provider_name, err)
                        safe_msg = sanitize_ai_error(str(err))
                        notes.append(safe_msg)
                        if failed_primary is None:
                            failed_primary = provider_name
                        logger.warning("AIProviderManager unexpected failover from %s: %s", provider_name, safe_msg)
            else:
                async with client_cls(timeout=timeout) as client:
                    for provider_name in order:
                        if provider_name in seen_providers:
                            continue
                        seen_providers.add(provider_name)

                        provider = self.providers[provider_name]
                        if not self._is_circuit_callable(provider_name):
                            rem = self._cooldown_remaining(provider_name)
                            notes.append(f"{provider.display_name} circuit open ({rem}s cooldown).")
                            if failed_primary is None:
                                failed_primary = provider_name
                            continue

                        try:
                            resp = await self._execute_with_retry(provider, client, request)
                            self._record_success(provider_name, resp.latency_ms)
                            resp.failover_from = failed_primary
                            resp.provider_note = None
                            self._remember_response(request.request_id, resp)
                            return resp, None
                        except AIInvalidInputError:
                            raise
                        except AIProviderError as exc:
                            self._record_failure(provider_name, exc)
                            safe_msg = sanitize_ai_error(str(exc))
                            notes.append(safe_msg)
                            if failed_primary is None:
                                failed_primary = provider_name
                            logger.warning("AIProviderManager failover from %s: %s", provider_name, safe_msg)
                            if not exc.should_fallback:
                                raise
                        except Exception as exc:
                            err = AIProviderUnavailableError(
                                provider_name,
                                f"{provider.display_name} request unavailable ({type(exc).__name__}).",
                            )
                            self._record_failure(provider_name, err)
                            safe_msg = sanitize_ai_error(str(err))
                            notes.append(safe_msg)
                            if failed_primary is None:
                                failed_primary = provider_name
                            logger.warning("AIProviderManager unexpected failover from %s: %s", provider_name, safe_msg)
        finally:
            if request.request_id:
                self._in_flight_requests.discard(request.request_id)

        return None, (" ".join(notes) if notes else None)

    async def stream_chat(
        self,
        request: AIChatRequest,
        *,
        allow_in_test: bool = False,
    ) -> AsyncIterator[AIStreamChunk]:
        validate_chat_request(request)

        if not llm_external_calls_allowed(allow_in_test=allow_in_test):
            return

        order = self.get_provider_order()
        if not order:
            return

        await self.maybe_recover_primary(force=False)
        timeout = float(request.timeout or getattr(settings, "AI_REQUEST_TIMEOUT_SECONDS", 15.0) or 15.0)
        seen_providers: set[str] = set()
        emitted_any = False

        client_cls = self._client_factory or httpx.AsyncClient
        async with client_cls(timeout=timeout) as client:
            for provider_name in order:
                if emitted_any:
                    break
                if provider_name in seen_providers:
                    continue
                seen_providers.add(provider_name)

                provider = self.providers[provider_name]
                if not self._is_circuit_callable(provider_name):
                    continue

                start = self._now()
                try:
                    async for chunk in provider.stream(client, request):
                        if chunk.delta:
                            emitted_any = True
                        yield chunk
                    latency_ms = round((self._now() - start) * 1000.0, 1)
                    self._record_success(provider_name, max(0.0, latency_ms))
                    return
                except AIInvalidInputError:
                    raise
                except AIProviderError as exc:
                    self._record_failure(provider_name, exc)
                    logger.warning("AIProviderManager stream error on %s: %s", provider_name, sanitize_ai_error(str(exc)))
                    if emitted_any or not exc.should_fallback:
                        # Never emit a duplicate response from another provider after partial output
                        raise
                except Exception as exc:
                    err = AIProviderUnavailableError(
                        provider_name,
                        f"{provider.display_name} stream unavailable ({type(exc).__name__}).",
                    )
                    self._record_failure(provider_name, err)
                    logger.warning("AIProviderManager unexpected stream error on %s: %s", provider_name, sanitize_ai_error(str(err)))
                    if emitted_any:
                        raise


ai_provider_manager = AIProviderManager()
