from datetime import datetime, timezone
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, status, Query
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, and_, or_
from sqlalchemy.orm import selectinload

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.models.contact import Contact
from backend.app.models.message import Message
from backend.app.models.audio import AudioAsset
from backend.app.models.call import CallSchedule, CallLog, CallStatus
from backend.app.schemas.dashboard import (
    DashboardOverviewResponse,
    DashboardStatistics,
    UpcomingCallItem,
    RecentActivityItem,
    RecentContactItem,
    VoiceSummary
)

router = APIRouter()

def mask_phone_number(phone: Optional[str]) -> str:
    """Masks phone numbers for privacy, e.g. +91 98*** **210."""
    if not phone:
        return ""
    cleaned = phone.strip()
    if cleaned.startswith("+91") and len(cleaned) == 13:
        return f"+91 {cleaned[3:5]}*** **{cleaned[-3:]}"
    elif len(cleaned) >= 10:
        return f"{cleaned[:3]}*** **{cleaned[-3:]}"
    return cleaned

async def fetch_statistics(db: AsyncSession, user_id: int) -> DashboardStatistics:
    # 1. Total contacts owned by this user
    contact_cnt = await db.execute(
        select(func.count(Contact.id)).where(Contact.user_id == user_id)
    )
    total_contacts = contact_cnt.scalar() or 0

    # 2. Upcoming scheduled calls pending dispatch
    sched_cnt = await db.execute(
        select(func.count(CallSchedule.id)).where(
            CallSchedule.user_id == user_id,
            CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING])
        )
    )
    upcoming_calls = sched_cnt.scalar() or 0

    # 3. Completed calls and duration
    comp_res = await db.execute(
        select(func.count(CallLog.id), func.sum(CallLog.duration_seconds)).where(
            CallLog.user_id == user_id,
            CallLog.status == CallStatus.COMPLETED
        )
    )
    comp_row = comp_res.first()
    completed_calls = comp_row[0] or 0
    total_seconds = comp_row[1] or 0.0

    # 4. Failed calls
    failed_cnt = await db.execute(
        select(func.count(CallLog.id)).where(
            CallLog.user_id == user_id,
            CallLog.status == CallStatus.FAILED
        )
    )
    failed_calls = failed_cnt.scalar() or 0

    total_calls = completed_calls + failed_calls
    success_rate = round((completed_calls / total_calls * 100.0), 1) if total_calls > 0 else 0.0

    return DashboardStatistics(
        total_contacts=total_contacts,
        upcoming_calls=upcoming_calls,
        completed_calls=completed_calls,
        failed_calls=failed_calls,
        total_calls=total_calls,
        success_rate_percent=success_rate,
        total_duration_minutes=round(total_seconds / 60.0, 1)
    )

async def fetch_upcoming_calls(db: AsyncSession, user_id: int, limit: int = 10) -> List[UpcomingCallItem]:
    res = await db.execute(
        select(CallSchedule)
        .options(selectinload(CallSchedule.contact), selectinload(CallSchedule.message))
        .where(
            CallSchedule.user_id == user_id,
            CallSchedule.status.in_([CallStatus.SCHEDULED, CallStatus.QUEUED, CallStatus.INITIATING])
        )
        .order_by(CallSchedule.scheduled_time.asc())
        .limit(limit)
    )
    schedules = res.scalars().all()
    
    items: List[UpcomingCallItem] = []
    for s in schedules:
        c_name = s.contact.name if s.contact else "Unknown Contact"
        c_phone = mask_phone_number(s.contact.phone if s.contact else "")
        m_title = s.message.title if s.message else None
        m_preview = None
        if s.message and s.message.content:
            m_preview = (s.message.content[:75] + "...") if len(s.message.content) > 75 else s.message.content
        else:
            m_preview = None
            
        items.append(
            UpcomingCallItem(
                id=s.id,
                contact_id=s.contact_id,
                contact_name=c_name,
                contact_phone_masked=c_phone,
                message_id=s.message_id,
                message_title=m_title,
                message_preview=m_preview,
                scheduled_time=s.scheduled_time,
                timezone=s.timezone or "Asia/Kolkata",
                language=s.language or "en",
                voice_identifier=s.voice_identifier or "alloy",
                status=s.status,
                can_cancel=s.status in [CallStatus.SCHEDULED, CallStatus.QUEUED]
            )
        )
    return items

