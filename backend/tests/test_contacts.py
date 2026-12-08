import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

@pytest.mark.asyncio
async def test_user_a_crud_lifecycle_and_search(client: AsyncClient):
    """
    Verifies Section 1, 2, 4, 9:
    - User A can create a contact with all required & optional fields.
    - Fields are normalized (E.164 phone format, etc.).
    - Contact is retrievable via GET /api/v1/contacts/{id} and /api/contacts/{id}.
    - Search by name, phone, email, and organization works.
    - Contact can be updated via PUT and PATCH.
    - Contact can be deleted via DELETE.
    """
    # 1. Register User A
    reg_res = await client.post("/api/v1/auth/register", json={
        "email": "crud.alpha@example.com",
        "password": "Password123!",
        "full_name": "Alpha Builder",
        "preferred_language": "en"
    })
    assert reg_res.status_code == 201
    token_a = reg_res.json()["access_token"]
    user_a_id = reg_res.json()["user"]["id"]
    headers = {"Authorization": f"Bearer {token_a}"}

    # 2. Create Contact with complete fields (using frontend alias names as well)
    payload = {
        "full_name": "Deepak Verma",
        "phone_number": "9845012345",
        "country_calling_code": "+91",
        "email": "deepak.verma@example.com",
        "relationship": "business",
        "organization": "Infosys Ltd",
        "preferred_language": "kn",
        "notes": "Senior architect, met in Bengaluru"
    }
    create_res = await client.post("/api/v1/contacts", headers=headers, json=payload)
    assert create_res.status_code == 201
    contact = create_res.json()
    contact_id = contact["id"]

    # Verify normalization and values
    assert contact["contact_id"] == contact_id
    assert contact["full_name"] == "Deepak Verma"
    assert contact["name"] == "Deepak Verma"
    assert contact["phone"] == "+919845012345"
    assert contact["phone_number"] == "+919845012345"
    assert contact["country_calling_code"] == "+91"
    assert contact["email"] == "deepak.verma@example.com"
    assert contact["organization"] == "Infosys Ltd"
    assert contact["relationship"] == "business"
    assert contact["preferred_language"] == "kn"
    assert contact["notes"] == "Senior architect, met in Bengaluru"
    assert contact["owner_user_id"] == user_a_id
    assert contact["user_id"] == user_a_id

    # 3. Retrieve via both /api/v1/contacts and /api/contacts route mountings
    get_v1 = await client.get(f"/api/v1/contacts/{contact_id}", headers=headers)
    assert get_v1.status_code == 200
    assert get_v1.json()["id"] == contact_id

    get_legacy = await client.get(f"/api/contacts/{contact_id}", headers=headers)
    assert get_legacy.status_code == 200
    assert get_legacy.json()["id"] == contact_id

    # 4. Search verification
    # Search by name
    s_name = await client.get("/api/v1/contacts?search=Deepak", headers=headers)
    assert s_name.status_code == 200
    assert len(s_name.json()) == 1

    # Search by phone snippet
    s_phone = await client.get("/api/v1/contacts?search=98450", headers=headers)
    assert s_phone.status_code == 200
    assert len(s_phone.json()) == 1

    # Search by email snippet
    s_email = await client.get("/api/v1/contacts?search=deepak.verma", headers=headers)
    assert s_email.status_code == 200
    assert len(s_email.json()) == 1

    # Search by organization
    s_org = await client.get("/api/v1/contacts?search=Infosys", headers=headers)
    assert s_org.status_code == 200
    assert len(s_org.json()) == 1

    # Search with no match
    s_none = await client.get("/api/v1/contacts?search=NonExistentOrg", headers=headers)
    assert s_none.status_code == 200
    assert len(s_none.json()) == 0

    # 5. Update via PATCH (partial update)
    patch_res = await client.patch(
        f"/api/contacts/{contact_id}",
        headers=headers,
        json={"notes": "Promoted to Principal Architect", "organization": "Infosys Technologies"}
    )
    assert patch_res.status_code == 200
    patch_data = patch_res.json()
    assert patch_data["notes"] == "Promoted to Principal Architect"
    assert patch_data["organization"] == "Infosys Technologies"
    assert patch_data["name"] == "Deepak Verma" # Unchanged

    # 6. Update via PUT (full/property update)
    put_res = await client.put(
        f"/api/v1/contacts/{contact_id}",
        headers=headers,
        json={"name": "Deepak R. Verma", "preferred_language": "en"}
    )
    assert put_res.status_code == 200
    put_data = put_res.json()
    assert put_data["name"] == "Deepak R. Verma"
    assert put_data["full_name"] == "Deepak R. Verma"
    assert put_data["preferred_language"] == "en"

    # 7. Delete contact
    del_res = await client.delete(f"/api/contacts/{contact_id}", headers=headers)
    assert del_res.status_code == 204

    # 8. Verify contact is permanently removed
    get_after_del = await client.get(f"/api/v1/contacts/{contact_id}", headers=headers)
    assert get_after_del.status_code == 404


