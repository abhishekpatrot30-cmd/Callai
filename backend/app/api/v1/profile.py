from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select
from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.core.security import verify_password, get_password_hash
from backend.app.models.user import User
from backend.app.models.contact import Contact
from backend.app.models.message import Message
from backend.app.models.audio import AudioAsset
from backend.app.models.call import CallSchedule, CallLog
from backend.app.models.audit import AuditLog
from backend.app.models.consent import ConsentRecord
from backend.app.schemas.user import (
    UserResponse,
    UserProfileUpdate,
    PasswordChangeRequest,
    AccountDeleteRequest
)
from backend.app.services.audit_service import AuditService

router = APIRouter()

@router.get("/me", response_model=UserResponse)
async def get_my_profile(current_user: User = Depends(get_current_user)):
    return current_user

@router.put("/me", response_model=UserResponse)
@router.patch("/me", response_model=UserResponse)
@router.put("", response_model=UserResponse)
@router.patch("", response_model=UserResponse)
async def update_my_profile(
    profile_in: UserProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    if profile_in.full_name is not None:
        current_user.full_name = profile_in.full_name
    if profile_in.phone is not None:
        current_user.phone = profile_in.phone
    if profile_in.preferred_language is not None:
        current_user.preferred_language = profile_in.preferred_language
    if profile_in.timezone is not None:
        tz_val = "Asia/Kolkata" if profile_in.timezone.strip().upper() in ("IST", "INDIA STANDARD TIME", "INDIA STANDARD TIME (IST)") else profile_in.timezone.strip()
        current_user.timezone = tz_val
        from backend.app.models.assistant import UserPreference
        pref_res = await db.execute(select(UserPreference).where(UserPreference.user_id == current_user.id))
        pref = pref_res.scalars().first()
        if pref:
            pref.timezone = tz_val
    if profile_in.notification_preferences is not None:
        current_user.notification_preferences = profile_in.notification_preferences
    if profile_in.allow_profile_sharing is not None:
        current_user.allow_profile_sharing = profile_in.allow_profile_sharing
    if profile_in.preferred_voice is not None:
        current_user.preferred_voice = profile_in.preferred_voice
    if profile_in.onboarding_completed is not None:
        current_user.onboarding_completed = profile_in.onboarding_completed
        
    await db.commit()
    await db.refresh(current_user)
    if profile_in.phone is not None:
        from backend.app.api.v1.auth import _ensure_user_phone_route
        await _ensure_user_phone_route(db, current_user)
    
    await AuditService.log_action(
        db=db,
        action="PROFILE_UPDATED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="USER",
        target_id=current_user.id,
        details="User updated permitted profile fields"
    )
    return current_user

@router.post("/change-password")
async def change_password(
    payload: PasswordChangeRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    if not verify_password(payload.current_password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="The current password provided is incorrect."
        )
    
    current_user.hashed_password = get_password_hash(payload.new_password)
    if getattr(payload, "revoke_other_sessions", False):
        current_user.token_version = (getattr(current_user, "token_version", 1) or 1) + 1
    await db.commit()
    
    await AuditService.log_action(
        db=db,
        action="PASSWORD_CHANGED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="USER",
        target_id=current_user.id,
        details="User successfully changed their password"
    )
    return {"message": "Password changed successfully."}

@router.get("/export")
async def export_user_data(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Exports a complete structured JSON archive of all records owned by the authenticated user.
    Enforces strict tenant isolation.
    """
    # Contacts
    c_res = await db.execute(select(Contact).where(Contact.user_id == current_user.id))
    contacts = [
        {
            "id": c.id,
            "first_name": c.first_name,
            "last_name": c.last_name,
            "name": c.name,
            "phone": c.phone,
            "country_calling_code": c.country_calling_code,
            "email": c.email,
            "company": c.company or c.organization,
            "organization": c.organization or c.company,
            "relationship_type": c.relationship_type,
            "country": c.country,
            "street_address": c.street_address,
            "city": c.city,
            "zip_code": c.zip_code,
            "preferred_language": c.preferred_language,
            "notes": c.notes,
            "private_contact": bool(c.private_contact),
            "created_at": c.created_at.isoformat() if c.created_at else None,
            "updated_at": c.updated_at.isoformat() if c.updated_at else None
        }
        for c in c_res.scalars().all()
    ]

    # Messages
    m_res = await db.execute(select(Message).where(Message.user_id == current_user.id))
    messages = [
        {
            "id": m.id,
            "title": m.title,
            "content": m.content,
            "language": m.language,
            "tone": m.tone,
            "is_ai_generated": m.is_ai_generated,
            "is_approved_by_user": m.is_approved_by_user,
            "created_at": m.created_at.isoformat() if m.created_at else None
        }
        for m in m_res.scalars().all()
    ]

    # Audio Assets
    a_res = await db.execute(select(AudioAsset).where(AudioAsset.user_id == current_user.id))
    audio_assets = [
        {
            "id": a.id,
            "title": a.title,
            "mime_type": a.mime_type,
            "file_size_bytes": a.file_size_bytes,
            "duration_seconds": a.duration_seconds,
            "is_user_recording": a.is_user_recording,
            "created_at": a.created_at.isoformat() if a.created_at else None
        }
        for a in a_res.scalars().all()
    ]

    # Call Schedules
    s_res = await db.execute(select(CallSchedule).where(CallSchedule.user_id == current_user.id))
    schedules = [
        {
            "id": s.id,
            "contact_id": s.contact_id,
            "message_id": s.message_id,
            "scheduled_time": s.scheduled_time.isoformat() if s.scheduled_time else None,
            "timezone": s.timezone,
            "status": s.status.value if hasattr(s.status, "value") else str(s.status),
            "language": s.language,
            "voice_identifier": s.voice_identifier,
            "created_at": s.created_at.isoformat() if s.created_at else None
        }
        for s in s_res.scalars().all()
    ]

    # Call History Logs
    h_res = await db.execute(select(CallLog).where(CallLog.user_id == current_user.id))
    call_logs = [
        {
            "id": h.id,
            "recipient_phone": h.recipient_phone,
            "telephony_provider": h.telephony_provider,
            "status": h.status.value if hasattr(h.status, "value") else str(h.status),
            "duration_seconds": h.duration_seconds,
            "transcript": h.transcript,
            "summary": h.summary,
            "action_items": h.action_items,
            "started_at": h.started_at.isoformat() if h.started_at else None,
            "ended_at": h.ended_at.isoformat() if h.ended_at else None
        }
        for h in h_res.scalars().all()
    ]

    # Consent Records
    cons_res = await db.execute(select(ConsentRecord).where(ConsentRecord.user_id == current_user.id))
    consent_records = [
        {
            "id": cr.id,
            "phone_number": cr.phone_number,
            "consent_type": cr.consent_type,
            "status": cr.status,
            "consent_channel": cr.consent_channel,
            "granted_at": cr.granted_at.isoformat() if cr.granted_at else None,
            "proof_notes": cr.proof_notes
        }
        for cr in cons_res.scalars().all()
    ]

    await AuditService.log_action(
        db=db,
        action="USER_DATA_EXPORTED",
        actor_id=current_user.id,
        actor_email=current_user.email,
        target_type="USER",
        target_id=current_user.id,
        details="User exported personal data archive"
    )

    return {
        "export_metadata": {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "export_version": "1.0",
            "app": "CallMate AI"
        },
        "profile": {
            "id": current_user.id,
            "email": current_user.email,
            "full_name": current_user.full_name,
            "phone": current_user.phone,
            "role": current_user.role.value if hasattr(current_user.role, "value") else str(current_user.role),
            "preferred_language": current_user.preferred_language,
            "timezone": current_user.timezone,
            "notification_preferences": current_user.notification_preferences,
            "created_at": current_user.created_at.isoformat() if current_user.created_at else None
        },
        "contacts": contacts,
        "messages": messages,
        "audio_assets": audio_assets,
        "schedules": schedules,
        "call_history": call_logs,
        "consent_records": consent_records
    }

@router.delete("/me", status_code=status.HTTP_200_OK)
async def delete_my_account(
    payload: AccountDeleteRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Deletes the user's account and cascades deletion to all associated private resources.
    Requires password confirmation.
    """
    if not verify_password(payload.password, current_user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Incorrect password. Account deletion aborted."
        )

    user_email = current_user.email
    user_id = current_user.id

    await AuditService.log_action(
        db=db,
        action="USER_ACCOUNT_DELETED",
        actor_id=user_id,
        actor_email=user_email,
        target_type="USER",
        target_id=user_id,
        details=f"User {user_email} requested and confirmed account deletion."
    )

    await db.delete(current_user)
    await db.commit()

    return {"message": "Account and all associated data have been permanently deleted."}

