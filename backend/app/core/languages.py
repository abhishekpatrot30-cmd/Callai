from __future__ import annotations

import re
from typing import Dict, Optional, Tuple

SUPPORTED_LANGUAGE_CODES: Tuple[str, ...] = ("en", "hi", "kn", "ta", "te", "ml", "mr", "bn")
SUPPORTED_LANGUAGES_SET = set(SUPPORTED_LANGUAGE_CODES)

LANGUAGE_PATTERN = "^(en|hi|kn|ta|te|ml|mr|bn)$"
LANGUAGE_WITH_AUTO_PATTERN = "^(auto|en|hi|kn|ta|te|ml|mr|bn)$"

LANGUAGE_METADATA: Dict[str, Dict[str, str]] = {
    "en": {
        "name": "English",
        "native_name": "English",
        "locale": "en-IN",
        "twilio_voice": "Polly.Aditi",
    },
    "hi": {
        "name": "Hindi",
        "native_name": "हिंदी",
        "locale": "hi-IN",
        "twilio_voice": "Polly.Aditi",
    },
    "kn": {
        "name": "Kannada",
        "native_name": "ಕನ್ನಡ",
        "locale": "kn-IN",
        "twilio_voice": "Google.kn-IN-Standard-A",
    },
    "ta": {
        "name": "Tamil",
        "native_name": "தமிழ்",
        "locale": "ta-IN",
        "twilio_voice": "Google.ta-IN-Standard-A",
    },
    "te": {
        "name": "Telugu",
        "native_name": "తెలుగు",
        "locale": "te-IN",
        "twilio_voice": "Google.te-IN-Standard-A",
    },
    "ml": {
        "name": "Malayalam",
        "native_name": "മലയാളം",
        "locale": "ml-IN",
        "twilio_voice": "Google.ml-IN-Standard-A",
    },
    "mr": {
        "name": "Marathi",
        "native_name": "मराठी",
        "locale": "mr-IN",
        "twilio_voice": "Google.mr-IN-Standard-A",
    },
    "bn": {
        "name": "Bengali",
        "native_name": "বাংলা",
        "locale": "bn-IN",
        "twilio_voice": "Google.bn-IN-Standard-A",
    },
}

TWILIO_LANG_VOICE_MAP: Dict[str, Tuple[str, str]] = {
    code: (meta["locale"], meta["twilio_voice"])
    for code, meta in LANGUAGE_METADATA.items()
}

KANNADA_RE = re.compile(r"[\u0C80-\u0CFF]")
TAMIL_RE = re.compile(r"[\u0B80-\u0BFF]")
TELUGU_RE = re.compile(r"[\u0C00-\u0C7F]")
MALAYALAM_RE = re.compile(r"[\u0D00-\u0D7F]")
BENGALI_RE = re.compile(r"[\u0980-\u09FF]")
DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")

# Strong Marathi indicators inside Devanagari text
_MARATHI_DEVANAGARI_WORDS = (
    "मराठी",
    "तुम्ही",
    "तुमचे",
    "तुमचा",
    "तुझं",
    "कसे",
    "कसा",
    "कशी",
    "आहे",
    "आहेत",
    "नाही",
    "मला",
    "माझे",
    "माझा",
    "काय",
    "सांगा",
    "उद्या",
    "करा",
    "कृपया",
    "नमस्कार",
    "ळ",
    "ऱ",
)

# Romanized conversational markers so AI adapts even if user types in Latin script
_ROMANIZED_LANG_HINTS: Dict[str, Tuple[str, ...]] = {
    "kn": ("namaskara", "hegiddira", "hegiddiya", "kannada", "dhanyavadagalu", "matte", "maadi", "beku"),
    "hi": ("namaste", "kaise ho", "kya haal", "hindi", "shukriya", "dhanyavaad", "batao", "kal call"),
    "ta": ("vanakkam", "eppadi", "irukkinga", "nandri", "nanri", "tamil", "pesunga", "sollunga"),
    "te": ("namaskaram", "ela unnaru", "baagunnara", "telugu", "dhanyavaadalu", "cheppandi", "cheyyandi"),
    "ml": ("namaskaram", "sukhamano", "malayalam", "nanni", "parayoo", "cheyyamo", "kollam"),
    "mr": ("marathi", "kasa ahes", "kashi ahes", "tumhi kase", "kase ahat", "mahiti", "udya", "dhanyawad"),
    "bn": ("bengali", "bangla", "nomoshkar", "kemon acho", "kemon achen", "dhonnobad"),
}

