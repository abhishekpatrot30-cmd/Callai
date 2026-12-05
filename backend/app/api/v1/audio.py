import os
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status, UploadFile, File, Form
from pydantic import BaseModel, Field
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.models.audio import AudioAsset
from backend.app.schemas.audio import AudioAssetResponse, VoiceOptionResponse
from backend.app.services.speech_service import SpeechService
from backend.app.services.storage_service import StorageService


class SynthesizeAudioRequest(BaseModel):
    title: str = Field(default="Synthesized AI Voice", min_length=1, max_length=255)
    text: str = Field(..., min_length=1, max_length=4000)
    language: str = Field(default="en", pattern="^(en|hi|kn)$")
    voice_identifier: str = Field(default="alloy", min_length=1, max_length=100)

router = APIRouter()

AVAILABLE_VOICES: List[VoiceOptionResponse] = [
    VoiceOptionResponse(
        id="alloy",
        name="Alloy (Neutral & Balanced)",
        gender="Neutral",
        language="en-IN / hi-IN",
        description="Clear, calm, and versatile for everyday reminders and formal calls."
    ),
    VoiceOptionResponse(
        id="echo",
        name="Echo (Warm & Authoritative)",
        gender="Male",
        language="en-IN / hi-IN",
        description="Confident and grounded, ideal for business confirmations."
    ),
    VoiceOptionResponse(
        id="shimmer",
        name="Shimmer (Bright & Friendly)",
        gender="Female",
        language="en-IN / hi-IN / kn-IN",
        description="Warm, upbeat, and polite, perfect for social and personal calls."
    ),
    VoiceOptionResponse(
        id="kannada_female",
        name="Kavya (Kannada Native)",
        gender="Female",
        language="kn-IN",
        description="Authentic Bengaluru Kannada pronunciation with natural cadence."
    ),
    VoiceOptionResponse(
        id="hindi_male",
        name="Aarav (Hindi Native)",
        gender="Male",
        language="hi-IN",
        description="Clear modern Hindi diction suitable for North Indian contacts."
    )
]

@router.get("/voices", response_model=List[VoiceOptionResponse])
async def list_available_voices():
    """Lists supported AI voices for text-to-speech calls."""
    return AVAILABLE_VOICES

@router.get("", response_model=List[AudioAssetResponse])
async def list_user_audio_assets(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    res = await db.execute(
        select(AudioAsset)
        .where(AudioAsset.user_id == current_user.id)
        .order_by(AudioAsset.created_at.desc())
    )
    return res.scalars().all()

@router.post("/upload", response_model=AudioAssetResponse, status_code=status.HTTP_201_CREATED)
async def upload_audio_recording(
    file: UploadFile = File(...),
    title: str = Form("Voice Recording"),
    is_user_recording: bool = Form(True),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    # Validate mime type
    valid_mimes = ["audio/wav", "audio/mpeg", "audio/mp3", "audio/webm", "audio/ogg", "audio/x-m4a"]
    if file.content_type not in valid_mimes:
        # Accept webm or wav from browser recorder
        if not file.filename.endswith((".wav", ".mp3", ".webm", ".m4a")):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Unsupported audio format: {file.content_type}. Please upload WAV, MP3, or WebM audio."
            )
            
    content = await file.read()
    if len(content) > 15 * 1024 * 1024: # 15 MB limit
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Audio file exceeds 15MB limit"
        )

    from backend.app.services.billing_service import check_entitlement, record_usage
    await check_entitlement(db, user_id=current_user.id, metric_type="storage_bytes", additional_quantity=float(len(content)))

    stored_path = await StorageService.save_audio_file(content, file.filename or "recording.wav")
    
    asset = AudioAsset(
        user_id=current_user.id,
        title=title,
        file_path=stored_path,
        file_size_bytes=len(content),
        duration_seconds=round(len(content) / 32000.0, 1), # Approximate
        mime_type=file.content_type or "audio/wav",
        is_synthetic_ai=not is_user_recording,
        is_user_recording=is_user_recording
    )
    db.add(asset)
    await db.commit()
    await db.refresh(asset)
    await record_usage(
        db,
        user_id=current_user.id,
        metric_type="storage_bytes",
        quantity=float(len(content)),
        reference_type="AUDIO_ASSET",
        reference_id=str(asset.id),
    )
    return asset

@router.post("/synthesize", response_model=AudioAssetResponse, status_code=status.HTTP_201_CREATED)
async def synthesize_speech_asset(
    req: SynthesizeAudioRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Synthesizes EN/HI/KN speech into an owned AudioAsset for call playback or preview."""
    from backend.app.services.billing_service import check_entitlement, record_usage

    char_count = float(len(req.text.strip()))
    await check_entitlement(db, user_id=current_user.id, metric_type="tts_chars", additional_quantity=char_count)

    result = await SpeechService.synthesize_speech(
        text=req.text,
        language=req.language,
        voice_identifier=req.voice_identifier,
    )
    stored_path = await StorageService.save_audio_file(result["audio_bytes"], result["filename"])
    asset = AudioAsset(
        user_id=current_user.id,
        title=req.title.strip(),
        file_path=stored_path,
        file_size_bytes=len(result["audio_bytes"]),
        duration_seconds=result["duration_seconds"],
        mime_type=result["mime_type"],
        voice_identifier=req.voice_identifier,
        is_synthetic_ai=True,
        is_user_recording=False,
    )
    db.add(asset)
    await db.commit()
    await db.refresh(asset)
    await record_usage(
        db,
        user_id=current_user.id,
        metric_type="tts_chars",
        quantity=char_count,
        reference_type="AUDIO_ASSET",
        reference_id=str(asset.id),
    )
    return asset


@router.get("/{asset_id}/file")
async def stream_audio_file(
    asset_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    res = await db.execute(
        select(AudioAsset).where(AudioAsset.id == asset_id, AudioAsset.user_id == current_user.id)
    )
    asset = res.scalars().first()
    if not asset or not os.path.exists(asset.file_path):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio file not found")
        
    return FileResponse(asset.file_path, media_type=asset.mime_type)

@router.delete("/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_audio_asset(
    asset_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    res = await db.execute(
        select(AudioAsset).where(AudioAsset.id == asset_id, AudioAsset.user_id == current_user.id)
    )
    asset = res.scalars().first()
    if not asset:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio asset not found")
        
    if os.path.exists(asset.file_path):
        try:
            os.remove(asset.file_path)
        except OSError:
            pass
            
    await db.delete(asset)
    await db.commit()
    return None
