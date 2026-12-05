from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.deps import get_current_admin, get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User, UserRole
from backend.app.schemas.saas import (
    SelectPlanRequest,
    SubscriptionPlanResponse,
    SubscriptionPlanUpdate,
    SubscriptionResponse,
)
from backend.app.services.billing_service import (
    ensure_default_plans,
    get_or_create_user_subscription,
    select_user_plan,
    update_plan_config,
)

router = APIRouter()


@router.get("/plans", response_model=List[SubscriptionPlanResponse])
async def list_subscription_plans(
    db: AsyncSession = Depends(get_db),
):
    return await ensure_default_plans(db)


@router.get("/me", response_model=SubscriptionResponse)
async def get_my_subscription(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_or_create_user_subscription(db, current_user.id)


@router.post("/select-plan", response_model=SubscriptionResponse)
async def choose_subscription_plan(
    payload: SelectPlanRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    # Only administrators can activate paid tiers without a live payment webhook
    allow_paid = current_user.role in (UserRole.ADMIN, UserRole.SUPERADMIN)
    return await select_user_plan(
        db,
        user_id=current_user.id,
        plan_code=payload.plan_code,
        allow_paid_activation=allow_paid,
    )


@router.put("/plans/{plan_code}", response_model=SubscriptionPlanResponse)
async def configure_plan(
    plan_code: str,
    payload: SubscriptionPlanUpdate,
    admin: User = Depends(get_current_admin),
    db: AsyncSession = Depends(get_db),
):
    return await update_plan_config(db, plan_code=plan_code, payload=payload)
