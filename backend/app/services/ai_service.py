import re
import json
import httpx
from typing import Dict, Any, List
from backend.app.core.config import settings

class AIService:
    @staticmethod
    async def generate_message_suggestion(
        intent: str,
        language: str = "en",
        tone: str = "polite",
        recipient_name: str = ""
    ) -> Dict[str, Any]:
        """
        Generates or refines an audio call message in English, Hindi, or Kannada.
        Uses OpenAI if configured, or the built-in deterministic localization engine.
        """
        if settings.OPENAI_API_KEY:
            try:
                async with httpx.AsyncClient(timeout=15.0) as client:
                    prompt = (
                        f"Act as CallMate AI, a personal call assistant in India. "
                        f"Write a spoken phone message for recipient '{recipient_name or 'there'}' "
                        f"with intent: '{intent}'. Tone: {tone}. Language: {language} (use English, Hindi, or Kannada script). "
                        f"Provide a brief title and the exact spoken message. Return JSON with 'title' and 'content'."
                    )
                    response = await client.post(
                        "https://api.openai.com/v1/chat/completions",
                        headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}"},
                        json={
                            "model": settings.OPENAI_MODEL,
                            "messages": [{"role": "user", "content": prompt}],
                            "temperature": 0.7,
                            "response_format": {"type": "json_object"}
                        }
                    )
                    if response.status_code == 200:
                        data = response.json()
                        result = json.loads(data["choices"][0]["message"]["content"])
                        content = result.get("content", intent)
                        title = result.get("title", f"Call regarding {intent[:30]}")
                        return {
                            "suggested_title": title,
                            "suggested_content": content,
                            "language": language,
                            "tone": tone,
                            "character_count": len(content),
                            "estimated_audio_duration_seconds": round(len(content) / 14.0, 1)
                        }
            except Exception:
                # Fall back gracefully to built-in linguistic generator
                pass

        # Built-in multilingual linguistic generation
        name_part = f" {recipient_name}" if recipient_name else ""
        if language == "kn": # Kannada
            if tone == "urgent":
                content = f"ನಮಸ್ಕಾರ{name_part}, ಇದು ತುರ್ತು ಸಂದೇಶ: {intent}. ದಯವಿಟ್ಟು ಆದಷ್ಟು ಬೇಗ ಸಂಪರ್ಕಿಸಿ."
            elif tone == "formal":
                content = f"ನಮಸ್ಕಾರ{name_part}. ನಾನು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಮೂಲಕ ಕರೆ ಮಾಡುತ್ತಿದ್ದೇನೆ. ವಿಷಯ: {intent}. ನಿಮ್ಮ ಅನುಕೂಲಕ್ಕೆ ತಕ್ಕಂತೆ ತಿಳಿಸಿ."
            else:
                content = f"ಹಲೋ{name_part}, ನಮಸ್ಕಾರ! ಇದು ಕಾಲ್‌ಮೇಟ್ ಎಐ ಸಂದೇಶ: {intent}. ಸಮಯ ಸಿಕ್ಕಾಗ ತಿಳಿಸಿ."
            title = f"ಕರೆ ಸಂದೇಶ: {intent[:25]}..."
        elif language == "hi": # Hindi
            if tone == "urgent":
                content = f"नमस्ते{name_part}, यह एक महत्वपूर्ण कॉल है: {intent}। कृपया जल्द से जल्द संपर्क करें।"
            elif tone == "formal":
                content = f"सादर प्रणाम{name_part}। यह कॉल कॉलमेट एआई के माध्यम से है। विषय: {intent}। कृपया अपनी सुविधानुसार सूचित करें।"
            else:
                content = f"नमस्ते{name_part}! यह कॉलमेट एआई का संदेश है: {intent}। समय मिलने पर जवाब दीजिएगा।"
            title = f"कॉल संदेश: {intent[:25]}..."
        else: # English default
            if tone == "urgent":
                content = f"Hello{name_part}, this is an urgent notification regarding: {intent}. Please get back at your earliest convenience."
            elif tone == "formal":
                content = f"Good day{name_part}. This message is conveyed via CallMate AI regarding: {intent}. Kindly respond at your earliest convenience."
            elif tone == "friendly":
                content = f"Hi{name_part}! Just reaching out via CallMate AI regarding: {intent}. Looking forward to catching up soon."
            else:
                content = f"Hello{name_part}. This is a reminder from CallMate AI regarding: {intent}."
            title = f"Call regarding: {intent[:30]}"

        return {
            "suggested_title": title,
            "suggested_content": content,
            "language": language,
            "tone": tone,
            "character_count": len(content),
            "estimated_audio_duration_seconds": round(len(content) / 14.0, 1)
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
