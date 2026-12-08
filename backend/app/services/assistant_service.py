import json
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, Request, status
from backend.app.core.config import settings
from backend.app.core.languages import detect_language_from_text, normalize_language_code
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.models.assistant import Conversation, ConversationMessage, UserPreference
from backend.app.models.automation import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationStatus,
)
from backend.app.models.call import CallLog, CallSchedule, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.contact import Contact
from backend.app.models.message import Message
from backend.app.models.telephony import CallAttempt
from backend.app.models.user import User
from backend.app.schemas.assistant import (
    AssistantActionPreview,
    AssistantCommandRequest,
    AssistantCommandResponse,
    AssistantConfirmRequest,
    AssistantConfirmResponse,
    ConversationMessageResponse,
    UserPreferenceUpdate,
)
from backend.app.services.ai_service import AIService
from backend.app.services.audit_service import AuditService
from backend.app.services.automation_service import compute_next_run_utc, ensure_pending_job_for_automation, get_tzinfo
from backend.app.services.consent_service import build_explicit_consent_record, get_outbound_consent_status
from backend.app.services.memory_service import list_user_memories
from backend.app.worker.automation_worker import enqueue_automation_job


def _msg_to_response(msg: ConversationMessage) -> ConversationMessageResponse:
    preview_data = None
    if msg.structured_action_json:
        try:
            preview_data = json.loads(msg.structured_action_json)
        except Exception:
            preview_data = None
    return ConversationMessageResponse(
        id=msg.id,
        conversation_id=msg.conversation_id,
        role=msg.role,
        content=msg.content,
        language=msg.language,
        intent_name=msg.intent_name,
        action_status=msg.action_status,
        action_preview=preview_data,
        created_at=msg.created_at,
    )


async def get_or_create_user_preference(db: AsyncSession, user: User) -> UserPreference:
    res = await db.execute(select(UserPreference).where(UserPreference.user_id == user.id))
    pref = res.scalars().first()
    if pref:
        return pref

    pref = UserPreference(
        user_id=user.id,
        assistant_name="CallMate",
        preferred_language=user.preferred_language or "en",
        preferred_voice=user.preferred_voice or "alloy",
        communication_style="polite",
        timezone=user.timezone or "Asia/Kolkata",
    )
    db.add(pref)
    await db.commit()
    await db.refresh(pref)
    return pref


async def update_user_preference(
    db: AsyncSession,
    user: User,
    payload: UserPreferenceUpdate,
) -> UserPreference:
    pref = await get_or_create_user_preference(db, user)
    data = payload.model_dump(exclude_unset=True)
    for field, value in data.items():
        setattr(pref, field, value)

    # Keep flat columns on User synchronized so existing Call/Automation defaults stay aligned
    if "preferred_language" in data and data["preferred_language"]:
        user.preferred_language = data["preferred_language"]
    if "preferred_voice" in data and data["preferred_voice"]:
        user.preferred_voice = data["preferred_voice"]
    if "timezone" in data and data["timezone"]:
        user.timezone = data["timezone"]

    await db.commit()
    await db.refresh(pref)
    return pref


_QUERY_NOISE_WORDS = {
    "recipient", "from", "my", "in", "contact", "contacts", "detail", "details",
    "anyone", "someone", "somebody", "anybody", "any", "one", "now", "immediately",
    "please", "to", "for", "ai", "call", "dial", "the", "a", "an",
}


async def _find_user_contacts(db: AsyncSession, user_id: int, query: Optional[str]) -> List[Contact]:
    base_res = await db.execute(
        select(Contact).where(Contact.user_id == user_id).order_by(Contact.name.asc()).limit(250)
    )
    all_contacts = list(base_res.scalars().all())
    if not query or not all_contacts:
        return all_contacts[:15]

    raw_q = query.strip()
    tokens = [t for t in re.split(r"\s+", raw_q) if t and t.lower() not in _QUERY_NOISE_WORDS]
    clean_q = " ".join(tokens).strip()
    if not clean_q:
        return all_contacts[:15]

    lower_q = clean_q.lower()
    digits = re.sub(r"\D", "", clean_q)
    scored: List[tuple[int, Contact]] = []
    for c in all_contacts:
        score = 0
        c_name = (c.name or "").strip().lower()
        c_first = (c.first_name or "").strip().lower()
        c_last = (c.last_name or "").strip().lower()
        c_comp = (c.company or c.organization or "").strip().lower()
        c_email = (c.email or "").strip().lower()
        c_digits = re.sub(r"\D", "", c.phone or "")

        if digits and len(digits) >= 7 and c_digits.endswith(digits[-10:]):
            score += 100
        elif digits and len(digits) >= 4 and digits in c_digits:
            score += 45

        if c_name == lower_q:
            score += 90
        elif c_first == lower_q or c_last == lower_q:
            score += 75
        elif c_name.startswith(lower_q) or c_first.startswith(lower_q):
            score += 60
        elif lower_q in c_name or lower_q in c_comp or lower_q in c_email:
            score += 45
        else:
            token_hits = sum(
                1
                for tok in tokens
                if len(tok) >= 2 and (tok.lower() in c_name or tok.lower() in c_comp or tok.lower() in c_email)
            )
            if token_hits > 0:
                score += 20 * token_hits

        if score > 0:
            scored.append((score, c))

    scored.sort(key=lambda item: (-item[0], (item[1].name or "").lower()))
    return [item[1] for item in scored[:15]]