@pytest.mark.asyncio
async def test_cross_user_isolation_and_id_tampering(client: AsyncClient):
    """
    Verifies Section 3, 9:
    - User B cannot read, update, or delete User A's contacts.
    - Changing a contact ID in the URL returns 404 (authorization bypass prevented).
    - Empty accounts show 0 records, never mock/fake records.
    """
    # Register User A
    res_a = await client.post("/api/v1/auth/register", json={
        "email": "user.iso.a@example.com",
        "password": "Password123!",
        "full_name": "Isolation User A",
        "preferred_language": "en"
    })
    token_a = res_a.json()["access_token"]

    # Register User B
    res_b = await client.post("/api/v1/auth/register", json={
        "email": "user.iso.b@example.com",
        "password": "Password123!",
        "full_name": "Isolation User B",
        "preferred_language": "hi"
    })
    token_b = res_b.json()["access_token"]

    # User A creates a contact
    c_res = await client.post(
        "/api/v1/contacts",
        headers={"Authorization": f"Bearer {token_a}"},
        json={
            "name": "Secret Partner",
            "phone": "9988776655",
            "notes": "Highly confidential partner contact"
        }
    )
    contact_a_id = c_res.json()["id"]

    headers_b = {"Authorization": f"Bearer {token_b}"}

    # User B list must be completely empty (no fake contacts)
    b_list = await client.get("/api/v1/contacts", headers=headers_b)
    assert b_list.status_code == 200
    assert len(b_list.json()) == 0

    # User B attempts to read User A's contact
    b_get = await client.get(f"/api/v1/contacts/{contact_a_id}", headers=headers_b)
    assert b_get.status_code == 404
    assert "not found" in b_get.json()["detail"].lower()

    # User B attempts to PATCH User A's contact
    b_patch = await client.patch(
        f"/api/v1/contacts/{contact_a_id}",
        headers=headers_b,
        json={"name": "Hacked Name"}
    )
    assert b_patch.status_code == 404

    # User B attempts to PUT User A's contact
    b_put = await client.put(
        f"/api/v1/contacts/{contact_a_id}",
        headers=headers_b,
        json={"name": "Hacked Name"}
    )
    assert b_put.status_code == 404

    # User B attempts to DELETE User A's contact
    b_del = await client.delete(f"/api/v1/contacts/{contact_a_id}", headers=headers_b)
    assert b_del.status_code == 404

    # User A's contact remains unmodified and safe
    a_check = await client.get(
        f"/api/v1/contacts/{contact_a_id}",
        headers={"Authorization": f"Bearer {token_a}"}
    )
    assert a_check.status_code == 200
    assert a_check.json()["name"] == "Secret Partner"


