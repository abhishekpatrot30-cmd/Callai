from __future__ import annotations

import json
import re
import time
from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any, AsyncIterator, Dict, List, Mapping, Optional, Tuple

import httpx

from backend.app.core.config import settings

_SECRET_PATTERNS = (
    re.compile(r"\bsk-ant-[A-Za-z0-9\-_]{8,}\b"),
    re.compile(r"\bsk-[A-Za-z0-9\-_]{10,}\b"),
    re.compile(r"\bAQ\.[A-Za-z0-9\-_]{10,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z\-_]{12,}\b"),
    re.compile(r"(?i)(bearer\s+)[A-Za-z0-9\-_.~+/]+=*"),
    re.compile(r"(?i)([?&](?:key|api_key)=)[^&\s]+"),
    re.compile(r"(?i)((?:x-api-key|x-goog-api-key|authorization)\s*[:=]\s*)[^\s,;]+"),
)


def sanitize_ai_error(raw_text: Optional[str], extra_secrets: Tuple[str, ...] = ()) -> str:
    """Scrubs API keys, tokens, and credentials from any provider error text."""
    text = (raw_text or "").strip()
    if not text:
        return "Provider error"

    for secret in extra_secrets:
        val = (secret or "").strip()
        if val and len(val) >= 6:
            text = text.replace(val, "[REDACTED]")

    for key_attr in ("OPENAI_API_KEY", "GEMINI_API_KEY", "ANTHROPIC_API_KEY"):
        configured = (getattr(settings, key_attr, "") or "").strip()
        if configured and len(configured) >= 6:
            text = text.replace(configured, "[REDACTED]")

    for idx, pat in enumerate(_SECRET_PATTERNS):
        if idx >= 4:
            text = pat.sub(r"\1[REDACTED]", text)
        else:
            text = pat.sub("[REDACTED]", text)

    return text[:260]


def strip_markdown_json_fence(raw_text: str) -> str:
    text = (raw_text or "").strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip() == "```":
            lines = lines[:-1]
        text = "\n".join(lines).strip()
    return text


def parse_retry_after_seconds(headers: Optional[Mapping[str, str]]) -> Optional[float]:
    if not headers:
        return None
    raw = None
    for k, v in headers.items():
        if k.lower() == "retry-after":
            raw = (v or "").strip()
            break
    if not raw:
        return None
    try:
        seconds = float(raw)
        return max(0.0, seconds)
    except ValueError:
        pass
    try:
        target_dt = parsedate_to_datetime(raw)
        if target_dt.tzinfo is None:
            target_dt = target_dt.replace(tzinfo=timezone.utc)
        delta = (target_dt - datetime.now(timezone.utc)).total_seconds()
        return max(0.0, delta)
    except Exception:
        return None


def _split_system_and_turns(messages: List[Dict[str, str]]) -> Tuple[str, List[Dict[str, str]]]:
    system_parts: List[str] = []
    turns: List[Dict[str, str]] = []
    for item in messages:
        role = (item.get("role") or "user").strip().lower()
        content = (item.get("content") or "").strip()
        if not content:
            continue
        if role == "system":
            system_parts.append(content)
        elif role in ("assistant", "model"):
            turns.append({"role": "assistant", "content": content})
        else:
            turns.append({"role": "user", "content": content})
    return "\n\n".join(system_parts), turns


class AIProviderError(Exception):
    """Normalized provider exception with sanitized message and fallback behavior flags."""

    def __init__(
        self,
        provider: str,
        message: str,
        *,
        status_code: Optional[int] = None,
        retryable: bool = False,
        should_fallback: bool = True,
        trip_circuit: bool = True,
        cooldown_seconds: Optional[int] = None,
        retry_after_seconds: Optional[float] = None,
    ):
        self.provider = provider
        self.status_code = status_code
        self.retryable = retryable
        self.should_fallback = should_fallback
        self.trip_circuit = trip_circuit
        self.cooldown_seconds = cooldown_seconds
        self.retry_after_seconds = retry_after_seconds
        super().__init__(sanitize_ai_error(message))