async def _execute_immediate_ai_call(
    db: AsyncSession,
    *,
    user: User,
    contact: Contact,
    pref: UserPreference,
    message_text: str,
    msg_title: str,
    lang: str,
    tz: str,
    call_purpose: Optional[str] = None,
    ip_address: Optional[str] = None,
) -> Dict[str, Any]:
    from backend.app.api.v1.automations import check_outbound_consent_not_revoked, validate_dialable_phone
    from backend.app.services.telephony_service import TelephonyService

    dialable_phone = validate_dialable_phone(contact.phone)
    latest_consent = await check_outbound_consent_not_revoked(
        db=db,
        user_id=user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
    )

    voice_id = pref.preferred_voice or "alloy"
    now = datetime.now(timezone.utc)
    configured_provider = (settings.TELEPHONY_PROVIDER or "mock").strip().lower()

    saved_msg = Message(
        user_id=user.id,
        title=(msg_title or f"Assistant Call for {contact.name}")[:255],
        content=message_text,
        language=lang,
        tone=pref.communication_style or "polite",
        is_ai_generated=True,
        is_approved_by_user=True,
    )
    db.add(saved_msg)
    await db.flush()

    schedule = CallSchedule(
        user_id=user.id,
        contact_id=contact.id,
        message_id=saved_msg.id,
        scheduled_time=now,
        timezone=tz,
        language=lang,
        voice_identifier=voice_id,
        call_purpose=(call_purpose or "").strip() or None,
        status=CallStatus.INITIATING,
        attempts_count=1,
    )
    db.add(schedule)
    if latest_consent is None:
        db.add(
            build_explicit_consent_record(
                user_id=user.id,
                contact_id=contact.id,
                phone_number=dialable_phone,
                consent_channel="ASSISTANT_AUTO_CALL",
                ip_address=ip_address,
                proof_notes=f"User instructed AI Assistant to call {contact.name}",
            )
        )
    await db.flush()

    attempt = CallAttempt(
        schedule_id=schedule.id,
        attempt_number=1,
        telephony_provider=configured_provider,
        status="INITIATING",
        attempted_at=now,
    )
    db.add(attempt)
    await db.flush()

    telephony_result = await TelephonyService.initiate_call(
        to_phone=dialable_phone,
        message_text=message_text,
        voice_id=voice_id,
        language=lang,
        schedule_id=schedule.id,
    )
    finished_at = datetime.now(timezone.utc)
    provider_used = telephony_result.get("provider", configured_provider)

    if telephony_result.get("success"):
        schedule.telephony_session_id = telephony_result.get("call_sid")
        attempt.telephony_provider = provider_used
        attempt.provider_call_sid = schedule.telephony_session_id
        if provider_used == "mock":
            schedule.status = CallStatus.COMPLETED
            attempt.status = "COMPLETED"
            attempt.ended_at = finished_at
            db.add(
                CallLog(
                    user_id=user.id,
                    schedule_id=schedule.id,
                    contact_id=contact.id,
                    message_id=saved_msg.id,
                    language=lang,
                    direction="OUTBOUND",
                    recipient_phone=dialable_phone,
                    telephony_provider="mock",
                    telephony_call_sid=schedule.telephony_session_id,
                    status=CallStatus.COMPLETED,
                    call_outcome="COMPLETED",
                    call_purpose=(call_purpose or "").strip() or None,
                    ai_provider_used="builtin",
                    duration_seconds=round(max(3.0, len(message_text) / 14.0), 1),
                    transcript=message_text,
                    summary=f"AI Assistant automatically called {contact.name} ({dialable_phone}) in {lang.upper()}.",
                    action_items=json.dumps([]),
                    started_at=now,
                    ended_at=finished_at,
                )
            )
        else:
            schedule.status = CallStatus.IN_PROGRESS
            attempt.status = "IN_PROGRESS"
    else:
        error_msg = telephony_result.get("error", "Carrier dispatch rejected")
        schedule.status = CallStatus.FAILED
        attempt.telephony_provider = provider_used
        attempt.status = "FAILED"
        attempt.error_message = error_msg
        attempt.ended_at = finished_at
        db.add(
            CallLog(
                user_id=user.id,
                schedule_id=schedule.id,
                contact_id=contact.id,
                message_id=saved_msg.id,
                language=lang,
                direction="OUTBOUND",
                recipient_phone=dialable_phone,
                telephony_provider=provider_used,
                telephony_call_sid=schedule.telephony_session_id or f"FAIL_{schedule.id}",
                status=CallStatus.FAILED,
                call_outcome="FAILED",
                call_purpose=(call_purpose or "").strip() or None,
                duration_seconds=0.0,
                failure_reason=error_msg,
                started_at=now,
                ended_at=finished_at,
            )
        )

    await db.flush()
    await AuditService.log_action(
        db=db,
        action="ASSISTANT_AUTO_CALL",
        actor_id=user.id,
        actor_email=user.email,
        target_type="CALL_SCHEDULE",
        target_id=str(schedule.id),
        details=f"AI Assistant auto-called {contact.name} ({dialable_phone}) via {provider_used}: {schedule.status.value}",
        ip_address=ip_address,
    )
    return {
        "schedule_id": schedule.id,
        "message_id": saved_msg.id,
        "status": schedule.status.value,
        "provider": provider_used,
        "call_sid": schedule.telephony_session_id,
        "error": telephony_result.get("error"),
    }


async def _get_latest_consent_status(
    db: AsyncSession,
    user_id: int,
    contact_id: int,
    phone_number: str,
) -> tuple[str, Optional[ConsentRecord]]:
    return await get_outbound_consent_status(
        db,
        user_id=user_id,
        contact_id=contact_id,
        phone_number=phone_number,
    )