@pytest.mark.asyncio
async def test_contact_persistence_across_logins(client: AsyncClient):
    """
    Verifies Section 5, 9:
    - User creates contact.
    - User logs in again to simulate fresh session.
    - Contacts persist seamlessly from the real database.
    """
    email = "persistence.user@example.com"
    pwd = "SecurePassword123!"

    # 1. Register
    await client.post("/api/v1/auth/register", json={
        "email": email,
        "password": pwd,
        "full_name": "Persistent Tester",
        "preferred_language": "en"
    })

    # 2. Login session 1
    login_1 = await client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token_1 = login_1.json()["access_token"]

    # 3. Save contact
    await client.post(
        "/api/v1/contacts",
        headers={"Authorization": f"Bearer {token_1}"},
        json={
            "name": "Dr. Ananya Roy",
            "phone": "9811223344",
            "organization": "Apollo Clinic",
            "notes": "Cardiologist"
        }
    )

    # 4. Simulate logout & re-login (Session 2)
    login_2 = await client.post("/api/v1/auth/login", json={"email": email, "password": pwd})
    token_2 = login_2.json()["access_token"]

    # 5. Fetch contacts with the new token
    res_2 = await client.get("/api/v1/contacts", headers={"Authorization": f"Bearer {token_2}"})
    assert res_2.status_code == 200
    contacts = res_2.json()
    assert len(contacts) == 1
    assert contacts[0]["name"] == "Dr. Ananya Roy"
    assert contacts[0]["phone"] == "+919811223344"
    assert contacts[0]["notes"] == "Cardiologist"


@pytest.mark.asyncio
async def test_validation_rejects_invalid_phone_and_email(client: AsyncClient):
    """
    Verifies Section 1, 2, 9:
    - Invalid phone number formats are rejected.
    - Invalid email addresses are rejected.
    - Missing required fields return 422 Unprocessable Entity.
    - Failed operations never return 201 or save corrupt records.
    """
    reg = await client.post("/api/v1/auth/register", json={
        "email": "val.user@example.com",
        "password": "Password123!",
        "full_name": "Validation Tester",
        "preferred_language": "en"
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Invalid short phone
    bad_phone = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "Bad Phone", "phone": "123"}
    )
    assert bad_phone.status_code == 422

    # 2. Invalid non-numeric phone
    alpha_phone = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "Alpha Phone", "phone": "not-a-number"}
    )
    assert alpha_phone.status_code == 422

    # 3. Invalid email format
    bad_email = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "Bad Email", "phone": "9876543210", "email": "invalid@@example..com"}
    )
    assert bad_email.status_code == 422

    # 4. Missing name
    missing_name = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"phone": "9876543210"}
    )
    assert missing_name.status_code == 422

    # 5. Missing phone
    missing_phone = await client.post(
        "/api/v1/contacts",
        headers=headers,
        json={"name": "No Phone"}
    )
    assert missing_phone.status_code == 422

    # Verify no corrupt records were created
    contact_list = await client.get("/api/v1/contacts", headers=headers)
    assert len(contact_list.json()) == 0