class AIInvalidInputError(AIProviderError):
    """Invalid user input or validation error — must NOT trigger provider fallback."""

    def __init__(self, message: str, *, provider: str = "validation", status_code: Optional[int] = 400):
        super().__init__(
            provider,
            message,
            status_code=status_code,
            retryable=False,
            should_fallback=False,
            trip_circuit=False,
        )


class AIQuotaExhaustedError(AIProviderError):
    """Billing / quota exhaustion — switch providers immediately with zero retries."""


class AIRateLimitError(AIProviderError):
    """Temporary HTTP 429 rate limit — bounded retry respecting Retry-After, then fallback."""


class AIAuthError(AIProviderError):
    """Authentication/authorization failure — switch providers without retrying."""


class AIProviderTimeoutError(AIProviderError):
    """Request timeout — controlled fallback and circuit accounting."""


class AIProviderUnavailableError(AIProviderError):
    """5xx or upstream service failure — controlled fallback and circuit accounting."""


def classify_http_failure(
    provider: str,
    label: str,
    status_code: int,
    body_text: str,
    headers: Optional[Mapping[str, str]] = None,
) -> AIProviderError:
    body_lower = (body_text or "").lower()
    retry_after = parse_retry_after_seconds(headers)

    if status_code == 429:
        quota_markers = (
            "insufficient_quota",
            "exceeded your current quota",
            "billing",
            "credit balance is too low",
            "credit balance",
            "no credits",
            "quota exceeded",
            "quota_exceeded",
        )
        temp_markers = (
            "rate_limit",
            "rate limit",
            "too many requests",
            "requests per minute",
            "tokens per minute",
            "overloaded",
        )
        is_quota = any(m in body_lower for m in quota_markers) or (
            "resource_exhausted" in body_lower
            and not any(t in body_lower for t in temp_markers)
            and retry_after is None
        )
        if is_quota:
            return AIQuotaExhaustedError(
                provider,
                f"{label} API quota/credits exhausted (HTTP 429). Switching providers.",
                status_code=429,
                retryable=False,
                should_fallback=True,
                trip_circuit=True,
                cooldown_seconds=max(60, int(getattr(settings, "AI_QUOTA_COOLDOWN_SECONDS", 300) or 300)),
            )
        return AIRateLimitError(
            provider,
            f"{label} API temporary rate limit reached (HTTP 429).",
            status_code=429,
            retryable=True,
            should_fallback=True,
            trip_circuit=True,
            retry_after_seconds=retry_after,
        )

    if status_code in (401, 403):
        return AIAuthError(
            provider,
            f"{label} API credentials were rejected (HTTP {status_code}).",
            status_code=status_code,
            retryable=False,
            should_fallback=True,
            trip_circuit=True,
            cooldown_seconds=max(60, int(getattr(settings, "AI_QUOTA_COOLDOWN_SECONDS", 300) or 300)),
        )

    if status_code in (400, 422):
        input_markers = (
            "invalid_value",
            "context_length_exceeded",
            "maximum context length",
            "invalid message",
            "empty content",
            "messages: at least one message",
            "content is required",
        )
        if any(m in body_lower for m in input_markers):
            return AIInvalidInputError(
                "Input prompt exceeds provider limits or is invalid.",
                provider=provider,
                status_code=status_code,
            )
        return AIProviderUnavailableError(
            provider,
            f"{label} request rejected by provider (HTTP {status_code}).",
            status_code=status_code,
            retryable=False,
            should_fallback=True,
            trip_circuit=True,
        )

    if status_code == 529 or status_code >= 500:
        return AIProviderUnavailableError(
            provider,
            f"{label} upstream service error (HTTP {status_code}).",
            status_code=status_code,
            retryable=True,
            should_fallback=True,
            trip_circuit=True,
        )

    return AIProviderUnavailableError(
        provider,
        f"{label} API returned HTTP {status_code}.",
        status_code=status_code,
        retryable=False,
        should_fallback=True,
        trip_circuit=True,
    )


@dataclass
class AIChatRequest:
    messages: List[Dict[str, str]]
    temperature: float = 0.4
    max_tokens: int = 350
    json_mode: bool = False
    timeout: Optional[float] = None
    request_id: Optional[str] = None
    language: str = "en"


