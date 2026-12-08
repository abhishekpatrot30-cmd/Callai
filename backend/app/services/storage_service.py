import os
import uuid
import aiofiles
from pathlib import Path
from typing import Optional, Tuple
from fastapi import HTTPException, status
from backend.app.core.config import settings

ALLOWED_AUDIO_EXTENSIONS = {".wav", ".mp3", ".webm", ".ogg", ".m4a", ".mp4"}
ALLOWED_AUDIO_MIMES = {
    "audio/wav",
    "audio/x-wav",
    "audio/wave",
    "audio/mpeg",
    "audio/mp3",
    "audio/webm",
    "audio/ogg",
    "audio/x-m4a",
    "audio/m4a",
    "audio/mp4",
    "video/webm",
}
MAX_AUDIO_UPLOAD_BYTES = 15 * 1024 * 1024


class StorageService:
    @staticmethod
    def ensure_storage_dir() -> Path:
        p = Path(settings.STORAGE_DIR).resolve()
        p.mkdir(parents=True, exist_ok=True)
        return p

    @staticmethod
    def validate_audio_upload(
        filename: Optional[str],
        content_type: Optional[str],
        content: Optional[bytes] = None,
    ) -> Tuple[str, str]:
        """Validate uploaded audio MIME, extension, and size; return (safe_ext, safe_mime)."""
        raw_name = (filename or "recording.wav").strip()
        ext = os.path.splitext(os.path.basename(raw_name))[1].lower()
        mime = (content_type or "").split(";")[0].strip().lower()

        if mime and mime not in ALLOWED_AUDIO_MIMES:
            if ext not in ALLOWED_AUDIO_EXTENSIONS:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail=f"Unsupported audio format: {content_type}. Please upload WAV, MP3, OGG, M4A, or WebM audio.",
                )
        elif not mime and ext not in ALLOWED_AUDIO_EXTENSIONS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Unsupported audio file extension. Please upload WAV, MP3, OGG, M4A, or WebM audio.",
            )

        if ext not in ALLOWED_AUDIO_EXTENSIONS:
            mime_ext_map = {
                "audio/mpeg": ".mp3",
                "audio/mp3": ".mp3",
                "audio/webm": ".webm",
                "video/webm": ".webm",
                "audio/ogg": ".ogg",
                "audio/x-m4a": ".m4a",
                "audio/m4a": ".m4a",
                "audio/mp4": ".m4a",
            }
            ext = mime_ext_map.get(mime, ".wav")

        if content is not None and len(content) > MAX_AUDIO_UPLOAD_BYTES:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Audio file exceeds 15MB limit",
            )

        safe_mime = mime if mime in ALLOWED_AUDIO_MIMES else "audio/wav"
        return ext, safe_mime

    @staticmethod
    def resolve_safe_audio_path(file_path: str) -> Path:
        """Prevent path traversal by ensuring stored audio resolves strictly under STORAGE_DIR."""
        base_dir = StorageService.ensure_storage_dir()
        candidate = Path(file_path).resolve()
        try:
            candidate.relative_to(base_dir)
        except ValueError as exc:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Audio file not found",
            ) from exc
        return candidate

    @staticmethod
    async def save_audio_file(file_bytes: bytes, filename: str) -> str:
        """Saves audio file securely to disk with a strict extension whitelist."""
        base_dir = StorageService.ensure_storage_dir()
        raw_ext = os.path.splitext(os.path.basename(filename or "recording.wav"))[1].lower()
        ext = raw_ext if raw_ext in ALLOWED_AUDIO_EXTENSIONS else ".wav"
        unique_name = f"{uuid.uuid4().hex}{ext}"
        target_path = (base_dir / unique_name).resolve()

        async with aiofiles.open(target_path, "wb") as f:
            await f.write(file_bytes)

        return str(target_path.as_posix())