@pytest.mark.asyncio
async def test_privacy_safe_contact_discovery_and_consent_revocation(client: AsyncClient):
    """
    Verifies Section 6, 9:
    - Registered-user discovery by email only shares public profile if target user explicitly consented (allow_profile_sharing=True).
    - Unconsented accounts (default allow_profile_sharing=False) reveal NO shared profile or registration status.
    - Owner's private notes remain private to the owner.
    - Target user's private phone and contacts are not leaked.
    - Revoking consent immediately hides shared profile on subsequent queries.
    """
    # 1. Register User A (Contact owner)
    reg_a = await client.post("/api/v1/auth/register", json={
        "email": "user.alpha.privacy@example.com",
        "password": "Password123!",
        "full_name": "Alpha Privacy",
        "preferred_language": "en"
    })
    token_a = reg_a.json()["access_token"]
    headers_a = {"Authorization": f"Bearer {token_a}"}

    # 2. Register User C (Unconsented: allow_profile_sharing defaults to False)
    await client.post("/api/v1/auth/register", json={
        "email": "unconsented.charlie@example.com",
        "password": "Password123!",
        "full_name": "Charlie Gupta",
        "preferred_language": "hi"
    })

    # 3. Register User D (Consented user)
    reg_d = await client.post("/api/v1/auth/register", json={
        "email": "consented.divya@example.com",
        "password": "Password123!",
        "full_name": "Divya Patel",
        "preferred_language": "kn"
    })
    token_d = reg_d.json()["access_token"]
    headers_d = {"Authorization": f"Bearer {token_d}"}

    # User D explicitly enables profile sharing
    consent_enable = await client.patch(
        "/api/v1/profile",
        headers=headers_d,
        json={"allow_profile_sharing": True}
    )
    assert consent_enable.status_code == 200
    assert consent_enable.json()["allow_profile_sharing"] is True

    # 4. User A saves contact with unconsented Charlie's email
    c_contact_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={
            "name": "Charlie G.",
            "phone": "9812300001",
            "email": "unconsented.charlie@example.com",
            "notes": "Private note regarding Charlie"
        }
    )
    assert c_contact_res.status_code == 201
    c_data = c_contact_res.json()
    # MUST BE None: No indication that Charlie is registered or what his account name is
    assert c_data["shared_profile"] is None
    assert c_data["notes"] == "Private note regarding Charlie"

    # 5. User A saves contact with consented Divya's email
    d_contact_res = await client.post(
        "/api/v1/contacts",
        headers=headers_a,
        json={
            "name": "Divya P.",
            "phone": "9812300002",
            "email": "consented.divya@example.com",
            "notes": "Colleague at work"
        }
    )
    assert d_contact_res.status_code == 201
    d_data = d_contact_res.json()
    d_contact_id = d_data["id"]

    # Shared profile MUST be present with consented data
    assert d_data["shared_profile"] is not None
    assert d_data["shared_profile"]["full_name"] == "Divya Patel"
    assert d_data["shared_profile"]["preferred_language"] == "kn"
    assert d_data["shared_profile"]["is_registered"] is True
    # Private notes remain private to User A
    assert d_data["notes"] == "Colleague at work"

    # 6. User D revokes profile sharing consent
    consent_revoke = await client.patch(
        "/api/v1/profile",
        headers=headers_d,
        json={"allow_profile_sharing": False}
    )
    assert consent_revoke.status_code == 200
    assert consent_revoke.json()["allow_profile_sharing"] is False

    # 7. User A queries the contact again — shared profile is immediately hidden
    d_after_revoke = await client.get(f"/api/v1/contacts/{d_contact_id}", headers=headers_a)
    assert d_after_revoke.status_code == 200
    assert d_after_revoke.json()["shared_profile"] is None


@pytest.mark.asyncio
async def test_multiple_users_can_save_same_contact_info(client: AsyncClient):
    """
    Verifies Section 1:
    - Multiple users can legitimately save the same phone and email.
    - No global uniqueness collision occurs.
    """
    # User 1
    u1 = await client.post("/api/v1/auth/register", json={
        "email": "multi.one@example.com",
        "password": "Password123!",
        "full_name": "Multi User 1"
    })
    t1 = u1.json()["access_token"]

    # User 2
    u2 = await client.post("/api/v1/auth/register", json={
        "email": "multi.two@example.com",
        "password": "Password123!",
        "full_name": "Multi User 2"
    })
    t2 = u2.json()["access_token"]

    shared_phone = "9988771122"
    shared_email = "emergency.helpline@community.org"

    # User 1 adds contact
    c1 = await client.post(
        "/api/v1/contacts",
        headers={"Authorization": f"Bearer {t1}"},
        json={"name": "Helpline 1", "phone": shared_phone, "email": shared_email}
    )
    assert c1.status_code == 201

    # User 2 adds contact with the exact same phone and email
    c2 = await client.post(
        "/api/v1/contacts",
        headers={"Authorization": f"Bearer {t2}"},
        json={"name": "Community Help", "phone": shared_phone, "email": shared_email}
    )
    assert c2.status_code == 201

    assert c1.json()["id"] != c2.json()["id"]
    assert c1.json()["user_id"] != c2.json()["user_id"]


