import json
import uuid
import pytest
from httpx import AsyncClient

from backend.app.core.config import settings
from backend.app.services import ai_service as ai_mod
from backend.app.services.ai_provider_manager import AIProviderManager, CircuitState
from backend.app.services.ai_providers import (
    AIChatRequest,
    AIChatResponse,
    AIInvalidInputError,
    AIProviderTimeoutError,
    AIProviderUnavailableError,
    AIQuotaExhaustedError,
    AIRateLimitError,
    AIStreamChunk,
    BaseAIProvider,
    sanitize_ai_error,
)
from backend.app.services.ai_service import AIService


class _MockProvider(BaseAIProvider):
    def __init__(self, name: str, display_name: str, model: str):
        self.name = name
        self.display_name = display_name
        self._model = model
        self.configured = True
        self.complete_calls = 0
        self.stream_calls = 0
        self.health_calls = 0
        self.complete_behaviors = []
        self.stream_behaviors = []
        self.health_behavior = (True, 12.5, None)

    def is_configured(self) -> bool:
        return self.configured

    def get_model(self) -> str:
        return self._model

    async def complete(self, client, request: AIChatRequest) -> AIChatResponse:
        self.complete_calls += 1
        idx = min(self.complete_calls - 1, len(self.complete_behaviors) - 1)
        behavior = self.complete_behaviors[idx] if self.complete_behaviors else f"{self.name} reply"
        if isinstance(behavior, Exception):
            raise behavior
        if callable(behavior):
            return behavior(request)
        return AIChatResponse(text=str(behavior), provider=self.name, model=self._model, latency_ms=10.0)

    async def stream(self, client, request: AIChatRequest):
        self.stream_calls += 1
        idx = min(self.stream_calls - 1, len(self.stream_behaviors) - 1)
        behavior = self.stream_behaviors[idx] if self.stream_behaviors else ["Hello ", "world"]
        if isinstance(behavior, Exception):
            raise behavior
        for item in behavior:
            if isinstance(item, Exception):
                raise item
            yield AIStreamChunk(delta=str(item), provider=self.name, model=self._model, done=False)
        yield AIStreamChunk(delta="", provider=self.name, model=self._model, done=True)

    async def health_check(self, client):
        self.health_calls += 1
        return self.health_behavior


def _configure_all_keys(monkeypatch):
    monkeypatch.setattr(settings, "AI_PROVIDER", "auto")
    monkeypatch.setattr(settings, "OPENAI_API_KEY", "sk-test-openai-secret-99999")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "AQ.test-gemini-secret-88888")
    monkeypatch.setattr(settings, "ANTHROPIC_API_KEY", "sk-ant-test-claude-secret-77777")
    monkeypatch.setattr(settings, "AI_RATE_LIMIT_MAX_RETRIES", 1)
    monkeypatch.setattr(settings, "AI_RATE_LIMIT_MAX_WAIT_SECONDS", 5.0)
    monkeypatch.setattr(settings, "AI_CIRCUIT_BREAKER_THRESHOLD", 2)
    monkeypatch.setattr(settings, "AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS", 60)
    monkeypatch.setattr(settings, "AI_QUOTA_COOLDOWN_SECONDS", 300)