async def fetch_recent_activity(db: AsyncSession, user_id: int, limit: int = 10) -> List[RecentActivityItem]:
    all_events: List[RecentActivityItem] = []

    # 1. Call Logs (Completed / Failed)
    logs_res = await db.execute(
        select(CallLog)
        .options(selectinload(CallLog.contact))
        .where(CallLog.user_id == user_id)
        .order_by(CallLog.created_at.desc())
        .limit(limit)
    )
    for log in logs_res.scalars().all():
        recipient = log.contact.name if log.contact else mask_phone_number(log.recipient_phone)
        if log.status == CallStatus.COMPLETED:
            all_events.append(
                RecentActivityItem(
                    id=f"call-log-{log.id}",
                    activity_type="CALL_COMPLETED",
                    title="Call Completed",
                    description=f"Call to {recipient} completed ({int(log.duration_seconds)}s)",
                    timestamp=log.created_at,
                    metadata={"duration": log.duration_seconds, "status": "COMPLETED"}
                )
            )
        elif log.status == CallStatus.FAILED:
            all_events.append(
                RecentActivityItem(
                    id=f"call-log-{log.id}",
                    activity_type="CALL_FAILED",
                    title="Call Failed",
                    description=f"Call to {recipient} failed: {log.failure_reason or 'No answer / unreachable'}",
                    timestamp=log.created_at,
                    metadata={"reason": log.failure_reason, "status": "FAILED"}
                )
            )

    # 2. Call Schedules (Scheduled or Cancelled)
    sched_res = await db.execute(
        select(CallSchedule)
        .options(selectinload(CallSchedule.contact))
        .where(CallSchedule.user_id == user_id)
        .order_by(CallSchedule.created_at.desc())
        .limit(limit)
    )
    for s in sched_res.scalars().all():
        contact_name = s.contact.name if s.contact else "contact"
        if s.status == CallStatus.CANCELLED:
            all_events.append(
                RecentActivityItem(
                    id=f"call-sched-cancel-{s.id}",
                    activity_type="CALL_CANCELLED",
                    title="Call Cancelled",
                    description=f"Scheduled call to {contact_name} was cancelled",
                    timestamp=s.updated_at or s.created_at,
                    metadata={"schedule_id": s.id}
                )
            )
        else:
            time_str = s.scheduled_time.strftime("%b %d, %I:%M %p")
            all_events.append(
                RecentActivityItem(
                    id=f"call-sched-{s.id}",
                    activity_type="CALL_SCHEDULED",
                    title="Call Scheduled",
                    description=f"Call scheduled for {contact_name} on {time_str}",
                    timestamp=s.created_at,
                    metadata={"schedule_id": s.id, "scheduled_time": s.scheduled_time.isoformat()}
                )
            )

    # 3. Messages Created
    msg_res = await db.execute(
        select(Message)
        .where(Message.user_id == user_id)
        .order_by(Message.created_at.desc())
        .limit(limit)
    )
    for m in msg_res.scalars().all():
        all_events.append(
            RecentActivityItem(
                id=f"msg-{m.id}",
                activity_type="MESSAGE_CREATED",
                title="AI Message Drafted" if m.is_ai_generated else "Message Created",
                description=f"\"{m.title}\" ({m.language.upper()}, {m.tone})",
                timestamp=m.created_at,
                metadata={"language": m.language, "is_ai": m.is_ai_generated}
            )
        )

    # 4. Audio Assets
    audio_res = await db.execute(
        select(AudioAsset)
        .where(AudioAsset.user_id == user_id)
        .order_by(AudioAsset.created_at.desc())
        .limit(limit)
    )
    for a in audio_res.scalars().all():
        all_events.append(
            RecentActivityItem(
                id=f"audio-{a.id}",
                activity_type="AUDIO_RECORDED" if a.is_user_recording else "AUDIO_GENERATED",
                title="Voice Recording Saved" if a.is_user_recording else "AI Audio Synthesized",
                description=f"\"{a.title}\" ({round(a.duration_seconds, 1)}s)",
                timestamp=a.created_at,
                metadata={"duration": a.duration_seconds}
            )
        )

    # 5. Contacts Added
    contact_res = await db.execute(
        select(Contact)
        .where(Contact.user_id == user_id)
        .order_by(Contact.created_at.desc())
        .limit(limit)
    )
    for c in contact_res.scalars().all():
        all_events.append(
            RecentActivityItem(
                id=f"contact-{c.id}",
                activity_type="CONTACT_ADDED",
                title="Contact Added",
                description=f"Added {c.name} ({mask_phone_number(c.phone)})",
                timestamp=c.created_at,
                metadata={"contact_id": c.id}
            )
        )

    # Sort unified timeline by timestamp descending
    all_events.sort(key=lambda x: x.timestamp, reverse=True)
    return all_events[:limit]