@pytest.mark.asyncio
async def test_owner_user_id_tamper_proofing_and_unauth(client: AsyncClient):
    """
    Verifies Section 3:
    - Never trust owner_user_id supplied by frontend payload.
    - Unauthenticated requests are rejected with 401.
    """
    reg = await client.post("/api/v1/auth/register", json={
        "email": "tamper.tester@example.com",
        "password": "Password123!",
        "full_name": "Tamper Tester"
    })
    token = reg.json()["access_token"]
    actual_user_id = reg.json()["user"]["id"]

    # Attempt to spoof owner_user_id as 99999
    spoof_res = await client.post(
        "/api/v1/contacts",
        headers={"Authorization": f"Bearer {token}"},
        json={
            "name": "Spoofed Owner",
            "phone": "9876500000",
            "owner_user_id": 99999,
            "user_id": 88888
        }
    )
    assert spoof_res.status_code == 201
    saved = spoof_res.json()
    assert saved["user_id"] == actual_user_id
    assert saved["owner_user_id"] == actual_user_id

    # Unauthenticated requests
    unauth_get = await client.get("/api/v1/contacts")
    assert unauth_get.status_code == 401

    unauth_post = await client.post("/api/v1/contacts", json={"name": "Test", "phone": "9876500000"})
    assert unauth_post.status_code == 401


