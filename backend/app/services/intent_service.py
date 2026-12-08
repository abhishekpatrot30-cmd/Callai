import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from backend.app.core.languages import (
    LANGUAGE_METADATA,
    SUPPORTED_LANGUAGES_SET,
    detect_language_from_text,
    extract_requested_target_language,
    normalize_language_code,
)
from backend.app.services.ai_service import AIService
from backend.app.services.automation_service import get_tzinfo


DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")

DAY_NAME_MAP = {
    "monday": 0, "mon": 0, "सोमवार": 0, "ಸೋಮವಾರ": 0,
    "tuesday": 1, "tue": 1, "मंगलवार": 1, "ಮಂಗಳವಾರ": 1,
    "wednesday": 2, "wed": 2, "बुधवार": 2, "ಬುಧವಾರ": 2,
    "thursday": 3, "thu": 3, "गुरुवार": 3, "ಗುರುವಾರ": 3,
    "friday": 4, "fri": 4, "शुक्रवार": 4, "ಶುಕ್ರವಾರ": 4,
    "saturday": 5, "sat": 5, "शनिवार": 5, "ಶನಿವಾರ": 5,
    "sunday": 6, "sun": 6, "रविवार": 6, "ಭಾನುವಾರ": 6,
}


@dataclass
class ParsedIntent:
    intent: str
    language: str = "en"
    target_language: Optional[str] = None
    contact_query: Optional[str] = None
    scheduled_time_utc: Optional[datetime] = None
    run_time_hour: Optional[int] = None
    run_time_minute: Optional[int] = None
    frequency: Optional[str] = None  # ONCE, DAILY, WEEKLY, MONTHLY
    days_of_week: List[int] = field(default_factory=list)
    day_of_month: Optional[int] = None
    topic: Optional[str] = None
    tone: str = "polite"
    extra: Dict[str, Any] = field(default_factory=dict)


def detect_input_language(text: str, default_lang: str = "en") -> str:
    return detect_language_from_text(text, fallback=default_lang)


def _extract_target_language(text: str, fallback_lang: str) -> str:
    return extract_requested_target_language(text, fallback=fallback_lang)


def _extract_time_parts(text: str) -> tuple[Optional[int], Optional[int]]:
    lower = text.lower()
    # Explicit HH:MM am/pm or 24h
    m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)\b", lower)
    if m:
        hour = int(m.group(1))
        minute = int(m.group(2) or 0)
        ampm = m.group(3).replace(".", "")
        if ampm == "pm" and hour < 12:
            hour += 12
        elif ampm == "am" and hour == 12:
            hour = 0
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return hour, minute

    # 24-hour HH:MM
    m24 = re.search(r"\b([01]?\d|2[0-3]):([0-5]\d)\b", lower)
    if m24:
        return int(m24.group(1)), int(m24.group(2))

    # Hindi / Kannada clock phrases (e.g. "10 बजे", "10 ಗಂಟೆಗೆ")
    m_indic = re.search(r"(\d{1,2})\s*(?:बजे|ಗಂಟೆ|ಗಂಟೆಗೆ)", text)
    if m_indic:
        hour = int(m_indic.group(1))
        if any(w in text for w in ("शाम", "रात्रि", "ಸಂಜೆ", "ರಾತ್ರಿ")) and hour < 12:
            hour += 12
        if 0 <= hour <= 23:
            return hour, 0

    return None, None


def _resolve_scheduled_datetime(
    text: str,
    tz_name: str,
    now_utc: Optional[datetime] = None,
) -> tuple[datetime, int, int]:
    now_ref = now_utc or datetime.now(timezone.utc)
    tz = get_tzinfo(tz_name or "Asia/Kolkata")
    local_now = now_ref.astimezone(tz)
    lower = text.lower()

    hour, minute = _extract_time_parts(text)
    if hour is None:
        # Default sensible daytime hour
        if any(w in lower for w in ("tomorrow", "कल", "ನಾಳೆ")):
            hour, minute = 10, 0
        else:
            future = local_now + timedelta(hours=1)
            hour, minute = future.hour, 0

    target_date = local_now.date()
    if any(w in lower for w in ("day after tomorrow", "परसों", "ನಾಡಿದ್ದು")):
        target_date = target_date + timedelta(days=2)
    elif any(w in lower for w in ("tomorrow", "कल", "ನಾಳೆ")):
        target_date = target_date + timedelta(days=1)

    candidate_local = datetime(
        target_date.year,
        target_date.month,
        target_date.day,
        hour,
        minute or 0,
        0,
        tzinfo=tz,
    )
    if candidate_local <= local_now + timedelta(minutes=1) and not any(
        w in lower for w in ("tomorrow", "day after", "कल", "ನಾಳೆ", "परसों", "ನಾಡಿದ್ದು")
    ):
        candidate_local = candidate_local + timedelta(days=1)

    return candidate_local.astimezone(timezone.utc), hour, minute or 0