@dataclass
class AIChatResponse:
    text: str
    provider: str
    model: str
    latency_ms: float
    failover_from: Optional[str] = None
    provider_note: Optional[str] = None


@dataclass
class AIStreamChunk:
    delta: str
    provider: str
    model: str
    done: bool = False


@dataclass
class AIProviderCapabilities:
    supports_text: bool = True
    supports_streaming: bool = True
    supports_stt: bool = False
    supports_tts: bool = False
    supports_realtime_audio: bool = False
    notes: str = ""


@dataclass
class AIProviderHealth:
    provider: str
    display_name: str
    configured: bool
    model: str
    circuit_state: str
    healthy: bool
    latency_ms: Optional[float] = None
    consecutive_failures: int = 0
    cooldown_remaining_seconds: int = 0
    last_error: Optional[str] = None
    last_checked_at: Optional[datetime] = None
    capabilities: AIProviderCapabilities = field(default_factory=AIProviderCapabilities)


class BaseAIProvider(ABC):
    name: str
    display_name: str

    @abstractmethod
    def is_configured(self) -> bool:
        ...

    @abstractmethod
    def get_model(self) -> str:
        ...

    def get_capabilities(self) -> AIProviderCapabilities:
        return AIProviderCapabilities()

    @abstractmethod
    async def complete(self, client: httpx.AsyncClient, request: AIChatRequest) -> AIChatResponse:
        ...

    @abstractmethod
    async def stream(self, client: httpx.AsyncClient, request: AIChatRequest) -> AsyncIterator[AIStreamChunk]:
        ...

    @abstractmethod
    async def health_check(self, client: httpx.AsyncClient) -> Tuple[bool, float, Optional[str]]:
        ...


def validate_chat_request(request: AIChatRequest) -> None:
    if not request or not isinstance(request.messages, list) or len(request.messages) == 0:
        raise AIInvalidInputError("AI chat request must include at least one message.")
    has_non_empty_user_or_prompt = any(
        isinstance(m, dict) and (m.get("content") or "").strip() and (m.get("role") or "user") != "system"
        for m in request.messages
    )
    if not has_non_empty_user_or_prompt:
        raise AIInvalidInputError("AI message content cannot be empty.")
    if request.max_tokens <= 0:
        raise AIInvalidInputError("max_tokens must be greater than zero.")


