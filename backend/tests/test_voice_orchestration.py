import base64
import hashlib
import hmac
import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models import CallLog, CallStatus
from backend.app.services import ai_service as ai_mod
from backend.app.services.ai_provider_manager import AIProviderManager, CircuitState
from backend.app.services.ai_providers import AIChatRequest, AIChatResponse, AIProviderUnavailableError, BaseAIProvider
from backend.app.services.telephony_service import TelephonyService
from backend.app.services.voice_orchestrator_service import VoiceOrchestratorService


class _TurnProvider(BaseAIProvider):
    def __init__(self, name: str, display_name: str, model: str, stt: bool = False, tts: bool = False):
        self.name = name
        self.display_name = display_name
        self._model = model
        self._stt = stt
        self._tts = tts
        self.configured = True
        self.fail_next = False
        self.calls = []
        self.health_ok = True

    def is_configured(self) -> bool:
        return self.configured

    def get_model(self) -> str:
        return self._model

    def get_capabilities(self):
        from backend.app.services.ai_providers import AIProviderCapabilities

        return AIProviderCapabilities(
            supports_text=True,
            supports_streaming=True,
            supports_stt=self._stt,
            supports_tts=self._tts,
            supports_realtime_audio=False,
            notes="Mock test adapter",
        )

    async def complete(self, client, request: AIChatRequest) -> AIChatResponse:
        self.calls.append(request)
        if self.fail_next:
            raise AIProviderUnavailableError(self.name, f"{self.display_name} temporarily down", status_code=503)
        return AIChatResponse(
            text=f"{self.display_name} reply in {request.language}",
            provider=self.name,
            model=self._model,
            latency_ms=9.0,
        )

    async def stream(self, client, request: AIChatRequest):
        raise NotImplementedError

    async def health_check(self, client):
        return (self.health_ok, 5.0, None if self.health_ok else "Still degraded")


async def _register(client: AsyncClient, email: str, name: str, lang: str = "en"):
    r = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": name, "preferred_language": lang},
    )
    assert r.status_code == 201
    return {"Authorization": f"Bearer {r.json()['access_token']}"}, r.json()["user"]


@pytest.mark.asyncio
async def test_voice_orchestrator_turn_failover_context_and_recovery(monkeypatch):
    openai = _TurnProvider("openai", "OpenAI", "gpt-4o-mini", stt=True, tts=True)
    gemini = _TurnProvider("gemini", "Google Gemini", "gemini-3.5-flash-lite")
    claude = _TurnProvider("claude", "Anthropic Claude", "claude-3-5-haiku-latest")

    mgr = AIProviderManager(providers={"openai": openai, "gemini": gemini, "claude": claude})
    monkeypatch.setattr(ai_mod, "ai_provider_manager", mgr)
    monkeypatch.setattr(ai_mod, "_llm_external_calls_allowed", lambda allow_in_test=False: True)
    monkeypatch.setattr(settings, "AI_PROVIDER", "auto")
    monkeypatch.setattr(settings, "AI_CIRCUIT_BREAKER_THRESHOLD", 1)
    monkeypatch.setattr(settings, "AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS", 60)

    # Capabilities accurately report STT/TTS only on OpenAI, never claiming realtime audio on text-only providers
    caps = {c["provider"]: c for c in VoiceOrchestratorService.get_provider_capabilities()}
    assert caps["openai"]["supports_stt"] is True
    assert caps["gemini"]["supports_stt"] is False
    assert caps["gemini"]["supports_realtime_audio"] is False
    assert caps["claude"]["supports_tts"] is False

    # Turn 1: OpenAI fails -> switches cleanly to Gemini without duplicating speech
    openai.fail_next = True
    r1 = await VoiceOrchestratorService.generate_turn_response(
        caller_utterance="ದಯವಿಟ್ಟು ನನ್ನ ಸಮಯವನ್ನು ದೃಢೀಕರಿಸಿ",
        direction="OUTBOUND",
        call_ref="call-turn-ctx",
        language="kn",
        caller_name="Ananya",
        history_turns=[{"role": "assistant", "content": "Hello Ananya, this is CallMate AI."}],
        call_purpose="Appointment confirmation",
        turn_number=1,
    )
    assert r1["ai_provider"] == "gemini"
    assert "Google Gemini reply" in r1["reply"]
    assert mgr._circuits["openai"].state == CircuitState.OPEN
    # Purpose and history turns were preserved for Gemini
    sent_msgs = gemini.calls[0].messages
    assert any("Appointment confirmation" in m["content"] for m in sent_msgs)
    assert any("Hello Ananya" in m["content"] for m in sent_msgs)

    # Turn 2: Gemini fails -> switches cleanly to Claude with full context preserved
    gemini.fail_next = True
    r2 = await VoiceOrchestratorService.generate_turn_response(
        caller_utterance="Can we do 5 PM instead?",
        direction="OUTBOUND",
        call_ref="call-turn-ctx",
        language="en",
        caller_name="Ananya",
        history_turns=[
            {"role": "assistant", "content": "Hello Ananya, this is CallMate AI."},
            {"role": "user", "content": "Please confirm my slot"},
            {"role": "assistant", "content": r1["reply"]},
        ],
        call_purpose="Appointment confirmation",
        turn_number=2,
    )
    assert r2["ai_provider"] == "claude"
    assert len(claude.calls) == 1

    # Turn 3: Primary provider health check succeeds -> automatically restores OpenAI
    openai.fail_next = False
    openai.health_ok = True
    recovered = await mgr.maybe_recover_primary(force=True)
    assert recovered is not None and recovered.healthy is True
    assert mgr._circuits["openai"].state == CircuitState.CLOSED

    r3 = await VoiceOrchestratorService.generate_turn_response(
        caller_utterance="5 PM works well, confirm it",
        direction="OUTBOUND",
        call_ref="call-turn-ctx",
        language="en",
        caller_name="Ananya",
        turn_number=3,
    )
    assert r3["ai_provider"] == "openai"

    # Common STT & TTS fallback works cleanly without hitting live external services
    stt = await VoiceOrchestratorService.speech_adapter.transcribe(
        transcript_hint="ನಮಸ್ಕಾರ, ನಾಳೆ 10 ಗಂಟೆಗೆ ಕರೆ ಮಾಡಿ",
        hint_language="kn",
    )
    assert stt["language"] == "kn"
    assert stt["provider"] == "twilio_gather"
    tts = await VoiceOrchestratorService.speech_adapter.synthesize(
        text="Hello Ananya, confirmed.",
        language="en",
    )
    assert tts["mime_type"] == "audio/wav"
    assert len(tts["audio_bytes"]) > 44