_GENERIC_CONTACT_PATTERNS = (
    r"\b(?:any\s*one|anyone|anybody|someone|somebody|a\s+contact|my\s+contact|the\s+contact|recipient)\b",
    r"\b(?:from|in)\s+(?:my\s+)?contact(?:\s+details|\s+list|s)?\b",
)


def _has_future_schedule_hint(text: str) -> bool:
    lower = (text or "").lower()
    if re.search(r"\b(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)|([01]?\d|2[0-3]):[0-5]\d)\b", lower):
        return True
    if re.search(r"(\d{1,2})\s*(?:बजे|ಗಂಟೆ|ಗಂಟೆಗೆ)", text):
        return True
    if any(
        w in lower
        for w in (
            "tomorrow",
            "day after tomorrow",
            "next week",
            "later today",
            "schedule a call",
            "schedule call",
            "कल",
            "परसों",
            "ನಾಳೆ",
            "ನಾಡಿದ್ದು",
            "நாளை",
            "రేపు",
            "നാളെ",
            "उद्या",
        )
    ):
        return True
    return False


def _is_generic_contact_call(text: str) -> bool:
    raw = (text or "").strip()
    if not raw:
        return False
    lower = raw.lower()
    if any(re.search(pat, lower) for pat in _GENERIC_CONTACT_PATTERNS):
        return True
    stripped = re.sub(
        r"\b(?:please|can|you|ask|tell|ai|assistant|to|make|a|place|dial|call|ring|phone|from|in|of|any|one|anyone|someone|my|contact|contacts|detail|details|him|her|them|automatically|now|right|immediately)\b",
        " ",
        lower,
    )
    return not re.sub(r"[\s,.!?]+", "", stripped)


def _extract_contact_query(text: str) -> Optional[str]:
    # Direct phone number mention (e.g. "Call +919876543210 tomorrow")
    phone_m = re.search(r"(\+?\d[\d\s\-]{7,16}\d)", text)
    if phone_m:
        digits = re.sub(r"[^\d+]", "", phone_m.group(1))
        if len(re.sub(r"\D", "", digits)) >= 7:
            return digits

    cleaned = re.sub(
        r"\b(?:from\s+(?:my\s+)?contacts?(?:\s+details|\s+list)?|in\s+(?:my\s+)?contacts?(?:\s+details|\s+list)?)\b",
        " ",
        text,
        flags=re.IGNORECASE,
    )

    # English + multilingual call/contact patterns
    patterns = [
        r"(?:call|dial|phone|remind|ring|find|search(?:\s+contact)?|email|mail|sms|text)\s+(?:to\s+)?([A-Za-z][A-Za-z0-9_.\-]{1,40}(?:\s+[A-Za-z][A-Za-z0-9_.\-]{1,30})?)",
        r"([\u0900-\u097F]{2,30})\s+(?:को|ला)\s+(?:कल|आज|अभी|कॉल|फोन)",
        r"([\u0C80-\u0CFF]{2,30})\s+(?:ಅವರಿಗೆ|ಗೆ)\s+(?:ಕರೆ|ಜ್ಞಾಪನೆ|ಫೋನ್)",
        r"([\u0B80-\u0BFF]{2,30})\s+(?:க்கு|உக்கு|க்கு\s+)?(?:கால்|அழை|போன்)",
        r"([\u0C00-\u0C7F]{2,30})\s+(?:కి|కు|గారికి)\s+(?:కాల్|ఫోన్)",
        r"([\u0D00-\u0D7F]{2,30})\s+(?:നെ|യിനെ|ക്ക്)\s+(?:വിളിക്ക|കോൾ)",
    ]
    stop_words = {
        "me", "my", "tomorrow", "today", "weekly", "daily", "monthly", "a", "an", "the",
        "customer", "reminder", "contact", "contacts", "detail", "details", "directory",
        "upcoming", "calls", "call", "please", "now", "immediately", "right", "asap",
        "in", "at", "on", "for", "about", "with", "regarding", "saying", "asking", "to",
        "from", "of", "any", "anyone", "anybody", "someone", "somebody", "one", "him",
        "her", "them", "automatically", "ai", "assistant", "recipient", "saved",
        "message", "email", "sms", "kannada", "hindi", "english", "tamil", "telugu",
        "malayalam", "marathi", "all", "list", "show",
    }
    for idx, pat in enumerate(patterns):
        m = re.search(pat, cleaned, flags=re.IGNORECASE if idx == 0 else 0)
        if m:
            candidate = m.group(1).strip()
            words = [w for w in candidate.split() if w.lower() not in stop_words]
            if words:
                return " ".join(words[:2])
    return None