@pytest.mark.asyncio
async def test_fallback_sequence_openai_gemini_claude_then_builtin(monkeypatch):
    _configure_all_keys(monkeypatch)
    openai = _MockProvider("openai", "OpenAI", "gpt-4o-mini")
    gemini = _MockProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _MockProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    openai.complete_behaviors = [AIProviderUnavailableError("openai", "OpenAI 503", status_code=503)]
    gemini.complete_behaviors = [AIProviderTimeoutError("gemini", "Gemini timed out")]
    claude.complete_behaviors = ["Claude handled your Kannada request."]

    mgr = AIProviderManager(providers={"openai": openai, "gemini": gemini, "claude": claude})
    assert mgr.get_provider_order() == ["openai", "gemini", "claude"]

    resp, _ = await mgr.complete_chat(
        AIChatRequest(messages=[{"role": "user", "content": "Help me schedule a call"}], request_id="req-seq-1"),
        allow_in_test=True,
    )
    assert resp is not None
    assert resp.provider == "claude"
    assert resp.failover_from == "openai"
    assert openai.complete_calls == 1
    assert gemini.complete_calls == 1
    assert claude.complete_calls == 1

    # Duplicate request_id returns cached canonical response without calling any provider again
    resp_dup, _ = await mgr.complete_chat(
        AIChatRequest(messages=[{"role": "user", "content": "Help me schedule a call"}], request_id="req-seq-1"),
        allow_in_test=True,
    )
    assert resp_dup.text == resp.text
    assert claude.complete_calls == 1

    # If Claude also fails, returns None cleanly so AIService falls back to built-in multilingual engine
    claude.complete_behaviors = [AIProviderUnavailableError("claude", "Claude 500", status_code=500)]
    resp_none, note = await mgr.complete_chat(
        AIChatRequest(messages=[{"role": "user", "content": "Fallback to builtin"}], request_id="req-seq-2"),
        allow_in_test=True,
    )
    assert resp_none is None
    assert "Claude" in (note or "")


@pytest.mark.asyncio
async def test_quota_exhaustion_switches_without_retry_and_rate_limit_respects_retry_after(monkeypatch):
    _configure_all_keys(monkeypatch)
    slept = []

    async def fake_sleep(seconds: float):
        slept.append(seconds)

    openai = _MockProvider("openai", "OpenAI", "gpt-4o-mini")
    gemini = _MockProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _MockProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    # OpenAI reports quota exhaustion -> 0 retries, immediate circuit OPEN, immediate switch to Gemini
    openai.complete_behaviors = [
        AIQuotaExhaustedError(
            "openai",
            "OpenAI API quota/credits exhausted (HTTP 429) sk-test-openai-secret-99999",
            status_code=429,
            retryable=False,
            cooldown_seconds=300,
        )
    ]
    # Gemini hits temporary 429 with Retry-After: 2.0, retries once after sleeping 2.0s, and succeeds!
    gemini.complete_behaviors = [
        AIRateLimitError(
            "gemini",
            "Google Gemini rate limit (HTTP 429)",
            status_code=429,
            retryable=True,
            retry_after_seconds=2.0,
        ),
        "Gemini recovered after Retry-After!",
    ]

    mgr = AIProviderManager(
        providers={"openai": openai, "gemini": gemini, "claude": claude},
        sleep_fn=fake_sleep,
    )
    resp, note = await mgr.complete_chat(
        AIChatRequest(messages=[{"role": "user", "content": "Hello"}]),
        allow_in_test=True,
    )
    assert resp is not None
    assert resp.provider == "gemini"
    assert resp.text == "Gemini recovered after Retry-After!"
    assert openai.complete_calls == 1  # Zero repeated retries on quota exhaustion
    assert gemini.complete_calls == 2  # Retried once on temporary 429
    assert claude.complete_calls == 0
    assert slept == [2.0]
    assert mgr._circuits["openai"].state == CircuitState.OPEN
    # Secret must never appear in sanitized note
    assert "sk-test-openai-secret-99999" not in (note or "")


@pytest.mark.asyncio
async def test_invalid_user_input_never_falls_back(monkeypatch):
    _configure_all_keys(monkeypatch)
    openai = _MockProvider("openai", "OpenAI", "gpt-4o-mini")
    gemini = _MockProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _MockProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    mgr = AIProviderManager(providers={"openai": openai, "gemini": gemini, "claude": claude})

    with pytest.raises(AIInvalidInputError):
        await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "   "}]), allow_in_test=True)
    assert openai.complete_calls == 0
    assert gemini.complete_calls == 0

    # Even if provider raises AIInvalidInputError (e.g. 400 validation), must NOT fall back to Gemini/Claude
    openai.complete_behaviors = [AIInvalidInputError("Prompt exceeds maximum length", provider="openai", status_code=400)]
    with pytest.raises(AIInvalidInputError):
        await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "Bad payload"}]), allow_in_test=True)
    assert openai.complete_calls == 1
    assert gemini.complete_calls == 0
    assert claude.complete_calls == 0
    assert mgr._circuits["openai"].state == CircuitState.CLOSED