_EXPLICIT_SWITCH_PHRASES: Dict[str, Tuple[str, ...]] = {
    "kn": ("in kannada", "speak kannada", "talk in kannada", "kannada", "ಕನ್ನಡ"),
    "hi": ("in hindi", "speak hindi", "talk in hindi", "hindi", "हिंदी", "हिन्दी"),
    "ta": ("in tamil", "speak tamil", "talk in tamil", "tamil", "தமிழ்"),
    "te": ("in telugu", "speak telugu", "talk in telugu", "telugu", "తెలుగు"),
    "ml": ("in malayalam", "speak malayalam", "talk in malayalam", "malayalam", "മലയാളം"),
    "mr": ("in marathi", "speak marathi", "talk in marathi", "marathi", "मराठी"),
    "bn": ("in bengali", "speak bengali", "talk in bengali", "bengali", "bangla", "বাংলা"),
    "en": ("in english", "speak english", "talk in english", "english", "अंग्रेजी", "ಇಂಗ್ಲಿಷ್"),
}


def normalize_language_code(lang: Optional[str], default: str = "en") -> str:
    clean = (lang or "").strip().lower()
    if clean in SUPPORTED_LANGUAGES_SET:
        return clean
    if "-" in clean:
        base = clean.split("-", 1)[0]
        if base in SUPPORTED_LANGUAGES_SET:
            return base
    return default if default in SUPPORTED_LANGUAGES_SET else "en"


def get_language_label(lang: str) -> str:
    code = normalize_language_code(lang)
    meta = LANGUAGE_METADATA.get(code, LANGUAGE_METADATA["en"])
    return f"{meta['name']} ({meta['native_name']})" if meta["name"] != meta["native_name"] else meta["name"]


def detect_language_from_text(text: str, fallback: str = "en") -> str:
    """
    Detects which of the 7 supported languages the user wrote or spoke in:
    1. Distinct Unicode Indic scripts (Kannada, Tamil, Telugu, Malayalam, Devanagari -> Marathi vs Hindi)
    2. Explicit language switch phrases ('speak in tamil', 'in telugu', etc.)
    3. Common Romanized conversational markers
    4. Fallback language (never 'auto')
    """
    raw = (text or "").strip()
    safe_fallback = normalize_language_code(fallback, default="en")
    if not raw:
        return safe_fallback

    # 1. Native Unicode Scripts (highest confidence)
    if KANNADA_RE.search(raw):
        return "kn"
    if TAMIL_RE.search(raw):
        return "ta"
    if TELUGU_RE.search(raw):
        return "te"
    if MALAYALAM_RE.search(raw):
        return "ml"
    if DEVANAGARI_RE.search(raw):
        if any(marker in raw for marker in _MARATHI_DEVANAGARI_WORDS):
            return "mr"
        return "hi"

    lower = raw.lower()

    # 2. Explicit language switch commands ("talk to me in Tamil", "reply in Telugu")
    for code, phrases in _EXPLICIT_SWITCH_PHRASES.items():
        if any(phrase in lower for phrase in phrases):
            return code

    # 3. Romanized natural phrases (only matched on word boundaries / clear tokens)
    for code, hints in _ROMANIZED_LANG_HINTS.items():
        if any(re.search(rf"\b{re.escape(h)}\b", lower) for h in hints):
            return code

    return safe_fallback


def extract_requested_target_language(text: str, fallback: str = "en") -> str:
    raw = (text or "").strip()
    lower = raw.lower()
    for code, phrases in _EXPLICIT_SWITCH_PHRASES.items():
        if any(phrase in lower for phrase in phrases):
            return code
    return detect_language_from_text(raw, fallback=fallback)


def get_explicit_language_override(text: str) -> str:
    """Returns a language code only when explicitly requested in the prompt text, else empty string."""
    raw = (text or "").strip()
    if not raw:
        return ""
    lower = raw.lower()
    for code, phrases in _EXPLICIT_SWITCH_PHRASES.items():
        if any(phrase in lower for phrase in phrases):
            return code
    return ""
