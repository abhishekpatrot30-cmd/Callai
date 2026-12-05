import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from backend.app.api.deps import get_current_user
from backend.app.core.config import settings
from backend.app.core.database import get_db
from backend.app.models.audio import AudioAsset
from backend.app.models.automation import (
    Automation,
    AutomationFrequency,
    AutomationJob,
    AutomationJobStatus,
    AutomationStatus,
)
from backend.app.models.call import CallLog, CallSchedule, CallStatus
from backend.app.models.consent import ConsentRecord
from backend.app.models.contact import Contact
from backend.app.models.message import Message
from backend.app.models.user import User
from backend.app.schemas.automation import (
    AutomationApproveRequest,
    AutomationCreate,
    AutomationJobListResponse,
    AutomationJobResponse,
    AutomationJobRetryRequest,
    AutomationListResponse,
    AutomationMetricsResponse,
    AutomationResponse,
    AutomationWorkerMetricsResponse,
)
from backend.app.services.audit_service import AuditService
from backend.app.services.automation_service import (
    check_outbound_consent_not_revoked,
    compute_next_run_utc,
    ensure_pending_job_for_automation,
    ensure_utc,
    validate_dialable_phone,
)
from backend.app.worker.automation_worker import WORKER_RUNTIME_METRICS, enqueue_automation_job

router = APIRouter()


def _automation_load_options():
    return (
        selectinload(Automation.contact),
        selectinload(Automation.message),
    )


async def _get_owned_automation(
    db: AsyncSession,
    automation_id: uuid.UUID,
    user_id: int,
) -> Automation:
    res = await db.execute(
        select(Automation)
        .options(*_automation_load_options())
        .where(Automation.id == automation_id, Automation.user_id == user_id)
    )
    automation = res.scalars().first()
    if not automation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Automation not found")
    return automation


