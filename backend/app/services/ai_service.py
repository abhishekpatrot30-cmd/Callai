import json
import logging
import os
import re
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx  # noqa: F401 - kept for backward-compatible test monkeypatching

from backend.app.core.config import settings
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
    text = re.sub(r"\s+(?:in\s+(?:kannada|hindi|english))$", "", text, flags=re.IGNORECASE).strip()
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

        prompt = (
            f"Act as CallMate AI, a personal call assistant in India. "
            f"Write a spoken phone message for recipient '{recipient_name or 'there'}' "
            f"with intent: '{clean_intent}'. Tone: {tone}. Language: {language} (use English, Hindi, or Kannada script). "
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
        sys_prompt = (
            f"You are {assistant_name}, a fast, warm, natural personal AI calling & communication assistant in CallMate AI "
            f"(powered by OpenAI & Google Gemini). Reply concisely (1-3 friendly, natural sentences unless asked for details) "
            f"in everyday conversational {language} ('en'=English, 'hi'=Hindi, 'kn'=Kannada) with a {tone} tone, "
            "just like a helpful real human assistant. "
            "You help users with: live voice & chat assistance, contacts, outgoing AI calls, automatic incoming call answering & voicemail recordings, "
            "call schedules, reminders, email/SMS drafts, and call history summaries in India Standard Time (Asia/Kolkata, IST). "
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

        is_greeting = any(
            q_lower == g or q_lower.startswith(f"{g} ")
            for g in ("hi", "hello", "hey", "namaste", "good morning", "good afternoon", "good evening", "how are you")
        ) or q_lower in ("नमस्ते", "ಹಲೋ", "ನಮಸ್ಕಾರ")
        is_thanks = any(k in q_lower for k in ("thank", "thanks", "धन्यवाद", "शुक्रिया", "ಧನ್ಯವಾದ"))

        if is_greeting:
            if language == "hi":
                return f"नमस्ते{name_hi}! मैं {assistant_name} हूँ। बताइए, आज मैं आपके कॉल, संपर्क या शेड्यूल में कैसे मदद कर सकता हूँ?"
            if language == "kn":
                return f"ನಮಸ್ಕಾರ{name_hi}! ನಾನು {assistant_name}. ಇಂದು ನಿಮ್ಮ ಕರೆಗಳು, ಸಂಪರ್ಕಗಳು ಅಥವಾ ವೇಳಾಪಟ್ಟಿಯಲ್ಲಿ ನಾನು ಹೇಗೆ ಸಹಾಯ ಮಾಡಲಿ?"
            return f"Hi{name_hi}! I'm {assistant_name}, your personal AI assistant. How can I help you with your calls, contacts, or schedules today?"

        if is_thanks:
            if language == "hi":
                return f"आपका स्वागत है{name_hi}! जब भी आपको कोई कॉल या रिमाइंडर सेट करना हो, मुझे बताइए।"
            if language == "kn":
                return f"ಧನ್ಯವಾದಗಳು{name_hi}! ಕರೆ ನಿಗದಿಪಡಿಸಲು ಅಥವಾ ಸಂಪರ್ಕಗಳಿಗೆ ಸಂದೇಶ ಕಳುಹಿಸಲು ಯಾವಾಗ ಬೇಕಾದರೂ ಕೇಳಿ."
            return f"You're welcome{name_hi}! Let me know anytime you'd like to place a call, check schedules, or update contacts."

        if language == "hi":
            if any(k in q_lower for k in ("status", "summary", "overview", "account", "how many", "stats", "स्थिति", "सारांश")):
                return (
                    f"{assistant_name} ({tz}) खाता सारांश:\n"
                    f"- सहेजे गए संपर्क: {contacts_cnt}\n"
                    f"- आगामी कॉल: {upcoming_cnt}\n"
                    f"- ऑटोमेशन: {autos_cnt}\n"
                    f"- सक्रिय प्लान: {plan_name}"
                )
            return (
                f"नमस्ते{name_hi}! मैं {assistant_name} हूँ। आपके खाते में अभी {contacts_cnt} संपर्क और {upcoming_cnt} आगामी कॉल हैं।\n"
                "आप मुझसे अपने संपर्कों को कॉल करने, नया रिमाइंडर सेट करने, या कॉल इतिहास दिखाने के लिए कह सकते हैं।"
            )
        if language == "kn":
            if any(k in q_lower for k in ("status", "summary", "overview", "account", "how many", "stats", "ಸ್ಥಿತಿ", "ವಿವರ")):
                return (
                    f"{assistant_name} ({tz}) ಖಾತೆ ವಿವರ:\n"
                    f"- {contacts_cnt} ಸಂಪರ್ಕಗಳು\n"
                    f"- {upcoming_cnt} ಮುಂಬರುವ ಕರೆಗಳು\n"
                    f"- {autos_cnt} ಆಟೋಮೇಷನ್‌ಗಳು\n"
                    f"- ಪ್ಲಾನ್: {plan_name}"
                )
            return (
                f"ನಮಸ್ಕಾರ{name_hi}! ನಾನು {assistant_name} ({tz}). ನಿಮ್ಮ ಖಾತೆಯಲ್ಲಿ {contacts_cnt} ಸಂಪರ್ಕಗಳು ಮತ್ತು {upcoming_cnt} ಮುಂಬರುವ ಕರೆಗಳಿವೆ.\n"
                "ನೀವು ಕರೆಗಳನ್ನು ನಿಗದಿಪಡಿಸಲು, ಸಂಪರ್ಕಗಳನ್ನು ಹುಡುಕಲು ಅಥವಾ ಕರೆ ಇತಿಹಾಸವನ್ನು ನೋಡಲು ನನ್ನನ್ನು ಕೇಳಬಹುದು."
            )
        if any(k in q_lower for k in ("status", "summary", "overview", "account", "how many", "stats")):
            return (
                f"Account overview for {assistant_name} ({tz}):\n"
                f"- Saved Contacts: {contacts_cnt}\n"
                f"- Upcoming Scheduled Calls: {upcoming_cnt}\n"
                f"- Configured Automations: {autos_cnt}\n"
                f"- Active Plan: {plan_name}"
            )
        return (
            f"Hi{name_hi}! I'm {assistant_name}. Right now you have {contacts_cnt} saved contact(s), "
            f"{upcoming_cnt} upcoming call(s), and {autos_cnt} active automation(s).\n"
            "Just tell me in plain language if you'd like to schedule or place a call, view your contacts, or check your call history."
        )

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
        goodbye_markers = (
            "bye",
            "goodbye",
            "thank you",
            "thanks",
            "that's all",
            "that is all",
            "nothing else",
            "hang up",
            "धन्यवाद",
            "अलविदा",
            "बस इतना ही",
            "ಧನ್ಯವಾದ",
            "ಸಾಕು",
            "ಇಷ್ಟೇ",
        )
        wants_end = (
            not text
            or any(marker in lower for marker in goodbye_markers)
            or turn_number >= max_turns
        )

        if wants_end:
            if language == "hi":
                reply = f"जी धन्यवाद{(' ' + caller_name) if caller_name else ''}। मैंने आपका संदेश नोट कर लिया है। नमस्ते।"
            elif language == "kn":
                reply = f"ಧನ್ಯವಾದಗಳು{(' ' + caller_name) if caller_name else ''}. ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಲಾಗಿದೆ. ಶುಭ ದಿನ."
            else:
                reply = f"Thank you{(' ' + caller_name) if caller_name else ''}. I have noted everything for the owner. Goodbye."
            return {"reply": reply, "should_end": True, "ai_provider": "builtin", "provider_note": None}

        sys_msg = (
            f"You are {assistant_name}, an AI voice receptionist on a phone call in language '{language}' "
            f"(en=English, hi=Hindi, kn=Kannada). Tone: {tone}. "
            f"Caller name: '{caller_name or 'Caller'}'. "
            f"Call purpose: '{call_purpose or 'General assistance'}'. "
            f"Special instructions: '{ai_instructions or 'Be helpful, accurate, and concise'}'. "
            f"Approved owner notes: {', '.join(approved_memories or []) or 'none'}. "
            "Respond naturally in 1-2 short spoken sentences suitable for text-to-speech, confirm what you noted, "
            "and ask one brief clarifying or follow-up question unless done."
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
            language=language,
        )
        if ai_text:
            return {"reply": ai_text, "should_end": False, "ai_provider": ai_provider, "provider_note": provider_note}

        # Deterministic natural multilingual voice turn fallback
        is_appt = any(k in lower for k in ("appointment", "meeting", "schedule", "confirm", "time", "pm", "am", "कॉल", "समय", "ಸಮಯ"))
        is_callback = any(k in lower for k in ("call back", "callback", "urgent", "emergency", "ring", "वापस", "ವಾಪಸ್"))
        is_billing = any(k in lower for k in ("payment", "invoice", "bill", "fee", "भुगतान", "ಪಾವತಿ"))

        name_bit = f" {caller_name}" if caller_name else ""
        if language == "hi":
            if is_appt:
                reply = f"जी{name_bit}, मैंने आपके समय और अपॉइंटमेंट का विवरण नोट कर लिया है। क्या कोई और जानकारी जोड़नी है?"
            elif is_callback:
                reply = f"समझ गया{name_bit}, मैं मालिक को तुरंत वापस कॉल करने के लिए सूचित कर दूँगा। क्या कॉल का विषय बताना चाहेंगे?"
            elif is_billing:
                reply = f"जी{name_bit}, मैंने बिलिंग से जुड़ा आपका संदेश दर्ज कर लिया है। कृपया बताएं क्या कोई और सहायता चाहिए?"
            else:
                reply = f"जी{name_bit}, मैंने आपका संदेश नोट कर लिया है। क्या आप कोई और बात जोड़ना चाहेंगे?"
        elif language == "kn":
            if is_appt:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಭೇಟಿ ಮತ್ತು ಸಮಯದ ವಿವರವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಬೇರೆ ಏನಾದರೂ ತಿಳಿಸಬೇಕೇ?"
            elif is_callback:
                reply = f"ಅರ್ಥವಾಯಿತು{name_bit}, ಮಾಲೀಕರಿಗೆ ವಾಪಸ್ ಕರೆ ಮಾಡಲು ತಕ್ಷಣ ತಿಳಿಸುತ್ತೇನೆ. ಬೇರೆ ಯಾವುದೇ ವಿಷಯವಿದೆಯೇ?"
            elif is_billing:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಪಾವತಿ ಕುರಿತ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಇನ್ನೇನಾದರೂ ಸಹಾಯ ಬೇಕೇ?"
            else:
                reply = f"ಸರಿ{name_bit}, ನಿಮ್ಮ ಸಂದೇಶವನ್ನು ದಾಖಲಿಸಿದ್ದೇನೆ. ಬೇರೆ ಏನಾದರೂ ಹೇಳಲು ಬಯಸುತ್ತೀರಾ?"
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
        """Extracts grounded summary and follow-up action items from real call transcription."""
        clean = (transcript or "").strip()
        if not clean:
            return {
                "summary": "No transcript available for this call attempt.",
                "action_items": [],
            }

        lower = clean.lower()
        sentences = [s.strip() for s in re.split(r"[.!?।\n]+", clean) if s.strip()]
        summary = f"Summary: {sentences[0][:240]}" if sentences else f"Summary: {clean[:240]}"
        action_items: List[str] = []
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