def _extract_topic(text: str) -> Optional[str]:
    m = re.search(r"(?:regarding|about|for|topic[:\s]+)\s+(.+)$", text, flags=re.IGNORECASE)
    if m:
        topic = m.group(1).strip()
        topic = re.sub(
            r"\s+(?:in\s+(?:kannada|hindi|english|tamil|telugu|malayalam|marathi))$",
            "",
            topic,
            flags=re.IGNORECASE,
        ).strip()
        return topic[:200] if topic else None
    return None


class IntentService:
    @staticmethod
    async def parse_command(
        message: str,
        user_language: str = "en",
        timezone_name: str = "Asia/Kolkata",
    ) -> ParsedIntent:
        """
        Parses natural-language commands in English, Hindi, or Kannada into structured intents.
        Uses OpenAI structured extraction if configured outside test mode, with deterministic fallback.
        """
        text = (message or "").strip()
        lower = text.lower()
        detected_lang = detect_input_language(text, default_lang=user_language)
        target_lang = _extract_target_language(text, detected_lang)

        # Deterministic high-precision parsing first
        if any(
            kw in lower
            for kw in (
                "why did my last call fail",
                "why did my previous call fail",
                "last call fail",
                "previous call fail",
                "why call failed",
                "call fail",
                "कॉल विफल",
                "क्यों विफल",
                "ಕರೆ ವಿಫಲ",
            )
        ):
            return ParsedIntent(intent="EXPLAIN_FAILED_CALL", language=detected_lang, target_language=target_lang)

        if any(
            kw in lower
            for kw in (
                "upcoming calls",
                "scheduled calls",
                "show my calls",
                "my schedule",
                "आने वाली कॉल",
                "ಮುಂಬರುವ ಕರೆ",
            )
        ):
            return ParsedIntent(intent="LIST_UPCOMING_CALLS", language=detected_lang, target_language=target_lang)

        if any(
            kw in lower
            for kw in (
                "show contacts",
                "show my contacts",
                "list contacts",
                "list my contacts",
                "all contacts",
                "how many contacts",
                "संपर्क दिखा",
                "मेरे संपर्क",
                "ಸಂಪರ್ಕಗಳನ್ನು ತೋರಿಸಿ",
            )
        ):
            return ParsedIntent(intent="LIST_CONTACTS", language=detected_lang, target_language=target_lang)

        if any(
            kw in lower
            for kw in (
                "call history",
                "recent calls",
                "past calls",
                "call logs",
                "show call log",
                "कॉल इतिहास",
                "ಕರೆ ಇತಿಹಾಸ",
            )
        ):
            return ParsedIntent(intent="CALL_HISTORY", language=detected_lang, target_language=target_lang)

        if any(
            kw in lower
            for kw in (
                "my plan",
                "my subscription",
                "my usage",
                "remaining credits",
                "usage summary",
                "show usage",
            )
        ):
            return ParsedIntent(intent="GET_USAGE_AND_PLAN", language=detected_lang, target_language=target_lang)

        if any(kw in lower for kw in ("show my automations", "list automations", "my automations")):
            return ParsedIntent(intent="LIST_AUTOMATIONS", language=detected_lang, target_language=target_lang)

        # Save approved memory instruction via prompt
        mem_m = re.match(
            r"^(?:please\s+)?(?:remember(?:\s+that)?|save\s+memory(?:\s*:)?|save\s+instruction(?:\s*:)?)\s+(.+)$",
            text,
            flags=re.IGNORECASE,
        )
        if mem_m and mem_m.group(1).strip():
            mem_content = mem_m.group(1).strip()
            slug = re.sub(r"[^a-z0-9]+", "_", mem_content.lower()).strip("_")[:40] or "custom_note"
            return ParsedIntent(
                intent="SAVE_MEMORY",
                language=detected_lang,
                target_language=target_lang,
                topic=mem_content[:500],
                extra={"memory_key": slug, "memory_content": mem_content[:500], "category": "instruction"},
            )

        # Update user preferences via prompt (language / assistant name / style)
        if any(
            kw in lower
            for kw in (
                "change my language",
                "switch my language",
                "set my language",
                "change language",
                "switch language",
                "set language",
                "rename assistant",
                "change assistant name",
                "set assistant name",
                "set tone to",
                "change tone to",
                "communication style to",
            )
        ):
            pref_updates: Dict[str, Any] = {}
            for code, meta in LANGUAGE_METADATA.items():
                if meta["name"].lower() in lower or meta["native_name"] in text:
                    pref_updates["preferred_language"] = code
                    break

            name_m = re.search(r"assistant\s+name\s+to\s+([A-Za-z0-9 _\-]{2,40})|rename\s+assistant\s+to\s+([A-Za-z0-9 _\-]{2,40})", text, flags=re.IGNORECASE)
            if name_m:
                new_name = (name_m.group(1) or name_m.group(2) or "").strip()
                if new_name:
                    pref_updates["assistant_name"] = new_name

            for style_opt in ("polite", "formal", "friendly", "concise"):
                if style_opt in lower:
                    pref_updates["communication_style"] = style_opt
                    break

            if pref_updates:
                return ParsedIntent(
                    intent="UPDATE_PREFERENCE",
                    language=detected_lang,
                    target_language=pref_updates.get("preferred_language", target_lang),
                    extra=pref_updates,
                )

        # Add contact via prompt: "Add contact Rahul +919876543210"
        add_c_m = re.match(
            r"^(?:please\s+)?(?:add|create|save)\s+(?:a\s+)?contact\s+(.+)$",
            text,
            flags=re.IGNORECASE,
        )
        if add_c_m:
            rest = add_c_m.group(1).strip()
            phone_m = re.search(r"(\+?\d[\d\s\-]{7,16}\d)", rest)
            email_m = re.search(r"([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})", rest)
            raw_phone = re.sub(r"[^\d+]", "", phone_m.group(1)) if phone_m else ""
            raw_email = email_m.group(1).strip() if email_m else None
            name_clean = rest
            if phone_m:
                name_clean = name_clean.replace(phone_m.group(1), "")
            if email_m:
                name_clean = name_clean.replace(email_m.group(1), "")
            name_clean = re.sub(r"[\s,|:\-]+$", "", name_clean).strip()
            name_clean = re.sub(r"^[\s,|:\-]+", "", name_clean).strip()
            return ParsedIntent(
                intent="ADD_CONTACT",
                language=detected_lang,
                target_language=target_lang,
                extra={
                    "name": name_clean[:100],
                    "phone": raw_phone,
                    "email": raw_email,
                },
            )

        # Prevent casual/explanatory questions from falsely triggering action handlers
        has_time_hint = bool(re.search(r"\b(\d{1,2}(?::\d{2})?\s*(?:am|pm)|tomorrow|today|कल|ನಾಳೆ)\b", lower))
        has_phone_digits = bool(re.search(r"\+?\d[\d\s\-]{7,16}\d", text))
        starts_as_action = bool(
            re.match(
                r"^(?:please\s+)?(?:call|dial|schedule|send|email|mail|sms|text|find|search|create|add|save|prepare|draft|write|generate|compose|remind)\b",
                lower,
            )
        )
        is_conversational_inquiry = (
            not has_time_hint
            and not has_phone_digits
            and not starts_as_action
            and (
                text.endswith("?")
                or any(
                    kw in lower
                    for kw in (
                        "vanakkam", "eppadi", "namaskaram", "ela unnaru", "sukhamano",
                        "kasa ahes", "kashi ahes", "tumhi kase", "kaise ho", "hegiddira", "namaskara",
                    )
                )
                or any(marker in text for marker in ("नमस्ते", "ಹಲೋ", "ನಮಸ್ಕಾರ", "வணக்கம்", "నమస్కారం", "നമസ്കാരം", "नमस्कार"))
                or bool(
                    re.match(
                        r"^(?:hi|hello|hey|namaste|good\s+(?:morning|afternoon|evening)|what|who|why|how|where|when|explain|tell\s+me|can\s+you\s+(?:explain|tell|help|chat|talk)|do\s+you|are\s+you)\b",
                        lower,
                    )
                )
            )
        )
        if is_conversational_inquiry:
            return ParsedIntent(intent="GENERAL_HELP", language=detected_lang, target_language=target_lang)

        if any(kw in lower for kw in ("send email", "send an email", "email ", "mail to ")):
            return ParsedIntent(
                intent="SEND_EMAIL",
                language=detected_lang,
                target_language=target_lang,
                contact_query=_extract_contact_query(text),
                topic=_extract_topic(text) or text[:200],
            )

        if any(kw in lower for kw in ("send sms", "send a sms", "send a text", "sms ", "text message")):
            return ParsedIntent(
                intent="SEND_SMS",
                language=detected_lang,
                target_language=target_lang,
                contact_query=_extract_contact_query(text),
                topic=_extract_topic(text) or text[:200],
            )

        if any(
            kw in lower
            for kw in (
                "prepare a",
                "draft a",
                "generate a",
                "create a message",
                "compose a",
                "follow-up message",
                "followup message",
                "write a message",
                "write a hindi",
                "write a kannada",
                "संदेश तैयार",
                "ಸಂದೇಶ ತಯಾರಿಸಿ",
            )
        ):
            return ParsedIntent(
                intent="DRAFT_MESSAGE",
                language=detected_lang,
                target_language=target_lang,
                contact_query=_extract_contact_query(text),
                topic=_extract_topic(text) or text[:150],
            )

        # Recurring automation / reminder check
        frequency: Optional[str] = None
        if any(kw in lower for kw in ("weekly", "every week", "हर हफ्ते", "साप्ताहिक", "ಪ್ರತಿ ವಾರ", "ವಾರಕ್ಕೊಮ್ಮೆ")):
            frequency = "WEEKLY"
        elif any(kw in lower for kw in ("daily", "every day", "हर दिन", "प्रतिदिन", "ಪ್ರತಿದಿನ", "ದೈನಂದಿನ")):
            frequency = "DAILY"
        elif any(kw in lower for kw in ("monthly", "every month", "हर महीने", "मासिक", "ತಿಂಗಳಿಗೊಮ್ಮೆ", "ಪ್ರತಿ ತಿಂಗಳು")):
            frequency = "MONTHLY"

        if frequency or any(kw in lower for kw in ("automation", "reminder", "अनुस्मारक", "ಜ್ಞಾಪನೆ")):
            scheduled_utc, hour, minute = _resolve_scheduled_datetime(text, timezone_name)
            days: List[int] = []
            for day_word, day_idx in DAY_NAME_MAP.items():
                if day_word in lower and day_idx not in days:
                    days.append(day_idx)
            if (frequency or "ONCE") == "WEEKLY" and not days:
                days = [scheduled_utc.astimezone(get_tzinfo(timezone_name)).weekday()]
            day_of_month = (
                scheduled_utc.astimezone(get_tzinfo(timezone_name)).day
                if (frequency or "ONCE") == "MONTHLY"
                else None
            )
            return ParsedIntent(
                intent="CREATE_AUTOMATION",
                language=detected_lang,
                target_language=target_lang,
                contact_query=_extract_contact_query(text),
                scheduled_time_utc=scheduled_utc,
                run_time_hour=hour,
                run_time_minute=minute,
                frequency=frequency or "ONCE",
                days_of_week=sorted(days),
                day_of_month=day_of_month,
                topic=_extract_topic(text) or text[:150],
            )

        if any(
            kw in lower
            for kw in (
                "call ", "dial ", "schedule ", "make a call", "place a call", "ring ",
                "कॉल करें", "कॉल कर", "कॉल ", "फोन कर",
                "ಕರೆ ಮಾಡಿ", "ಕರೆ ", "ಫೋನ್ ಮಾಡ",
                "கால்", "அழை", "போன்",
                "కాల్", "ఫోన్ చేయ",
                "വിളിക്ക", "കോൾ",
                "कॉल कर", "फोन कर",
            )
        ) or lower.startswith("call"):
            is_immediate = not _has_future_schedule_hint(text)
            if is_immediate:
                scheduled_utc = datetime.now(timezone.utc)
                local_dt = scheduled_utc.astimezone(get_tzinfo(timezone_name or "Asia/Kolkata"))
                hour, minute = local_dt.hour, local_dt.minute
            else:
                scheduled_utc, hour, minute = _resolve_scheduled_datetime(text, timezone_name)
            contact_q = _extract_contact_query(text)
            generic_call = _is_generic_contact_call(text) and not contact_q
            return ParsedIntent(
                intent="SCHEDULE_CALL",
                language=detected_lang,
                target_language=target_lang,
                contact_query=contact_q,
                scheduled_time_utc=scheduled_utc,
                run_time_hour=hour,
                run_time_minute=minute,
                frequency="ONCE",
                topic=_extract_topic(text),
                extra={
                    "immediate": is_immediate,
                    "generic_contact_call": generic_call,
                },
            )

        if any(kw in lower for kw in ("find ", "search contact", "lookup ", "खोजें", "ಹುಡುಕಿ")):
            return ParsedIntent(
                intent="FIND_CONTACT",
                language=detected_lang,
                target_language=target_lang,
                contact_query=_extract_contact_query(text),
            )

        # Skip redundant LLM intent classification on conversational/help turns so replies stay fast (single LLM call).
        has_action_hint = any(
            kw in lower
            for kw in (
                "call", "dial", "ring", "phone", "schedule", "remind", "email", "mail",
                "sms", "text", "message", "contact", "automation", "history", "plan",
                "usage", "failed", "draft", "write", "compose", "add ", "save ",
            )
        )
        if is_conversational_inquiry or not has_action_hint:
            return ParsedIntent(intent="GENERAL_HELP", language=detected_lang, target_language=target_lang)

        # Optional Gemini / OpenAI fallback classification outside test mode for ambiguous task commands
        prompt = (
            "Classify this CallMate AI command into JSON with keys: "
            "intent (one of SCHEDULE_CALL, CREATE_AUTOMATION, SEND_EMAIL, SEND_SMS, "
            "LIST_UPCOMING_CALLS, EXPLAIN_FAILED_CALL, FIND_CONTACT, LIST_CONTACTS, "
            "CALL_HISTORY, GET_USAGE_AND_PLAN, DRAFT_MESSAGE, LIST_AUTOMATIONS, GENERAL_HELP), "
            "contact_query (string or null), target_language ('en'|'hi'|'kn'|'ta'|'te'|'ml'|'mr'), "
            "frequency ('ONCE'|'DAILY'|'WEEKLY'|'MONTHLY'|null), topic (string or null). "
            f"Command: {text}"
        )
        raw_json, _, _ = await AIService.complete_chat(
            [{"role": "user", "content": prompt}],
            temperature=0.1,
            max_tokens=160,
            json_mode=True,
            timeout=4.0,
        )
        if raw_json:
            raw = json.loads(raw_json)
            ai_intent = str(raw.get("intent") or "GENERAL_HELP").upper()
            scheduled_utc, hour, minute = _resolve_scheduled_datetime(text, timezone_name)
            return ParsedIntent(
                intent=ai_intent,
                language=detected_lang,
                target_language=(raw.get("target_language") or target_lang),
                contact_query=raw.get("contact_query") or _extract_contact_query(text),
                scheduled_time_utc=scheduled_utc,
                run_time_hour=hour,
                run_time_minute=minute,
                frequency=raw.get("frequency"),
                topic=raw.get("topic"),
            )

        return ParsedIntent(intent="GENERAL_HELP", language=detected_lang, target_language=target_lang)