class OpenAIProvider(BaseAIProvider):
    name = "openai"
    display_name = "OpenAI"

    def is_configured(self) -> bool:
        return bool((getattr(settings, "OPENAI_API_KEY", "") or "").strip())

    def get_model(self) -> str:
        return (getattr(settings, "OPENAI_MODEL", "gpt-4o-mini") or "gpt-4o-mini").strip()

    def get_capabilities(self) -> AIProviderCapabilities:
        return AIProviderCapabilities(
            supports_text=True,
            supports_streaming=True,
            supports_stt=True,
            supports_tts=True,
            supports_realtime_audio=False,
            notes="Chat via OpenAI GPT; STT via Whisper; TTS via OpenAI TTS & Twilio Say.",
        )

    async def complete(self, client: httpx.AsyncClient, request: AIChatRequest) -> AIChatResponse:
        start = time.perf_counter()
        model = self.get_model()
        payload: Dict[str, Any] = {
            "model": model,
            "messages": request.messages,
            "temperature": request.temperature,
            "max_tokens": request.max_tokens,
        }
        if request.json_mode:
            payload["response_format"] = {"type": "json_object"}

        try:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY.strip()}"},
                json=payload,
            )
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(
                self.name,
                f"OpenAI request timed out ({type(exc).__name__}).",
                retryable=False,
                should_fallback=True,
                trip_circuit=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(
                self.name,
                f"OpenAI connection error ({type(exc).__name__}).",
                retryable=False,
                should_fallback=True,
                trip_circuit=True,
            ) from exc

        if resp.status_code != 200:
            raise classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:400], getattr(resp, "headers", None))

        data = resp.json()
        text = (((data.get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
        if request.json_mode:
            text = strip_markdown_json_fence(text)
        if not text:
            raise AIProviderUnavailableError(self.name, "OpenAI returned an empty response.")

        latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
        return AIChatResponse(text=text, provider=self.name, model=model, latency_ms=latency_ms)

    async def stream(self, client: httpx.AsyncClient, request: AIChatRequest) -> AsyncIterator[AIStreamChunk]:
        model = self.get_model()
        payload: Dict[str, Any] = {
            "model": model,
            "messages": request.messages,
            "temperature": request.temperature,
            "max_tokens": request.max_tokens,
            "stream": True,
        }
        try:
            async with client.stream(
                "POST",
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY.strip()}"},
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    raw_body = (await resp.aread()).decode("utf-8", errors="ignore")[:400]
                    raise classify_http_failure(self.name, self.display_name, resp.status_code, raw_body, resp.headers)

                async for line in resp.aiter_lines():
                    clean = (line or "").strip()
                    if not clean or not clean.startswith("data:"):
                        continue
                    data_str = clean[5:].strip()
                    if data_str == "[DONE]":
                        yield AIStreamChunk(delta="", provider=self.name, model=model, done=True)
                        return
                    try:
                        evt = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    choices = evt.get("choices") or []
                    delta = ((choices[0].get("delta") or {}).get("content") or "") if choices else ""
                    if delta:
                        yield AIStreamChunk(delta=delta, provider=self.name, model=model, done=False)
        except AIProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(self.name, f"OpenAI stream timed out ({type(exc).__name__}).") from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(self.name, f"OpenAI stream error ({type(exc).__name__}).") from exc

    async def health_check(self, client: httpx.AsyncClient) -> Tuple[bool, float, Optional[str]]:
        start = time.perf_counter()
        try:
            resp = await client.get(
                f"https://api.openai.com/v1/models/{self.get_model()}",
                headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY.strip()}"},
            )
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            if resp.status_code == 200:
                return True, latency_ms, None
            err = classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:300], getattr(resp, "headers", None))
            return False, latency_ms, sanitize_ai_error(str(err))
        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            return False, latency_ms, f"OpenAI health check unavailable ({type(exc).__name__})"