@pytest.mark.asyncio
async def test_circuit_breaker_and_automatic_primary_recovery_after_health_check(monkeypatch):
    _configure_all_keys(monkeypatch)
    clock = {"now": 100.0}

    openai = _MockProvider("openai", "OpenAI", "gpt-4o-mini")
    gemini = _MockProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _MockProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    openai.complete_behaviors = [AIProviderUnavailableError("openai", "OpenAI 502", status_code=502)]
    gemini.complete_behaviors = ["Gemini handling traffic"]

    mgr = AIProviderManager(
        providers={"openai": openai, "gemini": gemini, "claude": claude},
        monotonic_fn=lambda: clock["now"],
    )

    # Threshold is 2 -> 2 failures open OpenAI circuit
    await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "Turn 1"}]), allow_in_test=True)
    assert mgr._circuits["openai"].state == CircuitState.CLOSED
    await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "Turn 2"}]), allow_in_test=True)
    assert mgr._circuits["openai"].state == CircuitState.OPEN
    assert openai.complete_calls == 2

    # Within cooldown, OpenAI is skipped completely and Gemini handles Turn 3 directly
    r3, _ = await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "Turn 3"}]), allow_in_test=True)
    assert r3.provider == "gemini"
    assert openai.complete_calls == 2

    # Advance past cooldown + OpenAI health check succeeds -> automatically restores primary!
    clock["now"] += 75.0
    openai.health_behavior = (True, 8.4, None)
    openai.complete_behaviors = ["OpenAI restored!"]

    r4, _ = await mgr.complete_chat(AIChatRequest(messages=[{"role": "user", "content": "Turn 4"}]), allow_in_test=True)
    assert openai.health_calls == 1
    assert mgr._circuits["openai"].state == CircuitState.CLOSED
    assert r4.provider == "openai"
    assert r4.text == "OpenAI restored!"


@pytest.mark.asyncio
async def test_streaming_failover_and_duplicate_response_prevention(monkeypatch):
    _configure_all_keys(monkeypatch)
    openai = _MockProvider("openai", "OpenAI", "gpt-4o-mini")
    gemini = _MockProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _MockProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    # Pre-stream failure on OpenAI switches cleanly to Gemini without duplicating chunks
    openai.stream_behaviors = [AIProviderUnavailableError("openai", "OpenAI stream 503", status_code=503)]
    gemini.stream_behaviors = [["Namaste ", "Rahul!"]]

    mgr = AIProviderManager(providers={"openai": openai, "gemini": gemini, "claude": claude})
    chunks = []
    async for c in mgr.stream_chat(AIChatRequest(messages=[{"role": "user", "content": "Greet Rahul"}]), allow_in_test=True):
        if c.delta:
            chunks.append((c.provider, c.delta))
    assert chunks == [("gemini", "Namaste "), ("gemini", "Rahul!")]
    assert claude.stream_calls == 0

    # Mid-stream failure after OpenAI already emitted partial output must NOT re-emit a second provider's response
    openai.stream_behaviors = [["Partial ", AIProviderUnavailableError("openai", "Stream reset", status_code=502)]]
    gemini.stream_calls = 0
    partial = []
    with pytest.raises(AIProviderUnavailableError):
        async for c in mgr.stream_chat(AIChatRequest(messages=[{"role": "user", "content": "Stream again"}]), allow_in_test=True):
            if c.delta:
                partial.append((c.provider, c.delta))
    assert partial == [("openai", "Partial ")]
    assert gemini.stream_calls == 0


