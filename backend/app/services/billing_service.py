from datetime import datetime, timedelta, timezone
from typing import List, Optional
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.models.saas import Subscription, SubscriptionPlan, UsageLedger
from backend.app.schemas.saas import SubscriptionPlanUpdate, UsageSummaryResponse


DEFAULT_PLAN_SEEDS = [
    {
        "code": "free",
        "name": "Free Starter",
        "monthly_price_inr": 0,
        "monthly_call_minutes_limit": 60,
        "monthly_ai_tokens_limit": 100000,
        "monthly_stt_seconds_limit": 1800,
        "monthly_tts_chars_limit": 50000,
        "storage_mb_limit": 100,
    },
    {
        "code": "pro",
        "name": "Pro Assistant",
        "monthly_price_inr": 799,
        "monthly_call_minutes_limit": 600,
        "monthly_ai_tokens_limit": 1000000,
        "monthly_stt_seconds_limit": 18000,
        "monthly_tts_chars_limit": 500000,
        "storage_mb_limit": 1024,
    },
    {
        "code": "business",
        "name": "Business Team",
        "monthly_price_inr": 2499,
        "monthly_call_minutes_limit": 3000,
        "monthly_ai_tokens_limit": 5000000,
        "monthly_stt_seconds_limit": 90000,
        "monthly_tts_chars_limit": 2500000,
        "storage_mb_limit": 10240,
    },
]


async def ensure_default_plans(db: AsyncSession) -> List[SubscriptionPlan]:
    res = await db.execute(select(SubscriptionPlan).order_by(SubscriptionPlan.monthly_price_inr.asc()))
    plans = list(res.scalars().all())
    if plans:
        return plans

    for spec in DEFAULT_PLAN_SEEDS:
        db.add(SubscriptionPlan(**spec, is_active=True))
    await db.commit()

    res = await db.execute(select(SubscriptionPlan).order_by(SubscriptionPlan.monthly_price_inr.asc()))
    return list(res.scalars().all())


async def get_or_create_user_subscription(db: AsyncSession, user_id: int) -> Subscription:
    await ensure_default_plans(db)
    res = await db.execute(
        select(Subscription)
        .options(selectinload(Subscription.plan))
        .where(Subscription.user_id == user_id)
    )
    sub = res.scalars().first()
    if sub:
        return sub

    free_plan = (
        await db.execute(select(SubscriptionPlan).where(SubscriptionPlan.code == "free"))
    ).scalars().first()
    if not free_plan:
        free_plan = (await db.execute(select(SubscriptionPlan).limit(1))).scalars().first()

    now = datetime.now(timezone.utc)
    sub = Subscription(
        user_id=user_id,
        plan_id=free_plan.id,
        status="ACTIVE",
        auto_renew=True,
        started_at=now,
        current_period_end=now + timedelta(days=30),
    )
    db.add(sub)
    await db.commit()
    res = await db.execute(
        select(Subscription)
        .options(selectinload(Subscription.plan))
        .where(Subscription.id == sub.id)
    )
    return res.scalars().first()


async def select_user_plan(
    db: AsyncSession,
    *,
    user_id: int,
    plan_code: str,
    allow_paid_activation: bool = False,
) -> Subscription:
    await ensure_default_plans(db)
    plan = (
        await db.execute(
            select(SubscriptionPlan).where(
                SubscriptionPlan.code == plan_code.strip().lower(),
                SubscriptionPlan.is_active.is_(True),
            )
        )
    ).scalars().first()
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Subscription plan not found")

    if plan.monthly_price_inr > 0 and not allow_paid_activation:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=(
                f"Plan '{plan.name}' requires payment verification or administrator activation "
                "(payment provider checkout must be configured before self-serve paid billing)."
            ),
        )

    sub = await get_or_create_user_subscription(db, user_id)
    now = datetime.now(timezone.utc)
    sub.plan_id = plan.id
    sub.status = "ACTIVE"
    sub.started_at = now
    sub.current_period_end = now + timedelta(days=30)
    await db.commit()
    res = await db.execute(
        select(Subscription)
        .options(selectinload(Subscription.plan))
        .where(Subscription.id == sub.id)
    )
    return res.scalars().first()