@router.post("", response_model=AutomationResponse, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=AutomationResponse, status_code=status.HTTP_201_CREATED, include_in_schema=False)
async def create_automation(
    automation_in: AutomationCreate,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Creates a user-owned automation rule after verifying contact, phone, ownership, consent, and uniqueness."""
    # 1. Verify Contact ownership & dialable phone
    c_res = await db.execute(
        select(Contact).where(
            Contact.id == automation_in.contact_id,
            Contact.user_id == current_user.id,
        )
    )
    contact = c_res.scalars().first()
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Contact not found")

    dialable_phone = validate_dialable_phone(contact.phone)

    # 2. Verify optional Message ownership
    if automation_in.message_id is not None:
        m_res = await db.execute(
            select(Message).where(
                Message.id == automation_in.message_id,
                Message.user_id == current_user.id,
            )
        )
        if not m_res.scalars().first():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")

    # 3. Verify optional AudioAsset ownership
    if automation_in.audio_asset_id is not None:
        a_res = await db.execute(
            select(AudioAsset).where(
                AudioAsset.id == automation_in.audio_asset_id,
                AudioAsset.user_id == current_user.id,
            )
        )
        if not a_res.scalars().first():
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Audio asset not found")

    # 4. Enforce non-revoked consent and explicit consent ownership
    latest_consent = await check_outbound_consent_not_revoked(
        db=db,
        user_id=current_user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
        explicit_consent_id=automation_in.consent_record_id,
    )

    # 5. Prevent duplicate idempotency key for this user
    if automation_in.idempotency_key:
        idem_res = await db.execute(
            select(Automation).where(
                Automation.user_id == current_user.id,
                Automation.idempotency_key == automation_in.idempotency_key,
            )
        )
        if idem_res.scalars().first():
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="An automation with this idempotency key already exists.",
            )

    # 6. Prevent duplicate active/paused automation for same contact & schedule window
    dup_res = await db.execute(
        select(Automation).where(
            Automation.user_id == current_user.id,
            Automation.contact_id == contact.id,
            Automation.frequency == automation_in.frequency,
            Automation.run_time_hour == automation_in.run_time_hour,
            Automation.run_time_minute == automation_in.run_time_minute,
            Automation.status.in_([AutomationStatus.ACTIVE, AutomationStatus.PAUSED]),
            Automation.start_at >= automation_in.start_at - timedelta(seconds=59),
            Automation.start_at <= automation_in.start_at + timedelta(seconds=59),
        )
    )
    if dup_res.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A matching automation is already configured for this contact and schedule.",
        )

    now = datetime.now(timezone.utc)
    if automation_in.frequency == AutomationFrequency.ONCE and automation_in.start_at < now - timedelta(minutes=2):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="One-time automation start_at must be in the future.",
        )

    next_run_utc = compute_next_run_utc(
        frequency=automation_in.frequency,
        start_at_utc=automation_in.start_at,
        timezone_name=automation_in.timezone,
        run_hour=automation_in.run_time_hour,
        run_minute=automation_in.run_time_minute,
        days_of_week=automation_in.days_of_week,
        day_of_month=automation_in.day_of_month,
        end_at_utc=automation_in.end_at,
        reference_utc=now - timedelta(minutes=2) if automation_in.frequency == AutomationFrequency.ONCE else now,
    )
    if next_run_utc is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No upcoming execution window falls before end_at.",
        )

    confirmed = bool(automation_in.confirm_execution)
    consent_id_to_link = automation_in.consent_record_id or (latest_consent.id if latest_consent else None)

    if confirmed and consent_id_to_link is None:
        consent_entry = ConsentRecord(
            user_id=current_user.id,
            contact_id=contact.id,
            phone_number=dialable_phone,
            consent_type="OUTBOUND_AI_CALL",
            status="GRANTED",
            consent_channel="WEB_PORTAL",
            ip_address=request.client.host if request.client else None,
            proof_notes=f"User confirmed outbound AI automation '{automation_in.name}'",
        )
        db.add(consent_entry)
        await db.flush()
        consent_id_to_link = consent_entry.id

    automation = Automation(
        user_id=current_user.id,
        contact_id=contact.id,
        message_id=automation_in.message_id,
        audio_asset_id=automation_in.audio_asset_id,
        consent_record_id=consent_id_to_link,
        name=automation_in.name.strip(),
        description=automation_in.description,
        frequency=automation_in.frequency,
        status=AutomationStatus.ACTIVE if confirmed else AutomationStatus.PAUSED,
        timezone=automation_in.timezone,
        language=automation_in.language,
        voice_identifier=automation_in.voice_identifier,
        start_at=automation_in.start_at,
        end_at=automation_in.end_at,
        next_run_at=next_run_utc,
        run_time_hour=automation_in.run_time_hour,
        run_time_minute=automation_in.run_time_minute,
        days_of_week=automation_in.days_of_week,
        day_of_month=automation_in.day_of_month,
        max_occurrences=automation_in.max_occurrences,
        max_retries=automation_in.max_retries,
        retry_delay_seconds=automation_in.retry_delay_seconds,
        retry_backoff_multiplier=automation_in.retry_backoff_multiplier,
        is_approved=confirmed,
        approved_at=now if confirmed else None,
        approval_notes=automation_in.approval_notes if confirmed else None,
        idempotency_key=automation_in.idempotency_key,
    )
    db.add(automation)
    await db.flush()

    created_job = None
    if confirmed:
        created_job = await ensure_pending_job_for_automation(
            db=db,
            automation=automation,
            contact=contact,
            consent_record_id=consent_id_to_link,
        )

    await db.commit()

    if created_job is not None:
        await enqueue_automation_job(created_job.id, defer_until=created_job.scheduled_for, attempt=0)

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_CREATED_APPROVED" if confirmed else "AUTOMATION_CREATED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION",
        target_id=str(automation.id),
        details=f"Created {automation.frequency.value} automation '{automation.name}' for contact #{contact.id}",
        ip_address=request.client.host if request.client else None,
    )

    return await _get_owned_automation(db, automation.id, current_user.id)


@router.get("", response_model=AutomationListResponse)
@router.get("/", response_model=AutomationListResponse, include_in_schema=False)
async def list_automations(
    response: Response,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    status_filter: Optional[str] = Query(None),
    frequency_filter: Optional[str] = Query(None),
    contact_id: Optional[int] = Query(None, gt=0),
    search: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Lists automations owned by the current user with pagination and filters."""
    filters = [Automation.user_id == current_user.id]

    if status_filter and status_filter.strip().upper() != "ALL":
        clean_status = status_filter.strip().upper()
        if clean_status not in AutomationStatus.__members__:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid automation status filter: {status_filter}",
            )
        filters.append(Automation.status == AutomationStatus[clean_status])

    if frequency_filter and frequency_filter.strip().upper() != "ALL":
        clean_freq = frequency_filter.strip().upper()
        if clean_freq not in AutomationFrequency.__members__:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid automation frequency filter: {frequency_filter}",
            )
        filters.append(Automation.frequency == AutomationFrequency[clean_freq])

    if contact_id is not None:
        filters.append(Automation.contact_id == contact_id)

    if search and search.strip():
        pattern = f"%{search.strip()}%"
        filters.append(or_(Automation.name.ilike(pattern), Automation.description.ilike(pattern)))

    count_res = await db.execute(select(func.count(Automation.id)).where(*filters))
    total = int(count_res.scalar() or 0)

    response.headers["X-Total-Count"] = str(total)
    response.headers["Access-Control-Expose-Headers"] = "X-Total-Count"

    items_res = await db.execute(
        select(Automation)
        .options(*_automation_load_options())
        .where(*filters)
        .order_by(Automation.created_at.desc())
        .offset(skip)
        .limit(limit)
    )
    items = items_res.scalars().all()

    return AutomationListResponse(
        items=items,
        total=total,
        skip=skip,
        limit=limit,
        has_more=(skip + len(items)) < total,
    )


