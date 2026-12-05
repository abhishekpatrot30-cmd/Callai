import uuid
from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models.intelligence import AssistantMemory
from backend.app.schemas.intelligence import AssistantMemoryCreate, AssistantMemoryUpdate


async def list_user_memories(
    db: AsyncSession,
    user_id: int,
    active_only: bool = False,
) -> List[AssistantMemory]:
    stmt = select(AssistantMemory).where(
        AssistantMemory.user_id == user_id,
        AssistantMemory.approved_by_user.is_(True),
    )
    if active_only:
        stmt = stmt.where(AssistantMemory.is_active.is_(True))
    res = await db.execute(stmt.order_by(AssistantMemory.updated_at.desc()))
    return list(res.scalars().all())


async def create_user_memory(
    db: AsyncSession,
    user_id: int,
    payload: AssistantMemoryCreate,
) -> AssistantMemory:
    if not payload.approved_by_user:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only explicitly user-approved instructions or notes may be saved as assistant memory.",
        )

    memory = AssistantMemory(
        user_id=user_id,
        category=payload.category,
        memory_key=payload.memory_key.strip(),
        content=payload.content.strip(),
        approved_by_user=True,
        is_active=True,
    )
    db.add(memory)
    await db.commit()
    await db.refresh(memory)
    return memory


async def update_user_memory(
    db: AsyncSession,
    user_id: int,
    memory_id: uuid.UUID,
    payload: AssistantMemoryUpdate,
) -> AssistantMemory:
    res = await db.execute(
        select(AssistantMemory).where(
            AssistantMemory.id == memory_id,
            AssistantMemory.user_id == user_id,
        )
    )
    memory = res.scalars().first()
    if not memory:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory item not found")

    for field, value in payload.model_dump(exclude_unset=True).items():
        if isinstance(value, str):
            value = value.strip()
        setattr(memory, field, value)

    await db.commit()
    await db.refresh(memory)
    return memory


async def delete_user_memory(
    db: AsyncSession,
    user_id: int,
    memory_id: uuid.UUID,
) -> None:
    res = await db.execute(
        select(AssistantMemory).where(
            AssistantMemory.id == memory_id,
            AssistantMemory.user_id == user_id,
        )
    )
    memory = res.scalars().first()
    if not memory:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Memory item not found")
    await db.delete(memory)
    await db.commit()