async def update_plan_config(
    db: AsyncSession,
    *,
    plan_code: str,
    payload: SubscriptionPlanUpdate,
) -> SubscriptionPlan:
    await ensure_default_plans(db)
    plan = (
        await db.execute(select(SubscriptionPlan).where(SubscriptionPlan.code == plan_code.strip().lower()))
    ).scalars().first()
    if not plan:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Plan not found")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(plan, k, v)
    await db.commit()
    await db.refresh(plan)
    return plan


async def record_usage(
    db: AsyncSession,
    *,
    user_id: int,
    metric_type: str,
    quantity: float,
    reference_type: Optional[str] = None,
    reference_id: Optional[str] = None,
    commit: bool = True,
) -> UsageLedger:
    entry = UsageLedger(
        user_id=user_id,
        metric_type=metric_type,
        quantity=float(quantity),
        reference_type=reference_type,
        reference_id=reference_id,
    )
    db.add(entry)
    if commit:
        await db.commit()
        await db.refresh(entry)
    else:
        await db.flush()
    return entry


async def _sum_period_metric(
    db: AsyncSession,
    *,
    user_id: int,
    metric_type: str,
    period_start: datetime,
) -> float:
    total = (
        await db.execute(
            select(func.coalesce(func.sum(UsageLedger.quantity), 0.0)).where(
                UsageLedger.user_id == user_id,
                UsageLedger.metric_type == metric_type,
                UsageLedger.created_at >= period_start,
            )
        )
    ).scalar()
    return float(total or 0.0)


async def check_entitlement(
    db: AsyncSession,
    *,
    user_id: int,
    metric_type: str,
    additional_quantity: float = 0.0,
) -> None:
    sub = await get_or_create_user_subscription(db, user_id)
    plan = sub.plan
    if sub.status != "ACTIVE":
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail="Active subscription is required for this operation.",
        )

    period_start = sub.started_at
    if period_start.tzinfo is None:
        period_start = period_start.replace(tzinfo=timezone.utc)

    current = await _sum_period_metric(db, user_id=user_id, metric_type=metric_type, period_start=period_start)
    projected = current + float(additional_quantity)

    limit_map = {
        "ai_tokens": float(plan.monthly_ai_tokens_limit),
        "stt_seconds": float(plan.monthly_stt_seconds_limit),
        "tts_chars": float(plan.monthly_tts_chars_limit),
        "call_seconds": float(plan.monthly_call_minutes_limit * 60),
        "storage_bytes": float(plan.storage_mb_limit * 1024 * 1024),
    }
    limit_val = limit_map.get(metric_type)
    if limit_val is not None and projected > limit_val:
        raise HTTPException(
            status_code=status.HTTP_402_PAYMENT_REQUIRED,
            detail=f"Plan quota exceeded for '{metric_type}' on {plan.name}. Upgrade plan to continue.",
        )


async def get_usage_summary(db: AsyncSession, *, user_id: int) -> UsageSummaryResponse:
    sub = await get_or_create_user_subscription(db, user_id)
    period_start = sub.started_at
    if period_start.tzinfo is None:
        period_start = period_start.replace(tzinfo=timezone.utc)

    agg_res = await db.execute(
        select(UsageLedger.metric_type, func.coalesce(func.sum(UsageLedger.quantity), 0.0))
        .where(UsageLedger.user_id == user_id, UsageLedger.created_at >= period_start)
        .group_by(UsageLedger.metric_type)
    )
    totals = {m: float(q or 0.0) for m, q in agg_res.all()}

    recent_res = await db.execute(
        select(UsageLedger)
        .where(UsageLedger.user_id == user_id)
        .order_by(UsageLedger.created_at.desc())
        .limit(20)
    )

    return UsageSummaryResponse(
        plan=sub.plan,
        period_start=period_start,
        ai_tokens_used=round(totals.get("ai_tokens", 0.0), 1),
        stt_seconds_used=round(totals.get("stt_seconds", 0.0), 1),
        tts_chars_used=round(totals.get("tts_chars", 0.0), 1),
        call_minutes_used=round(totals.get("call_seconds", 0.0) / 60.0, 2),
        telephony_calls_used=int(totals.get("telephony_calls", 0.0)),
        storage_mb_used=round(totals.get("storage_bytes", 0.0) / (1024.0 * 1024.0), 3),
        recent_entries=list(recent_res.scalars().all()),
    )
