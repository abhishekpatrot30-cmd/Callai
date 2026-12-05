import uuid
from typing import List
from fastapi import APIRouter, Depends, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.schemas.saas import (
    CustomerCategoryCreate,
    CustomerCategoryResponse,
    WorkspaceAnalyticsResponse,
    WorkspaceCreate,
    WorkspaceMemberAdd,
    WorkspaceMemberResponse,
    WorkspaceResponse,
)
from backend.app.services.workspace_service import (
    add_workspace_member,
    create_workspace_category,
    create_workspace_with_owner,
    list_user_workspaces,
    list_workspace_categories,
    get_workspace_analytics,
)

router = APIRouter()


@router.get("", response_model=List[WorkspaceResponse])
@router.get("/", response_model=List[WorkspaceResponse], include_in_schema=False)
async def list_workspaces(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_user_workspaces(db, current_user.id)


@router.post("", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=WorkspaceResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
async def create_workspace(
    payload: WorkspaceCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_workspace_with_owner(db, current_user, payload)


@router.post("/{workspace_id}/members", response_model=WorkspaceMemberResponse, status_code=status.HTTP_201_CREATED)
async def invite_member(
    workspace_id: uuid.UUID,
    payload: WorkspaceMemberAdd,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await add_workspace_member(db, workspace_id=workspace_id, actor=current_user, payload=payload)


@router.get("/{workspace_id}/categories", response_model=List[CustomerCategoryResponse])
async def list_categories(
    workspace_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await list_workspace_categories(db, workspace_id=workspace_id, user_id=current_user.id)


@router.post("/{workspace_id}/categories", response_model=CustomerCategoryResponse, status_code=status.HTTP_201_CREATED)
async def add_category(
    workspace_id: uuid.UUID,
    payload: CustomerCategoryCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await create_workspace_category(db, workspace_id=workspace_id, user_id=current_user.id, payload=payload)


@router.get("/{workspace_id}/analytics", response_model=WorkspaceAnalyticsResponse)
async def workspace_analytics(
    workspace_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_workspace_analytics(db, workspace_id=workspace_id, user_id=current_user.id)