class GeminiProvider(BaseAIProvider):
    name = "gemini"
    display_name = "Google Gemini"

    def is_configured(self) -> bool:
        return bool((getattr(settings, "GEMINI_API_KEY", "") or "").strip())

    def get_model(self) -> str:
        raw = (getattr(settings, "GEMINI_MODEL", "gemini-3.5-flash-lite") or "gemini-3.5-flash-lite").strip()
        return raw.removeprefix("models/")

    def get_capabilities(self) -> AIProviderCapabilities:
        return AIProviderCapabilities(
            supports_text=True,
            supports_streaming=True,
            supports_stt=False,
            supports_tts=False,
            supports_realtime_audio=False,
            notes="Text-only LLM adapter; live PSTN audio uses Twilio Gather/Say.",
        )

    def _build_payload(self, request: AIChatRequest) -> Dict[str, Any]:
        sys_prompt, turns = _split_system_and_turns(request.messages)
        contents = [
            {
                "role": ("model" if t["role"] == "assistant" else "user"),
                "parts": [{"text": t["content"]}],
            }
            for t in turns
        ] or [{"role": "user", "parts": [{"text": "Respond."}]}]

        gen_config: Dict[str, Any] = {
            "temperature": request.temperature,
            "maxOutputTokens": request.max_tokens,
        }
        if request.json_mode:
            gen_config["responseMimeType"] = "application/json"

        payload: Dict[str, Any] = {
            "contents": contents,
            "generationConfig": gen_config,
        }
        if sys_prompt:
            payload["systemInstruction"] = {"parts": [{"text": sys_prompt}]}
        return payload

    @staticmethod
    def _extract_parts_text(data: Dict[str, Any]) -> str:
        candidates = data.get("candidates") or []
        parts = ((candidates[0].get("content") or {}).get("parts") or []) if candidates else []
        return "".join(
            p.get("text", "")
            for p in parts
            if isinstance(p, dict) and p.get("text") and not p.get("thought")
        )

    async def complete(self, client: httpx.AsyncClient, request: AIChatRequest) -> AIChatResponse:
        start = time.perf_counter()
        model = self.get_model()
        payload = self._build_payload(request)
        try:
            resp = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": settings.GEMINI_API_KEY.strip(),
                },
                json=payload,
            )
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(
                self.name,
                f"Gemini request timed out ({type(exc).__name__}).",
                retryable=False,
                should_fallback=True,
                trip_circuit=True,
            ) from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(
                self.name,
                f"Gemini connection error ({type(exc).__name__}).",
                retryable=False,
                should_fallback=True,
                trip_circuit=True,
            ) from exc

        if resp.status_code != 200:
            raise classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:400], getattr(resp, "headers", None))

        text = self._extract_parts_text(resp.json()).strip()
        if request.json_mode:
            text = strip_markdown_json_fence(text)
        if not text:
            raise AIProviderUnavailableError(self.name, "Gemini returned an empty response.")

        latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
        return AIChatResponse(text=text, provider=self.name, model=model, latency_ms=latency_ms)

    async def stream(self, client: httpx.AsyncClient, request: AIChatRequest) -> AsyncIterator[AIStreamChunk]:
        model = self.get_model()
        payload = self._build_payload(request)
        try:
            async with client.stream(
                "POST",
                f"https://generativelanguage.googleapis.com/v1beta/models/{model}:streamGenerateContent?alt=sse",
                headers={
                    "Content-Type": "application/json",
                    "x-goog-api-key": settings.GEMINI_API_KEY.strip(),
                },
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    raw_body = (await resp.aread()).decode("utf-8", errors="ignore")[:400]
                    raise classify_http_failure(self.name, self.display_name, resp.status_code, raw_body, resp.headers)

                async for line in resp.aiter_lines():
                    clean = (line or "").strip()
                    if not clean or not clean.startswith("data:"):
                        continue
                    data_str = clean[5:].strip()
                    if data_str == "[DONE]":
                        yield AIStreamChunk(delta="", provider=self.name, model=model, done=True)
                        return
                    try:
                        evt = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    chunk_text = self._extract_parts_text(evt)
                    if chunk_text:
                        yield AIStreamChunk(delta=chunk_text, provider=self.name, model=model, done=False)
                yield AIStreamChunk(delta="", provider=self.name, model=model, done=True)
        except AIProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(self.name, f"Gemini stream timed out ({type(exc).__name__}).") from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(self.name, f"Gemini stream error ({type(exc).__name__}).") from exc

    async def health_check(self, client: httpx.AsyncClient) -> Tuple[bool, float, Optional[str]]:
        start = time.perf_counter()
        try:
            resp = await client.get(
                f"https://generativelanguage.googleapis.com/v1beta/models/{self.get_model()}",
                headers={"x-goog-api-key": settings.GEMINI_API_KEY.strip()},
            )
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            if resp.status_code == 200:
                return True, latency_ms, None
            err = classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:300], getattr(resp, "headers", None))
            return False, latency_ms, sanitize_ai_error(str(err))
        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            return False, latency_ms, f"Gemini health check unavailable ({type(exc).__name__})"


