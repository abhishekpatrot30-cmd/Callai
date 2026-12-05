import json
import os
import re
from typing import Any, Dict, List, Optional
import httpx
from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.core.config import settings
from backend.app.models.call import CallLog, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.intelligence import CallSummary
from backend.app.schemas.intelligence import CallSummaryResponse


def _derive_deterministic_summary(call_log: CallLog) -> Dict[str, Any]:
    transcript = (call_log.transcript or "").strip()
    contact_name = call_log.contact.name if call_log.contact else call_log.recipient_phone

    if call_log.status == CallStatus.FAILED:
        reason = call_log.failure_reason or "Carrier or network failure"
        return {
            "outcome": "FAILED",
            "sentiment": "negative",
            "summary_text": f"Call to {contact_name} failed ({reason}).",
            "action_items": [
                f"Verify phone number {call_log.recipient_phone}",
                "Schedule a manual retry if consent remains granted",
            ],
            "follow_up_suggested": True,
            "follow_up_prompt": f"Retry calling {contact_name} or send a follow-up message",
        }

    if not transcript:
        return {
            "outcome": "ANSWERED" if call_log.status == CallStatus.COMPLETED else call_log.status.value,
            "sentiment": "neutral",
            "summary_text": (
                f"Call to {contact_name} recorded as {call_log.status.value} "
                f"({call_log.duration_seconds:.1f}s); no spoken transcript captured."
            ),
            "action_items": [],
            "follow_up_suggested": call_log.status != CallStatus.COMPLETED,
            "follow_up_prompt": None,
        }

    lower = transcript.lower()
    action_items: List[str] = []
    if any(k in lower for k in ("confirm", "appointment", "meeting", "tomorrow", "calendar")):
        action_items.append(f"Track appointment/confirmation discussed with {contact_name}")
    if any(k in lower for k in ("call back", "callback", "follow up", "reschedule", "later", "busy")):
        action_items.append(f"Schedule a follow-up call with {contact_name}")
    if any(k in lower for k in ("payment", "invoice", "billing", "fee")):
        action_items.append(f"Follow up on billing/payment item for {contact_name}")
    if not action_items:
        sentences = [s.strip() for s in re.split(r"[.!?।\n]+", transcript) if s.strip()]
        action_items.append(
            f"Note key message delivered to {contact_name}: {sentences[0][:100]}" if sentences else f"Log outcome with {contact_name}"
        )

    sentiment = "positive" if any(k in lower for k in ("thank", "confirmed", "great", "yes", "धन्यवाद", "ಧನ್ಯವಾದ")) else "neutral"
    follow_up = any(k in lower for k in ("call back", "follow up", "reschedule", "later", "tomorrow"))
    summary_text = f"Call with {contact_name} ({call_log.duration_seconds:.1f}s): {transcript[:280]}"

    return {
        "outcome": "ANSWERED" if call_log.status == CallStatus.COMPLETED else call_log.status.value,
        "sentiment": sentiment,
        "summary_text": summary_text,
        "action_items": action_items,
        "follow_up_suggested": follow_up,
        "follow_up_prompt": f"Create a follow-up reminder for {contact_name}" if follow_up else None,
    }


