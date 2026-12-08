from datetime import datetime
from typing import Optional
from pydantic import BaseModel, Field, ConfigDict
from backend.app.core.languages import LANGUAGE_PATTERN

class MessageCreate(BaseModel):
    title: str = Field(min_length=1, max_length=255)
    content: str = Field(min_length=1, max_length=2000)
    language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    tone: str = Field(default="polite", max_length=50)
    is_ai_generated: bool = False
    is_approved_by_user: bool = True
    original_prompt: Optional[str] = None

class MessageUpdate(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=255)
    content: Optional[str] = Field(None, min_length=1, max_length=2000)
    language: Optional[str] = Field(None, pattern=LANGUAGE_PATTERN)
    tone: Optional[str] = None
    is_approved_by_user: Optional[bool] = None

class MessageResponse(BaseModel):
    id: int
    user_id: int
    title: str
    content: str
    language: str
    tone: str
    is_ai_generated: bool
    is_approved_by_user: bool
    original_prompt: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)

class AISuggestionRequest(BaseModel):
    intent_description: str = Field(min_length=3, max_length=1000)
    target_language: str = Field(default="en", pattern=LANGUAGE_PATTERN)
    tone: str = Field(default="polite", pattern="^(polite|formal|friendly|urgent)$")
    recipient_name: Optional[str] = None

class AISuggestionResponse(BaseModel):
    suggested_title: str
    suggested_content: str
    language: str
    tone: str
    character_count: int
    estimated_audio_duration_seconds: float
    ai_provider: Optional[str] = None
    provider_note: Optional[str] = None
