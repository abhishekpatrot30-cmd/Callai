from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

from backend.app.core.config import settings
from backend.app.services.ai_provider_manager import ai_provider_manager
from backend.app.services.ai_service import AIService
from backend.app.services.speech_service import SpeechService


class SpeechToTextAdapter(ABC):
    @abstractmethod
    async def transcribe(
        self,
        *,
        audio_bytes: Optional[bytes] = None,
        filename: str = "voice.wav",
        hint_language: Optional[str] = None,
        transcript_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        ...


class TextToSpeechAdapter(ABC):
    @abstractmethod
    async def synthesize(
        self,
        *,
        text: str,
        language: str = "en",
        voice_identifier: str = "alloy",
    ) -> Dict[str, Any]:
        ...


class UnifiedVoiceSpeechAdapter(SpeechToTextAdapter, TextToSpeechAdapter):
    """
    Capability-aware STT/TTS bridge:
    - Uses OpenAI Whisper/TTS when OpenAI audio capabilities are active.
    - Uses Twilio <Gather> SpeechResult / <Say> or offline PCM fallback when text-only
      providers (Gemini, Claude) handle reasoning turns.
    """

    async def transcribe(
        self,
        *,
        audio_bytes: Optional[bytes] = None,
        filename: str = "voice.wav",
        hint_language: Optional[str] = None,
        transcript_hint: Optional[str] = None,
    ) -> Dict[str, Any]:
        if audio_bytes:
            return await SpeechService.transcribe_audio(
                audio_bytes=audio_bytes,
                filename=filename,
                hint_language=hint_language,
                transcript_hint=transcript_hint,
            )
        clean_hint = (transcript_hint or "").strip()
        detected = SpeechService.detect_language(clean_hint, fallback=hint_language or "en") if clean_hint else (hint_language or "en")
        return {
            "transcript": clean_hint,
            "language": detected if detected in ("en", "hi", "kn") else "en",
            "provider": "twilio_gather" if clean_hint else "empty",
        }

    async def synthesize(
        self,
        *,
        text: str,
        language: str = "en",
        voice_identifier: str = "alloy",
    ) -> Dict[str, Any]:
        return await SpeechService.synthesize_speech(
            text=text,
            language=language,
            voice_identifier=voice_identifier,
        )


HANDOFF_PHRASES = (
    "human",
    "real person",
    "speak to someone",
    "talk to someone",
    "operator",
    "agent",
    "representative",
    "owner",
    "transfer call",
    "connect me",
    "customer care",
    "इंसान",
    "मालिक",
    "बात करा",
    "कनेक्ट कर",
    "ಮನುಷ್ಯ",
    "ಮಾಲೀಕರ",
    "ಮಾತನಾಡ",
    "ಸಂಪರ್ಕಿಸಿ",
)


class VoiceOrchestratorService:
    speech_adapter = UnifiedVoiceSpeechAdapter()

    @staticmethod
    def build_ai_and_recording_disclosure(
        *,
        language: str = "en",
        assistant_name: str = "CallMate",
        include_ai_identity: bool = True,
        include_recording_notice: bool = False,
    ) -> str:
        lang = (language or "en").lower()
        parts: List[str] = []

        if include_ai_identity:
            if lang == "hi":
                parts.append(f"यह कॉल {assistant_name} एआई सहायक द्वारा संचालित है।")
            elif lang == "kn":
                parts.append(f"ಈ ಕರೆಯನ್ನು {assistant_name} ಎಐ ಸಹಾಯಕ ನಿರ್ವಹಿಸುತ್ತಿದೆ.")
            else:
                parts.append(f"This call is assisted by {assistant_name} AI.")

        if include_recording_notice:
            if lang == "hi":
                parts.append("गुणवत्ता और सहायता के लिए यह कॉल रिकॉर्ड की जा सकती है।")
            elif lang == "kn":
                parts.append("ಗುಣಮಟ್ಟ ಮತ್ತು ಸಹಾಯಕ್ಕಾಗಿ ಈ ಕರೆಯನ್ನು ರೆಕಾರ್ಡ್ ಮಾಡಬಹುದು.")
            else:
                parts.append("This call may be recorded for accuracy and follow-up.")

        return " ".join(parts).strip()

    @staticmethod
    def is_handoff_requested(utterance: str, digits: str = "") -> bool:
        if (digits or "").strip() == "0":
            return True
        lower = (utterance or "").strip().lower()
        if not lower:
            return False
        return any(phrase in lower for phrase in HANDOFF_PHRASES)

    @staticmethod
    def build_handoff_message(language: str = "en", has_forwarding_number: bool = True) -> str:
        lang = (language or "en").lower()
        if has_forwarding_number:
            if lang == "hi":
                return "जी बिल्कुल, मैं आपको अभी हमारे प्रतिनिधि से जोड़ रहा हूँ। कृपया लाइन पर बने रहें।"
            if lang == "kn":
                return "ಖಂಡಿತ, ನಾನು ನಿಮ್ಮನ್ನು ಈಗಲೇ ಮಾಲೀಕರು ಅಥವಾ ಪ್ರತಿನಿಧಿಗೆ ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇನೆ. ದಯವಿಟ್ಟು ಲೈನ್‌ನಲ್ಲಿರಿ."
            return "Certainly, I am transferring you to a human representative now. Please stay on the line."
        if lang == "hi":
            return "मैंने आपका अनुरोध दर्ज कर लिया है कि मालिक आपसे व्यक्तिगत रूप से संपर्क करें। वे जल्द ही आपसे बात करेंगे। धन्यवाद।"
        if lang == "kn":
            return "ಮಾಲೀಕರು ನಿಮ್ಮೊಂದಿಗೆ ನೇರವಾಗಿ ಮಾತನಾಡಲು ವಿನಂತಿಸಿರುವುದನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಅವರು ಶೀಘ್ರದಲ್ಲೇ ಸಂಪರ್ಕಿಸುತ್ತಾರೆ. ಧನ್ಯವಾದಗಳು."
        return "I have prioritized your request for a human callback from the owner. They will reach out shortly. Goodbye."

    @staticmethod
    def transcript_to_history_turns(transcript: Optional[str]) -> List[Dict[str, str]]:
        turns: List[Dict[str, str]] = []
        for raw_line in (transcript or "").splitlines():
            line = raw_line.strip()
            if not line:
                continue
            if line.startswith(("Caller:", "Recipient:", "User:")):
                content = line.split(":", 1)[1].strip()
                if content:
                    turns.append({"role": "user", "content": content})
            elif line.startswith("AI:"):
                content = line.split(":", 1)[1].strip()
                if content:
                    turns.append({"role": "assistant", "content": content})
        return turns

    @staticmethod
    async def generate_turn_response(
        *,
        caller_utterance: str,
        digits: str = "",
        direction: str = "INBOUND",
        call_ref: str = "session",
        language: str = "en",
        assistant_name: str = "CallMate",
        caller_name: str = "",
        tone: str = "polite",
        history_turns: Optional[List[Dict[str, str]]] = None,
        approved_memories: Optional[List[str]] = None,
        call_purpose: Optional[str] = None,
        ai_instructions: Optional[str] = None,
        turn_number: int = 1,
        max_turns: int = 4,
    ) -> Dict[str, Any]:
        """
        Generates a single deterministic or LLM-backed spoken turn response across
        OpenAI -> Gemini -> Claude -> built-in engine at turn boundaries with
        strict latency capping and zero duplicate speech.
        """
        if VoiceOrchestratorService.is_handoff_requested(caller_utterance, digits):
            return {
                "reply": "",
                "should_end": False,
                "handoff_requested": True,
                "ai_provider": "orchestrator",
                "provider_note": None,
                "language": language,
            }

        req_id = f"voice:{direction.lower()}:{call_ref}:turn:{turn_number}"
        voice_timeout = float(getattr(settings, "AI_VOICE_TURN_TIMEOUT_SECONDS", 6.0) or 6.0)
        res = await AIService.generate_voice_conversation_reply(
            caller_utterance,
            language=language,
            assistant_name=assistant_name,
            caller_name=caller_name,
            tone=tone,
            history_turns=history_turns,
            approved_memories=approved_memories,
            turn_number=turn_number,
            max_turns=max_turns,
            call_purpose=call_purpose,
            ai_instructions=ai_instructions,
            request_id=req_id,
            timeout=voice_timeout,
        )
        return {
            **res,
            "handoff_requested": False,
            "language": language,
        }

    @staticmethod
    def get_provider_capabilities() -> List[Dict[str, Any]]:
        snapshot = ai_provider_manager.get_snapshot()
        return [
            {
                "provider": item.provider,
                "display_name": item.display_name,
                "configured": item.configured,
                "model": item.model,
                "circuit_state": item.circuit_state,
                "healthy": item.healthy,
                "latency_ms": item.latency_ms,
                "consecutive_failures": item.consecutive_failures,
                "cooldown_remaining_seconds": item.cooldown_remaining_seconds,
                "last_error": item.last_error,
                "last_checked_at": item.last_checked_at.isoformat() if item.last_checked_at else None,
                "supports_text": item.capabilities.supports_text,
                "supports_streaming": item.capabilities.supports_streaming,
                "supports_stt": item.capabilities.supports_stt,
                "supports_tts": item.capabilities.supports_tts,
                "supports_realtime_audio": item.capabilities.supports_realtime_audio,
                "notes": item.capabilities.notes,
            }
            for item in snapshot
        ]

    @staticmethod
    async def run_all_provider_checks(
        *,
        test_prompt: str = "Hi! Briefly introduce yourself in one friendly sentence as CallMate AI.",
        language: str = "en",
        allow_in_test: bool = False,
    ) -> Dict[str, Any]:
        """
        Runs live health & completion probes across all configured AI providers
        (OpenAI, Google Gemini, Anthropic Claude) plus active multi-provider chat routing.
        """
        import time
        import httpx
        from backend.app.services.ai_provider_manager import llm_external_calls_allowed
        from backend.app.services.ai_providers import AIChatRequest, AIProviderError, sanitize_ai_error

        health_results = await ai_provider_manager.check_all_providers_health()
        run_live = llm_external_calls_allowed(allow_in_test=allow_in_test)
        probe_results: List[Dict[str, Any]] = []

        probe_req = AIChatRequest(
            messages=[
                {
                    "role": "system",
                    "content": "You are CallMate AI, a warm and helpful personal calling assistant. Reply in one short friendly sentence.",
                },
                {"role": "user", "content": test_prompt.strip() or "Hello!"},
            ],
            temperature=0.5,
            max_tokens=90,
            timeout=float(getattr(settings, "AI_REQUEST_TIMEOUT_SECONDS", 15.0) or 15.0),
            language=language if language in ("en", "hi", "kn") else "en",
        )

        async with httpx.AsyncClient(timeout=probe_req.timeout or 15.0) as client:
            for h in health_results:
                provider_obj = ai_provider_manager.providers.get(h.provider)
                sample_reply: Optional[str] = None
                chat_ok = False
                err_msg = h.last_error
                latency_ms = h.latency_ms

                if h.configured and provider_obj is not None and run_live:
                    start = time.perf_counter()
                    try:
                        chat_resp = await provider_obj.complete(client, probe_req)
                        ai_provider_manager._record_success(h.provider, chat_resp.latency_ms)
                        chat_ok = True
                        sample_reply = chat_resp.text.strip()
                        latency_ms = chat_resp.latency_ms
                        err_msg = None
                    except AIProviderError as exc:
                        ai_provider_manager._record_failure(h.provider, exc)
                        err_msg = sanitize_ai_error(str(exc))
                        latency_ms = round((time.perf_counter() - start) * 1000.0, 1)
                    except Exception as exc:
                        err_msg = sanitize_ai_error(f"{h.display_name} test failed ({type(exc).__name__})")
                        latency_ms = round((time.perf_counter() - start) * 1000.0, 1)

                c_state = ai_provider_manager._circuit(h.provider)
                probe_results.append({
                    "provider": h.provider,
                    "display_name": h.display_name,
                    "configured": h.configured,
                    "model": h.model,
                    "healthy": bool(h.configured and (chat_ok or (not run_live and h.healthy))),
                    "chat_ok": chat_ok,
                    "circuit_state": c_state.state.value,
                    "latency_ms": latency_ms,
                    "cooldown_remaining_seconds": ai_provider_manager._cooldown_remaining(h.provider),
                    "last_error": err_msg,
                    "sample_reply": sample_reply,
                })

        active_qa = await AIService.answer_general_question(
            test_prompt,
            language=language if language in ("en", "hi", "kn") else "en",
        )
        return {
            "preferred_order": ai_provider_manager.get_provider_order() + ["builtin"],
            "providers": VoiceOrchestratorService.get_provider_capabilities(),
            "results": probe_results,
            "test_prompt": test_prompt,
            "test_reply": active_qa["answer"],
            "test_provider": active_qa["ai_provider"],
        }