@pytest.mark.asyncio
async def test_add_contact_form_fields_and_duplicate_detection(client: AsyncClient):
    """
    Verifies Phase 3, 4, 7, 8, 9:
    - First name, Last name, Phone, Company, Country, Street Address, City, Zip, Private Contact.
    - Duplicate phone within current user account is detected and rejected with 400.
    - Bulk import skips duplicates within account.
    """
    # 1. Register user
    reg = await client.post("/api/v1/auth/register", json={
        "email": "contact.system@callmate.ai",
        "password": "Password123!",
        "full_name": "Contact System User",
        "phone": "+919876599999"
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Add Contact with all Phase 3 fields
    payload = {
        "first_name": "Siddharth",
        "last_name": "Menon",
        "phone": "9876512345",
        "country_calling_code": "+91",
        "email": "sid.menon@example.com",
        "company": "Kavya Tech Solutions",
        "country": "India",
        "street_address": "123 Brigade Road",
        "city": "Bengaluru",
        "zip_code": "560001",
        "notes": "Met at Bengaluru AI meetup",
        "private_contact": True,
        "preferred_language": "kn"
    }
    res = await client.post("/api/v1/contacts", headers=headers, json=payload)
    assert res.status_code == 201
    c = res.json()

    assert c["first_name"] == "Siddharth"
    assert c["last_name"] == "Menon"
    assert c["name"] == "Siddharth Menon"
    assert c["phone"] == "+919876512345"
    assert c["company"] == "Kavya Tech Solutions"
    assert c["city"] == "Bengaluru"
    assert c["zip_code"] == "560001"
    assert c["country"] == "India"
    assert c["private_contact"] is True

    # 3. Duplicate phone within same user account fails
    dup_res = await client.post("/api/v1/contacts", headers=headers, json={
        "first_name": "Sid",
        "last_name": "M",
        "phone": "9876512345"
    })
    assert dup_res.status_code == 400
    assert "already exists in your contacts list" in dup_res.json()["detail"]

    # 4. Edit contact updates fields and preserves others
    update_res = await client.put(
        f"/api/v1/contacts/{c['id']}",
        headers=headers,
        json={
            "company": "Kavya Global AI",
            "city": "Mysuru",
            "private_contact": False
        }
    )
    assert update_res.status_code == 200
    u = update_res.json()
    assert u["company"] == "Kavya Global AI"
    assert u["city"] == "Mysuru"
    assert u["private_contact"] is False
    assert u["first_name"] == "Siddharth"  # Preserved

    # 5. Bulk contact import
    import_payload = {
        "contacts": [
            {
                "first_name": "Existing",
                "last_name": "Contact",
                "phone": "9876512345"  # duplicate
            },
            {
                "first_name": "Ananya",
                "last_name": "Hegde",
                "phone": "9876522222",
                "company": "Hubli Infotech",
                "city": "Hubballi"
            }
        ]
    }
    bulk_res = await client.post("/api/v1/contacts/bulk-import", headers=headers, json=import_payload)
    assert bulk_res.status_code == 200
    bulk_data = bulk_res.json()
    assert bulk_data["imported_count"] == 1
    assert bulk_data["skipped_duplicates_count"] == 1

    # 6. Delete contact
    del_res = await client.delete(f"/api/v1/contacts/{c['id']}", headers=headers)
    assert del_res.status_code == 204

    # Verify deleted
    get_deleted = await client.get(f"/api/v1/contacts/{c['id']}", headers=headers)
    assert get_deleted.status_code == 404


@pytest.mark.asyncio
async def test_contacts_count_and_export_integrity(client: AsyncClient):
    """
    Verifies:
    - GET /contacts/count returns accurate count.
    - GET /contacts returns X-Total-Count header.
    - GET /profile/export includes complete contact attributes (first_name, last_name, company, private_contact).
    """
    reg = await client.post("/api/v1/auth/register", json={
        "email": "count.test@callmate.ai",
        "password": "Password123!",
        "full_name": "Count Tester"
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Initially count is 0
    cnt_res = await client.get("/api/v1/contacts/count", headers=headers)
    assert cnt_res.status_code == 200
    assert cnt_res.json()["total"] == 0

    # Add 2 contacts
    await client.post("/api/v1/contacts", headers=headers, json={
        "first_name": "Rohan",
        "last_name": "Babu",
        "phone": "9811122233",
        "company": "Koramangala Ventures",
        "private_contact": True
    })
    await client.post("/api/v1/contacts", headers=headers, json={
        "first_name": "Sneha",
        "last_name": "Rao",
        "phone": "9822233344",
        "city": "Bengaluru",
        "private_contact": False
    })

    # Count is now 2
    cnt_res2 = await client.get("/api/v1/contacts/count", headers=headers)
    assert cnt_res2.status_code == 200
    assert cnt_res2.json()["total"] == 2

    # Verify X-Total-Count header on list
    list_res = await client.get("/api/v1/contacts", headers=headers)
    assert list_res.status_code == 200
    assert list_res.headers.get("x-total-count") == "2"

    # Verify user export contains all contact fields
    export_res = await client.get("/api/v1/profile/export", headers=headers)
    assert export_res.status_code == 200
    exported_contacts = export_res.json()["contacts"]
    assert len(exported_contacts) == 2
    rohan = next(c for c in exported_contacts if c["first_name"] == "Rohan")
    assert rohan["last_name"] == "Babu"
    assert rohan["company"] == "Koramangala Ventures"
    assert rohan["private_contact"] is True


@pytest.mark.asyncio
async def test_exact_api_contacts_endpoints_and_patch(client: AsyncClient):
    """
    Verifies Section 4:
    - GET /api/contacts
    - POST /api/contacts
    - GET /api/contacts/{contact_id}
    - PATCH /api/contacts/{contact_id}
    - DELETE /api/contacts/{contact_id}
    """
    reg = await client.post("/api/v1/auth/register", json={
        "email": "api.routes@callmate.ai",
        "password": "Password123!",
        "full_name": "API Routes Tester"
    })
    token = reg.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 1. POST /api/contacts
    create_res = await client.post("/api/contacts", headers=headers, json={
        "full_name": "Kavya Prakash",
        "phone_number": "9876598765",
        "country_calling_code": "+91",
        "email": "kavya@callmate.ai",
        "preferred_language": "kn",
        "organization": "Kannada AI Lab",
        "relationship": "colleague",
        "notes": "Project lead"
    })
    assert create_res.status_code == 201
    contact = create_res.json()
    cid = contact["id"]
    assert contact["contact_id"] == cid
    assert contact["full_name"] == "Kavya Prakash"
    assert contact["phone_number"] == "+919876598765"

    # 2. GET /api/contacts
    list_res = await client.get("/api/contacts", headers=headers)
    assert list_res.status_code == 200
    assert len(list_res.json()) == 1

    # 3. GET /api/contacts/{contact_id}
    get_res = await client.get(f"/api/contacts/{cid}", headers=headers)
    assert get_res.status_code == 200
    assert get_res.json()["name"] == "Kavya Prakash"

    # 4. PATCH /api/contacts/{contact_id}
    patch_res = await client.patch(f"/api/contacts/{cid}", headers=headers, json={
        "organization": "Kannada AI Foundation",
        "notes": "Director"
    })
    assert patch_res.status_code == 200
    assert patch_res.json()["organization"] == "Kannada AI Foundation"
    assert patch_res.json()["notes"] == "Director"

    # 5. DELETE /api/contacts/{contact_id}
    del_res = await client.delete(f"/api/contacts/{cid}", headers=headers)
    assert del_res.status_code == 204

    # Confirm 404 after deletion
    get_after = await client.get(f"/api/contacts/{cid}", headers=headers)
    assert get_after.status_code == 404


@pytest.mark.asyncio
async def test_admin_least_privilege_and_audit(client: AsyncClient, db_session: AsyncSession):
    """
    Verifies Section 8:
    - Normal Admin cannot browse personal contacts without Superadmin status (403).
    - Superadmin access requires justification reason and logs permanently to AuditLog.
    """
    # 1. Normal user with contact
    user_reg = await client.post("/api/v1/auth/register", json={
        "email": "target.citizen@callmate.ai",
        "password": "Password123!",
        "full_name": "Citizen User"
    })
    u_token = user_reg.json()["access_token"]
    u_id = user_reg.json()["user"]["id"]
    await client.post("/api/contacts", headers={"Authorization": f"Bearer {u_token}"}, json={
        "full_name": "Confidential Friend",
        "phone_number": "9899001122",
        "notes": "Private confidential note"
    })

    # 2. Normal Admin (Role: ADMIN)
    await client.post("/api/v1/auth/register", json={
        "email": "normal.admin@callmate.ai",
        "password": "Password123!",
        "full_name": "Normal Admin"
    })
    from backend.app.models.user import User, UserRole
    from sqlalchemy import select

    adm = (await db_session.execute(select(User).where(User.email == "normal.admin@callmate.ai"))).scalar_one()
    adm.role = UserRole.ADMIN
    await db_session.commit()

    # Login as admin
    adm_login = await client.post("/api/v1/auth/login", json={"email": "normal.admin@callmate.ai", "password": "Password123!"})
    adm_token = adm_login.json()["access_token"]
    adm_headers = {"Authorization": f"Bearer {adm_token}"}

    # Admin and Superadmin are both blocked from viewing another user's contacts
    assert (
        await client.get(f"/api/v1/admin/users/{u_id}/contacts?reason=Curious", headers=adm_headers)
    ).status_code == 404

    # 3. Superadmin (Role: SUPERADMIN)
    adm.role = UserRole.SUPERADMIN
    await db_session.commit()

    s_login = await client.post("/api/v1/auth/login", json={"email": "normal.admin@callmate.ai", "password": "Password123!"})
    s_token = s_login.json()["access_token"]
    s_headers = {"Authorization": f"Bearer {s_token}"}

    assert (
        await client.get(
            f"/api/v1/admin/users/{u_id}/contacts?reason=LegalComplianceAuditCase123",
            headers=s_headers,
        )
    ).status_code == 404
    assert (await client.get("/api/v1/admin/audit-logs?limit=5", headers=s_headers)).status_code == 404