@router.get("/metrics", response_model=AutomationMetricsResponse)
async def get_automation_metrics(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Computes live database metrics strictly scoped to the authenticated user."""
    auto_res = await db.execute(
        select(Automation.status, Automation.is_approved, func.count(Automation.id))
        .where(Automation.user_id == current_user.id)
        .group_by(Automation.status, Automation.is_approved)
    )

    total_automations = 0
    active_automations = 0
    paused_automations = 0
    completed_automations = 0
    cancelled_automations = 0
    pending_approval_automations = 0

    for st, approved, cnt in auto_res.all():
        count_val = int(cnt or 0)
        total_automations += count_val
        if st == AutomationStatus.ACTIVE:
            active_automations += count_val
        elif st == AutomationStatus.PAUSED:
            paused_automations += count_val
        elif st == AutomationStatus.COMPLETED:
            completed_automations += count_val
        elif st == AutomationStatus.CANCELLED:
            cancelled_automations += count_val
        if not approved and st not in (AutomationStatus.CANCELLED, AutomationStatus.COMPLETED):
            pending_approval_automations += count_val

    job_res = await db.execute(
        select(AutomationJob.status, func.count(AutomationJob.id))
        .where(AutomationJob.user_id == current_user.id)
        .group_by(AutomationJob.status)
    )
    total_jobs = 0
    pending_jobs = 0
    completed_jobs = 0
    failed_jobs = 0
    cancelled_jobs = 0

    for j_st, cnt in job_res.all():
        count_val = int(cnt or 0)
        total_jobs += count_val
        if j_st in (AutomationJobStatus.PENDING, AutomationJobStatus.LEASED, AutomationJobStatus.DISPATCHED):
            pending_jobs += count_val
        elif j_st == AutomationJobStatus.COMPLETED:
            completed_jobs += count_val
        elif j_st == AutomationJobStatus.FAILED:
            failed_jobs += count_val
        elif j_st == AutomationJobStatus.CANCELLED:
            cancelled_jobs += count_val

    terminal_attempts = completed_jobs + failed_jobs
    success_rate = round((completed_jobs / terminal_attempts) * 100.0, 1) if terminal_attempts > 0 else 0.0

    dur_res = await db.execute(
        select(func.sum(CallLog.duration_seconds))
        .select_from(AutomationJob)
        .join(CallLog, AutomationJob.call_log_id == CallLog.id)
        .where(
            AutomationJob.user_id == current_user.id,
            CallLog.user_id == current_user.id,
            CallLog.status == CallStatus.COMPLETED,
        )
    )
    total_seconds = float(dur_res.scalar() or 0.0)

    return AutomationMetricsResponse(
        total_automations=total_automations,
        active_automations=active_automations,
        paused_automations=paused_automations,
        completed_automations=completed_automations,
        cancelled_automations=cancelled_automations,
        pending_approval_automations=pending_approval_automations,
        total_jobs=total_jobs,
        pending_jobs=pending_jobs,
        completed_jobs=completed_jobs,
        failed_jobs=failed_jobs,
        cancelled_jobs=cancelled_jobs,
        success_rate_percent=success_rate,
        total_call_duration_minutes=round(total_seconds / 60.0, 1),
    )


@router.get("/worker-metrics", response_model=AutomationWorkerMetricsResponse)
async def get_automation_worker_metrics(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Returns live database queue/lease/retry telemetry scoped to current_user plus runtime worker counters."""
    now = datetime.now(timezone.utc)

    leased_jobs = int(
        (
            await db.execute(
                select(func.count(AutomationJob.id)).where(
                    AutomationJob.user_id == current_user.id,
                    AutomationJob.status == AutomationJobStatus.LEASED,
                )
            )
        ).scalar()
        or 0
    )
    dispatched_jobs = int(
        (
            await db.execute(
                select(func.count(AutomationJob.id)).where(
                    AutomationJob.user_id == current_user.id,
                    AutomationJob.status == AutomationJobStatus.DISPATCHED,
                )
            )
        ).scalar()
        or 0
    )
    pending_due_jobs = int(
        (
            await db.execute(
                select(func.count(AutomationJob.id)).where(
                    AutomationJob.user_id == current_user.id,
                    AutomationJob.status == AutomationJobStatus.PENDING,
                    AutomationJob.scheduled_for <= now,
                )
            )
        ).scalar()
        or 0
    )
    expired_leases = int(
        (
            await db.execute(
                select(func.count(AutomationJob.id)).where(
                    AutomationJob.user_id == current_user.id,
                    AutomationJob.status.in_([AutomationJobStatus.LEASED, AutomationJobStatus.DISPATCHED]),
                    AutomationJob.lease_expires_at.is_not(None),
                    AutomationJob.lease_expires_at < now,
                )
            )
        ).scalar()
        or 0
    )
    retried_jobs = int(
        (
            await db.execute(
                select(func.count(AutomationJob.id)).where(
                    AutomationJob.user_id == current_user.id,
                    AutomationJob.attempt_number > 1,
                )
            )
        ).scalar()
        or 0
    )

    return AutomationWorkerMetricsResponse(
        leased_jobs=leased_jobs,
        dispatched_jobs=dispatched_jobs,
        pending_due_jobs=pending_due_jobs,
        expired_leases_pending_recovery=expired_leases,
        retried_jobs=retried_jobs,
        calling_window_start_hour=settings.CALLING_WINDOW_START_HOUR,
        calling_window_end_hour=settings.CALLING_WINDOW_END_HOUR,
        enforce_calling_window=settings.ENFORCE_CALLING_WINDOW,
        runtime_counters=dict(WORKER_RUNTIME_METRICS),
    )


@router.get("/{automation_id}", response_model=AutomationResponse)
async def get_automation_detail(
    automation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Returns details for a single automation owned by the authenticated user."""
    return await _get_owned_automation(db, automation_id, current_user.id)


@router.post("/{automation_id}/approve", response_model=AutomationResponse)
async def approve_automation(
    automation_id: uuid.UUID,
    approve_in: AutomationApproveRequest,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Explicitly confirms and approves a reviewed automation configuration before execution."""
    if not approve_in.confirmed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Explicit confirmation (confirmed=true) is required to approve automation execution.",
        )

    automation = await _get_owned_automation(db, automation_id, current_user.id)
    if automation.status in (AutomationStatus.CANCELLED, AutomationStatus.COMPLETED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot approve an automation with status {automation.status.value}.",
        )

    contact = automation.contact
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Associated contact not found")

    dialable_phone = validate_dialable_phone(contact.phone)
    latest_consent = await check_outbound_consent_not_revoked(
        db=db,
        user_id=current_user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
        explicit_consent_id=automation.consent_record_id,
    )

    now = datetime.now(timezone.utc)
    if automation.consent_record_id is None:
        if latest_consent:
            automation.consent_record_id = latest_consent.id
        else:
            consent_entry = ConsentRecord(
                user_id=current_user.id,
                contact_id=contact.id,
                phone_number=dialable_phone,
                consent_type="OUTBOUND_AI_CALL",
                status="GRANTED",
                consent_channel="WEB_PORTAL",
                ip_address=request.client.host if request.client else None,
                proof_notes=f"User approved outbound AI automation '{automation.name}'",
            )
            db.add(consent_entry)
            await db.flush()
            automation.consent_record_id = consent_entry.id

    automation.is_approved = True
    automation.approved_at = now
    if approve_in.approval_notes is not None:
        automation.approval_notes = approve_in.approval_notes
    automation.status = AutomationStatus.ACTIVE

    next_run_utc = ensure_utc(automation.next_run_at)
    if automation.frequency != AutomationFrequency.ONCE and (
        next_run_utc is None or next_run_utc < now - timedelta(minutes=1)
    ):
        automation.next_run_at = compute_next_run_utc(
            frequency=automation.frequency,
            start_at_utc=automation.start_at,
            timezone_name=automation.timezone,
            run_hour=automation.run_time_hour,
            run_minute=automation.run_time_minute,
            days_of_week=automation.days_of_week,
            day_of_month=automation.day_of_month,
            end_at_utc=automation.end_at,
            reference_utc=now,
        )

    approved_job = await ensure_pending_job_for_automation(
        db=db,
        automation=automation,
        contact=contact,
        consent_record_id=automation.consent_record_id,
    )
    await db.commit()

    if approved_job is not None:
        await enqueue_automation_job(approved_job.id, defer_until=approved_job.scheduled_for, attempt=0)

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_APPROVED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION",
        target_id=str(automation.id),
        details=f"Approved automation '{automation.name}' for execution",
        ip_address=request.client.host if request.client else None,
    )

    return await _get_owned_automation(db, automation.id, current_user.id)


