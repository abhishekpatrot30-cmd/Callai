import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from fastapi import HTTPException, Request, status
from sqlalchemy import or_, select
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


async def _find_user_contacts(db: AsyncSession, user_id: int, query: Optional[str]) -> List[Contact]:
    stmt = select(Contact).where(Contact.user_id == user_id)
    if query:
        like_pat = f"%{query.strip()}%"
        stmt = stmt.where(
            or_(
                Contact.name.ilike(like_pat),
                Contact.first_name.ilike(like_pat),
                Contact.last_name.ilike(like_pat),
                Contact.phone.ilike(like_pat),
            )
        )
    res = await db.execute(stmt.order_by(Contact.name.asc()).limit(10))
    return list(res.scalars().all())


async def _get_latest_consent_status(
    db: AsyncSession,
    user_id: int,
    contact_id: int,
    phone_number: str,
) -> tuple[str, Optional[ConsentRecord]]:
    res = await db.execute(
        select(ConsentRecord)
        .where(
            ConsentRecord.user_id == user_id,
            ConsentRecord.consent_type == "OUTBOUND_AI_CALL",
            or_(ConsentRecord.contact_id == contact_id, ConsentRecord.phone_number == phone_number),
        )
        .order_by(ConsentRecord.id.desc())
        .limit(1)
    )
    latest = res.scalars().first()
    if not latest:
        return "IMPLICIT_ALLOWED", None
    return (latest.status or "GRANTED").upper(), latest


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
    effective_lang = req.language or parsed_intent.target_language or pref.preferred_language or "en"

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

    elif parsed_intent.intent == "FIND_CONTACT":
        matches = await _find_user_contacts(db, user.id, parsed_intent.contact_query)
        contact_items = [
            {"id": c.id, "name": c.name, "phone": c.phone, "preferred_language": c.preferred_language}
            for c in matches
        ]
        reply_text = (
            f"Found {len(contact_items)} contact(s):\n"
            + "\n".join(f"- {c['name']} ({c['phone']}, {c['preferred_language'].upper()})" for c in contact_items)
            if contact_items
            else f"No contacts found matching '{parsed_intent.contact_query or ''}'."
        )
        preview = AssistantActionPreview(
            action_type="FIND_CONTACT",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            data={"contacts": contact_items},
        )
        action_status = "COMPLETED"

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
        preview = AssistantActionPreview(
            action_type="DRAFT_MESSAGE",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
            suggested_message_title=suggestion["suggested_title"],
            suggested_message_content=suggestion["suggested_content"],
            data={"approved_memories_applied": memory_keys} if memory_keys else None,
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
            data={"recipient_email": selected_contact.email if selected_contact else None},
        )
    elif parsed_intent.intent in ("SCHEDULE_CALL", "CREATE_AUTOMATION"):
        matches = await _find_user_contacts(db, user.id, parsed_intent.contact_query)
        # If multiple or zero matches, still handle gracefully
        selected_contact = matches[0] if len(matches) == 1 else (matches[0] if parsed_intent.contact_query and matches else None)
        scheduled_utc = parsed_intent.scheduled_time_utc or (datetime.now(timezone.utc) + timedelta(hours=1))
        tz_obj = get_tzinfo(effective_tz)
        local_label = scheduled_utc.astimezone(tz_obj).strftime("%d %b %Y, %I:%M %p %Z")

        blocking_reason: Optional[str] = None
        consent_status: Optional[str] = None
        can_execute = False

        if not selected_contact:
            blocking_reason = (
                f"No contact matching '{parsed_intent.contact_query or 'recipient'}' was found in your Contacts. "
                "Please select a contact or add them first."
            )
            reply_text = blocking_reason
        elif len(matches) > 1 and parsed_intent.contact_query:
            # Exact first-name / full-name disambiguation check
            exact = [m for m in matches if m.name.lower() == parsed_intent.contact_query.lower() or (m.first_name or "").lower() == parsed_intent.contact_query.lower()]
            if len(exact) == 1:
                selected_contact = exact[0]
            else:
                selected_contact = matches[0]

        if selected_contact:
            consent_status, _ = await _get_latest_consent_status(
                db, user.id, selected_contact.id, selected_contact.phone
            )
            if consent_status == "REVOKED":
                blocking_reason = (
                    f"Outbound AI call consent is REVOKED for {selected_contact.name} ({selected_contact.phone}). "
                    "Please re-grant consent before scheduling."
                )
                reply_text = blocking_reason
            else:
                can_execute = True

        suggestion = await AIService.generate_message_suggestion(
            intent=parsed_intent.topic or ("Scheduled reminder call" if parsed_intent.intent == "CREATE_AUTOMATION" else "Personal reminder call"),
            language=effective_lang,
            tone=pref.communication_style or "polite",
            recipient_name=selected_contact.name if selected_contact else (parsed_intent.contact_query or ""),
        )

        action_type = "CREATE_AUTOMATION" if parsed_intent.intent == "CREATE_AUTOMATION" else "SCHEDULE_CALL"
        freq = parsed_intent.frequency or "ONCE"
        if can_execute and selected_contact:
            if action_type == "CREATE_AUTOMATION":
                reply_text = (
                    f"Ready to create a {freq} automation for {selected_contact.name} ({selected_contact.phone}) "
                    f"starting {local_label} in {effective_lang.upper()}. Please confirm to activate."
                )
            else:
                reply_text = (
                    f"Ready to schedule a call to {selected_contact.name} ({selected_contact.phone}) "
                    f"for {local_label} in {effective_lang.upper()}. Please confirm before I schedule it."
                )
            action_status = "PENDING_CONFIRMATION"
        else:
            action_status = "BLOCKED"

        preview = AssistantActionPreview(
            action_type=action_type,
            requires_confirmation=can_execute,
            can_execute=can_execute,
            status=action_status,
            contact_id=selected_contact.id if selected_contact else None,
            contact_name=selected_contact.name if selected_contact else None,
            contact_phone=selected_contact.phone if selected_contact else None,
            language=effective_lang,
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
                "candidate_contacts": [
                    {"id": m.id, "name": m.name, "phone": m.phone}
                    for m in matches
                ]
            },
        )
    else:
        reply_text = (
            f"Hi! I'm {pref.assistant_name}. I can help you schedule calls, create recurring reminders, "
            "look up contacts, inspect upcoming calls, explain failed calls, or draft messages in English, Hindi, or Kannada."
        )
        preview = AssistantActionPreview(
            action_type="HELP",
            status="COMPLETED",
            language=effective_lang,
            timezone=effective_tz,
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
            consent_row = ConsentRecord(
                user_id=user.id,
                contact_id=contact.id,
                phone_number=dialable_phone,
                consent_type="OUTBOUND_AI_CALL",
                status="GRANTED",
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
