import uuid
from typing import Optional
from fastapi import HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models.intelligence import Notification


async def create_notification(
    db: AsyncSession,
    *,
    user_id: int,
    notif_type: str,
    title: str,
    message: str,
    reference_type: Optional[str] = None,
    reference_id: Optional[str] = None,
    commit: bool = True,
) -> Notification:
    item = Notification(
        user_id=user_id,
        type=notif_type,
        title=title[:200],
        message=message,
        is_read=False,
        reference_type=reference_type,
        reference_id=reference_id,
    )
    db.add(item)
    if commit:
        await db.commit()
        await db.refresh(item)
    else:
        await db.flush()
    return item


async def list_notifications(
    db: AsyncSession,
    *,
    user_id: int,
    skip: int = 0,
    limit: int = 20,
    unread_only: bool = False,
):
    base = select(Notification).where(Notification.user_id == user_id)
    if unread_only:
        base = base.where(Notification.is_read.is_(False))

    items_res = await db.execute(
        base.order_by(Notification.created_at.desc()).offset(skip).limit(limit)
    )
    total_res = await db.execute(select(func.count()).select_from(base.subquery()))
    unread_res = await db.execute(
        select(func.count(Notification.id)).where(
            Notification.user_id == user_id,
            Notification.is_read.is_(False),
        )
    )
    return (
        list(items_res.scalars().all()),
        int(total_res.scalar() or 0),
        int(unread_res.scalar() or 0),
    )


async def mark_notification_read(
    db: AsyncSession,
    *,
    user_id: int,
    notification_id: uuid.UUID,
) -> Notification:
    res = await db.execute(
        select(Notification).where(
            Notification.id == notification_id,
            Notification.user_id == user_id,
        )
    )
    item = res.scalars().first()
    if not item:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Notification not found")
    item.is_read = True
    await db.commit()
    await db.refresh(item)
    return item


async def mark_all_notifications_read(db: AsyncSession, *, user_id: int) -> int:
    res = await db.execute(
        update(Notification)
        .where(Notification.user_id == user_id, Notification.is_read.is_(False))
        .values(is_read=True)
    )
    await db.commit()
    return int(res.rowcount or 0)