@router.post("/{automation_id}/pause", response_model=AutomationResponse)
async def pause_automation(
    automation_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Pauses an active automation and cancels pending unexecuted jobs/schedules."""
    automation = await _get_owned_automation(db, automation_id, current_user.id)
    if automation.status in (AutomationStatus.CANCELLED, AutomationStatus.COMPLETED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot pause an automation with status {automation.status.value}.",
        )

    automation.status = AutomationStatus.PAUSED

    pending_jobs_res = await db.execute(
        select(AutomationJob).where(
            AutomationJob.automation_id == automation.id,
            AutomationJob.user_id == current_user.id,
            AutomationJob.status == AutomationJobStatus.PENDING,
        )
    )
    for job in pending_jobs_res.scalars().all():
        job.status = AutomationJobStatus.CANCELLED
        if job.call_schedule_id:
            cs_res = await db.execute(
                select(CallSchedule).where(
                    CallSchedule.id == job.call_schedule_id,
                    CallSchedule.user_id == current_user.id,
                )
            )
            cs = cs_res.scalars().first()
            if cs and cs.status in (CallStatus.SCHEDULED, CallStatus.QUEUED):
                cs.status = CallStatus.CANCELLED

    await db.commit()

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_PAUSED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION",
        target_id=str(automation.id),
        details=f"Paused automation '{automation.name}'",
        ip_address=request.client.host if request.client else None,
    )

    return await _get_owned_automation(db, automation.id, current_user.id)


@router.post("/{automation_id}/resume", response_model=AutomationResponse)
async def resume_automation(
    automation_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Resumes a paused automation if it has been approved and consent remains valid."""
    automation = await _get_owned_automation(db, automation_id, current_user.id)
    if not automation.is_approved:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Automation configuration must be approved before resuming execution.",
        )
    if automation.status in (AutomationStatus.CANCELLED, AutomationStatus.COMPLETED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot resume an automation with status {automation.status.value}.",
        )

    contact = automation.contact
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Associated contact not found")

    dialable_phone = validate_dialable_phone(contact.phone)
    await check_outbound_consent_not_revoked(
        db=db,
        user_id=current_user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
        explicit_consent_id=automation.consent_record_id,
    )

    now = datetime.now(timezone.utc)
    if automation.frequency != AutomationFrequency.ONCE:
        automation.next_run_at = compute_next_run_utc(
            frequency=automation.frequency,
            start_at_utc=automation.start_at,
            timezone_name=automation.timezone,
            run_hour=automation.run_time_hour,
            run_minute=automation.run_time_minute,
            days_of_week=automation.days_of_week,
            day_of_month=automation.day_of_month,
            end_at_utc=automation.end_at,
            reference_utc=now,
        )
    if automation.next_run_at is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Automation has no remaining valid execution windows.",
        )

    automation.status = AutomationStatus.ACTIVE

    # If a previous pending job for next_run_at was cancelled during pause, reactivate it cleanly
    sched_utc = (
        automation.next_run_at
        if automation.next_run_at.tzinfo
        else automation.next_run_at.replace(tzinfo=timezone.utc)
    ).astimezone(timezone.utc)
    job_idem_key = f"{automation.id}:{sched_utc.isoformat()}"
    existing_job = (
        await db.execute(select(AutomationJob).where(AutomationJob.idempotency_key == job_idem_key))
    ).scalars().first()

    resumed_job = None
    if existing_job and existing_job.status == AutomationJobStatus.CANCELLED:
        existing_job.status = AutomationJobStatus.PENDING
        existing_job.last_error = None
        resumed_job = existing_job
        if existing_job.call_schedule_id:
            cs = (
                await db.execute(
                    select(CallSchedule).where(
                        CallSchedule.id == existing_job.call_schedule_id,
                        CallSchedule.user_id == current_user.id,
                    )
                )
            ).scalars().first()
            if cs and cs.status == CallStatus.CANCELLED:
                cs.status = CallStatus.SCHEDULED
                cs.scheduled_time = sched_utc
    else:
        resumed_job = await ensure_pending_job_for_automation(
            db=db,
            automation=automation,
            contact=contact,
            consent_record_id=automation.consent_record_id,
        )

    await db.commit()

    if resumed_job is not None:
        await enqueue_automation_job(
            resumed_job.id,
            defer_until=resumed_job.scheduled_for,
            attempt=resumed_job.attempt_number or 0,
        )

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_RESUMED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION",
        target_id=str(automation.id),
        details=f"Resumed automation '{automation.name}'",
        ip_address=request.client.host if request.client else None,
    )

    return await _get_owned_automation(db, automation.id, current_user.id)


