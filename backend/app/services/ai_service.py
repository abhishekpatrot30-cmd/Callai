import json
import logging
import os
import re
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx  # noqa: F401 - kept for backward-compatible test monkeypatching

from backend.app.core.config import settings
from backend.app.core.languages import (
    LANGUAGE_METADATA,
    detect_language_from_text,
    get_language_label,
    normalize_language_code,
)
from backend.app.services import ai_provider_manager as manager_mod
from backend.app.services.ai_provider_manager import ai_provider_manager
from backend.app.services.ai_providers import (
    AIChatRequest,
    AIInvalidInputError,
    AIStreamChunk,
    sanitize_ai_error,
)

logger = logging.getLogger(__name__)


def _clean_prompt_topic(raw_intent: str) -> str:
    text = (raw_intent or "").strip()
    text = re.sub(
        r"^(?:please\s+)?(?:prepare|draft|write|generate|create|compose)\s+(?:a\s+|an\s+)?(?:follow[- ]?up\s+|reminder\s+|call\s+)?(?:message|sms|email|script)?\s*(?:for|to|about|regarding)?\s*",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()
    text = re.sub(
        r"\s+(?:in\s+(?:kannada|hindi|english|tamil|telugu|malayalam|marathi))$",
        "",
        text,
        flags=re.IGNORECASE,
    ).strip()
    return text or (raw_intent or "").strip()


def _llm_external_calls_allowed(allow_in_test: bool = False) -> bool:
    if allow_in_test:
        return True
    return not (
        settings.APP_ENV.lower() in ("test", "testing")
        or bool(os.environ.get("PYTEST_CURRENT_TEST"))
    )


def _sync_test_gate(allow_in_test: bool) -> bool:
    # Respect monkeypatching of either ai_service._llm_external_calls_allowed or ai_provider_manager.llm_external_calls_allowed
    return bool(
        _llm_external_calls_allowed(allow_in_test=allow_in_test)
        or manager_mod.llm_external_calls_allowed(allow_in_test=allow_in_test)
    )


class AIService:
    @staticmethod
    async def complete_chat(
        messages: List[Dict[str, str]],
        *,
        temperature: float = 0.4,
        max_tokens: int = 350,
        json_mode: bool = False,
        timeout: float = 15.0,
        request_id: Optional[str] = None,
        language: str = "en",
        allow_in_test: bool = False,
    ) -> Tuple[Optional[str], str, Optional[str]]:
        """
        Dispatches chat completions via AIProviderManager:
        OpenAI -> Google Gemini -> Anthropic Claude -> built-in multilingual engine.
        """
        req = AIChatRequest(
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            json_mode=json_mode,
            timeout=timeout,
            request_id=request_id,
            language=language,
        )
        effective_allow = _sync_test_gate(allow_in_test)
        resp, note = await ai_provider_manager.complete_chat(req, allow_in_test=effective_allow)
        if resp:
            return resp.text, resp.provider, resp.provider_note
        return None, "builtin", sanitize_ai_error(note) if note else None

    @staticmethod
    async def stream_chat(
        messages: List[Dict[str, str]],
        *,
        temperature: float = 0.4,
        max_tokens: int = 350,
        timeout: float = 15.0,
        request_id: Optional[str] = None,
        language: str = "en",
        allow_in_test: bool = False,
    ) -> AsyncIterator[AIStreamChunk]:
        """Streams completion chunks from the active healthy provider."""
        req = AIChatRequest(
            messages=messages,
            temperature=temperature,
            max_tokens=max_tokens,
            json_mode=False,
            timeout=timeout,
            request_id=request_id,
            language=language,
        )
        effective_allow = _sync_test_gate(allow_in_test)
        async for chunk in ai_provider_manager.stream_chat(req, allow_in_test=effective_allow):
            yield chunk

    @staticmethod
    async def generate_message_suggestion(
        intent: str,
        language: str = "en",
        tone: str = "polite",
        recipient_name: str = ""
    ) -> Dict[str, Any]:
        """
        Generates or refines an audio call message in English, Hindi, or Kannada.
        Uses OpenAI -> Gemini -> Claude outside test mode, with context-aware built-in fallback.
        """
        clean_intent = (intent or "").strip()
        if not clean_intent:
            raise AIInvalidInputError("Intent description cannot be empty.")

        clean_lang = normalize_language_code(language)
        lang_label = get_language_label(clean_lang)
        prompt = (
            f"Act as CallMate AI, a personal call assistant in India. "
            f"Write a spoken phone message for recipient '{recipient_name or 'there'}' "
            f"with intent: '{clean_intent}'. Tone: {tone}. Target language: {lang_label} ('{clean_lang}', using native {clean_lang} script). "
            f"Provide a brief title and the exact spoken message. Return JSON with 'title' and 'content'."
        )
        raw_json, ai_provider, provider_note = await AIService.complete_chat(
            [{"role": "user", "content": prompt}],
            temperature=0.7,
            max_tokens=300,
            json_mode=True,
            timeout=settings.AI_REQUEST_TIMEOUT_SECONDS,
            language=language,
        )
        if raw_json:
            result = json.loads(raw_json)
            content = str(result.get("content") or "").strip() or clean_intent
            title = str(result.get("title") or "").strip() or f"Call regarding {clean_intent[:30]}"
            return {
                "suggested_title": title,
                "suggested_content": content,
                "language": language,
                "tone": tone,
                "character_count": len(content),
                "estimated_audio_duration_seconds": round(len(content) / 14.0, 1),
                "ai_provider": ai_provider,
                "provider_note": provider_note,
            }

        # Built-in multilingual context-aware linguistic generation
        topic = _clean_prompt_topic(clean_intent)
        lower_topic = topic.lower()
        name_part = f" {recipient_name}" if recipient_name else ""

        is_billing = any(k in lower_topic for k in ("invoice", "payment", "bill", "due", "fee"))
        is_appt = any(k in lower_topic for k in ("appointment", "meeting", "schedule", "visit", "doctor", "slot"))
        is_followup = any(k in lower_topic for k in ("follow", "check", "update", "status", "delivery", "order"))

        if language == "kn":  # Kannada
            if tone == "urgent":
                content = f"ನಮಸ್ಕಾರ{name_part}, ಇದು ತುರ್ತು ಸಂದೇಶ: {topic}. ದಯವಿಟ್ಟು ಆದಷ್ಟು ಬೇಗ ಸಂಪರ್ಕಿಸಿ."
            elif tone == "formal":
                content = f"ನಮಸ್ಕಾರ{name_part}. ನಾನು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಮೂಲಕ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. ವಿಷಯ: {topic}. ನಿಮ್ಮ ಅನುಕೂಲಕ್ಕೆ ತಕ್ಕಂತೆ ತಿಳಿಸಿ."
            elif is_appt:
                content = f"ನಮಸ್ಕಾರ{name_part}! ನಿಮ್ಮ ನಿಗದಿತ ಭೇಟಿ ಅಥವಾ ಸಮಯದ ಕುರಿತು ({topic}) ನೆನಪಿಸಲು ಕರೆ ಮಾಡಲಾಗಿದೆ. ದಯವಿಟ್ಟು ಖಚಿತಪಡಿಸಿ."
            elif is_billing:
                content = f"ನಮಸ್ಕಾರ{name_part}! ಬಾಕಿ ಪಾವತಿ ಅಥವಾ ಬಿಲ್ ಕುರಿತು ({topic}) ತಿಳಿಸಲು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಸಂದೇಶ. ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ."
            else:
                content = f"ಹಲೋ{name_part}, ನಮಸ್ಕಾರ! ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಸಂದೇಶ: {topic}. ಸಮಯ ಸಿಕ್ಕಾಗ ತಿಳಿಸಿ."
            title = f"ಕರೆ ಸಂದೇಶ: {topic[:25]}..."
        elif language == "hi":  # Hindi
            if tone == "urgent":
                content = f"नमस्ते{name_part}, यह एक महत्वपूर्ण कॉल है: {topic}। कृपया जल्द से जल्द संपर्क करें।"
            elif tone == "formal":
                content = f"सादर प्रणाम{name_part}। यह कॉल कॉलमेट एआई के माध्यम से है। विषय: {topic}। कृपया अपनी सुविधानुसार सूचित करें।"
            elif is_appt:
                content = f"नमस्ते{name_part}! यह आपकी अपॉइंटमेंट/मीटिंग ({topic}) की याद दिलाने के लिए कॉलमेट एआई का संदेश है। कृपया समय की पुष्टि करें।"
            elif is_billing:
                content = f"नमस्ते{name_part}! भुगतान या इनवॉइस ({topic}) के संबंध में कॉलमेट एआई की ओर से सूचना। कृपया विवरण जांच लें।"
            else:
                content = f"नमस्ते{name_part}! यह कॉलमेट एआई का संदेश है: {topic}। समय मिलने पर जवाब दीजिएगा।"
            title = f"कॉल संदेश: {topic[:25]}..."
        elif language == "ta":  # Tamil
            if tone == "urgent":
                content = f"வணக்கம்{name_part}, இது அவசர தகவல்: {topic}. தயவுசெய்து உடனே தொடர்பு கொள்ளவும்."
            elif tone == "formal":
                content = f"வணக்கம்{name_part}. நான் கால்மேட் ஏஐ வழியாக அழைக்கிறேன். விஷயம்: {topic}. வசதியான நேரத்தில் பதில் அளிக்கவும்."
            elif is_appt:
                content = f"வணக்கம்{name_part}! உங்கள் நியமனம் அல்லது சந்திப்பு ({topic}) குறித்த நினைவூட்டல். தயவுசெய்து உறுதிப்படுத்தவும்."
            elif is_billing:
                content = f"வணக்கம்{name_part}! கட்டணம் அல்லது பில் ({topic}) குறித்த தகவல். தயவுசெய்து சரிபார்க்கவும்."
            else:
                content = f"வணக்கம்{name_part}! இது கால்மேட் ஏஐ செய்தி: {topic}. நேரம் கிடைக்கும்போது தெரிவிக்கவும்."
            title = f"அழைப்பு செய்தி: {topic[:25]}..."
        elif language == "te":  # Telugu
            if tone == "urgent":
                content = f"నమస్కారం{name_part}, ఇది అత్యవసర సమాచారం: {topic}. దయచేసి వెంటనే సంప్రదించండి."
            elif tone == "formal":
                content = f"నమస్కారం{name_part}. నేను కాల్‌మేట్ ఏఐ ద్వారా కాల్ చేస్తున్నాను. విషయం: {topic}. మీకు అనుకూలమైనప్పుడు తెలియజేయండి."
            elif is_appt:
                content = f"నమస్కారం{name_part}! మీ అపాయింట్‌మెంట్ లేదా మీటింగ్ ({topic}) గురించి గుర్తు చేయడానికి కాల్ చేస్తున్నాము. దయచేసి నిర్ధారించండి."
            elif is_billing:
                content = f"నమస్కారం{name_part}! బిల్లు లేదా చెల్లింపు ({topic}) గురించిన సమాచారం. దయచేసి తనిఖీ చేయండి."
            else:
                content = f"నమస్కారం{name_part}! ఇది కాల్‌మేట్ ఏఐ సందేశం: {topic}. వీలైనప్పుడు తెలియజేయండి."
            title = f"కాల్ సందేశం: {topic[:25]}..."
        elif language == "ml":  # Malayalam
            if tone == "urgent":
                content = f"നമസ്കാരം{name_part}, ഇതൊരു അടിയന്തര അറിയിപ്പാണ്: {topic}. ദയവായി ഉടൻ ബന്ധപ്പെടുക."
            elif tone == "formal":
                content = f"നമസ്കാരം{name_part}. ഞാൻ കോൾമേറ്റ് എഐ വഴിയാണ് വിളിക്കുന്നത്. വിഷയം: {topic}. സൗകര്യപ്രദമായപ്പോൾ അറിയിക്കുക."
            elif is_appt:
                content = f"നമസ്കാരം{name_part}! നിങ്ങളുടെ അപ്പോയിന്റ്മെന്റ് ({topic}) ഓർമ്മിപ്പിക്കാനാണ് വിളിക്കുന്നത്. ദയവായി സ്ഥിരീകരിക്കുക."
            elif is_billing:
                content = f"നമസ്കാരം{name_part}! പേയ്‌മെന്റ് അല്ലെങ്കിൽ ബിൽ ({topic}) സംബന്ധിച്ച അറിയിപ്പ്. ദയവായി പരിശോധിക്കുക."
            else:
                content = f"നമസ്കാരം{name_part}! കോൾമേറ്റ് എഐ സന്ദേശം: {topic}. സമയമാകുമ്പോൾ മറുപടി നൽകുക."
            title = f"കോൾ സന്ദേശം: {topic[:25]}..."
        elif language == "mr":  # Marathi
            if tone == "urgent":
                content = f"नमस्कार{name_part}, हा एक तातडीचा निरोप आहे: {topic}. कृपया लवकरात लवकर संपर्क साधा."
            elif tone == "formal":
                content = f"नमस्कार{name_part}. मी कॉलमेट एआय कडून बोलत आहे. विषय: {topic}. आपल्या सोयीनुसार कळवावे."
            elif is_appt:
                content = f"नमस्कार{name_part}! तुमच्या भेटीबाबत ({topic}) आठवण करून देण्यासाठी कॉल केला आहे. कृपया वेळ निश्चित करा."
            elif is_billing:
                content = f"नमस्कार{name_part}! बिल किंवा पेमेंटबाबत ({topic}) माहिती. कृपया तपशील तपासा."
            else:
                content = f"नमस्कार{name_part}! हा कॉलमेट एआय निरोप आहे: {topic}. वेळ मिळाल्यावर कळवा."
            title = f"कॉल निरोप: {topic[:25]}..."
        else:  # English default
            if tone == "urgent":
                content = f"Hello{name_part}, this is an urgent notification regarding {topic}. Please get back at your earliest convenience."
            elif tone == "formal":
                content = f"Good day{name_part}. This message is conveyed via CallMate AI regarding {topic}. Kindly respond at your earliest convenience."
            elif tone == "friendly":
                content = f"Hi{name_part}! Just reaching out via CallMate AI about {topic}. Let us know whenever you have a moment!"
            elif is_appt:
                content = f"Hello{name_part}, this is a quick reminder from CallMate AI about your scheduled session: {topic}. Please confirm if the time works for you."
            elif is_billing:
                content = f"Hello{name_part}, this is a courtesy follow-up from CallMate AI regarding {topic}. Please review and let us know once completed."
            elif is_followup:
                content = f"Hello{name_part}, we are following up via CallMate AI regarding {topic}. Please share an update when convenient."
            else:
                content = f"Hello{name_part}. This is a reminder from CallMate AI regarding {topic}."
            title = f"Call regarding: {topic[:30]}"

        return {
            "suggested_title": title,
            "suggested_content": content,
            "language": language,
            "tone": tone,
            "character_count": len(content),
            "estimated_audio_duration_seconds": round(len(content) / 14.0, 1),
            "ai_provider": "builtin",
            "provider_note": provider_note,
        }

    @staticmethod
    def build_general_question_messages(
        question: str,
        *,
        language: str = "en",
        assistant_name: str = "CallMate",
        tone: str = "polite",
        user_context: Optional[Dict[str, Any]] = None,
        history_turns: Optional[List[Dict[str, str]]] = None,
    ) -> List[Dict[str, str]]:
        ctx = user_context or {}
        custom_instr = (ctx.get("custom_instructions") or "").strip()
        extra_instr = f" Follow user custom instruction: {custom_instr}." if custom_instr else ""
        effective_lang = detect_language_from_text(question, fallback=language)
        supported_list = ", ".join(f"'{c}'={LANGUAGE_METADATA[c]['name']}" for c in LANGUAGE_METADATA)
        sys_prompt = (
            f"You are {assistant_name}, a fast, warm, natural personal AI calling & communication assistant in CallMate AI "
            f"(powered by OpenAI & Google Gemini). Reply concisely (1-3 friendly, natural sentences unless asked for details) "
            f"in everyday conversational {get_language_label(effective_lang)} (code '{effective_lang}') with a {tone} tone, "
            "just like a helpful real human assistant. "
            f"You are fully trained in {len(LANGUAGE_METADATA)} languages ({supported_list}). "
            "Automatically match and reply in the language the user talks or writes in (if the user switches language, switch immediately into that language). "
            "You help users with: (1) instant outbound AI calls to any saved contact (e.g., 'Call Rahul' automatically dials the matching contact), "
            "(2) automatic inbound call answering & AI conversations on linked lines or per-contact 'AI Speaks' mode, plus voicemail capture, "
            "(3) storing multiple phone numbers under a single email address in Contacts with automatic email lookup and grouping, "
            "(4) call schedules, recurring reminders, email/SMS drafts, and call history summaries in India Standard Time (Asia/Kolkata, IST). "
            "Only mention account counts or schedule details when asked — never dump stats unprompted. "
            f"Use only this real user context when referring to user data (never invent fake data): {json.dumps(ctx, default=str)}."
            f"{extra_instr} "
            "Never output raw JSON, internal error codes, or technical diagnostics."
        )
        messages: List[Dict[str, str]] = [{"role": "system", "content": sys_prompt}]
        for item in (history_turns or [])[-8:]:
            role = (item.get("role") or "").strip().lower()
            content = (item.get("content") or "").strip()
            if role in ("user", "assistant") and content:
                messages.append({"role": role, "content": content[:800]})
        messages.append({"role": "user", "content": question.strip()})
        return messages

    @staticmethod
    def build_builtin_general_answer(
        question: str,
        *,
        language: str = "en",
        assistant_name: str = "CallMate",
        user_context: Optional[Dict[str, Any]] = None,
    ) -> str:
        ctx = user_context or {}
        user_name = (ctx.get("user_name") or "").strip()
        name_hi = f" {user_name}" if user_name else ""
        contacts_cnt = ctx.get("contacts_count", 0)
        upcoming_cnt = ctx.get("upcoming_calls_count", 0)
        autos_cnt = ctx.get("automations_count", 0)
        plan_name = ctx.get("plan_name", "Free Starter")
        tz = ctx.get("timezone", "Asia/Kolkata")
        q_lower = (question or "").strip().lower()

        target_lang = detect_language_from_text(question, fallback=language)
        is_greeting = any(
            q_lower == g or q_lower.startswith(f"{g} ")
            for g in (
                "hi", "hello", "hey", "namaste", "namaskara", "vanakkam", "namaskaram",
                "good morning", "good afternoon", "good evening", "how are you",
                "kaise ho", "hegiddira", "eppadi irukkinga", "ela unnaru", "sukhamano", "kasa ahes",
            )
        ) or any(w in question for w in ("नमस्ते", "ಹಲೋ", "ನಮಸ್ಕಾರ", "வணக்கம்", "నమస్కారం", "നമസ്കാരം", "नमस्कार"))
        is_thanks = any(
            k in q_lower
            for k in ("thank", "thanks", "shukriya", "nandri", "nanri", "dhanyavaad", "धन्यवाद", "शुक्रिया", "ಧನ್ಯವಾದ", "நன்றி", "ధన్యవాదాలు", "നന്ദി", "आभार")
        )
        is_feature_help = any(
            k in q_lower
            for k in (
                "help", "feature", "what can you do", "how do", "how to", "language", "contact",
                "email", "ai speak", "call someone", "मदद", "क्या कर", "भाषा", "सहाय", "ಏನು ಮಾಡ", "உதவி", "సహాయం", "സഹായം",
            )
        )

        greetings = {
            "hi": f"नमस्ते{name_hi}! मैं {assistant_name} हूँ। बताइए, आज मैं आपके कॉल, संपर्क या शेड्यूल में कैसे मदद कर सकता हूँ?",
            "kn": f"ನಮಸ್ಕಾರ{name_hi}! ನಾನು {assistant_name}. ಇಂದು ನಿಮ್ಮ ಕರೆಗಳು, ಸಂಪರ್ಕಗಳು ಅಥವಾ ವೇಳಾಪಟ್ಟಿಯಲ್ಲಿ ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?",
            "ta": f"வணக்கம்{name_hi}! நான் {assistant_name}. இன்று உங்கள் அழைப்புகள், தொடர்புகள் அல்லது அட்டவணையில் நான் எவ்வாறு உதவ முடியும்?",
            "te": f"నమస్కారం{name_hi}! నేను {assistant_name}. ఈరోజు మీ కాల్స్, కాంటాక్ట్‌లు లేదా షెడ్యూల్‌లో నేను ఎలా సహాయం చేయగలను?",
            "ml": f"നമസ്കാരം{name_hi}! ഞാൻ {assistant_name} ആണ്. ഇന്ന് നിങ്ങളുടെ കോളുകൾ, കോൺടാക്റ്റുകൾ അല്ലെങ്കിൽ ഷെഡ്യൂളിൽ ഞാൻ എങ്ങനെ സഹായിക്കാം?",
            "mr": f"नमस्कार{name_hi}! मी {assistant_name} आहे. आज मी तुमच्या कॉल्स, संपर्क किंवा वेळापत्रकात कशी मदत करू शकतो?",
            "en": f"Hi{name_hi}! I'm {assistant_name}, your personal AI assistant. How can I help you with your calls, contacts, or schedules today?",
        }
        thanks_map = {
            "hi": f"आपका स्वागत है{name_hi}! जब भी आपको कोई कॉल या रिमाइंडर सेट करना हो, मुझे बताइए।",
            "kn": f"ಧನ್ಯವಾದಗಳು{name_hi}! ಕರೆ ನಿಗದಿಪಡಿಸಲು ಅಥವಾ ಸಂಪರ್ಕಗಳಿಗೆ ಸಂದೇಶ ಕಳುಹಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ ಕೇಳಿ.",
            "ta": f"மிக்க மகிழ்ச்சி{name_hi}! எப்போது வேண்டுமானாலும் அழைப்பைத் திட்டமிட அல்லது தொடர்புகளைப் பார்க்க என்னிடம் கேளுங்கள்.",
            "te": f"ధన్యవాదాలు{name_hi}! ఎప్పుడైనా కాల్ షెడ్యూల్ చేయడానికి లేదా కాంటాక్ట్‌లను చూడటానికి నన్ను అడగండి.",
            "ml": f"വളരെ സന്തോഷം{name_hi}! എപ്പോൾ വേണമെങ്കിലും കോൾ ഷെഡ്യൂൾ ചെയ്യാനോ കോൺടാക്റ്റുകൾ പരിശോധിക്കാനോ എന്നോട് ചോദിക്കൂ.",
            "mr": f"तुमचे स्वागत आहे{name_hi}! कधीही कॉल शेड्यूल करायचा असेल किंवा संपर्क पहायचे असतील तर मला सांगा.",
            "en": f"You're welcome{name_hi}! Let me know anytime you'd like to place a call, check schedules, or update contacts.",
        }

        if is_greeting:
            return greetings.get(target_lang, greetings["en"])

        if is_thanks:
            return thanks_map.get(target_lang, thanks_map["en"])

        is_stats = any(
            k in q_lower
            for k in ("status", "summary", "overview", "account", "how many", "stats", "स्थिति", "सारांश", "ಸ್ಥಿತಿ", "ವಿವರ", "விவரம்", "వివరాలు", "വിവരങ്ങൾ", "स्थिती")
        )

        if is_stats:
            summaries = {
                "hi": f"{assistant_name} ({tz}) खाता सारांश:\n- सहेजे गए संपर्क: {contacts_cnt}\n- आगामी कॉल: {upcoming_cnt}\n- ऑटोमेशन: {autos_cnt}\n- सक्रिय प्लान: {plan_name}",
                "kn": f"{assistant_name} ({tz}) ಖಾತೆ ವಿವರ:\n- {contacts_cnt} ಸಂಪರ್ಕಗಳು\n- {upcoming_cnt} ಮುಂಬರುವ ಕರೆಗಳು\n- {autos_cnt} ಆಟೋಮೇಷನ್‌ಗಳು\n- ಪ್ಲಾನ್: {plan_name}",
                "ta": f"{assistant_name} ({tz}) கணக்கு சுருக்கம்:\n- தொடர்புகள்: {contacts_cnt}\n- வரவிருக்கும் அழைப்புகள்: {upcoming_cnt}\n- ஆட்டோமேஷன்: {autos_cnt}\n- திட்டம்: {plan_name}",
                "te": f"{assistant_name} ({tz}) ఖాతా సారాంశం:\n- సేవ్ చేసిన కాంటాక్ట్‌లు: {contacts_cnt}\n- రాబోయే కాల్స్: {upcoming_cnt}\n- ఆటోమేషన్లు: {autos_cnt}\n- ప్లాన్: {plan_name}",
                "ml": f"{assistant_name} ({tz}) അക്കൗണ്ട് വിവരങ്ങൾ:\n- കോൺടാക്റ്റുകൾ: {contacts_cnt}\n- വരാനിരിക്കുന്ന കോളുകൾ: {upcoming_cnt}\n- ഓട്ടോമേഷൻ: {autos_cnt}\n- പ്ലാൻ: {plan_name}",
                "mr": f"{assistant_name} ({tz}) खाते सारांश:\n- जतन केलेले संपर्क: {contacts_cnt}\n- आगामी कॉल्स: {upcoming_cnt}\n- ऑटोमेशन: {autos_cnt}\n- प्लॅन: {plan_name}",
                "en": f"Account overview for {assistant_name} ({tz}):\n- Saved Contacts: {contacts_cnt}\n- Upcoming Scheduled Calls: {upcoming_cnt}\n- Configured Automations: {autos_cnt}\n- Active Plan: {plan_name}",
            }
            return summaries.get(target_lang, summaries["en"])

        if is_feature_help:
            help_map = {
                "hi": f"मैं {assistant_name} हूँ! मैं 7 भाषाओं (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) में बात कर सकता हूँ। आप मुझे 'Rahul को कॉल करो' बोलकर किसी भी संपर्क को तुरंत AI कॉल लगवा सकते हैं, एक ही ईमेल के तहत कई फोन नंबर सेव कर सकते हैं, और इनकमिंग कॉल पर AI ऑटो-उत्तर सेट कर सकते हैं।",
                "kn": f"ನಾನು {assistant_name}! ನಾನು 7 ಭಾಷೆಗಳಲ್ಲಿ (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) ಮಾತನಾಡಬಲ್ಲೆ. ನೀವು ಯಾವುದೇ ಸಂಪರ್ಕಕ್ಕೆ ತಕ್ಷಣ AI ಕರೆ ಮಾಡಲು ಹೇಳಬಹುದು, ಒಂದೇ ಇಮೇಲ್‌ನಲ್ಲಿ ಅನೇಕ ಫೋನ್ ಸಂಖ್ಯೆಗಳನ್ನು ಉಳಿಸಬಹುದು, ಮತ್ತು ಒಳಬರುವ ಕರೆಗಳಿಗೆ AI ಸ್ವಯಂ-ಉತ್ತರವನ್ನು ಸಕ್ರಿಯಗೊಳಿಸಬಹುದು.",
                "ta": f"நான் {assistant_name}! 7 மொழிகளில் (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) பேச முடியும். தொடர்புகளில் உள்ள யாருக்கும் உடனே AI அழைப்பு செய்யலாம், ஒரே மின்னஞ்சலில் பல எண்களைச் சேமிக்கலாம், மற்றும் உள்வரும் அழைப்புகளுக்கு AI தானியங்கி பதிலை இயக்கலாம்.",
                "te": f"నేను {assistant_name}! నేను 7 భాషలలో (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) మాట్లాడగలను. మీ కాంటాక్ట్‌లలో ఎవరికైనా వెంటనే AI కాల్ చేయవచ్చు, ఒకే ఇమెయిల్ కింద అనేక ఫోన్ నంబర్లను సేవ్ చేయవచ్చు, మరియు ఇన్‌కమింగ్ కాల్స్‌కు AI ఆటో-రిప్లై సెట్ చేయవచ్చు.",
                "ml": f"ഞാൻ {assistant_name} ആണ്! 7 ഭാഷകളിൽ (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) സംസാരിക്കാം. കോൺടാക്റ്റുകളിലുള്ള ആർക്കും ഉടൻ AI കോൾ ചെയ്യാനും, ഒരേ ഇമെയിലിൽ ഒന്നിലധികം നമ്പറുകൾ സേവ് ചെയ്യാനും, ഇൻകമിംഗ് കോളുകൾക്ക് AI മറുപടി നൽകാനും എനിക്ക് കഴിയും.",
                "mr": f"मी {assistant_name} आहे! मी 7 भाषांमध्ये (English, हिन्दी, ಕನ್ನಡ, தமிழ், తెలుగు, മലയാളം, मराठी) संवाद साधू शकतो. तुम्ही कोणत्याही संपर्काला लगेच AI कॉल करण्यास सांगू शकता, एकाच ईमेलखाली अनेक फोन नंबर सेव्ह करू शकता आणि इनकमिंग कॉलसाठी AI ऑटो-उत्तर सुरू करू शकता.",
                "en": f"I'm {assistant_name}, trained across 7 languages (English, Hindi, Kannada, Tamil, Telugu, Malayalam & Marathi). I can place instant AI calls to your contacts ('Call Rahul'), save multiple phone numbers under one email in Add Contact, answer incoming calls with AI or per-contact AI Speak mode, and manage reminders/voicemails!",
            }
            return help_map.get(target_lang, help_map["en"])

        general_replies = {
            "hi": f"नमस्ते{name_hi}! मैं {assistant_name} हूँ। आपके खाते में अभी {contacts_cnt} संपर्क और {upcoming_cnt} आगामी कॉल हैं। आप मुझसे कॉल करने, नया रिमाइंडर सेट करने या कॉल इतिहास दिखाने के लिए कह सकते हैं।",
            "kn": f"ನಮಸ್ಕಾರ{name_hi}! ನಾನು {assistant_name} ({tz}). ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ {contacts_cnt} ಸಂಪರ್ಕಗಳು ಮತ್ತು {upcoming_cnt} ಮುಂಬರುವ ಕರೆಗಳಿವೆ. ನೀವು ಕರೆಗಳನ್ನು ನಿಗದಿಪಡಿಸಲು, ಸಂಪರ್ಕಗಳನ್ನು ಹುಡುಕಲು ಅಥವಾ ಕರೆ ಇತಿಹಾಸವನ್ನು ನೋಡಲು ಕೇಳಬಹುದು.",
            "ta": f"வணக்கம்{name_hi}! நான் {assistant_name}. உங்கள் கணக்கில் {contacts_cnt} தொடர்புகள் மற்றும் {upcoming_cnt} வரவிருக்கும் அழைப்புகள் உள்ளன. அழைப்புகளைத் திட்டமிட, தொடர்புகளைப் பார்க்க அல்லது அழைப்பு வரலாற்றை அறிய என்னிடம் கேளுங்கள்.",
            "te": f"నమస్కారం{name_hi}! నేను {assistant_name}. మీ ఖాతాలో {contacts_cnt} కాంటాక్ట్‌లు మరియు {upcoming_cnt} రాబోయే కాల్స్ ఉన్నాయి. కాల్స్ షెడ్యూల్ చేయడానికి, కాంటాక్ట్‌లను చూడటానికి లేదా కాల్ హిస్టరీ చూడటానికి నన్ను అడగండి.",
            "ml": f"നമസ്കാരം{name_hi}! ഞാൻ {assistant_name} ആണ്. നിങ്ങളുടെ അക്കൗണ്ടിൽ {contacts_cnt} കോൺടാക്റ്റുകളും {upcoming_cnt} വരാനിരിക്കുന്ന കോളുകളുമുണ്ട്. കോളുകൾ ഷെഡ്യൂൾ ചെയ്യാനോ കോൺടാക്റ്റുകൾ കാണാനോ കോൾ ചരിത്രം പരിശോധിക്കാനോ എന്നോട് പറയാം.",
            "mr": f"नमस्कार{name_hi}! मी {assistant_name} आहे. तुमच्या खात्यात {contacts_cnt} संपर्क आणि {upcoming_cnt} आगामी कॉल्स आहेत. तुम्ही मला कॉल शेड्यूल करण्यासाठी, संपर्क शोधण्यासाठी किंवा कॉल इतिहास पाहण्यासाठी सांगू शकता.",
            "en": f"Hi{name_hi}! I'm {assistant_name}. Right now you have {contacts_cnt} saved contact(s), {upcoming_cnt} upcoming call(s), and {autos_cnt} active automation(s). Tell me in any of our 7 languages if you'd like to schedule a call, check contacts, or view history.",
        }
        return general_replies.get(target_lang, general_replies["en"])

    @staticmethod
    async def answer_general_question(
        question: str,
        *,
        language: str = "en",
        assistant_name: str = "CallMate",
        tone: str = "polite",
        user_context: Optional[Dict[str, Any]] = None,
        history_turns: Optional[List[Dict[str, str]]] = None,
        request_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Answers general user questions in English, Hindi, or Kannada using OpenAI -> Gemini -> Claude,
        preserving conversation history and falling back to a workspace-grounded multilingual response.
        """
        clean_q = (question or "").strip()
        if not clean_q:
            raise AIInvalidInputError("Question cannot be empty.")

        messages = AIService.build_general_question_messages(
            clean_q,
            language=language,
            assistant_name=assistant_name,
            tone=tone,
            user_context=user_context,
            history_turns=history_turns,
        )
        answer, ai_provider, provider_note = await AIService.complete_chat(
            messages,
            temperature=0.6,
            max_tokens=240,
            timeout=settings.AI_REQUEST_TIMEOUT_SECONDS,
            request_id=request_id,
            language=language,
        )
        if answer:
            return {
                "answer": answer,
                "ai_provider": ai_provider,
                "provider_note": provider_note,
            }

        base = AIService.build_builtin_general_answer(
            clean_q,
            language=language,
            assistant_name=assistant_name,
            user_context=user_context,
        )
        return {
            "answer": base,
            "ai_provider": "builtin",
            "provider_note": provider_note,
        }

    @staticmethod
    async def generate_voice_conversation_reply(
        caller_utterance: str,
        *,
        language: str = "en",
        assistant_name: str = "CallMate",
        caller_name: str = "",
        tone: str = "polite",
        history_turns: Optional[List[Dict[str, str]]] = None,
        approved_memories: Optional[List[str]] = None,
        turn_number: int = 1,
        max_turns: int = 4,
        call_purpose: Optional[str] = None,
        ai_instructions: Optional[str] = None,
        request_id: Optional[str] = None,
        timeout: Optional[float] = None,
    ) -> Dict[str, Any]:
        """
        Generates a concise, natural spoken response for live Twilio voice conversations
        in English, Hindi, or Kannada, detecting natural call termination.
        """
        text = (caller_utterance or "").strip()
        lower = text.lower()
        effective_lang = detect_language_from_text(text, fallback=language)
        goodbye_markers = (
            "bye", "goodbye", "thank you", "thanks", "that's all", "that is all",
            "nothing else", "hang up",
            "धन्यवाद", "अलविदा", "बस इतना ही",
            "ಧನ್ಯವಾದ", "ಸಾಕು", "ಇಷ್ಟೇ",
            "நன்றி", "போதும்",
            "ధన్యవాదాలు", "సరే",
            "നന്ദി", "മതി",
            "धन्यवाद", "आभार", "बस्स",
        )
        wants_end = (
            not text
            or any(marker in lower for marker in goodbye_markers)
            or turn_number >= max_turns
        )

        if wants_end:
            goodbyes = {
                "hi": f"जी धन्यवाद{(' ' + caller_name) if caller_name else ''}। मैंने आपका संदेश नोट कर लिया है। नमस्ते।",
                "kn": f"ಧನ್ಯವಾದಗಳು{(' ' + caller_name) if caller_name else ''}. ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ಶುಭ ದಿನ.",
                "ta": f"நன்றி{(' ' + caller_name) if caller_name else ''}. உங்கள் செய்தியை பதிவு செய்துள்ளேன். வணக்கம்.",
                "te": f"ధన్యవాదాలు{(' ' + caller_name) if caller_name else ''}. మీ సందేశాన్ని నమోదు చేశాను. నమస్కారం.",
                "ml": f"നന്ദി{(' ' + caller_name) if caller_name else ''}. നിങ്ങളുടെ സന്ദേശം രേഖപ്പെടുത്തിയിട്ടുണ്ട്. നമസ്കാരം.",
                "mr": f"धन्यवाद{(' ' + caller_name) if caller_name else ''}. मी तुमचा निरोप नोंदवला आहे. नमस्कार.",
                "en": f"Thank you{(' ' + caller_name) if caller_name else ''}. I have noted everything for the owner. Goodbye.",
            }
            return {"reply": goodbyes.get(effective_lang, goodbyes["en"]), "should_end": True, "ai_provider": "builtin", "provider_note": None}

        sys_msg = (
            f"You are {assistant_name}, an AI voice receptionist on a phone call speaking {get_language_label(effective_lang)} "
            f"(supports English, Hindi, Kannada, Tamil, Telugu, Malayalam, Marathi; adapt immediately to the caller's language). Tone: {tone}. "
            f"Caller name: '{caller_name or 'Caller'}'. "
            f"Call purpose: '{call_purpose or 'General assistance'}'. "
            f"Special instructions: '{ai_instructions or 'Be helpful, accurate, and concise'}'. "
            f"Approved owner notes: {', '.join(approved_memories or []) or 'none'}. "
            "Respond naturally in 1-2 short spoken sentences suitable for text-to-speech. "
            "Confirm what you noted and actively ask what specific requirements, help, project details, or callback timing the caller needs from the owner."
        )
        messages: List[Dict[str, str]] = [{"role": "system", "content": sys_msg}]
        for item in (history_turns or [])[-6:]:
            if item.get("role") in ("user", "assistant") and item.get("content"):
                messages.append({"role": item["role"], "content": item["content"][:400]})
        messages.append({"role": "user", "content": text[:500]})

        voice_timeout = float(timeout or getattr(settings, "AI_VOICE_TURN_TIMEOUT_SECONDS", 6.0) or 6.0)
        ai_text, ai_provider, provider_note = await AIService.complete_chat(
            messages,
            temperature=0.4,
            max_tokens=140,
            timeout=voice_timeout,
            request_id=request_id,
            language=effective_lang,
        )
        if ai_text:
            return {"reply": ai_text, "should_end": False, "ai_provider": ai_provider, "provider_note": provider_note}

        # Deterministic natural multilingual voice turn fallback
        is_appt = any(k in lower for k in ("appointment", "meeting", "schedule", "confirm", "time", "pm", "am", "कॉल", "समय", "ಸಮಯ", "நேரம்", "సమయం", "സമയം", "वेळ"))
        is_callback = any(k in lower for k in ("call back", "callback", "urgent", "emergency", "ring", "वापस", "ವಾಪಸ್", "திரும்ப", "తిరిగి", "തിരികെ", "परत"))
        is_billing = any(k in lower for k in ("payment", "invoice", "bill", "fee", "भुगतान", "ಪಾವತಿ", "கட்டணம்", "చెల్లింపు", "പേയ്മെന്റ്", "पेमेंट"))

        name_bit = f" {caller_name}" if caller_name else ""
        if effective_lang == "hi":
            if is_appt:
                reply = f"जी{name_bit}, मैंने आपके समय और अपॉइंटमेंट का विवरण नोट कर लिया है। क्या कोई और जानकारी जोड़नी है?"
            elif is_callback:
                reply = f"समझ गया{name_bit}, मैं मालिक को तुरंत वापस कॉल करने के लिए सूचित कर दूँगा। क्या कॉल का विषय बताना चाहेंगे?"
            elif is_billing:
                reply = f"जी{name_bit}, मैंने बिलिंग से जुड़ा आपका संदेश दर्ज कर लिया है। कृपया बताएं क्या कोई और सहायता चाहिए?"
            else:
                reply = f"जी{name_bit}, मैंने आपका संदेश नोट कर लिया है। क्या आप कोई और बात जोड़ना चाहेंगे?"
        elif effective_lang == "kn":
            if is_appt:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಭೇಟಿ ಮತ್ತು ಸಮಯದ ವಿವರವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಬೇರೆ ಏನಾದರೂ ತಿಳಿಸಬೇಕೇ?"
            elif is_callback:
                reply = f"ಅರ್ಥವಾಯಿತು{name_bit}, ಮಾಲೀಕರಿಗೆ ವಾಪಸ್ ಕರೆ ಮಾಡಲು ತಕ್ಷಣ ತಿಳಿಸುತ್ತೇನೆ. ಬೇರೆ ಯಾವುದೇ ವಿಷಯವಿದೆಯೇ?"
            elif is_billing:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಪಾವತಿ ಕುರಿತ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಇನ್ನೇನಾದರೂ ಸಹಾಯ ಬೇಕೇ?"
            else:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಬೇರೆ ಏನಾದರೂ ಹೇಳಲು ಬಯಸುತ್ತೀರಾ?"
        elif effective_lang == "ta":
            reply = f"சரி{name_bit}, உங்கள் தகவலை பதிவு செய்துள்ளேன். வேறு ஏதாவது சொல்ல விரும்புகிறீர்களா?"
        elif effective_lang == "te":
            reply = f"సరే{name_bit}, మీ సందేశాన్ని నమోదు చేశాను. ఇంకేమైనా చెప్పాలనుకుంటున్నారా?"
        elif effective_lang == "ml":
            reply = f"ശരി{name_bit}, നിങ്ങളുടെ സന്ദേശം ഞാൻ രേഖപ്പെടുത്തിയിട്ടുണ്ട്. മറ്റെന്തെങ്കിലും അറിയിക്കാനുണ്ടോ?"
        elif effective_lang == "mr":
            reply = f"ठीक आहे{name_bit}, मी तुमचा निरोप नोंदवला आहे. आणखी काही सांगायचे आहे का?"
        else:
            if is_appt:
                reply = f"Got it{name_bit}, I have noted your appointment details. Would you like to share any preferred callback time or extra note?"
            elif is_callback:
                reply = f"Understood{name_bit}, I will mark this as a priority callback for the owner. Is there a brief topic you want me to include?"
            elif is_billing:
                reply = f"Thank you{name_bit}, I have logged your billing inquiry for review. Is there anything else I can pass along?"
            else:
                reply = f"Got it{name_bit}, I have recorded your message for the owner. Would you like to add anything else before we wrap up?"

        return {
            "reply": reply,
            "should_end": False,
            "ai_provider": "builtin",
            "provider_note": provider_note,
        }

    @staticmethod
    def extract_summary_and_action_items(transcript: str) -> Dict[str, Any]:
        """Extracts grounded summary, caller requirements, and follow-up action items from real call transcription."""
        clean = (transcript or "").strip()
        if not clean:
            return {
                "summary": "No transcript available for this call attempt.",
                "action_items": [],
            }

        caller_lines = [
            line.split(":", 1)[1].strip()
            for line in clean.splitlines()
            if line.strip().startswith(("Caller:", "Recipient:", "User:")) and ":" in line
        ]
        focus_text = " ".join(caller_lines).strip() if caller_lines else clean
        lower = clean.lower()
        sentences = [s.strip() for s in re.split(r"[.!?।\n]+", focus_text) if s.strip()]
        prefix = "Caller Requirements" if caller_lines else "Summary"
        summary = f"{prefix}: {sentences[0][:240]}" if sentences else f"{prefix}: {focus_text[:240]}"
        action_items: List[str] = []
        if caller_lines:
            action_items.append(f"Caller request: {caller_lines[0][:140]}")
        if any(k in lower for k in ("appointment", "meeting", "confirm", "tomorrow", "schedule")):
            action_items.append("Confirm scheduled date/time noted during the call")
        if any(k in lower for k in ("call back", "callback", "follow up", "reschedule", "later", "busy")):
            action_items.append("Create a follow-up call or reminder")
        if any(k in lower for k in ("payment", "invoice", "fee", "bill")):
            action_items.append("Follow up on billing/payment item")
        if not action_items and sentences:
            action_items.append(f"Note key point: {sentences[0][:100]}")

        return {
            "summary": summary,
            "action_items": action_items,
        }