def test_secret_sanitization_masks_all_provider_keys(monkeypatch):
    _configure_all_keys(monkeypatch)
    raw = (
        "Failed calling https://generativelanguage.googleapis.com/v1beta/models/x?key=AQ.Ab8TestKey123456 "
        "headers x-api-key: sk-ant-test-claude-secret-77777 Authorization: Bearer sk-test-openai-secret-99999"
    )
    cleaned = sanitize_ai_error(raw)
    assert "AQ.Ab8TestKey123456" not in cleaned
    assert "sk-ant-test-claude-secret-77777" not in cleaned
    assert "sk-test-openai-secret-99999" not in cleaned
    assert "[REDACTED]" in cleaned


@pytest.mark.asyncio
async def test_streaming_endpoint_conversation_history_and_admin_ai_health(client: AsyncClient, monkeypatch):
    # Register normal user
    email = f"stream.{uuid.uuid4().hex[:6]}@example.com"
    reg = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": "Stream User", "preferred_language": "en"},
    )
    assert reg.status_code == 201
    user_headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Unauthenticated stream rejected; blank message returns 400 cleanly
    assert (await client.post("/api/v1/assistant/command/stream", json={"message": "Hello"})).status_code == 401
    assert (
        await client.post("/api/v1/assistant/ai-suggest-invalid-check", headers=user_headers)
    ).status_code in (404, 405)

    # Blank intent to /messages/ai-suggest raises AIInvalidInputError -> HTTP 400 (no provider fallback)
    bad_suggest = await client.post(
        "/api/v1/messages/ai-suggest",
        headers=user_headers,
        json={"intent_description": "   ", "target_language": "en", "tone": "polite"},
    )
    assert bad_suggest.status_code == 400

    # /api/v1/admin/ai/health is disabled (404) in private mode; user-scoped /assistant/ai/capabilities works without secrets
    assert (await client.get("/api/v1/admin/ai/health", headers=user_headers)).status_code == 404
    caps_res = await client.get("/api/v1/assistant/ai/capabilities", headers=user_headers)
    assert caps_res.status_code == 200
    assert caps_res.json()["preferred_order"][-1] == "builtin"
    assert settings.GEMINI_API_KEY not in caps_res.text or not settings.GEMINI_API_KEY

    # Test multilingual SSE stream (turn 1 -> conversation created, turn 2 -> preserves history + single assistant msg)
    s1 = await client.post(
        "/api/v1/assistant/command/stream",
        headers=user_headers,
        json={"message": "What can you help me with?", "language": "kn"},
    )
    assert s1.status_code == 200
    events1 = [
        json.loads(line[6:])
        for line in s1.text.splitlines()
        if line.startswith("data: ")
    ]
    done1 = [e for e in events1 if e.get("type") == "done"]
    assert len(done1) == 1
    conv_id = done1[0]["conversation_id"]

    # Turn 2 in Hindi on the same conversation_id preserves conversation history cleanly
    s2 = await client.post(
        "/api/v1/assistant/command/stream",
        headers=user_headers,
        json={"message": "मेरे खाते की स्थिति बताएं", "conversation_id": conv_id, "language": "hi"},
    )
    assert s2.status_code == 200
    detail = await client.get(f"/api/v1/conversations/{conv_id}", headers=user_headers)
    assert detail.status_code == 200
    assert len(detail.json()["messages"]) == 4  # 2 user + 2 assistant (no duplicate replies)

    # Other user cannot stream into User 1's conversation (tenant isolation preserved)
    other_reg = await client.post(
        "/api/v1/auth/register",
        json={"email": f"other.{uuid.uuid4().hex[:6]}@example.com", "password": "Password123!", "full_name": "Other"},
    )
    other_headers = {"Authorization": f"Bearer {other_reg.json()['access_token']}"}
    assert (
        await client.post(
            "/api/v1/assistant/command/stream",
            headers=other_headers,
            json={"message": "Hello", "conversation_id": conv_id},
        )
    ).status_code == 404