@router.delete("/{automation_id}", status_code=status.HTTP_200_OK)
async def cancel_automation(
    automation_id: uuid.UUID,
    request: Request,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Cancels an automation owned by the current user and halts pending jobs/schedules."""
    automation = await _get_owned_automation(db, automation_id, current_user.id)
    if automation.status == AutomationStatus.CANCELLED:
        return {"message": "Automation is already cancelled."}

    automation.status = AutomationStatus.CANCELLED
    automation.next_run_at = None

    jobs_res = await db.execute(
        select(AutomationJob).where(
            AutomationJob.automation_id == automation.id,
            AutomationJob.user_id == current_user.id,
            AutomationJob.status.in_([AutomationJobStatus.PENDING, AutomationJobStatus.LEASED]),
        )
    )
    for job in jobs_res.scalars().all():
        job.status = AutomationJobStatus.CANCELLED
        job.lease_owner = None
        job.lease_token = None
        job.lease_expires_at = None
        if job.call_schedule_id:
            cs = (
                await db.execute(
                    select(CallSchedule).where(
                        CallSchedule.id == job.call_schedule_id,
                        CallSchedule.user_id == current_user.id,
                    )
                )
            ).scalars().first()
            if cs and cs.status in (CallStatus.SCHEDULED, CallStatus.QUEUED):
                cs.status = CallStatus.CANCELLED

    await db.commit()

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_CANCELLED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION",
        target_id=str(automation.id),
        details=f"Cancelled automation '{automation.name}'",
        ip_address=request.client.host if request.client else None,
    )
    return {"message": "Automation cancelled successfully."}


@router.get("/{automation_id}/jobs", response_model=AutomationJobListResponse)
async def list_automation_jobs(
    automation_id: uuid.UUID,
    response: Response,
    skip: int = Query(0, ge=0),
    limit: int = Query(20, ge=1, le=100),
    status_filter: Optional[str] = Query(None),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Returns paginated execution job history for a user-owned automation."""
    await _get_owned_automation(db, automation_id, current_user.id)

    filters = [
        AutomationJob.automation_id == automation_id,
        AutomationJob.user_id == current_user.id,
    ]
    if status_filter and status_filter.strip().upper() != "ALL":
        clean_status = status_filter.strip().upper()
        if clean_status not in AutomationJobStatus.__members__:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Invalid job status filter: {status_filter}",
            )
        filters.append(AutomationJob.status == AutomationJobStatus[clean_status])

    count_res = await db.execute(select(func.count(AutomationJob.id)).where(*filters))
    total = int(count_res.scalar() or 0)

    response.headers["X-Total-Count"] = str(total)
    response.headers["Access-Control-Expose-Headers"] = "X-Total-Count"

    jobs_res = await db.execute(
        select(AutomationJob)
        .options(selectinload(AutomationJob.call_log))
        .where(*filters)
        .order_by(AutomationJob.scheduled_for.desc(), AutomationJob.created_at.desc())
        .offset(skip)
        .limit(limit)
    )
    items = jobs_res.scalars().all()

    return AutomationJobListResponse(
        items=items,
        total=total,
        skip=skip,
        limit=limit,
        has_more=(skip + len(items)) < total,
    )