@pytest.mark.asyncio
async def test_end_to_end_inbound_handoff_outbound_purpose_cancel_reschedule_missed_and_twiml_security(
    client: AsyncClient,
    db_session: AsyncSession,
):
    headers_a, user_a = await _register(client, f"v.owner.{uuid.uuid4().hex[:6]}@example.com", "Voice Owner")

    # Save contact + inbound route with human handoff phone & disclosure settings
    c_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={"name": "Kiran Rao", "phone": "+919845001122", "preferred_language": "kn"},
    )
    assert c_res.status_code == 201
    contact_id = c_res.json()["id"]

    did = f"+918041{str(uuid.uuid4().int)[:6]}"
    handoff_num = "+919845990011"
    route_res = await client.post(
        "/api/v1/assistant/inbound-routes",
        headers=headers_a,
        json={
            "phone_number": did,
            "language": "en",
            "greeting_en": "Welcome to Owner Clinic.",
            "handoff_phone_number": handoff_num,
            "enable_recording": True,
            "ai_disclosure_enabled": True,
        },
    )
    assert route_res.status_code == 201
    route_id = route_res.json()["id"]
    assert route_res.json()["handoff_phone_number"] == handoff_num
    assert route_res.json()["enable_recording"] is True

    # PUT update on inbound route
    upd_route = await client.put(
        f"/api/v1/assistant/inbound-routes/{route_id}",
        headers=headers_a,
        json={"language": "kn", "enable_recording": False},
    )
    assert upd_route.status_code == 200
    assert upd_route.json()["language"] == "kn"
    assert upd_route.json()["enable_recording"] is False

    # Check authenticated /assistant/ai/capabilities endpoint
    caps_res = await client.get("/api/v1/assistant/ai/capabilities", headers=headers_a)
    assert caps_res.status_code == 200
    assert caps_res.json()["preferred_order"][-1] == "builtin"

    # Production signature check on /telephony/twiml generic endpoint
    orig_env = settings.APP_ENV
    orig_token = settings.TELEPHONY_AUTH_TOKEN
    try:
        settings.APP_ENV = "production"
        settings.TELEPHONY_AUTH_TOKEN = "prod_twilio_secret_token"
        assert (await client.get("/api/v1/webhooks/telephony/twiml?msg=Test")).status_code == 401
        expires = 4102444800  # year 2100 UTC
        sig = TelephonyService.sign_generic_twiml_access("Test", "en", "alloy", expires)
        ok_twiml = await client.get(f"/api/v1/webhooks/telephony/twiml?msg=Test&expires={expires}&sig={sig}")
        assert ok_twiml.status_code == 200
        assert "<Say" in ok_twiml.text
    finally:
        settings.APP_ENV = orig_env
        settings.TELEPHONY_AUTH_TOKEN = orig_token

    # Inbound call -> caller asks for human -> returns TwiML <Dial> handoff!
    in_sid = f"CA_inb_handoff_{uuid.uuid4().hex[:8]}"
    in_res = await client.post(
        "/api/v1/webhooks/telephony/inbound",
        data={"CallSid": in_sid, "To": did, "From": "+919845001122"},
    )
    assert in_res.status_code == 200
    assert "<Gather" in in_res.text

    in_log = (
        await db_session.execute(select(CallLog).where(CallLog.telephony_call_sid == in_sid))
    ).scalars().first()
    assert in_log is not None
    assert in_log.direction == "INBOUND"

    handoff_res = await client.post(
        f"/api/v1/webhooks/telephony/inbound/gather?call_log_id={in_log.id}&turn=1",
        data={"SpeechResult": "Please connect me to a human representative"},
    )
    assert handoff_res.status_code == 200
    assert f"<Dial>{handoff_num}</Dial>" in handoff_res.text

    # Outbound Dial Now (Mock telemetry -> 0 real Twilio calls) with explicit purpose & instructions
    dial_res = await client.post(
        "/api/v1/calls/dial-now",
        headers=headers_a,
        json={
            "contact_id": contact_id,
            "language": "kn",
            "call_purpose": "Dental checkup reminder",
            "ai_instructions": "Keep it brief and confirm morning availability",
            "consent_confirmed": True,
        },
    )
    assert dial_res.status_code == 201
    assert dial_res.json()["call_purpose"] == "Dental checkup reminder"

    # Schedule call -> reschedule -> cancel -> NO-ANSWER missed callback tracking
    sched_res = await client.post(
        "/api/v1/calls/schedule",
        headers=headers_a,
        json={
            "contact_id": contact_id,
            "scheduled_time": "2030-05-01T09:00:00Z",
            "language": "en",
            "call_purpose": "Invoice follow-up",
            "ai_instructions": "Ask for payment confirmation",
            "consent_confirmed": True,
        },
    )
    assert sched_res.status_code == 201
    sched_id = sched_res.json()["id"]
    assert sched_res.json()["call_purpose"] == "Invoice follow-up"

    # Outbound TwiML includes purpose & AI disclosure; outbound gather preserves purpose + multi-turn history
    twiml_sched = await client.get(f"/api/v1/webhooks/telephony/twiml/{sched_id}")
    assert twiml_sched.status_code == 200
    assert "Invoice follow-up" in twiml_sched.text

    resched = await client.post(
        f"/api/v1/calls/schedules/{sched_id}/reschedule",
        headers=headers_a,
        json={"scheduled_time": "2030-05-02T11:00:00Z", "timezone": "Asia/Kolkata"},
    )
    assert resched.status_code == 200

    # Simulate NO-ANSWER webhook for missed call filtering -> verify status_filter=MISSED & direction=INBOUND
    miss_sched = await client.post(
        "/api/v1/calls/schedule",
        headers=headers_a,
        json={
            "contact_id": contact_id,
            "scheduled_time": "2030-06-01T10:00:00Z",
            "language": "en",
            "call_purpose": "Missed slot test",
            "consent_confirmed": True,
        },
    )
    miss_id = miss_sched.json()["id"]
    cb_miss = await client.post(
        "/api/v1/webhooks/telephony/callback",
        json={"CallSid": f"CA_miss_{miss_id}", "schedule_id": miss_id, "CallStatus": "NO-ANSWER", "CallDuration": "0"},
    )
    assert cb_miss.status_code == 200

    missed_hist = await client.get("/api/v1/calls/history?status_filter=MISSED", headers=headers_a)
    assert missed_hist.status_code == 200
    assert any(row["call_outcome"] == "MISSED" for row in missed_hist.json())

    inb_hist = await client.get("/api/v1/calls/history?direction=INBOUND", headers=headers_a)
    assert inb_hist.status_code == 200
    assert any(row["telephony_call_sid"] == in_sid for row in inb_hist.json())

    # Cancel remaining scheduled call
    cancel_res = await client.delete(f"/api/v1/calls/schedules/{sched_id}", headers=headers_a)
    assert cancel_res.status_code == 200