async def handle_assistant_command(
    db: AsyncSession,
    user: User,
    req: AssistantCommandRequest,
    parsed_intent: Any,
) -> AssistantCommandResponse:
    pref = await get_or_create_user_preference(db, user)
    approved_memories = await list_user_memories(db, user.id, active_only=True)
    memory_keys = [m.memory_key for m in approved_memories[:5]]
    effective_tz = req.timezone or pref.timezone or user.timezone or "Asia/Kolkata"
    raw_req_lang = (req.language or "").strip().lower()
    if raw_req_lang == "auto":
        effective_lang = normalize_language_code(
            parsed_intent.target_language
            or parsed_intent.language
            or detect_language_from_text(req.message, fallback="en")
        )
    else:
        effective_lang = normalize_language_code(
            parsed_intent.target_language
            or raw_req_lang
            or parsed_intent.language
            or pref.preferred_language
            or "en"
        )

    # 1. Load or create user-owned Conversation
    if req.conversation_id is not None:
        c_res = await db.execute(
            select(Conversation).where(
                Conversation.id == req.conversation_id,
                Conversation.user_id == user.id,
            )
        )
        conv = c_res.scalars().first()
        if not conv:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    else:
        conv = Conversation(
            user_id=user.id,
            title=req.message.strip()[:80],
            language=effective_lang,
            channel="web",
        )
        db.add(conv)
        await db.flush()

    # 2. Save user message
    user_msg = ConversationMessage(
        conversation_id=conv.id,
        user_id=user.id,
        role="user",
        content=req.message.strip(),
        language=parsed_intent.language,
        intent_name=parsed_intent.intent,
        action_status="NONE",
    )
    db.add(user_msg)
    await db.flush()

    preview: Optional[AssistantActionPreview] = None
    reply_text = ""
    action_status = "NONE"

    # 3. Execute read tools or build confirmation-gated action draft
    if parsed_intent.intent == "LIST_UPCOMING_CALLS":
        now = datetime.now(timezone.utc)
        sched_res = await db.execute(
            select(CallSchedule)
            .options(selectinload(CallSchedule.contact))
            .where(
                CallSchedule.user_id == user.id,
                CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING]),
            )
            .order_by(CallSchedule.scheduled_time.asc())
            .limit(10)
        )
        schedules = sched_res.scalars().all()
        items = []
        tz_obj = get_tzinfo(effective_tz)
        for s in schedules:
            st = s.scheduled_time.replace(tzinfo=timezone.utc) if s.scheduled_time.tzinfo is None else s.scheduled_time
            if st < now - timedelta(minutes=5):
                continue
            local_str = st.astimezone(tz_obj).strftime("%d %b %Y, %I:%M %p %Z")
            items.append({
                "id": s.id,
                "contact_name": s.contact.name if s.contact else "Contact",
                "phone": s.contact.phone if s.contact else "",
                "language": s.language,
                "scheduled_local": local_str,
                "status": s.status.value,
            })

        if items:
            lines = [f"- {it['contact_name']} ({it['phone']}) at {it['scheduled_local']} [{it['language'].upper()}]" for it in items]
            reply_text = f"You have {len(items)} upcoming call(s):\n" + "\n".join(lines)
        else:
            reply_text = "You have no upcoming scheduled calls right now."

        preview = AssistantActionPreview(
            action_type="LIST_UPCOMING_CALLS",
            requires_confirmation=False,
            can_execute=False,
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"upcoming_calls": items},
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent == "EXPLAIN_FAILED_CALL":
        log_res = await db.execute(
            select(CallLog)
            .options(selectinload(CallLog.contact))
            .where(CallLog.user_id == user.id, CallLog.status == CallStatus.FAILED)
            .order_by(CallLog.created_at.desc())
            .limit(1)
        )
        failed_log = log_res.scalars().first()
        if not failed_log:
            reply_text = "Good news — there are no failed calls recorded in your account."
            preview = AssistantActionPreview(
                action_type="EXPLAIN_FAILED_CALL",
                status="COMPLETED",
                language=effective_lang,
                timezone=effective_tz,
                data={"found": False},
            )
        else:
            contact_label = failed_log.contact.name if failed_log.contact else failed_log.recipient_phone
            reason = failed_log.failure_reason or "No carrier failure detail was provided."
            attempt_detail = None
            if failed_log.schedule_id:
                att_res = await db.execute(
                    select(CallAttempt)
                    .where(CallAttempt.schedule_id == failed_log.schedule_id)
                    .order_by(CallAttempt.id.desc())
                    .limit(1)
                )
                att = att_res.scalars().first()
                if att and att.error_message:
                    attempt_detail = att.error_message
            reply_text = (
                f"Your last failed call to {contact_label} ({failed_log.recipient_phone}) failed because: "
                f"{attempt_detail or reason}."
            )
            preview = AssistantActionPreview(
                action_type="EXPLAIN_FAILED_CALL",
                status="COMPLETED",
                language=effective_lang,
                timezone=effective_tz,
                data={
                    "found": True,
                    "call_log_id": failed_log.id,
                    "contact_name": contact_label,
                    "recipient_phone": failed_log.recipient_phone,
                    "failure_reason": attempt_detail or reason,
                },
            )
        action_status = "COMPLETED"

    elif parsed_intent.intent == "LIST_AUTOMATIONS":
        auto_res = await db.execute(
            select(Automation)
            .options(selectinload(Automation.contact))
            .where(Automation.user_id == user.id)
            .order_by(Automation.created_at.desc())
            .limit(10)
        )
        autos = auto_res.scalars().all()
        items = [
            {
                "id": str(a.id),
                "name": a.name,
                "frequency": a.frequency.value,
                "status": a.status.value,
                "contact_name": a.contact.name if a.contact else "",
                "language": a.language,
            }
            for a in autos
        ]
        reply_text = (
            "Your automations:\n" + "\n".join(f"- {it['name']} ({it['frequency']}, {it['status']})" for it in items)
            if items
            else "You haven't configured any Smart Automations yet."
        )
        preview = AssistantActionPreview(
            action_type="LIST_AUTOMATIONS",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"automations": items},
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent in ("FIND_CONTACT", "LIST_CONTACTS"):
        query_term = None if parsed_intent.intent == "LIST_CONTACTS" else parsed_intent.contact_query
        matches = await _find_user_contacts(db, user.id, query_term)
        contact_items = [
            {"id": c.id, "name": c.name, "phone": c.phone, "email": c.email, "preferred_language": c.preferred_language}
            for c in matches
        ]
        reply_text = (
            f"Found {len(contact_items)} contact(s):\n"
            + "\n".join(f"- {c['name']} ({c['phone']}, {c['preferred_language'].upper()})" for c in contact_items)
            if contact_items
            else (
                "You do not have any saved contacts yet. Add one on the Contacts page first."
                if parsed_intent.intent == "LIST_CONTACTS"
                else f"No contacts found matching '{parsed_intent.contact_query or ''}'."
            )
        )
        preview = AssistantActionPreview(
            action_type=parsed_intent.intent,
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"contacts": contact_items},
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent == "CALL_HISTORY":
        hist_res = await db.execute(
            select(CallLog)
            .options(selectinload(CallLog.contact))
            .where(CallLog.user_id == user.id)
            .order_by(CallLog.created_at.desc())
            .limit(10)
        )
        logs = hist_res.scalars().all()
        items = [
            {
                "id": lg.id,
                "contact_name": lg.contact.name if lg.contact else lg.recipient_phone,
                "phone": lg.recipient_phone,
                "status": lg.status.value,
                "duration_seconds": lg.duration_seconds,
                "language": lg.language,
            }
            for lg in logs
        ]
        reply_text = (
            f"Your recent {len(items)} call(s):\n"
            + "\n".join(
                f"- {it['contact_name']} ({it['phone']}) — {it['status']} ({it['duration_seconds']:.0f}s)"
                for it in items
            )
            if items
            else "No past call logs are recorded in your account yet."
        )
        preview = AssistantActionPreview(
            action_type="CALL_HISTORY",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"calls": items},
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent == "GET_USAGE_AND_PLAN":
        from backend.app.services.billing_service import get_usage_summary
        usage = await get_usage_summary(db, user_id=user.id)
        reply_text = (
            f"Active plan: {usage.plan.name} ({usage.plan.code.upper()}).\n"
            f"- AI Tokens: {int(usage.ai_tokens_used)} / {usage.plan.monthly_ai_tokens_limit}\n"
            f"- Call Minutes: {round(usage.call_minutes_used, 1)} / {usage.plan.monthly_call_minutes_limit}\n"
            f"- STT Seconds: {round(usage.stt_seconds_used, 1)} / {usage.plan.monthly_stt_seconds_limit}\n"
            f"- TTS Chars: {int(usage.tts_chars_used)} / {usage.plan.monthly_tts_chars_limit}"
        )
        preview = AssistantActionPreview(
            action_type="GET_USAGE_AND_PLAN",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"plan": usage.plan.code, "plan_name": usage.plan.name},
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent == "SAVE_MEMORY":
        mem_key = parsed_intent.extra.get("memory_key") or "custom_note"
        mem_content = parsed_intent.extra.get("memory_content") or req.message.strip()
        mem_cat = parsed_intent.extra.get("category") or "instruction"
        reply_text = (
            f"Ready to save approved memory '{mem_key}': \"{mem_content}\". "
            "Please confirm below to persist it."
        )
        action_status = "PENDING_CONFIRMATION"
        preview = AssistantActionPreview(
            action_type="SAVE_MEMORY",
            requires_confirmation=True,
            can_execute=True,
            status=action_status,
            language=effective_lang,
            timezone=effective_tz,
            suggested_message_title=mem_key,
            suggested_message_content=mem_content,
            data={"category": mem_cat, "memory_key": mem_key, "memory_content": mem_content},
        )

    elif parsed_intent.intent == "UPDATE_PREFERENCE":
        updates = dict(parsed_intent.extra or {})
        changes_desc = ", ".join(f"{k}={v}" for k, v in updates.items())
        reply_text = (
            f"Ready to update your assistant preferences ({changes_desc}). "
            "Please confirm below to apply."
        )
        action_status = "PENDING_CONFIRMATION"
        preview = AssistantActionPreview(
            action_type="UPDATE_PREFERENCE",
            requires_confirmation=True,
            can_execute=True,
            status=action_status,
            language=updates.get("preferred_language", effective_lang),
            timezone=effective_tz,
            suggested_message_title="Update AI Preferences",
            suggested_message_content=changes_desc,
            data={"updates": updates},
        )

    elif parsed_intent.intent == "ADD_CONTACT":
        c_name = (parsed_intent.extra.get("name") or "").strip()
        c_phone = (parsed_intent.extra.get("phone") or "").strip()
        c_email = parsed_intent.extra.get("email")
        blocking_reason: Optional[str] = None
        can_execute = False
        if not c_name or not c_phone:
            blocking_reason = "Please provide both a contact name and phone number (e.g., 'Add contact Rahul +919876543210')."
            reply_text = blocking_reason
            action_status = "BLOCKED"
        else:
            try:
                from backend.app.schemas.contact import normalize_phone_number
                c_phone = normalize_phone_number(c_phone)
                can_execute = True
                action_status = "PENDING_CONFIRMATION"
                reply_text = f"Ready to add contact {c_name} ({c_phone}). Please confirm below to save."
            except ValueError as exc:
                blocking_reason = str(exc)
                reply_text = blocking_reason
                action_status = "BLOCKED"
        preview = AssistantActionPreview(
            action_type="ADD_CONTACT",
            requires_confirmation=can_execute,
            can_execute=can_execute,
            status=action_status,
            contact_name=c_name or None,
            contact_phone=c_phone or None,
            language=effective_lang,
            timezone=effective_tz,
            blocking_reason=blocking_reason,
            data={"name": c_name, "phone": c_phone, "email": c_email},
        )

    elif parsed_intent.intent == "DRAFT_MESSAGE":
        suggestion = await AIService.generate_message_suggestion(
            intent=parsed_intent.topic or req.message,
            language=effective_lang,
            tone=pref.communication_style or "polite",
            recipient_name=parsed_intent.contact_query or "",
        )
        reply_text = (
            f"Here is your {effective_lang.upper()} message draft:\n"
            f"**{suggestion['suggested_title']}**\n"
            f"{suggestion['suggested_content']}"
        )
        preview_data: Dict[str, Any] = {}
        if memory_keys:
            preview_data["approved_memories_applied"] = memory_keys
        preview = AssistantActionPreview(
            action_type="DRAFT_MESSAGE",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            suggested_message_title=suggestion["suggested_title"],
            suggested_message_content=suggestion["suggested_content"],
            data=preview_data or None,
        )
        action_status = "COMPLETED"

    elif parsed_intent.intent in ("SEND_EMAIL", "SEND_SMS"):
        matches = await _find_user_contacts(db, user.id, parsed_intent.contact_query)
        selected_contact = matches[0] if matches else None
        blocking_reason: Optional[str] = None
        consent_status: Optional[str] = None
        can_execute = False

        if not selected_contact:
            blocking_reason = (
                f"No contact matching '{parsed_intent.contact_query or 'recipient'}' was found in your Contacts."
            )
            reply_text = blocking_reason
        elif parsed_intent.intent == "SEND_EMAIL":
            if not selected_contact.email or not selected_contact.email.strip():
                blocking_reason = f"{selected_contact.name} does not have a saved email address."
                reply_text = blocking_reason
            else:
                can_execute = True
        else:
            consent_status, _ = await _get_latest_consent_status(
                db, user.id, selected_contact.id, selected_contact.phone
            )
            if consent_status == "REVOKED":
                blocking_reason = f"Consent is REVOKED for {selected_contact.name} ({selected_contact.phone})."
                reply_text = blocking_reason
            else:
                can_execute = True

        suggestion = await AIService.generate_message_suggestion(
            intent=parsed_intent.topic or req.message,
            language=effective_lang,
            tone=pref.communication_style or "polite",
            recipient_name=selected_contact.name if selected_contact else (parsed_intent.contact_query or ""),
        )
        action_status = "PENDING_CONFIRMATION" if can_execute else "BLOCKED"
        if can_execute and selected_contact:
            channel_label = "email" if parsed_intent.intent == "SEND_EMAIL" else "SMS"
            target_addr = selected_contact.email if parsed_intent.intent == "SEND_EMAIL" else selected_contact.phone
            reply_text = (
                f"Ready to send an {channel_label} to {selected_contact.name} ({target_addr}) "
                f"in {effective_lang.upper()}. Please confirm before sending."
            )

        candidate_list = matches if matches else await _find_user_contacts(db, user.id, None)
        preview = AssistantActionPreview(
            action_type=parsed_intent.intent,
            requires_confirmation=can_execute,
            can_execute=can_execute,
            status=action_status,
            contact_id=selected_contact.id if selected_contact else None,
            contact_name=selected_contact.name if selected_contact else None,
            contact_phone=selected_contact.phone if selected_contact else None,
            language=effective_lang,
            timezone=effective_tz,
            suggested_message_title=suggestion["suggested_title"],
            suggested_message_content=suggestion["suggested_content"],
            consent_status=consent_status,
            blocking_reason=blocking_reason,
            data={
                "recipient_email": selected_contact.email if selected_contact else None,
                "candidate_contacts": [
                    {"id": m.id, "name": m.name, "phone": m.phone}
                    for m in candidate_list
                ],
            },
        )
    elif parsed_intent.intent in ("SCHEDULE_CALL", "CREATE_AUTOMATION"):
        is_generic_call = bool((parsed_intent.extra or {}).get("generic_contact_call"))
        is_immediate_call = bool((parsed_intent.extra or {}).get("immediate")) and parsed_intent.intent == "SCHEDULE_CALL"
        all_user_contacts = await _find_user_contacts(db, user.id, None)
        matches = (
            all_user_contacts
            if is_generic_call or not parsed_intent.contact_query
            else await _find_user_contacts(db, user.id, parsed_intent.contact_query)
        )
        selected_contact = matches[0] if matches else None
        scheduled_utc = parsed_intent.scheduled_time_utc or (
            datetime.now(timezone.utc) if is_immediate_call else (datetime.now(timezone.utc) + timedelta(hours=1))
        )
        tz_obj = get_tzinfo(effective_tz)
        local_label = scheduled_utc.astimezone(tz_obj).strftime("%d %b %Y, %I:%M %p %Z")

        blocking_reason: Optional[str] = None
        consent_status: Optional[str] = None
        can_execute = False

        if not selected_contact:
            if not all_user_contacts:
                blocking_reason = (
                    "Your Contacts list is currently empty. Add at least one contact on the Contacts page and I can call them right away."
                )
            elif parsed_intent.contact_query:
                blocking_reason = (
                    f"No saved contact matched '{parsed_intent.contact_query}'. "
                    "Select one of your saved contacts below or add a new contact first."
                )
            else:
                blocking_reason = "Please choose which saved contact you would like me to call."
            reply_text = blocking_reason
        elif len(matches) > 1 and parsed_intent.contact_query:
            exact = [
                m
                for m in matches
                if m.name.lower() == parsed_intent.contact_query.lower()
                or (m.first_name or "").lower() == parsed_intent.contact_query.lower()
            ]
            selected_contact = exact[0] if len(exact) == 1 else matches[0]

        if selected_contact:
            own_digits = re.sub(r"\D", "", user.phone or "")[-10:]
            target_digits = re.sub(r"\D", "", selected_contact.phone or "")[-10:]
            if own_digits and target_digits and own_digits == target_digits:
                blocking_reason = (
                    f"{selected_contact.name} ({selected_contact.phone}) is your own linked phone number. "
                    "Please choose another contact to place an outbound call."
                )
                reply_text = blocking_reason
            else:
                consent_status, _ = await _get_latest_consent_status(
                    db, user.id, selected_contact.id, selected_contact.phone
                )
                if consent_status == "REVOKED":
                    blocking_reason = (
                        f"Outbound AI call consent is REVOKED for {selected_contact.name} ({selected_contact.phone}). "
                        "Please re-grant consent before calling or scheduling."
                    )
                    reply_text = blocking_reason
                else:
                    can_execute = True

        from backend.app.core.languages import get_explicit_language_override

        explicit_req_lang = get_explicit_language_override(req.message)
        call_lang = (
            explicit_req_lang
            if explicit_req_lang
            else (
                normalize_language_code(selected_contact.preferred_language, effective_lang)
                if selected_contact and selected_contact.preferred_language
                else effective_lang
            )
        )
        suggestion = await AIService.generate_message_suggestion(
            intent=parsed_intent.topic or ("Scheduled reminder call" if parsed_intent.intent == "CREATE_AUTOMATION" else "Personal reminder call"),
            language=call_lang,
            tone=pref.communication_style or "polite",
            recipient_name=selected_contact.name if selected_contact else (parsed_intent.contact_query or ""),
        )

        action_type = (
            "CREATE_AUTOMATION"
            if parsed_intent.intent == "CREATE_AUTOMATION"
            else ("DIAL_NOW" if is_immediate_call else "SCHEDULE_CALL")
        )
        freq = parsed_intent.frequency or "ONCE"
        requires_confirm = can_execute
        extra_preview_data: Dict[str, Any] = {}

        if is_immediate_call and can_execute and selected_contact:
            call_res = await _execute_immediate_ai_call(
                db,
                user=user,
                contact=selected_contact,
                pref=pref,
                message_text=suggestion["suggested_content"],
                msg_title=suggestion["suggested_title"],
                lang=call_lang,
                tz=effective_tz,
                call_purpose=parsed_intent.topic,
            )
            requires_confirm = False
            can_execute = False
            action_status = "EXECUTED" if call_res["status"] != "FAILED" else "BLOCKED"
            extra_preview_data = {
                "schedule_id": call_res["schedule_id"],
                "call_status": call_res["status"],
                "telephony_provider": call_res["provider"],
                "call_sid": call_res["call_sid"],
            }
            if call_res["status"] == "FAILED":
                blocking_reason = call_res["error"] or "Call could not be dispatched."
                reply_text = f"Tried calling {selected_contact.name} ({selected_contact.phone}), but dispatch failed: {blocking_reason}"
            else:
                reply_text = (
                    f"Calling {selected_contact.name} ({selected_contact.phone}) now in {call_lang.upper()} "
                    f"via {call_res['provider'].upper()} (Status: {call_res['status']}, Schedule #{call_res['schedule_id']})."
                )
        elif can_execute and selected_contact:
            if action_type == "CREATE_AUTOMATION":
                reply_text = (
                    f"Ready to create a {freq} automation for {selected_contact.name} ({selected_contact.phone}) "
                    f"starting {local_label} in {call_lang.upper()}. Please confirm to activate."
                )
            else:
                reply_text = (
                    f"Ready to schedule a call to {selected_contact.name} ({selected_contact.phone}) "
                    f"for {local_label} in {call_lang.upper()}. Please confirm before I schedule it."
                )
            action_status = "PENDING_CONFIRMATION"
        else:
            action_status = "BLOCKED"

        candidate_list = matches if matches else all_user_contacts
        preview = AssistantActionPreview(
            action_type=action_type,
            requires_confirmation=requires_confirm,
            can_execute=can_execute,
            status=action_status,
            contact_id=selected_contact.id if selected_contact else None,
            contact_name=selected_contact.name if selected_contact else None,
            contact_phone=selected_contact.phone if selected_contact else None,
            language=call_lang,
            timezone=effective_tz,
            frequency=freq,
            scheduled_time=scheduled_utc,
            days_of_week=parsed_intent.days_of_week or None,
            day_of_month=parsed_intent.day_of_month,
            suggested_message_title=suggestion["suggested_title"],
            suggested_message_content=suggestion["suggested_content"],
            consent_status=consent_status,
            blocking_reason=blocking_reason,
            data={
                **extra_preview_data,
                "candidate_contacts": [
                    {"id": m.id, "name": m.name, "phone": m.phone}
                    for m in candidate_list
                ],
            },
        )
    else:
        from backend.app.services.billing_service import get_or_create_user_subscription

        contacts_cnt = int((await db.execute(select(func.count(Contact.id)).where(Contact.user_id == user.id))).scalar() or 0)
        contact_name_rows = (
            await db.execute(
                select(Contact.name).where(Contact.user_id == user.id).order_by(Contact.created_at.desc()).limit(8)
            )
        ).scalars().all()
        upcoming_cnt = int(
            (
                await db.execute(
                    select(func.count(CallSchedule.id)).where(
                        CallSchedule.user_id == user.id,
                        CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING]),
                    )
                )
            ).scalar()
            or 0
        )
        autos_cnt = int((await db.execute(select(func.count(Automation.id)).where(Automation.user_id == user.id))).scalar() or 0)
        hist_q = await db.execute(
            select(ConversationMessage)
            .where(
                ConversationMessage.conversation_id == conv.id,
                ConversationMessage.user_id == user.id,
                ConversationMessage.id != user_msg.id,
            )
            .order_by(ConversationMessage.created_at.desc())
            .limit(8)
        )
        history_turns = [
            {"role": m.role, "content": m.content}
            for m in reversed(hist_q.scalars().all())
            if m.role in ("user", "assistant") and (m.content or "").strip()
        ]
        sub = await get_or_create_user_subscription(db, user.id)
        qa = await AIService.answer_general_question(
            req.message,
            language=effective_lang,
            assistant_name=pref.assistant_name,
            tone=pref.communication_style or "polite",
            user_context={
                "user_name": (user.full_name or "").split()[0] if user.full_name else "",
                "contacts_count": contacts_cnt,
                "saved_contact_names": [n for n in contact_name_rows if n],
                "upcoming_calls_count": upcoming_cnt,
                "automations_count": autos_cnt,
                "plan_name": sub.plan.name if sub and sub.plan else "Free Starter",
                "preferred_language": pref.preferred_language,
                "timezone": effective_tz,
                "approved_memory_keys": memory_keys,
                "custom_instructions": pref.custom_instructions or "",
            },
            history_turns=history_turns,
            request_id=str(user_msg.id),
        )
        reply_text = qa["answer"]
        preview = AssistantActionPreview(
            action_type="HELP",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"ai_provider": qa.get("ai_provider")},
        )
        action_status = "COMPLETED"

    # 4. Persist assistant reply & update conversation timestamp
    assistant_msg = ConversationMessage(
        conversation_id=conv.id,
        user_id=user.id,
        role="assistant",
        content=reply_text,
        language=effective_lang,
        intent_name=parsed_intent.intent,
        structured_action_json=preview.model_dump_json() if preview else None,
        action_status=action_status,
    )
    conv.language = effective_lang
    conv.updated_at = datetime.now(timezone.utc)
    db.add(assistant_msg)
    await db.commit()
    await db.refresh(user_msg)
    await db.refresh(assistant_msg)

    return AssistantCommandResponse(
        conversation_id=conv.id,
        user_message=_msg_to_response(user_msg),
        assistant_message=_msg_to_response(assistant_msg),
        action_preview=preview,
    )


