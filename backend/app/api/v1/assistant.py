import uuid
from typing import List, Optional
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.audio import AudioAsset
from backend.app.models.assistant import Conversation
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
    InboundRouteResponse,
    MessageDispatchResponse,
)
from backend.app.services.assistant_service import (
    _msg_to_response,
    confirm_assistant_action,
    get_or_create_user_preference,
    handle_assistant_command,
    update_user_preference,
)
from backend.app.services.memory_service import (
    create_user_memory,
    delete_user_memory,
    list_user_memories,
    update_user_memory,
)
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
    lang = payload.language or pref.preferred_language or current_user.preferred_language or "en"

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
    hint_lang = language if language in ("en", "hi", "kn") else (pref.preferred_language or "en")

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
    res = await db.execute(
        select(Conversation)
        .where(Conversation.user_id == current_user.id)
        .order_by(Conversation.updated_at.desc())
        .limit(30)
    )
    return res.scalars().all()


@router.get("/conversations/{conversation_id}", response_model=ConversationDetailResponse)
async def get_conversation_detail(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.id == conversation_id, Conversation.user_id == current_user.id)
    )
    conv = res.scalars().first()
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")

    return ConversationDetailResponse(
        id=conv.id,
        title=conv.title,
        language=conv.language,
        channel=conv.channel,
        created_at=conv.created_at,
        updated_at=conv.updated_at,
        messages=[_msg_to_response(m) for m in conv.messages],
    )


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_200_OK)
async def delete_conversation(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    res = await db.execute(
        select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == current_user.id)
    )
    conv = res.scalars().first()
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    await db.delete(conv)
    await db.commit()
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

    route = InboundRoute(
        user_id=current_user.id,
        phone_number=norm_phone,
        language=payload.language,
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