class ClaudeProvider(BaseAIProvider):
    name = "claude"
    display_name = "Anthropic Claude"
    ANTHROPIC_VERSION = "2023-06-01"

    def is_configured(self) -> bool:
        return bool((getattr(settings, "ANTHROPIC_API_KEY", "") or "").strip())

    def get_model(self) -> str:
        return (getattr(settings, "ANTHROPIC_MODEL", "claude-3-5-haiku-latest") or "claude-3-5-haiku-latest").strip()

    def get_capabilities(self) -> AIProviderCapabilities:
        return AIProviderCapabilities(
            supports_text=True,
            supports_streaming=True,
            supports_stt=False,
            supports_tts=False,
            supports_realtime_audio=False,
            notes="Text-only LLM adapter; live PSTN audio uses Twilio Gather/Say.",
        )

    def _headers(self) -> Dict[str, str]:
        return {
            "Content-Type": "application/json",
            "x-api-key": settings.ANTHROPIC_API_KEY.strip(),
            "anthropic-version": self.ANTHROPIC_VERSION,
        }

    def _build_payload(self, request: AIChatRequest, *, stream: bool = False) -> Dict[str, Any]:
        sys_prompt, turns = _split_system_and_turns(request.messages)
        if request.json_mode:
            json_instruction = "Respond strictly with a valid JSON object matching the requested schema."
            sys_prompt = f"{sys_prompt}\n\n{json_instruction}".strip() if sys_prompt else json_instruction

        payload: Dict[str, Any] = {
            "model": self.get_model(),
            "max_tokens": request.max_tokens,
            "temperature": request.temperature,
            "messages": turns or [{"role": "user", "content": "Respond."}],
        }
        if sys_prompt:
            payload["system"] = sys_prompt
        if stream:
            payload["stream"] = True
        return payload

    async def complete(self, client: httpx.AsyncClient, request: AIChatRequest) -> AIChatResponse:
        start = time.perf_counter()
        model = self.get_model()
        payload = self._build_payload(request, stream=False)
        try:
            resp = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers=self._headers(),
                json=payload,
            )
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(self.name, f"Claude request timed out ({type(exc).__name__}).") from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(self.name, f"Claude connection error ({type(exc).__name__}).") from exc

        if resp.status_code != 200:
            raise classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:400], getattr(resp, "headers", None))

        data = resp.json()
        blocks = data.get("content") or []
        text = "".join(
            b.get("text", "")
            for b in blocks
            if isinstance(b, dict) and b.get("type") == "text"
        ).strip()
        if request.json_mode:
            text = strip_markdown_json_fence(text)
        if not text:
            raise AIProviderUnavailableError(self.name, "Claude returned an empty response.")

        latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
        return AIChatResponse(text=text, provider=self.name, model=model, latency_ms=latency_ms)

    async def stream(self, client: httpx.AsyncClient, request: AIChatRequest) -> AsyncIterator[AIStreamChunk]:
        model = self.get_model()
        payload = self._build_payload(request, stream=True)
        try:
            async with client.stream(
                "POST",
                "https://api.anthropic.com/v1/messages",
                headers=self._headers(),
                json=payload,
            ) as resp:
                if resp.status_code != 200:
                    raw_body = (await resp.aread()).decode("utf-8", errors="ignore")[:400]
                    raise classify_http_failure(self.name, self.display_name, resp.status_code, raw_body, resp.headers)

                async for line in resp.aiter_lines():
                    clean = (line or "").strip()
                    if not clean or not clean.startswith("data:"):
                        continue
                    data_str = clean[5:].strip()
                    try:
                        evt = json.loads(data_str)
                    except json.JSONDecodeError:
                        continue
                    evt_type = evt.get("type")
                    if evt_type == "content_block_delta":
                        delta = ((evt.get("delta") or {}).get("text") or "")
                        if delta:
                            yield AIStreamChunk(delta=delta, provider=self.name, model=model, done=False)
                    elif evt_type == "message_stop":
                        yield AIStreamChunk(delta="", provider=self.name, model=model, done=True)
                        return
        except AIProviderError:
            raise
        except httpx.TimeoutException as exc:
            raise AIProviderTimeoutError(self.name, f"Claude stream timed out ({type(exc).__name__}).") from exc
        except httpx.HTTPError as exc:
            raise AIProviderUnavailableError(self.name, f"Claude stream error ({type(exc).__name__}).") from exc

    async def health_check(self, client: httpx.AsyncClient) -> Tuple[bool, float, Optional[str]]:
        start = time.perf_counter()
        try:
            resp = await client.get(
                f"https://api.anthropic.com/v1/models/{self.get_model()}",
                headers={
                    "x-api-key": settings.ANTHROPIC_API_KEY.strip(),
                    "anthropic-version": self.ANTHROPIC_VERSION,
                },
            )
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            if resp.status_code == 200:
                return True, latency_ms, None
            err = classify_http_failure(self.name, self.display_name, resp.status_code, resp.text[:300], getattr(resp, "headers", None))
            return False, latency_ms, sanitize_ai_error(str(err))
        except Exception as exc:
            latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
            return False, latency_ms, f"Claude health check unavailable ({type(exc).__name__})"
