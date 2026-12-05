from fastapi import HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.config import settings
from backend.app.models.contact import Contact
from backend.app.models.intelligence import MessageDispatch
from backend.app.models.user import User
from backend.app.services.audit_service import AuditService
from backend.app.services.communication_service import CommunicationService
from backend.app.services.notification_service import create_notification
from backend.app.services.telephony_service import TelephonyService


async def dispatch_email_to_contact(
    db: AsyncSession,
    *,
    user: User,
    contact: Contact,
    subject: str,
    body: str,
    request: Request,
) -> MessageDispatch:
    if not contact.email or not contact.email.strip():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Contact '{contact.name}' does not have an email address.",
        )

    sent = await CommunicationService.send_email(
        to_email=contact.email.strip(),
        subject=subject[:200],
        text_body=body,
    )
    status_label = "SENT" if sent else "MOCKED"

    record = MessageDispatch(
        user_id=user.id,
        contact_id=contact.id,
        channel="EMAIL",
        recipient=contact.email.strip(),
        subject=subject[:255],
        body=body,
        status=status_label,
        provider_message_id=f"email_{user.id}_{contact.id}" if sent else None,
    )
    db.add(record)
    await db.flush()
    await create_notification(
        db,
        user_id=user.id,
        notif_type="MESSAGE_SENT",
        title=f"Email {status_label.lower()}: {contact.name}",
        message=f"Email '{subject[:80]}' -> {contact.email.strip()}",
        reference_type="MESSAGE_DISPATCH",
        reference_id=str(record.id),
        commit=False,
    )
    await db.commit()
    await db.refresh(record)

    await AuditService.log_action(
        db=db,
        action="ASSISTANT_SENT_EMAIL",
        actor_id=user.id,
        actor_email=user.email,
        target_type="MESSAGE_DISPATCH",
        target_id=str(record.id),
        details=f"Dispatched email to {contact.email} ({status_label})",
        ip_address=request.client.host if request.client else None,
    )
    return record


async def dispatch_sms_to_contact(
    db: AsyncSession,
    *,
    user: User,
    contact: Contact,
    body: str,
    request: Request,
    idempotency_key: str,
) -> MessageDispatch:
    from backend.app.api.v1.automations import check_outbound_consent_not_revoked, validate_dialable_phone

    dialable_phone = validate_dialable_phone(contact.phone)
    await check_outbound_consent_not_revoked(
        db=db,
        user_id=user.id,
        contact_id=contact.id,
        phone_number=dialable_phone,
    )

    sms_res = await TelephonyService.send_sms(
        to_phone=dialable_phone,
        body=body,
        idempotency_key=idempotency_key,
    )
    status_label = sms_res.get("status", "MOCKED" if settings.TELEPHONY_PROVIDER == "mock" else "FAILED")
    record = MessageDispatch(
        user_id=user.id,
        contact_id=contact.id,
        channel="SMS",
        recipient=dialable_phone,
        subject=None,
        body=body,
        status=status_label,
        provider_message_id=sms_res.get("message_sid"),
        error_message=sms_res.get("error"),
    )
    db.add(record)
    await db.flush()
    await create_notification(
        db,
        user_id=user.id,
        notif_type="MESSAGE_SENT" if sms_res.get("success") else "MESSAGE_FAILED",
        title=f"SMS {status_label.lower()}: {contact.name}",
        message=f"SMS to {dialable_phone}: {body[:100]}",
        reference_type="MESSAGE_DISPATCH",
        reference_id=str(record.id),
        commit=False,
    )
    await db.commit()
    await db.refresh(record)

    await AuditService.log_action(
        db=db,
        action="ASSISTANT_SENT_SMS",
        actor_id=user.id,
        actor_email=user.email,
        target_type="MESSAGE_DISPATCH",
        target_id=str(record.id),
        details=f"Dispatched SMS to {dialable_phone} ({status_label})",
        ip_address=request.client.host if request.client else None,
    )
    return record
