from typing import List, Optional, Dict
from fastapi import APIRouter, Depends, HTTPException, status, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy import select, func, or_, desc, asc

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.models.contact import Contact
from backend.app.schemas.contact import (
    ContactCreate,
    ContactUpdate,
    ContactResponse,
    SharedProfileInfo,
    BulkContactImportRequest,
    BulkContactImportResponse
)

router = APIRouter()

async def attach_shared_profiles_if_consented(
    contacts: List[Contact],
    db: AsyncSession
) -> List[ContactResponse]:
    """
    Privacy-safe contact profile discovery:
    If a contact has an email corresponding to another registered CallMate AI user,
    we ONLY display that user's public profile information if that registered user
    has EXPLICITLY consented by opting in via `allow_profile_sharing=True` AND
    the contact is not flagged as `private_contact`.
    """
    emails = [c.email.lower() for c in contacts if c.email and not c.private_contact]
    consented_users_map: Dict[str, User] = {}
    
    if emails:
        user_res = await db.execute(
            select(User).where(
                User.email.in_(emails),
                User.allow_profile_sharing.is_(True)
            )
        )
        for u in user_res.scalars().all():
            consented_users_map[u.email.lower()] = u

    results: List[ContactResponse] = []
    for c in contacts:
        shared_info = None
        if not c.private_contact and c.email and c.email.lower() in consented_users_map:
            matched_user = consented_users_map[c.email.lower()]
            shared_info = SharedProfileInfo(
                full_name=matched_user.full_name,
                preferred_language=matched_user.preferred_language,
                is_registered=True
            )
        
        # Determine company / organization
        comp = c.company or c.organization

        resp = ContactResponse(
            id=c.id,
            contact_id=c.id,
            user_id=c.user_id,
            owner_user_id=c.user_id,
            first_name=c.first_name,
            last_name=c.last_name,
            name=c.name,
            full_name=c.name,
            phone=c.phone,
            phone_number=c.phone,
            email=c.email,
            country_calling_code=c.country_calling_code or "+91",
            company=comp,
            organization=comp,
            country=c.country or "India",
            street_address=c.street_address,
            city=c.city,
            zip_code=c.zip_code,
            notes=c.notes,
            private_contact=bool(c.private_contact),
            relationship_type=c.relationship_type or "personal",
            relationship=c.relationship_type or "personal",
            preferred_language=c.preferred_language or "en",
            inbound_handling=getattr(c, "inbound_handling", None) or "default",
            created_at=c.created_at,
            updated_at=c.updated_at,
            shared_profile=shared_info
        )
        results.append(resp)
        
    return results