async def fetch_recent_contacts(db: AsyncSession, user_id: int, limit: int = 5) -> List[RecentContactItem]:
    res = await db.execute(
        select(Contact)
        .where(Contact.user_id == user_id)
        .order_by(Contact.created_at.desc())
        .limit(limit)
    )
    contacts = res.scalars().all()
    return [
        RecentContactItem(
            id=c.id,
            name=c.name,
            phone_masked=mask_phone_number(c.phone),
            email=c.email,
            relationship_type=c.relationship_type or "personal",
            preferred_language=c.preferred_language or "en",
            created_at=c.created_at
        )
        for c in contacts
    ]

async def fetch_voice_summary(db: AsyncSession, current_user: User) -> VoiceSummary:
    audio_cnt = await db.execute(
        select(func.count(AudioAsset.id)).where(AudioAsset.user_id == current_user.id)
    )
    total_assets = audio_cnt.scalar() or 0

    return VoiceSummary(
        preferred_voice=current_user.preferred_voice or "alloy",
        preferred_language=current_user.preferred_language or "en",
        total_audio_assets=total_assets,
        has_voice_assets=total_assets > 0,
        available_voices_count=5
    )

@router.get("/overview", response_model=DashboardOverviewResponse)
async def get_dashboard_overview(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Consolidated authenticated overview endpoint for CallMate AI dashboard.
    Strictly queries records owned by current_user.id. Zero fake data.
    """
    stats = await fetch_statistics(db, current_user.id)
    upcoming = await fetch_upcoming_calls(db, current_user.id, limit=6)
    activity = await fetch_recent_activity(db, current_user.id, limit=10)
    contacts = await fetch_recent_contacts(db, current_user.id, limit=5)
    voice = await fetch_voice_summary(db, current_user)

    return DashboardOverviewResponse(
        statistics=stats,
        upcoming_calls=upcoming,
        recent_activity=activity,
        recent_contacts=contacts,
        voice_summary=voice
    )

@router.get("/statistics", response_model=DashboardStatistics)
async def get_dashboard_statistics(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Returns database calculated statistics for the authenticated user."""
    return await fetch_statistics(db, current_user.id)

@router.get("/upcoming-calls", response_model=List[UpcomingCallItem])
async def get_upcoming_calls(
    limit: int = Query(10, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Returns upcoming scheduled calls with masked phone numbers."""
    return await fetch_upcoming_calls(db, current_user.id, limit=limit)

@router.get("/recent-activity", response_model=List[RecentActivityItem])
async def get_recent_activity(
    limit: int = Query(15, ge=1, le=50),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Returns real recent activity timeline for the authenticated user."""
    return await fetch_recent_activity(db, current_user.id, limit=limit)

@router.get("/recent-contacts", response_model=List[RecentContactItem])
async def get_recent_contacts(
    limit: int = Query(5, ge=1, le=20),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Returns recently added contacts for the authenticated user."""
    return await fetch_recent_contacts(db, current_user.id, limit=limit)