@router.post("/{automation_id}/jobs/{job_id}/retry", response_model=AutomationJobResponse)
async def retry_automation_job(
    automation_id: uuid.UUID,
    job_id: uuid.UUID,
    request: Request,
    retry_in: Optional[AutomationJobRetryRequest] = None,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """Retries an eligible failed automation job by creating a new CallSchedule without losing prior call logs."""
    automation = await _get_owned_automation(db, automation_id, current_user.id)
    if not automation.is_approved:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Automation configuration must be approved before retrying jobs.",
        )
    if automation.status in (AutomationStatus.CANCELLED, AutomationStatus.PAUSED):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Cannot retry job while automation is {automation.status.value}.",
        )

    job_res = await db.execute(
        select(AutomationJob)
        .options(selectinload(AutomationJob.call_log))
        .where(
            AutomationJob.id == job_id,
            AutomationJob.automation_id == automation.id,
            AutomationJob.user_id == current_user.id,
        )
    )
    job = job_res.scalars().first()
    if not job:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Automation job not found")

    if job.status != AutomationJobStatus.FAILED:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only FAILED jobs can be retried (current status: {job.status.value}).",
        )

    if job.attempt_number >= job.max_retries:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Maximum retry attempts have already been exhausted for this job.",
        )

    contact = automation.contact
    if not contact:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Associated contact not found")

    dialable_phone = validate_dialable_phone(contact.phone)
    await check_outbound_consent_not_revoked(
        db=db,
        user_id=current_user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
        explicit_consent_id=job.consent_record_id or automation.consent_record_id,
    )

    now = datetime.now(timezone.utc)
    retry_time = (retry_in.scheduled_for if retry_in and retry_in.scheduled_for else None) or now
    if retry_time < now - timedelta(minutes=2):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Retry scheduled_for time must be in the future.",
        )

    # Create a new CallSchedule linked cleanly without mutating existing CallLog rows
    prev_schedule_id = job.call_schedule_id
    retry_schedule = CallSchedule(
        user_id=current_user.id,
        contact_id=contact.id,
        message_id=automation.message_id,
        audio_asset_id=automation.audio_asset_id,
        scheduled_time=retry_time,
        timezone=automation.timezone,
        status=CallStatus.SCHEDULED,
        language=automation.language,
        voice_identifier=automation.voice_identifier,
        max_attempts=max(1, job.max_retries - job.attempt_number),
        rescheduled_from_id=prev_schedule_id,
    )
    db.add(retry_schedule)
    await db.flush()

    job.status = AutomationJobStatus.PENDING
    job.scheduled_for = retry_time
    job.call_schedule_id = retry_schedule.id
    job.call_log_id = None
    job.call_attempt_id = None
    job.next_retry_at = None
    job.lease_owner = None
    job.lease_token = None
    job.leased_at = None
    job.lease_expires_at = None
    job.completed_at = None
    job.last_error = None

    await db.commit()

    await enqueue_automation_job(job.id, defer_until=job.scheduled_for, attempt=job.attempt_number or 0)

    await AuditService.log_action(
        db=db,
        action="AUTOMATION_JOB_RETRIED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="AUTOMATION_JOB",
        target_id=str(job.id),
        details=f"Queued retry for job {job.id} of automation '{automation.name}'",
        ip_address=request.client.host if request.client else None,
    )

    reloaded = await db.execute(
        select(AutomationJob)
        .options(selectinload(AutomationJob.call_log))
        .where(AutomationJob.id == job.id, AutomationJob.user_id == current_user.id)
    )
    return reloaded.scalars().first()