async def confirm_assistant_action(
    db: AsyncSession,
    user: User,
    req: AssistantConfirmRequest,
    request: Request,
) -> AssistantConfirmResponse:
    res = await db.execute(
        select(ConversationMessage).where(
            ConversationMessage.id == req.message_id,
            ConversationMessage.user_id == user.id,
        )
    )
    msg = res.scalars().first()
    if not msg:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Assistant action message not found")

    if msg.action_status != "PENDING_CONFIRMATION":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Action is not awaiting confirmation (current status: {msg.action_status}).",
        )

    if not req.confirmed:
        msg.action_status = "CANCELLED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="CANCELLED",
            summary="Action cancelled at user request.",
        )

    action_payload: Dict[str, Any] = json.loads(msg.structured_action_json or "{}")
    action_type = action_payload.get("action_type")
    payload_data: Dict[str, Any] = action_payload.get("data") or {}

    if action_type == "SAVE_MEMORY":
        from backend.app.schemas.intelligence import AssistantMemoryCreate
        from backend.app.services.memory_service import create_user_memory

        mem_content = (
            req.override_message_text
            or payload_data.get("memory_content")
            or action_payload.get("suggested_message_content")
            or ""
        ).strip()
        mem_key = (payload_data.get("memory_key") or action_payload.get("suggested_message_title") or "custom_note")[:80]
        mem_cat = payload_data.get("category") or "instruction"
        if mem_cat not in ("instruction", "contact_note", "schedule_rule"):
            mem_cat = "instruction"
        await create_user_memory(
            db,
            user.id,
            AssistantMemoryCreate(
                category=mem_cat,
                memory_key=mem_key,
                content=mem_content,
                approved_by_user=True,
            ),
        )
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and saved approved memory '{mem_key}'.",
        )

    if action_type == "UPDATE_PREFERENCE":
        updates = dict(payload_data.get("updates") or {})
        pref_payload = UserPreferenceUpdate(**{
            k: v for k, v in updates.items()
            if k in ("assistant_name", "preferred_language", "preferred_voice", "communication_style", "timezone")
        })
        updated = await update_user_preference(db, user, pref_payload)
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and updated preferences (language={updated.preferred_language}, assistant={updated.assistant_name}).",
        )

    if action_type == "ADD_CONTACT":
        from backend.app.schemas.contact import normalize_phone_number

        c_name = str(payload_data.get("name") or action_payload.get("contact_name") or "").strip()
        c_phone = normalize_phone_number(str(payload_data.get("phone") or action_payload.get("contact_phone") or ""))
        c_email = payload_data.get("email")
        existing = (
            await db.execute(select(Contact).where(Contact.user_id == user.id, Contact.phone == c_phone))
        ).scalars().first()
        if existing:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail=f"Contact '{existing.name}' already exists with phone {c_phone}.",
            )
        parts = c_name.split(None, 1)
        new_contact = Contact(
            user_id=user.id,
            first_name=parts[0] if parts else c_name,
            last_name=parts[1] if len(parts) > 1 else None,
            name=c_name,
            phone=c_phone,
            email=c_email,
            preferred_language=action_payload.get("language") or "en",
        )
        db.add(new_contact)
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and added contact {c_name} ({c_phone}).",
        )

    contact_id = req.override_contact_id or action_payload.get("contact_id")
    if not contact_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Target contact is required to confirm this action.")

    # Strict ownership re-verification at confirmation time
    c_res = await db.execute(select(Contact).where(Contact.id == contact_id, Contact.user_id == user.id))
    contact = c_res.scalars().first()
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    from backend.app.api.v1.automations import check_outbound_consent_not_revoked, validate_dialable_phone
    dialable_phone = validate_dialable_phone(contact.phone)
    latest_consent = await check_outbound_consent_not_revoked(
        db=db,
        user_id=user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
    )

    pref = await get_or_create_user_preference(db, user)
    lang = action_payload.get("language") or pref.preferred_language or "en"
    tz = action_payload.get("timezone") or pref.timezone or "Asia/Kolkata"
    voice_id = pref.preferred_voice or "alloy"

    raw_sched_time = req.override_scheduled_time
    if raw_sched_time is None and action_payload.get("scheduled_time"):
        raw_sched_time = datetime.fromisoformat(str(action_payload["scheduled_time"]).replace("Z", "+00:00"))
    sched_utc = raw_sched_time or (datetime.now(timezone.utc) + timedelta(hours=1))
    if sched_utc.tzinfo is None:
        sched_utc = sched_utc.replace(tzinfo=timezone.utc)
    else:
        sched_utc = sched_utc.astimezone(timezone.utc)

    msg_title = action_payload.get("suggested_message_title") or f"Assistant Call for {contact.name}"
    msg_content = (req.override_message_text or action_payload.get("suggested_message_content") or "").strip()
    if not msg_content:
        msg_content = f"Hello {contact.name}, this is a scheduled reminder from CallMate AI."

    saved_msg = Message(
        user_id=user.id,
        title=msg_title[:255],
        content=msg_content,
        language=lang,
        tone=pref.communication_style or "polite",
        is_ai_generated=True,
        is_approved_by_user=True,
    )
    db.add(saved_msg)
    await db.flush()

    created_schedule_id: Optional[int] = None
    created_automation_id: Optional[uuid.UUID] = None
    created_dispatch_id: Optional[uuid.UUID] = None
    now = datetime.now(timezone.utc)

    if action_type == "SEND_EMAIL":
        from backend.app.services.messaging_dispatch_service import dispatch_email_to_contact
        dispatch = await dispatch_email_to_contact(
            db,
            user=user,
            contact=contact,
            subject=msg_title,
            body=msg_content,
            request=request,
        )
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and processed email to {contact.name} ({dispatch.status}).",
            created_message_id=saved_msg.id,
            created_dispatch_id=dispatch.id,
        )

    if action_type == "SEND_SMS":
        from backend.app.services.messaging_dispatch_service import dispatch_sms_to_contact
        dispatch = await dispatch_sms_to_contact(
            db,
            user=user,
            contact=contact,
            body=msg_content,
            request=request,
            idempotency_key=f"sms-{msg.id}",
        )
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and processed SMS to {contact.name} ({dispatch.status}).",
            created_message_id=saved_msg.id,
            created_dispatch_id=dispatch.id,
        )

    if action_type == "DIAL_NOW":
        dial_res = await _execute_immediate_ai_call(
            db,
            user=user,
            contact=contact,
            pref=pref,
            message_text=msg_content,
            msg_title=msg_title,
            lang=lang,
            tz=tz,
            ip_address=request.client.host if request.client else None,
        )
        msg.action_status = "EXECUTED"
        await db.commit()
        return AssistantConfirmResponse(
            message_id=msg.id,
            action_status="EXECUTED",
            summary=f"Confirmed and initiated AI call to {contact.name} ({dial_res['status']}).",
            created_schedule_id=dial_res["schedule_id"],
            created_message_id=dial_res["message_id"],
        )

    if action_type == "CREATE_AUTOMATION":
        freq_str = str(action_payload.get("frequency") or "WEEKLY").upper()
        freq_enum = AutomationFrequency(freq_str)
        local_dt = sched_utc.astimezone(get_tzinfo(tz))
        days_of_week = action_payload.get("days_of_week") or ([local_dt.weekday()] if freq_enum == AutomationFrequency.WEEKLY else None)
        day_of_month = action_payload.get("day_of_month") or (local_dt.day if freq_enum == AutomationFrequency.MONTHLY else None)

        # Duplicate overlap protection consistent with automations router (409)
        dup_res = await db.execute(
            select(Automation).where(
                Automation.user_id == user.id,
                Automation.contact_id == contact.id,
                Automation.frequency == freq_enum,
                Automation.run_time_hour == local_dt.hour,
                Automation.run_time_minute == local_dt.minute,
                Automation.status.in_([AutomationStatus.ACTIVE, AutomationStatus.PAUSED]),
                Automation.start_at >= sched_utc - timedelta(seconds=59),
                Automation.start_at <= sched_utc + timedelta(seconds=59),
            )
        )
        if dup_res.scalars().first():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="A matching automation is already configured for this contact and schedule.",
            )

        next_run = compute_next_run_utc(
            frequency=freq_enum,
            start_at_utc=sched_utc,
            timezone_name=tz,
            run_hour=local_dt.hour,
            run_minute=local_dt.minute,
            days_of_week=days_of_week,
            day_of_month=day_of_month,
            end_at_utc=None,
            reference_utc=now - timedelta(minutes=2) if freq_enum == AutomationFrequency.ONCE else now,
        ) or sched_utc

        consent_id = latest_consent.id if latest_consent else None
        if consent_id is None:
            consent_row = build_explicit_consent_record(
                user_id=user.id,
                contact_id=contact.id,
                phone_number=dialable_phone,
                consent_channel="ASSISTANT_CONFIRM",
                ip_address=request.client.host if request.client else None,
                proof_notes="Confirmed via Personal AI Assistant",
            )
            db.add(consent_row)
            await db.flush()
            consent_id = consent_row.id

        automation = Automation(
            user_id=user.id,
            contact_id=contact.id,
            message_id=saved_msg.id,
            consent_record_id=consent_id,
            name=msg_title[:160],
            frequency=freq_enum,
            status=AutomationStatus.ACTIVE,
            timezone=tz,
            language=lang,
            voice_identifier=voice_id,
            start_at=sched_utc,
            next_run_at=next_run,
            run_time_hour=local_dt.hour,
            run_time_minute=local_dt.minute,
            days_of_week=days_of_week,
            day_of_month=day_of_month,
            max_retries=pref.default_max_retries,
            is_approved=True,
            approved_at=now,
            approval_notes="Confirmed via Personal AI Assistant",
        )
        db.add(automation)
        await db.flush()
        created_job: AutomationJob = await ensure_pending_job_for_automation(
            db=db,
            automation=automation,
            contact=contact,
            consent_record_id=consent_id,
        )
        created_automation_id = automation.id
        created_schedule_id = created_job.call_schedule_id
        msg.action_status = "EXECUTED"
        await db.commit()
        await enqueue_automation_job(created_job.id, defer_until=created_job.scheduled_for, attempt=0)

        await AuditService.log_action(
            db=db,
            action="ASSISTANT_CREATED_AUTOMATION",
            actor_id=user.id,
            actor_email=user.email,
            target_type="AUTOMATION",
            target_id=str(automation.id),
            details=f"Confirmed {freq_enum.value} automation for {contact.name} ({dialable_phone})",
            ip_address=request.client.host if request.client else None,
        )
        summary = f"Confirmed and activated {freq_enum.value} automation for {contact.name}."
    else:
        sched = CallSchedule(
            user_id=user.id,
            contact_id=contact.id,
            message_id=saved_msg.id,
            scheduled_time=sched_utc,
            timezone=tz,
            status=CallStatus.SCHEDULED,
            language=lang,
            voice_identifier=voice_id,
            max_attempts=max(1, pref.default_max_retries),
        )
        db.add(sched)
        await db.flush()
        created_schedule_id = sched.id
        msg.action_status = "EXECUTED"
        await db.commit()

        await AuditService.log_action(
            db=db,
            action="ASSISTANT_SCHEDULED_CALL",
            actor_id=user.id,
            actor_email=user.email,
            target_type="CALL_SCHEDULE",
            target_id=str(sched.id),
            details=f"Confirmed call schedule to {contact.name} ({dialable_phone}) at {sched_utc.isoformat()}",
            ip_address=request.client.host if request.client else None,
        )
        summary = f"Confirmed and scheduled call to {contact.name}."

    return AssistantConfirmResponse(
        message_id=msg.id,
        action_status="EXECUTED",
        summary=summary,
        created_schedule_id=created_schedule_id,
        created_automation_id=created_automation_id,
        created_message_id=saved_msg.id,
        created_dispatch_id=created_dispatch_id,
    )
