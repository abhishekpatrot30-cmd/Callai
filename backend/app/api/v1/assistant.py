import json
import uuid
from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.deps import get_current_user
from backend.app.core.config import settings
from backend.app.core.database import get_db
from backend.app.core.languages import SUPPORTED_LANGUAGES_SET, detect_language_from_text, normalize_language_code
from backend.app.models.assistant import Conversation, ConversationMessage
from backend.app.models.audio import AudioAsset
from backend.app.models.automation import Automation
from backend.app.models.call import CallSchedule, CallStatus
from backend.app.models.contact import Contact
from backend.app.models.intelligence import InboundRoute, MessageDispatch
from backend.app.models.user import User
from backend.app.schemas.contact import normalize_phone_number
from backend.app.schemas.assistant import (
    AssistantCommandRequest,
    AssistantCommandResponse,
    AssistantConfirmRequest,
    AssistantConfirmResponse,
    ConversationDetailResponse,
    ConversationSummaryResponse,
    UserPreferenceResponse,
    UserPreferenceUpdate,
)
from backend.app.schemas.intelligence import (
    AssistantMemoryCreate,
    AssistantMemoryResponse,
    AssistantMemoryUpdate,
    InboundRouteCreate,
    InboundRouteUpdate,
    InboundRouteResponse,
    MessageDispatchResponse,
)
from backend.app.services.assistant_service import (
    confirm_assistant_action,
    get_or_create_user_preference,
    handle_assistant_command,
    update_user_preference,
)
from backend.app.services.conversation_service import (
    delete_user_conversation,
    get_user_conversation_detail,
    list_user_conversations,
)
from backend.app.services.memory_service import (
    create_user_memory,
    delete_user_memory,
    list_user_memories,
    update_user_memory,
)
from backend.app.services.ai_service import AIService
from backend.app.services.intent_service import IntentService
from backend.app.services.speech_service import SpeechService
from backend.app.services.storage_service import StorageService

router = APIRouter()