@router.get("/count")
async def get_contacts_count(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Returns the total count of contacts owned by the authenticated user.
    """
    res = await db.execute(
        select(func.count(Contact.id)).where(Contact.user_id == current_user.id)
    )
    total = res.scalar() or 0
    return {"total": total}

@router.get("/by-email")
async def list_contacts_by_email(
    email: str = Query(..., description="Email address to find all linked contacts and phone numbers"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    """
    Returns all phone numbers / contact entries saved under the given email in the current user's directory,
    along with explicitly consented (or same-account) CallMate user profile details and deduplicated registered numbers.
    """
    clean_email = email.strip().lower()
    if not clean_email or "@" not in clean_email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please provide a valid email address.",
        )

    res = await db.execute(
        select(Contact)
        .where(
            Contact.user_id == current_user.id,
            func.lower(Contact.email) == clean_email,
        )
        .order_by(Contact.created_at.desc())
    )
    owned_contacts = await attach_shared_profiles_if_consented(res.scalars().all(), db)

    shared_user = None
    user_res = await db.execute(select(User).where(func.lower(User.email) == clean_email))
    matched_user = user_res.scalars().first()
    can_view_matched_user = bool(
        matched_user
        and (matched_user.id == current_user.id or bool(matched_user.allow_profile_sharing))
    )
    if can_view_matched_user and matched_user:
        shared_user = {
            "full_name": matched_user.full_name,
            "email": matched_user.email,
            "phone": matched_user.phone,
            "preferred_language": matched_user.preferred_language or "en",
            "is_same_account": matched_user.id == current_user.id,
        }

    registered_numbers = []
    seen_phones = set()
    owned_by_phone = {c.phone: c for c in owned_contacts if c.phone}

    if can_view_matched_user and matched_user and matched_user.phone:
        p = matched_user.phone.strip()
        if p and p not in seen_phones:
            seen_phones.add(p)
            owned_match = owned_by_phone.get(p)
            registered_numbers.append({
                "phone": p,
                "name": matched_user.full_name,
                "preferred_language": matched_user.preferred_language or "en",
                "source": "registered_account",
                "already_saved": bool(owned_match),
                "contact_id": owned_match.id if owned_match else None,
                "inbound_handling": owned_match.inbound_handling if owned_match else "default",
            })

    if can_view_matched_user and matched_user and matched_user.id != current_user.id:
        shared_extra_res = await db.execute(
            select(Contact)
            .where(
                Contact.user_id == matched_user.id,
                func.lower(Contact.email) == clean_email,
                Contact.private_contact.is_(False),
            )
            .order_by(Contact.created_at.desc())
        )
        for item in shared_extra_res.scalars().all():
            p = (item.phone or "").strip()
            if p and p not in seen_phones:
                seen_phones.add(p)
                owned_match = owned_by_phone.get(p)
                registered_numbers.append({
                    "phone": p,
                    "name": item.name,
                    "preferred_language": item.preferred_language or "en",
                    "source": "shared_email_contact",
                    "already_saved": bool(owned_match),
                    "contact_id": owned_match.id if owned_match else None,
                    "inbound_handling": owned_match.inbound_handling if owned_match else "default",
                })

    for item in owned_contacts:
        p = (item.phone or "").strip()
        if p and p not in seen_phones:
            seen_phones.add(p)
            registered_numbers.append({
                "phone": p,
                "name": item.name,
                "preferred_language": item.preferred_language or "en",
                "source": "saved_contact",
                "already_saved": True,
                "contact_id": item.id,
                "inbound_handling": item.inbound_handling or "default",
            })

    return {
        "email": clean_email,
        "total": len(owned_contacts),
        "contacts": owned_contacts,
        "shared_user": shared_user,
        "registered_numbers": registered_numbers,
    }

@router.get("", response_model=List[ContactResponse])
async def list_contacts(
    response: Response,
    search: Optional[str] = Query(None, description="Search by name, phone, email, or company"),
    sort_by: Optional[str] = Query("name", description="Field to sort by: name, created_at, company"),
    sort_order: Optional[str] = Query("asc", description="Sort order: asc or desc"),
    skip: int = Query(0, ge=0, description="Offset for pagination"),
    limit: int = Query(100, ge=1, le=500, description="Limit per page"),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Retrieves all contacts owned strictly by the authenticated user account.
    Enforces tenant isolation and server-side search across name, phone, email, company, and city.
    Exposes total matching contacts count via X-Total-Count header.
    """
    base_filter = Contact.user_id == current_user.id
    search_filter = None
    if search and search.strip():
        search_pattern = f"%{search.strip()}%"
        search_filter = or_(
            Contact.name.ilike(search_pattern),
            Contact.first_name.ilike(search_pattern),
            Contact.last_name.ilike(search_pattern),
            Contact.phone.ilike(search_pattern),
            Contact.email.ilike(search_pattern),
            Contact.company.ilike(search_pattern),
            Contact.organization.ilike(search_pattern),
            Contact.city.ilike(search_pattern)
        )

    # 1. Total matching count
    count_query = select(func.count(Contact.id)).where(base_filter)
    if search_filter is not None:
        count_query = count_query.where(search_filter)
    count_res = await db.execute(count_query)
    total_matching = count_res.scalar() or 0

    if response:
        response.headers["X-Total-Count"] = str(total_matching)
        response.headers["Access-Control-Expose-Headers"] = "X-Total-Count"

    # 2. Main query
    query = select(Contact).where(base_filter)
    if search_filter is not None:
        query = query.where(search_filter)

    # Sorting
    sort_column = Contact.name
    if sort_by == "created_at":
        sort_column = Contact.created_at
    elif sort_by == "company":
        sort_column = Contact.company
    
    if sort_order and sort_order.lower() == "desc":
        query = query.order_by(desc(sort_column))
    else:
        query = query.order_by(asc(sort_column))

    query = query.offset(skip).limit(limit)
    res = await db.execute(query)
    contacts = res.scalars().all()
    
    return await attach_shared_profiles_if_consented(contacts, db)

@router.post("", response_model=ContactResponse, status_code=status.HTTP_201_CREATED)
async def create_contact(
    contact_in: ContactCreate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Creates a new contact record exclusively for the authenticated user.
    Frontend owner_user_id is never trusted; ownership is tied strictly to current_user.id.
    Detects and rejects duplicate contacts by phone within the current user's account.
    """
    # 1. Duplicate check within current user's account
    existing_res = await db.execute(
        select(Contact).where(
            Contact.user_id == current_user.id,
            Contact.phone == contact_in.phone
        )
    )
    if existing_res.scalars().first():
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A contact with phone {contact_in.phone} already exists in your contacts list."
        )

    contact = Contact(
        user_id=current_user.id,
        first_name=contact_in.first_name,
        last_name=contact_in.last_name,
        name=contact_in.name,
        phone=contact_in.phone,
        email=contact_in.email,
        country_calling_code=contact_in.country_calling_code or "+91",
        relationship_type=contact_in.relationship_type or "personal",
        organization=contact_in.company or contact_in.organization,
        company=contact_in.company or contact_in.organization,
        country=contact_in.country or "India",
        street_address=contact_in.street_address,
        city=contact_in.city,
        zip_code=contact_in.zip_code,
        preferred_language=contact_in.preferred_language,
        inbound_handling=contact_in.inbound_handling or "default",
        notes=contact_in.notes,
        private_contact=contact_in.private_contact
    )
    db.add(contact)
    await db.commit()
    await db.refresh(contact)
    
    results = await attach_shared_profiles_if_consented([contact], db)
    return results[0]

@router.post("/bulk-import", response_model=BulkContactImportResponse)
async def bulk_import_contacts(
    import_req: BulkContactImportRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Batch imports contacts from Device Contact Picker or CSV upload.
    Validates, skips duplicates in user's account, and permanently persists new contacts.
    """
    # Fetch existing phone numbers for this user
    existing_phones_res = await db.execute(
        select(Contact.phone).where(Contact.user_id == current_user.id)
    )
    existing_phones = set(existing_phones_res.scalars().all())

    imported: List[Contact] = []
    skipped = 0

    for c_in in import_req.contacts:
        if c_in.phone in existing_phones:
            skipped += 1
            continue

        existing_phones.add(c_in.phone)
        contact = Contact(
            user_id=current_user.id,
            first_name=c_in.first_name,
            last_name=c_in.last_name,
            name=c_in.name,
            phone=c_in.phone,
            email=c_in.email,
            country_calling_code=c_in.country_calling_code or "+91",
            relationship_type=c_in.relationship_type or "personal",
            organization=c_in.company or c_in.organization,
            company=c_in.company or c_in.organization,
            country=c_in.country or "India",
            street_address=c_in.street_address,
            city=c_in.city,
            zip_code=c_in.zip_code,
            preferred_language=c_in.preferred_language,
            inbound_handling=c_in.inbound_handling or "default",
            notes=c_in.notes,
            private_contact=c_in.private_contact
        )
        db.add(contact)
        imported.append(contact)

    if imported:
        await db.commit()
        for c in imported:
            await db.refresh(c)

    results = await attach_shared_profiles_if_consented(imported, db)
    return BulkContactImportResponse(
        imported_count=len(imported),
        skipped_duplicates_count=skipped,
        contacts=results
    )

@router.get("/recent", response_model=List[ContactResponse])
async def list_recent_contacts(
    limit: int = Query(5, ge=1, le=20),
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Retrieves recently added contacts owned strictly by the authenticated user.
    """
    query = (
        select(Contact)
        .where(Contact.user_id == current_user.id)
        .order_by(Contact.created_at.desc())
        .limit(limit)
    )
    res = await db.execute(query)
    contacts = res.scalars().all()
    return await attach_shared_profiles_if_consented(contacts, db)

@router.get("/{contact_id}", response_model=ContactResponse)
async def get_contact(
    contact_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Retrieves a single contact. Strict ownership check:
    Returns 404 if the contact does not exist or belongs to another user account.
    """
    res = await db.execute(
        select(Contact).where(Contact.id == contact_id, Contact.user_id == current_user.id)
    )
    contact = res.scalars().first()
    if not contact:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contact not found or access denied."
        )
        
    results = await attach_shared_profiles_if_consented([contact], db)
    return results[0]

@router.put("/{contact_id}", response_model=ContactResponse)
@router.patch("/{contact_id}", response_model=ContactResponse)
async def update_contact(
    contact_id: int,
    contact_in: ContactUpdate,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Updates an owned contact via either PUT or PATCH.
    Fails with 404 if attempting to alter a contact owned by a different account.
    Checks for phone duplicate if phone is updated.
    """
    res = await db.execute(
        select(Contact).where(Contact.id == contact_id, Contact.user_id == current_user.id)
    )
    contact = res.scalars().first()
    if not contact:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contact not found or access denied."
        )

    # If updating phone, check duplicate against other contacts of current_user
    if contact_in.phone is not None and contact_in.phone != contact.phone:
        dup_res = await db.execute(
            select(Contact).where(
                Contact.user_id == current_user.id,
                Contact.phone == contact_in.phone,
                Contact.id != contact_id
            )
        )
        if dup_res.scalars().first():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Another contact with phone {contact_in.phone} already exists in your contacts list."
            )

    if contact_in.first_name is not None:
        contact.first_name = contact_in.first_name
    if contact_in.last_name is not None:
        contact.last_name = contact_in.last_name
    if contact_in.name is not None:
        contact.name = contact_in.name
    elif contact_in.first_name is not None or contact_in.last_name is not None:
        contact.name = f"{contact.first_name or ''} {contact.last_name or ''}".strip() or contact.name
        
    if contact_in.phone is not None:
        contact.phone = contact_in.phone
    if contact_in.email is not None:
        contact.email = contact_in.email
    if contact_in.country_calling_code is not None:
        contact.country_calling_code = contact_in.country_calling_code
    if contact_in.relationship_type is not None:
        contact.relationship_type = contact_in.relationship_type
    if contact_in.company is not None:
        contact.company = contact_in.company
        contact.organization = contact_in.company
    elif contact_in.organization is not None:
        contact.organization = contact_in.organization
        contact.company = contact_in.organization
    if contact_in.country is not None:
        contact.country = contact_in.country
    if contact_in.street_address is not None:
        contact.street_address = contact_in.street_address
    if contact_in.city is not None:
        contact.city = contact_in.city
    if contact_in.zip_code is not None:
        contact.zip_code = contact_in.zip_code
    if contact_in.preferred_language is not None:
        contact.preferred_language = contact_in.preferred_language
    if contact_in.inbound_handling is not None:
        contact.inbound_handling = contact_in.inbound_handling
    if contact_in.notes is not None:
        contact.notes = contact_in.notes
    if contact_in.private_contact is not None:
        contact.private_contact = contact_in.private_contact
        
    await db.commit()
    await db.refresh(contact)
    
    results = await attach_shared_profiles_if_consented([contact], db)
    return results[0]

@router.delete("/{contact_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_contact(
    contact_id: int,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """
    Deletes an owned contact.
    Rejects any attempt to delete another user's contact.
    """
    res = await db.execute(
        select(Contact).where(Contact.id == contact_id, Contact.user_id == current_user.id)
    )
    contact = res.scalars().first()
    if not contact:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Contact not found or access denied."
        )
        
    await db.delete(contact)
    await db.commit()
    return None
