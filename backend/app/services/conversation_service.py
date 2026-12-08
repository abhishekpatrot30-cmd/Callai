import uuid
from typing import List
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.models.assistant import Conversation
from backend.app.schemas.assistant import ConversationDetailResponse
from backend.app.services.assistant_service import _msg_to_response


async def list_user_conversations(db: AsyncSession, user_id: int, limit: int = 30) -> List[Conversation]:
    """Lists recent assistant conversation threads owned by the authenticated user."""
    res = await db.execute(
        select(Conversation)
        .where(Conversation.user_id == user_id)
        .order_by(Conversation.updated_at.desc())
        .limit(limit)
    )
    return list(res.scalars().all())


async def get_user_conversation_detail(
    db: AsyncSession,
    user_id: int,
    conversation_id: uuid.UUID,
) -> ConversationDetailResponse:
    """Returns a user-owned conversation and its ordered message log."""
    res = await db.execute(
        select(Conversation)
        .options(selectinload(Conversation.messages))
        .where(Conversation.id == conversation_id, Conversation.user_id == user_id)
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


async def delete_user_conversation(
    db: AsyncSession,
    user_id: int,
    conversation_id: uuid.UUID,
) -> None:
    """Deletes a conversation thread owned by the authenticated user."""
    res = await db.execute(
        select(Conversation).where(Conversation.id == conversation_id, Conversation.user_id == user_id)
    )
    conv = res.scalars().first()
    if not conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found")
    await db.delete(conv)
    await db.commit()
