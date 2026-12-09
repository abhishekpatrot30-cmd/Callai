from datetime import datetime, timedelta, timezone
from typing import List
from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.models.call import CallLog, CallStatus, CallSchedule
from backend.app.schemas.analytics import (
    AnalyticsSummaryResponse,
    StatusCount,
    LanguageDistribution,
    TrendPoint
)

router = APIRouter()

@router.get("/summary", response_model=AnalyticsSummaryResponse)
async def get_analytics_summary(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Generates authentic analytics directly from the user's call history."""
    # Total calls and average duration
    total_calls_res = await db.execute(
        select(func.count(CallLog.id), func.avg(CallLog.duration_seconds)).where(
            CallLog.user_id == current_user.id
        )
    )
    row = total_calls_res.first()
    total_calls = row[0] or 0
    avg_duration = round(float(row[1] or 0.0), 1)

    # Completed calls for rate
    comp_res = await db.execute(
        select(func.count(CallLog.id)).where(
            CallLog.user_id == current_user.id,
            CallLog.status == CallStatus.COMPLETED
        )
    )
    completed_calls = comp_res.scalar() or 0
    completion_rate = round((completed_calls / total_calls * 100.0), 1) if total_calls > 0 else 0.0

    # Status distribution
    status_query = await db.execute(
        select(CallLog.status, func.count(CallLog.id))
        .where(CallLog.user_id == current_user.id)
        .group_by(CallLog.status)
    )
    status_distribution = [
        StatusCount(status=str(st), count=cnt)
        for st, cnt in status_query.all()
    ]

    # Language distribution from schedules
    lang_query = await db.execute(
        select(CallSchedule.language, func.count(CallSchedule.id))
        .where(CallSchedule.user_id == current_user.id)
        .group_by(CallSchedule.language)
    )
    language_distribution = [
        LanguageDistribution(language=lg or "en", count=cnt)
        for lg, cnt in lang_query.all()
    ]
    if not language_distribution:
        language_distribution = [LanguageDistribution(language="en", count=0)]

    # Activity trend over past 7 days (2 batched range queries instead of 21 sequential queries)
    now = datetime.now(timezone.utc)
    start_day = now - timedelta(days=6)
    window_start = datetime(
        start_day.year, start_day.month, start_day.day, 0, 0, 0, tzinfo=timezone.utc
    )

    logs_window_res = await db.execute(
        select(CallLog.status, CallLog.created_at).where(
            CallLog.user_id == current_user.id,
            CallLog.created_at >= window_start,
        )
    )
    sched_window_res = await db.execute(
        select(CallSchedule.created_at).where(
            CallSchedule.user_id == current_user.id,
            CallSchedule.created_at >= window_start,
        )
    )

    completed_by_day = {}
    failed_by_day = {}
    for log_status, created_at in logs_window_res.all():
        if not created_at:
            continue
        day_key = created_at.strftime("%Y-%m-%d")
        if log_status == CallStatus.COMPLETED:
            completed_by_day[day_key] = completed_by_day.get(day_key, 0) + 1
        elif log_status == CallStatus.FAILED:
            failed_by_day[day_key] = failed_by_day.get(day_key, 0) + 1

    scheduled_by_day = {}
    for (created_at,) in sched_window_res.all():
        if not created_at:
            continue
        day_key = created_at.strftime("%Y-%m-%d")
        scheduled_by_day[day_key] = scheduled_by_day.get(day_key, 0) + 1

    trend = []
    for i in range(6, -1, -1):
        day_date = (now - timedelta(days=i)).strftime("%Y-%m-%d")
        trend.append(
            TrendPoint(
                date=day_date,
                calls_scheduled=scheduled_by_day.get(day_date, 0),
                calls_completed=completed_by_day.get(day_date, 0),
                calls_failed=failed_by_day.get(day_date, 0),
            )
        )

    return AnalyticsSummaryResponse(
        total_calls_all_time=total_calls,
        completion_rate_percent=completion_rate,
        average_duration_seconds=avg_duration,
        status_distribution=status_distribution,
        language_distribution=language_distribution,
        activity_trend=trend
    )
