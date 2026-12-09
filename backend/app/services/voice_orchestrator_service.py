from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

from backend.app.core.config import settings
from backend.app.core.languages import SUPPORTED_LANGUAGES_SET, normalize_language_code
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
            "language": normalize_language_code(detected),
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
    "மனிதர்",
    "உரிமையாளர்",
    "பேச வேண்டும்",
    "మాట్లాడాలి",
    "యజమాని",
    "ഓണർ",
    "സംസാരിക്കണം",
    "मालकाशी",
    "माणसाशी",
    "মালিকের",
    "মানুষের সাথে",
)


_AI_IDENTITY_NOTICE = {
    "hi": "यह कॉल {assistant} एआई सहायक द्वारा संचालित है।",
    "kn": "ಈ ಕರೆಯನ್ನು {assistant} ಎಐ ಸಹಾಯಕ ನಿರ್ವಹಿಸುತ್ತಿದೆ.",
    "ta": "இந்த அழைப்பு {assistant} ஏஐ உதவியாளரால் கையாளப்படுகிறது.",
    "te": "ఈ కాల్ {assistant} ఏఐ సహాయకుడి ద్వారా నిర్వహించబడుతోంది.",
    "ml": "ഈ കോൾ {assistant} എഐ അസിസ്റ്റന്റാണ് കൈകാര്യം ചെയ്യുന്നത്.",
    "mr": "हा कॉल {assistant} एआय सहाय्यकाद्वारे हाताळला जात आहे.",
    "bn": "এই কলটি {assistant} এআই সহকারীর মাধ্যমে পরিচালিত হচ্ছে।",
    "en": "This call is assisted by {assistant} AI.",
}

_RECORDING_NOTICE = {
    "hi": "गुणवत्ता और सहायता के लिए यह कॉल रिकॉर्ड की जा सकती है।",
    "kn": "ಗುಣಮಟ್ಟ ಮತ್ತು ಸಹಾಯಕ್ಕಾಗಿ ಈ ಕರೆಯನ್ನು ರೆಕಾರ್ಡ್ ಮಾಡಬಹುದು.",
    "ta": "தரம் மற்றும் உதவிக்காக இந்த அழைப்பு பதிவு செய்யப்படலாம்.",
    "te": "నాణ్యత మరియు సహాయం కోసం ఈ కాల్ రికార్డ్ చేయబడవచ్చు.",
    "ml": "ഗുണമേന്മയ്ക്കും സഹായത്തിനുമായി ഈ കോൾ റെക്കോർഡ് ചെയ്തേക്കാം.",
    "mr": "गुणवत्तेसाठी आणि मदतीसाठी हा कॉल रेकॉर्ड केला जाऊ शकतो.",
    "bn": "নির্ভুলতা এবং সহায়তার জন্য এই কলটি রেকর্ড করা হতে পারে।",
    "en": "This call may be recorded for accuracy and follow-up.",
}

_HANDOFF_FORWARD_TEXT = {
    "hi": "जी बिल्कुल, मैं आपको अभी हमारे प्रतिनिधि से जोड़ रहा हूँ। कृपया लाइन पर बने रहें।",
    "kn": "ಖಂಡಿತ, ನಾನು ನಿಮ್ಮನ್ನು ಈಗಲೇ ಮಾಲೀಕರು ಅಥವಾ ಪ್ರತಿನಿಧಿಗೆ ಸಂಪರ್ಕಿಸುತ್ತಿದ್ದೇನೆ. ದಯವಿಟ್ಟು ಲೈನ್‌ನಲ್ಲಿರಿ.",
    "ta": "நிச்சயமாக, நான் உங்களை இப்போது உரிமையாளர் அல்லது பிரதிநிதியுடன் இணைக்கிறேன். தயவுசெய்து காத்திருக்கவும்.",
    "te": "ఖచ్చితంగా, నేను మిమ్మల్ని ఇప్పుడు యజమాని లేదా ప్రతినిధికి కనెక్ట్ చేస్తున్నాను. దయచేసి లైన్‌లో ఉండండి.",
    "ml": "തീർച്ചയായും, ഞാൻ ഇപ്പോൾ നിങ്ങളെ ഉടമയുമായി ബന്ധിപ്പിക്കാം. ദയവായി ലൈനിൽ തുടരുക.",
    "mr": "नक्कीच, मी तुम्हाला आताच आमच्या प्रतिनिधीशी जोडत आहे. कृपया लाईनवर रहा.",
    "bn": "অবশ্যই, আমি এখনই আপনাকে মালিকের সাথে সংযুক্ত করছি। অনুগ্রহ করে লাইনে থাকুন।",
    "en": "Certainly, I am transferring you to a human representative now. Please stay on the line.",
}