@router.get("/preferences", response_model=UserPreferenceResponse)
async def get_preferences(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_or_create_user_preference(db, current_user)


@router.put("/preferences", response_model=UserPreferenceResponse)
async def save_preferences(
    payload: UserPreferenceUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await update_user_preference(db, current_user, payload)


@router.post("/command", response_model=AssistantCommandResponse)
async def process_assistant_command(
    payload: AssistantCommandRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    pref = await get_or_create_user_preference(db, current_user)
    tz = payload.timezone or pref.timezone or current_user.timezone or "Asia/Kolkata"
    req_lang = (payload.language or "").strip().lower()
    fallback_lang = normalize_language_code(pref.preferred_language or current_user.preferred_language or "en")
    if req_lang == "auto":
        lang = detect_language_from_text(payload.message, fallback="en")
    elif not req_lang:
        lang = detect_language_from_text(payload.message, fallback=fallback_lang)
    else:
        lang = detect_language_from_text(payload.message, fallback=normalize_language_code(req_lang, fallback_lang))

    from backend.app.services.billing_service import check_entitlement, record_usage
    est_tokens = float(max(20, len(payload.message) // 3))
    await check_entitlement(db, user_id=current_user.id, metric_type="ai_tokens", additional_quantity=est_tokens)

    parsed = await IntentService.parse_command(payload.message, user_language=lang, timezone_name=tz)
    res = await handle_assistant_command(db, current_user, payload, parsed)
    total_tokens = float(max(30, (len(payload.message) + len(res.assistant_message.content)) // 3))
    await record_usage(
        db,
        user_id=current_user.id,
        metric_type="ai_tokens",
        quantity=total_tokens,
        reference_type="CONVERSATION_MESSAGE",
        reference_id=str(res.assistant_message.id),
    )
    return res


@router.post("/command/stream")
async def stream_assistant_command(
    payload: AssistantCommandRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    SSE streaming companion to /assistant/command.
    Preserves auth, tenant isolation, conversation history, usage billing, and confirmation gates,
    while preventing duplicate responses if a provider fails after yielding tokens.
    """
    from sqlalchemy import func
    from backend.app.services.billing_service import check_entitlement, get_or_create_user_subscription, record_usage

    pref = await get_or_create_user_preference(db, current_user)
    tz = payload.timezone or pref.timezone or current_user.timezone or "Asia/Kolkata"
    req_lang = (payload.language or "").strip().lower()
    fallback_lang = normalize_language_code(pref.preferred_language or current_user.preferred_language or "en")
    if req_lang == "auto":
        lang = detect_language_from_text(payload.message or "", fallback="en")
    elif not req_lang:
        lang = detect_language_from_text(payload.message or "", fallback=fallback_lang)
    else:
        lang = detect_language_from_text(payload.message or "", fallback=normalize_language_code(req_lang, fallback_lang))

    clean_msg = (payload.message or "").strip()
    if not clean_msg:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Message cannot be empty.")

    est_tokens = float(max(20, len(clean_msg) // 3))
    await check_entitlement(db, user_id=current_user.id, metric_type="ai_tokens", additional_quantity=est_tokens)

    parsed = await IntentService.parse_command(clean_msg, user_language=lang, timezone_name=tz)
    if parsed.intent != "GENERAL_HELP":
        res = await handle_assistant_command(db, current_user, payload, parsed)
        total_tokens = float(max(30, (len(clean_msg) + len(res.assistant_message.content)) // 3))
        await record_usage(
            db,
            user_id=current_user.id,
            metric_type="ai_tokens",
            quantity=total_tokens,
            reference_type="CONVERSATION_MESSAGE",
            reference_id=str(res.assistant_message.id),
        )

        async def _single_action_stream():
            yield f"data: {json.dumps({'type': 'chunk', 'delta': res.assistant_message.content})}\n\n"
            yield f"data: {json.dumps({'type': 'done', 'response': res.model_dump(mode='json')})}\n\n"

        return StreamingResponse(_single_action_stream(), media_type="text/event-stream")

    effective_lang = parsed.target_language or lang
    if payload.conversation_id:
        c_res = await db.execute(
            select(Conversation).where(
                Conversation.id == payload.conversation_id,
                Conversation.user_id == current_user.id,
            )
        )
        conv = c_res.scalars().first()
        if not conv:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    else:
        conv = Conversation(
            user_id=current_user.id,
            title=clean_msg[:80],
            language=effective_lang,
            channel="web",
        )
        db.add(conv)
        await db.flush()

    hist_res = await db.execute(
        select(ConversationMessage)
        .where(
            ConversationMessage.conversation_id == conv.id,
            ConversationMessage.user_id == current_user.id,
        )
        .order_by(ConversationMessage.created_at.desc())
        .limit(8)
    )
    history_turns = [
        {"role": m.role, "content": m.content}
        for m in reversed(hist_res.scalars().all())
        if m.role in ("user", "assistant") and (m.content or "").strip()
    ]

    contacts_cnt = int((await db.execute(select(func.count(Contact.id)).where(Contact.user_id == current_user.id))).scalar() or 0)
    upcoming_cnt = int(
        (
            await db.execute(
                select(func.count(CallSchedule.id)).where(
                    CallSchedule.user_id == current_user.id,
                    CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING]),
                )
            )
        ).scalar()
        or 0
    )
    autos_cnt = int((await db.execute(select(func.count(Automation.id)).where(Automation.user_id == current_user.id))).scalar() or 0)
    contact_names = (
        await db.execute(
            select(Contact.name).where(Contact.user_id == current_user.id).order_by(Contact.created_at.desc()).limit(8)
        )
    ).scalars().all()
    sub = await get_or_create_user_subscription(db, current_user.id)
    user_context = {
        "user_name": (current_user.full_name or "").split()[0] if current_user.full_name else "",
        "contacts_count": contacts_cnt,
        "saved_contact_names": [n for n in contact_names if n],
        "upcoming_calls_count": upcoming_cnt,
        "automations_count": autos_cnt,
        "plan_name": sub.plan.name if sub and sub.plan else "Free Starter",
        "preferred_language": pref.preferred_language,
        "timezone": tz,
        "custom_instructions": pref.custom_instructions or "",
    }

    user_msg = ConversationMessage(
        conversation_id=conv.id,
        user_id=current_user.id,
        role="user",
        content=clean_msg,
        language=parsed.language,
        intent_name=parsed.intent,
        action_status="NONE",
    )
    db.add(user_msg)
    await db.flush()

    llm_messages = AIService.build_general_question_messages(
        clean_msg,
        language=effective_lang,
        assistant_name=pref.assistant_name,
        tone=pref.communication_style or "polite",
        user_context=user_context,
        history_turns=history_turns,
    )

    async def _sse_generator():
        chunks: List[str] = []
        active_provider = "builtin"
        stream_notice: Optional[str] = None
        try:
            async for chunk in AIService.stream_chat(
                llm_messages,
                temperature=0.4,
                max_tokens=350,
                request_id=str(user_msg.id),
                language=effective_lang,
            ):
                active_provider = chunk.provider
                if chunk.delta:
                    chunks.append(chunk.delta)
                    yield f"data: {json.dumps({'type': 'chunk', 'delta': chunk.delta, 'provider': active_provider})}\n\n"
        except Exception:
            if not chunks:
                stream_notice = "Live provider stream unavailable; switched to built-in multilingual engine."

        full_text = "".join(chunks).strip()
        if not full_text:
            active_provider = "builtin"
            full_text = AIService.build_builtin_general_answer(
                clean_msg,
                language=effective_lang,
                assistant_name=pref.assistant_name,
                user_context=user_context,
            )
            yield f"data: {json.dumps({'type': 'chunk', 'delta': full_text, 'provider': 'builtin'})}\n\n"

        assistant_msg = ConversationMessage(
            conversation_id=conv.id,
            user_id=current_user.id,
            role="assistant",
            content=full_text,
            language=effective_lang,
            intent_name=parsed.intent,
            structured_action_json=json.dumps({
                "action_type": "HELP",
                "status": "COMPLETED",
                "language": effective_lang,
                "timezone": tz,
                "data": {
                    "ai_provider": active_provider,
                    **({"ai_notice": stream_notice} if stream_notice else {}),
                },
            }),
            action_status="COMPLETED",
        )
        conv.language = effective_lang
        conv.updated_at = datetime.now(timezone.utc)
        db.add(assistant_msg)
        await db.commit()
        await db.refresh(assistant_msg)

        total_tokens = float(max(30, (len(clean_msg) + len(full_text)) // 3))
        await record_usage(
            db,
            user_id=current_user.id,
            metric_type="ai_tokens",
            quantity=total_tokens,
            reference_type="CONVERSATION_MESSAGE",
            reference_id=str(assistant_msg.id),
        )
        yield f"data: {json.dumps({'type': 'done', 'conversation_id': str(conv.id), 'message_id': str(assistant_msg.id), 'ai_provider': active_provider})}\n\n"

    return StreamingResponse(_sse_generator(), media_type="text/event-stream")


@router.post("/voice")
async def process_voice_command(
    file: Optional[UploadFile] = File(default=None),
    transcript_hint: Optional[str] = Form(default=None),
    language: Optional[str] = Form(default=None),
    conversation_id: Optional[str] = Form(default=None),
    synthesize_reply: bool = Form(default=False),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Accepts recorded voice audio (and/or browser speech transcript hint), transcribes it
    via SpeechService, runs confirmation-gated assistant orchestration, and optionally
    returns a synthesized TTS AudioAsset ID.
    """
    pref = await get_or_create_user_preference(db, current_user)
    tz = pref.timezone or current_user.timezone or "Asia/Kolkata"
    req_lang = (language or "").strip().lower()
    fallback_lang = normalize_language_code(pref.preferred_language or "en")
    if req_lang == "auto" or not req_lang:
        hint_lang = detect_language_from_text(transcript_hint or "", fallback=fallback_lang)
    else:
        hint_lang = normalize_language_code(req_lang, fallback_lang)

    audio_bytes = b""
    filename = "voice.wav"
    if file is not None:
        audio_bytes = await file.read()
        filename = file.filename or "voice.wav"
        if len(audio_bytes) > 15 * 1024 * 1024:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Voice audio exceeds 15MB limit")
        if len(audio_bytes) == 0 and not (transcript_hint or "").strip():
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded audio is empty")

    if not audio_bytes and not (transcript_hint or "").strip():
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Provide audio or transcript_hint")

    stt_result = (
        await SpeechService.transcribe_audio(
            audio_bytes=audio_bytes,
            filename=filename,
            hint_language=hint_lang,
            transcript_hint=transcript_hint,
        )
        if audio_bytes
        else {
            "transcript": (transcript_hint or "").strip(),
            "language": SpeechService.detect_language(transcript_hint or "", fallback=hint_lang),
            "provider": "browser_stt",
        }
    )

    transcript_text = stt_result["transcript"]
    if not transcript_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Speech could not be transcribed; configure OPENAI_API_KEY or use browser voice recognition.",
        )

    conv_uuid: Optional[uuid.UUID] = None
    if conversation_id:
        try:
            conv_uuid = uuid.UUID(conversation_id)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid conversation_id") from exc

    cmd_req = AssistantCommandRequest(
        message=transcript_text,
        conversation_id=conv_uuid,
        language=stt_result["language"],
        timezone=tz,
    )
    parsed = await IntentService.parse_command(transcript_text, user_language=stt_result["language"], timezone_name=tz)
    cmd_res = await handle_assistant_command(db, current_user, cmd_req, parsed)

    reply_audio_asset_id: Optional[int] = None
    if synthesize_reply and cmd_res.assistant_message.content:
        tts = await SpeechService.synthesize_speech(
            text=cmd_res.assistant_message.content,
            language=cmd_res.assistant_message.language,
            voice_identifier=pref.preferred_voice or "alloy",
        )
        stored_path = await StorageService.save_audio_file(tts["audio_bytes"], tts["filename"])
        asset = AudioAsset(
            user_id=current_user.id,
            title=f"Assistant Reply ({tts['language'].upper()})",
            file_path=stored_path,
            file_size_bytes=len(tts["audio_bytes"]),
            duration_seconds=tts["duration_seconds"],
            mime_type=tts["mime_type"],
            voice_identifier=pref.preferred_voice or "alloy",
            is_synthetic_ai=True,
            is_user_recording=False,
        )
        db.add(asset)
        await db.commit()
        await db.refresh(asset)
        reply_audio_asset_id = asset.id

    return {
        "stt_provider": stt_result["provider"],
        "transcript": transcript_text,
        "detected_language": stt_result["language"],
        "reply_audio_asset_id": reply_audio_asset_id,
        "command_result": cmd_res.model_dump(),
    }


@router.post("/confirm", response_model=AssistantConfirmResponse)
async def confirm_pending_action(
    payload: AssistantConfirmRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await confirm_assistant_action(db, current_user, payload, request)


@router.get("/conversations", response_model=List[ConversationSummaryResponse])
async def list_conversations(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_user_conversations(db, current_user.id)


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation_detail(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_user_conversation_detail(db, current_user.id, conversation_id)


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_200_OK)
async def delete_conversation(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await delete_user_conversation(db, current_user.id, conversation_id)
    return {"message": "Conversation deleted"}


@router.get("/memory", response_model=List[AssistantMemoryResponse])
async def get_memories(
    active_only: bool = False,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_user_memories(db, current_user.id, active_only=active_only)


@router.post("/memory", response_model=AssistantMemoryResponse, status_code=status.HTTP_201_CREATED)
async def add_memory(
    payload: AssistantMemoryCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_user_memory(db, current_user.id, payload)


@router.put("/memory/{memory_id}", response_model=AssistantMemoryResponse)
async def edit_memory(
    memory_id: uuid.UUID,
    payload: AssistantMemoryUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await update_user_memory(db, current_user.id, memory_id, payload)


@router.delete("/memory/{memory_id}", status_code=status.HTTP_200_OK)
async def remove_memory(
    memory_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    await delete_user_memory(db, current_user.id, memory_id)
    return {"message": "Approved memory removed"}


@router.get("/inbound-routes", response_model=List[InboundRouteResponse])
async def list_inbound_routes(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(InboundRoute).where(InboundRoute.user_id == current_user.id).order_by(InboundRoute.created_at.desc())
    )
    return res.scalars().all()


@router.post("/inbound-routes", response_model=InboundRouteResponse, status_code=status.HTTP_201_CREATED)
async def create_inbound_route(
    payload: InboundRouteCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    try:
        norm_phone = normalize_phone_number(payload.phone_number)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    existing = (await db.execute(select(InboundRoute).where(InboundRoute.phone_number == norm_phone))).scalars().first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This inbound phone number is already registered.")

    norm_handoff = None
    if payload.handoff_phone_number and payload.handoff_phone_number.strip():
        try:
            norm_handoff = normalize_phone_number(payload.handoff_phone_number)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid handoff phone: {exc}") from exc

    route = InboundRoute(
        user_id=current_user.id,
        phone_number=norm_phone,
        language=payload.language,
        handoff_phone_number=norm_handoff,
        answer_mode=payload.answer_mode,
        ring_timeout_seconds=payload.ring_timeout_seconds,
        voicemail_enabled=bool(payload.voicemail_enabled),
        enable_recording=bool(payload.enable_recording),
        ai_disclosure_enabled=bool(payload.ai_disclosure_enabled),
        is_active=True,
    )
    if payload.greeting_en:
        route.greeting_en = payload.greeting_en.strip()
    if payload.greeting_hi:
        route.greeting_hi = payload.greeting_hi.strip()
    if payload.greeting_kn:
        route.greeting_kn = payload.greeting_kn.strip()

    db.add(route)
    await db.commit()
    await db.refresh(route)
    return route


@router.put("/inbound-routes/{route_id}", response_model=InboundRouteResponse)
async def update_inbound_route(
    route_id: uuid.UUID,
    payload: InboundRouteUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(InboundRoute).where(InboundRoute.id == route_id, InboundRoute.user_id == current_user.id)
    )
    route = res.scalars().first()
    if not route:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inbound route not found")

    data = payload.model_dump(exclude_unset=True)
    if "handoff_phone_number" in data:
        raw_h = (data.pop("handoff_phone_number") or "").strip()
        if raw_h:
            try:
                route.handoff_phone_number = normalize_phone_number(raw_h)
            except ValueError as exc:
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=f"Invalid handoff phone: {exc}") from exc
        else:
            route.handoff_phone_number = None

    for field, val in data.items():
        if isinstance(val, str) and field.startswith("greeting_"):
            val = val.strip()
        if val is not None:
            setattr(route, field, val)

    await db.commit()
    await db.refresh(route)
    return route


@router.delete("/inbound-routes/{route_id}", status_code=status.HTTP_200_OK)
async def delete_inbound_route(
    route_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(InboundRoute).where(InboundRoute.id == route_id, InboundRoute.user_id == current_user.id)
    )
    route = res.scalars().first()
    if not route:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Inbound route not found")
    await db.delete(route)
    await db.commit()
    return {"message": "Inbound route removed"}


@router.get("/dispatches", response_model=List[MessageDispatchResponse])
async def list_message_dispatches(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(MessageDispatch)
        .where(MessageDispatch.user_id == current_user.id)
        .order_by(MessageDispatch.created_at.desc())
        .limit(50)
    )
    return res.scalars().all()


@router.post("/inbound-routes/quick-link", response_model=InboundRouteResponse)
async def quick_link_inbound_route(
    payload: Optional[dict] = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Quickly links an active inbound AI line for the authenticated user using either:
    - a provided phone_number,
    - the user's verified SIM phone number, or
    - the server's configured Twilio number (when available and unclaimed).
    Never marks an unverified number as connected without verification or explicit setup.
    """
    existing_user_route = (
        await db.execute(
            select(InboundRoute)
            .where(InboundRoute.user_id == current_user.id)
            .order_by(InboundRoute.created_at.desc())
        )
    ).scalars().first()
    if existing_user_route:
        if not existing_user_route.is_active:
            existing_user_route.is_active = True
            await db.commit()
            await db.refresh(existing_user_route)
        return existing_user_route

    body = payload or {}
    requested_num = str(body.get("phone_number") or "").strip()
    server_from = (settings.TELEPHONY_FROM_NUMBER or "").strip()
    if server_from == "+918000000000":
        server_from = ""

    candidate_num = ""
    if requested_num:
        candidate_num = requested_num
    elif current_user.phone and bool(current_user.phone_verified):
        candidate_num = current_user.phone
    elif server_from:
        candidate_num = server_from

    if not candidate_num:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verify your mobile number or enter your Twilio phone number to link an inbound line.",
        )

    try:
        norm_phone = normalize_phone_number(candidate_num)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    taken = (await db.execute(select(InboundRoute).where(InboundRoute.phone_number == norm_phone))).scalars().first()
    if taken and taken.user_id != current_user.id:
        if server_from and norm_phone != server_from:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="This inbound phone number is already registered.",
            )
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Verify your personal phone number or enter a dedicated Twilio DID in Phone Setup.",
        )

    norm_handoff = None
    if current_user.phone and bool(current_user.phone_verified):
        try:
            norm_handoff = normalize_phone_number(current_user.phone)
        except ValueError:
            norm_handoff = None

    lang = normalize_language_code(current_user.preferred_language)
    route = InboundRoute(
        user_id=current_user.id,
        phone_number=norm_phone,
        language=lang,
        handoff_phone_number=norm_handoff,
        answer_mode="AI_AFTER_RING",
        ring_timeout_seconds=15,
        voicemail_enabled=True,
        enable_recording=False,
        ai_disclosure_enabled=True,
        is_active=True,
    )
    db.add(route)
    await db.commit()
    await db.refresh(route)
    return route


@router.get("/ai/capabilities")
async def get_ai_capabilities_status(
    current_user: User = Depends(get_current_user),
):
    """Returns sanitized multi-provider capabilities and active fallback chain for the authenticated user."""
    from backend.app.services.ai_provider_manager import ai_provider_manager
    from backend.app.services.voice_orchestrator_service import VoiceOrchestratorService

    return {
        "preferred_order": ai_provider_manager.get_provider_order() + ["builtin"],
        "providers": VoiceOrchestratorService.get_provider_capabilities(),
    }


@router.post("/ai/run-all")
async def run_all_ai_providers(
    payload: Optional[dict] = None,
    current_user: User = Depends(get_current_user),
):
    """Executes live health & chat checks across all configured AI providers for the user."""
    from backend.app.services.voice_orchestrator_service import VoiceOrchestratorService

    body = payload or {}
    prompt = str(body.get("prompt") or "Hi! Briefly introduce yourself in one friendly sentence as CallMate AI.").strip()
    language = normalize_language_code(str(body.get("language") or current_user.preferred_language or "en"))
    return await VoiceOrchestratorService.run_all_provider_checks(
        test_prompt=prompt,
        language=language,
    )
