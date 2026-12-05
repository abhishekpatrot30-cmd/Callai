import uuid
from typing import List
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.models.automation import Automation
from backend.app.models.call import CallLog, CallStatus
from backend.app.models.saas import CustomerCategory, Workspace, WorkspaceMember
from backend.app.models.user import User
from backend.app.schemas.saas import (
    CustomerCategoryCreate,
    WorkspaceAnalyticsResponse,
    WorkspaceCreate,
    WorkspaceMemberAdd,
)


async def require_workspace_member(
    db: AsyncSession,
    workspace_id: uuid.UUID,
    user_id: int,
    allowed_roles: tuple[str, ...] = ("OWNER", "ADMIN", "MEMBER"),
) -> tuple[Workspace, WorkspaceMember]:
    res = await db.execute(select(Workspace).where(Workspace.id == workspace_id))
    ws = res.scalars().first()
    if not ws:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    m_res = await db.execute(
        select(WorkspaceMember).where(
            WorkspaceMember.workspace_id == workspace_id,
            WorkspaceMember.user_id == user_id,
        )
    )
    member = m_res.scalars().first()
    if not member:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Workspace not found")

    if member.role not in allowed_roles:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient workspace role")

    return ws, member


async def list_user_workspaces(db: AsyncSession, user_id: int) -> List[Workspace]:
    res = await db.execute(
        select(Workspace)
        .join(WorkspaceMember, WorkspaceMember.workspace_id == Workspace.id)
        .where(WorkspaceMember.user_id == user_id)
        .order_by(Workspace.created_at.desc())
    )
    return list(res.scalars().all())


async def create_workspace_with_owner(
    db: AsyncSession,
    owner: User,
    payload: WorkspaceCreate,
) -> Workspace:
    ws = Workspace(
        owner_user_id=owner.id,
        name=payload.name.strip(),
        mode=payload.mode,
        default_language=payload.default_language,
        timezone=payload.timezone,
        is_active=True,
    )
    db.add(ws)
    await db.flush()
    db.add(
        WorkspaceMember(
            workspace_id=ws.id,
            user_id=owner.id,
            role="OWNER",
            invited_by_user_id=owner.id,
        )
    )
    await db.commit()
    await db.refresh(ws)
    return ws


async def add_workspace_member(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    actor: User,
    payload: WorkspaceMemberAdd,
) -> WorkspaceMember:
    _, _ = await require_workspace_member(db, workspace_id, actor.id, allowed_roles=("OWNER", "ADMIN"))

    u_res = await db.execute(select(User).where(User.email == payload.email.strip().lower()))
    target_user = u_res.scalars().first()
    if not target_user:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User account not found")

    existing = (
        await db.execute(
            select(WorkspaceMember).where(
                WorkspaceMember.workspace_id == workspace_id,
                WorkspaceMember.user_id == target_user.id,
            )
        )
    ).scalars().first()
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="User is already a workspace member")

    member = WorkspaceMember(
        workspace_id=workspace_id,
        user_id=target_user.id,
        role=payload.role,
        invited_by_user_id=actor.id,
    )
    db.add(member)
    await db.commit()
    await db.refresh(member)
    return member


async def list_workspace_categories(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: int,
) -> List[CustomerCategory]:
    await require_workspace_member(db, workspace_id, user_id)
    res = await db.execute(
        select(CustomerCategory)
        .where(CustomerCategory.workspace_id == workspace_id)
        .order_by(CustomerCategory.created_at.desc())
    )
    return list(res.scalars().all())


async def create_workspace_category(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: int,
    payload: CustomerCategoryCreate,
) -> CustomerCategory:
    await require_workspace_member(db, workspace_id, user_id, allowed_roles=("OWNER", "ADMIN", "MEMBER"))
    cat = CustomerCategory(
        workspace_id=workspace_id,
        user_id=user_id,
        name=payload.name.strip(),
        description=payload.description.strip() if payload.description else None,
    )
    db.add(cat)
    await db.commit()
    await db.refresh(cat)
    return cat


async def get_workspace_analytics(
    db: AsyncSession,
    *,
    workspace_id: uuid.UUID,
    user_id: int,
) -> WorkspaceAnalyticsResponse:
    await require_workspace_member(db, workspace_id, user_id)

    member_ids_res = await db.execute(
        select(WorkspaceMember.user_id).where(WorkspaceMember.workspace_id == workspace_id)
    )
    member_ids = [r for r in member_ids_res.scalars().all()]

    cat_count = (
        await db.execute(select(func.count(CustomerCategory.id)).where(CustomerCategory.workspace_id == workspace_id))
    ).scalar() or 0
    auto_count = (
        await db.execute(select(func.count(Automation.id)).where(Automation.user_id.in_(member_ids)))
    ).scalar() or 0
    total_calls = (
        await db.execute(select(func.count(CallLog.id)).where(CallLog.user_id.in_(member_ids)))
    ).scalar() or 0
    comp_calls = (
        await db.execute(
            select(func.count(CallLog.id)).where(
                CallLog.user_id.in_(member_ids),
                CallLog.status == CallStatus.COMPLETED,
            )
        )
    ).scalar() or 0

    return WorkspaceAnalyticsResponse(
        workspace_id=workspace_id,
        member_count=len(member_ids),
        category_count=int(cat_count),
        total_automations=int(auto_count),
        total_calls=int(total_calls),
        completed_calls=int(comp_calls),
    )