_HANDOFF_CALLBACK_TEXT = {
    "hi": "मैंने आपका अनुरोध दर्ज कर लिया है कि मालिक आपसे व्यक्तिगत रूप से संपर्क करें। वे जल्द ही आपसे बात करेंगे। धन्यवाद।",
    "kn": "ಮಾಲೀಕರು ನಿಮ್ಮೊಂದಿಗೆ ನೇರವಾಗಿ ಮಾತನಾಡಲು ವಿನಂತಿಸಿರುವುದನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಅವರು ಶೀಘ್ರದಲ್ಲೇ ಸಂಪರ್ಕಿಸುತ್ತಾರೆ. ಧನ್ಯವಾದಗಳು.",
    "ta": "உரிமையாளர் உங்களைத் தொடர்பு கொள்ள வேண்டும் என்ற கோரிக்கையை பதிவு செய்துள்ளேன். விரைவில் அழைப்பார். நன்றி.",
    "te": "యజమాని మిమ్మల్ని వ్యక్తిగతంగా సంప్రదించాలని మీ అభ్యర్థనను నమోదు చేశాను. వారు త్వరలో మాట్లాడతారు. ధన్యవాదాలు.",
    "ml": "ഉടമ നിങ്ങളെ നേരിട്ട് തിരിച്ചുവിളിക്കണമെന്ന അഭ്യർത്ഥന രേഖപ്പെടുത്തിയിട്ടുണ്ട്. ഉടൻ ബന്ധപ്പെടുന്നതാണ്. നന്ദി.",
    "mr": "मालकांनी तुमच्याशी थेट संपर्क साधावा ही विनंती मी नोंदवली आहे. ते लवकरच बोलतील. धन्यवाद.",
    "bn": "মালিক যেন সরাসরি আপনার সাথে যোগাযোগ করেন, সেই অনুরোধ আমি লিখে রেখেছি। তিনি শীঘ্রই কল করবেন। ধন্যবাদ।",
    "en": "I have prioritized your request for a human callback from the owner. They will reach out shortly. Goodbye.",
}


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
        lang = normalize_language_code(language)
        parts: List[str] = []

        if include_ai_identity:
            tmpl = _AI_IDENTITY_NOTICE.get(lang, _AI_IDENTITY_NOTICE["en"])
            parts.append(tmpl.format(assistant=assistant_name))

        if include_recording_notice:
            parts.append(_RECORDING_NOTICE.get(lang, _RECORDING_NOTICE["en"]))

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
        lang = normalize_language_code(language)
        if has_forwarding_number:
            return _HANDOFF_FORWARD_TEXT.get(lang, _HANDOFF_FORWARD_TEXT["en"])
        return _HANDOFF_CALLBACK_TEXT.get(lang, _HANDOFF_CALLBACK_TEXT["en"])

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
            language=normalize_language_code(language),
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
            language=normalize_language_code(language),
        )
        return {
            "preferred_order": ai_provider_manager.get_provider_order() + ["builtin"],
            "providers": VoiceOrchestratorService.get_provider_capabilities(),
            "results": probe_results,
            "test_prompt": test_prompt,
            "test_reply": active_qa["answer"],
            "test_provider": active_qa["ai_provider"],
        }