async def generate_and_save_call_summary(
    db: AsyncSession,
    *,
    user_id: int,
    call_log_id: int,
) -> CallSummaryResponse:
    res = await db.execute(
        select(CallLog)
        .options(selectinload(CallLog.contact), selectinload(CallLog.ai_summary))
        .where(CallLog.id == call_log_id, CallLog.user_id == user_id)
    )
    call_log = res.scalars().first()
    if not call_log:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Call log not found")

    # Respect recording/analysis consent if revoked
    consent_q = select(ConsentRecord).where(
        ConsentRecord.user_id == user_id,
        ConsentRecord.consent_type.in_(["OUTBOUND_AI_CALL", "CALL_RECORDING"]),
    )
    if call_log.contact_id:
        consent_q = consent_q.where(
            or_(ConsentRecord.contact_id == call_log.contact_id, ConsentRecord.phone_number == call_log.recipient_phone)
        )
    else:
        consent_q = consent_q.where(ConsentRecord.phone_number == call_log.recipient_phone)

    latest_consent = (await db.execute(consent_q.order_by(ConsentRecord.id.desc()).limit(1))).scalars().first()
    if latest_consent and (latest_consent.status or "").upper() == "REVOKED":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Consent has been revoked for this contact; AI transcript analysis is blocked.",
        )

    analysis = _derive_deterministic_summary(call_log)
    is_test_mode = settings.APP_ENV.lower() in ("test", "testing") or bool(os.environ.get("PYTEST_CURRENT_TEST"))
    if settings.OPENAI_API_KEY and call_log.transcript and not is_test_mode:
        try:
            async with httpx.AsyncClient(timeout=12.0) as client:
                prompt = (
                    "Analyze this real phone call transcript accurately without inventing facts. "
                    "Return JSON with keys: outcome ('ANSWERED'|'VOICEMAIL'|'FAILED'), sentiment ('positive'|'neutral'|'negative'), "
                    "summary_text, action_items (array of strings), follow_up_suggested (boolean), follow_up_prompt (string or null).\n"
                    f"Call Status: {call_log.status.value}\nTranscript: {call_log.transcript[:3000]}"
                )
                resp = await client.post(
                    "https://api.openai.com/v1/chat/completions",
                    headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}"},
                    json={
                        "model": settings.OPENAI_MODEL,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.2,
                        "response_format": {"type": "json_object"},
                    },
                )
                if resp.status_code == 200:
                    parsed = json.loads(resp.json()["choices"][0]["message"]["content"])
                    analysis = {
                        "outcome": parsed.get("outcome") or analysis["outcome"],
                        "sentiment": parsed.get("sentiment") or analysis["sentiment"],
                        "summary_text": parsed.get("summary_text") or analysis["summary_text"],
                        "action_items": parsed.get("action_items") if isinstance(parsed.get("action_items"), list) else analysis["action_items"],
                        "follow_up_suggested": bool(parsed.get("follow_up_suggested", analysis["follow_up_suggested"])),
                        "follow_up_prompt": parsed.get("follow_up_prompt"),
                    }
        except Exception:
            pass

    existing = call_log.ai_summary
    if existing:
        existing.outcome = analysis["outcome"]
        existing.sentiment = analysis["sentiment"]
        existing.summary_text = analysis["summary_text"]
        existing.action_items_json = json.dumps(analysis["action_items"])
        existing.follow_up_suggested = bool(analysis["follow_up_suggested"])
        existing.follow_up_prompt = analysis.get("follow_up_prompt")
        existing.consent_verified = True
        summary_row = existing
    else:
        summary_row = CallSummary(
            call_log_id=call_log.id,
            user_id=user_id,
            outcome=analysis["outcome"],
            sentiment=analysis["sentiment"],
            summary_text=analysis["summary_text"],
            action_items_json=json.dumps(analysis["action_items"]),
            follow_up_suggested=bool(analysis["follow_up_suggested"]),
            follow_up_prompt=analysis.get("follow_up_prompt"),
            consent_verified=True,
        )
        db.add(summary_row)

    # Sync non-destructive summary fields onto CallLog
    call_log.summary = analysis["summary_text"]
    call_log.action_items = json.dumps(analysis["action_items"])
    await db.commit()
    await db.refresh(summary_row)

    return CallSummaryResponse(
        id=summary_row.id,
        call_log_id=summary_row.call_log_id,
        user_id=summary_row.user_id,
        outcome=summary_row.outcome,
        sentiment=summary_row.sentiment,
        summary_text=summary_row.summary_text,
        action_items=json.loads(summary_row.action_items_json or "[]"),
        follow_up_suggested=summary_row.follow_up_suggested,
        follow_up_prompt=summary_row.follow_up_prompt,
        consent_verified=summary_row.consent_verified,
        created_at=summary_row.created_at,
    )
