import uuid
import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.security import get_password_hash
from backend.app.models.user import User, UserRole, UserStatus


async def _register_user(client: AsyncClient, email: str, full_name: str):
    res = await client.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "Password123!", "full_name": full_name, "preferred_language": "en"},
    )
    assert res.status_code == 201
    return {"Authorization": f"Bearer {res.json()['access_token']}"}, res.json()["user"]


@pytest.mark.asyncio
async def test_workspace_isolation_roles_categories_and_analytics(client: AsyncClient):
    assert (await client.get("/api/v1/workspaces")).status_code == 401

    email_a = f"ws.a.{uuid.uuid4().hex[:6]}@example.com"
    email_b = f"ws.b.{uuid.uuid4().hex[:6]}@example.com"
    email_c = f"ws.c.{uuid.uuid4().hex[:6]}@example.com"
    headers_a, _ = await _register_user(client, email_a, "Owner A")
    headers_b, _ = await _register_user(client, email_b, "Member B")
    headers_c, _ = await _register_user(client, email_c, "Outsider C")

    ws_res = await client.post(
        "/api/v1/workspaces",
        headers=headers_a,
        json={"name": "Clinic Ops", "mode": "business", "default_language": "kn", "timezone": "Asia/Kolkata"},
    )
    assert ws_res.status_code == 201
    ws_id = ws_res.json()["id"]

    # Outsider C gets 404 on workspace resources
    assert (await client.get(f"/api/v1/workspaces/{ws_id}/categories", headers=headers_c)).status_code == 404
    assert (await client.get(f"/api/v1/workspaces/{ws_id}/analytics", headers=headers_c)).status_code == 404

    # Owner adds Member B as MEMBER; duplicate invite -> 409; MEMBER cannot invite C -> 403
    add_b = await client.post(
        f"/api/v1/workspaces/{ws_id}/members",
        headers=headers_a,
        json={"email": email_b, "role": "MEMBER"},
    )
    assert add_b.status_code == 201
    assert (
        await client.post(f"/api/v1/workspaces/{ws_id}/members", headers=headers_a, json={"email": email_b, "role": "MEMBER"})
    ).status_code == 409
    assert (
        await client.post(f"/api/v1/workspaces/{ws_id}/members", headers=headers_b, json={"email": email_c, "role": "MEMBER"})
    ).status_code == 403

    # Category & analytics work for workspace member B, stay 404 for outsider C
    cat_res = await client.post(
        f"/api/v1/workspaces/{ws_id}/categories",
        headers=headers_b,
        json={"name": "Follow-up Patients", "description": "Weekly checkups"},
    )
    assert cat_res.status_code == 201
    analytics = await client.get(f"/api/v1/workspaces/{ws_id}/analytics", headers=headers_b)
    assert analytics.status_code == 200
    assert analytics.json()["member_count"] == 2
    assert analytics.json()["category_count"] == 1


@pytest.mark.asyncio
async def test_subscriptions_usage_entitlements_and_admin_monitoring(
    client: AsyncClient,
    db_session: AsyncSession,
):
    assert (await client.get("/api/v1/usage/summary")).status_code == 401
    assert (await client.get("/api/v1/subscriptions/me")).status_code == 401

    headers_u, _ = await _register_user(client, f"sub.u.{uuid.uuid4().hex[:6]}@example.com", "Sub User")

    # Default free subscription assigned cleanly from DB plans
    plans = (await client.get("/api/v1/subscriptions/plans")).json()
    assert any(p["code"] == "free" for p in plans)
    assert any(p["code"] == "pro" for p in plans)

    my_sub = await client.get("/api/v1/subscriptions/me", headers=headers_u)
    assert my_sub.status_code == 200
    assert my_sub.json()["plan"]["code"] == "free"

    # Non-admin user cannot activate paid Pro tier without payment verification -> 402
    paid_attempt = await client.post(
        "/api/v1/subscriptions/select-plan",
        headers=headers_u,
        json={"plan_code": "pro"},
    )
    assert paid_attempt.status_code == 402

    # Usage metering increases after /assistant/command and /audio/synthesize
    await client.post("/api/v1/assistant/command", headers=headers_u, json={"message": "Show my upcoming calls"})
    await client.post(
        "/api/v1/audio/synthesize",
        headers=headers_u,
        json={"title": "Quota Test", "text": "Hello metered test message", "language": "en", "voice_identifier": "alloy"},
    )
    usage = await client.get("/api/v1/usage/summary", headers=headers_u)
    assert usage.status_code == 200
    assert usage.json()["ai_tokens_used"] > 0
    assert usage.json()["tts_chars_used"] >= 20

    # Admin monitoring & plan override endpoints are disabled in private mode
    assert (await client.get("/api/v1/admin/monitoring", headers=headers_u)).status_code == 404

    admin_email = f"mon.adm.{uuid.uuid4().hex[:6]}@example.com"
    db_session.add(
        User(
            email=admin_email,
            hashed_password=get_password_hash("AdminPass123!"),
            full_name="Monitoring Account",
            role=UserRole.ADMIN,
            status=UserStatus.ACTIVE,
            is_verified=True,
        )
    )
    await db_session.commit()
    adm_login = await client.post("/api/v1/auth/login", json={"email": admin_email, "password": "AdminPass123!"})
    assert adm_login.status_code == 200
    headers_adm = {"Authorization": f"Bearer {adm_login.json()['access_token']}"}

    assert (await client.get("/api/v1/admin/monitoring", headers=headers_adm)).status_code == 404
    assert (
        await client.put(
            "/api/v1/subscriptions/plans/free",
            headers=headers_adm,
            json={"monthly_tts_chars_limit": 100},
        )
    ).status_code == 403

    # Tightening free TTS limit in DB still enforces 402 quota cleanly
    from sqlalchemy import select
    from backend.app.models.saas import SubscriptionPlan

    free_plan = (await db_session.execute(select(SubscriptionPlan).where(SubscriptionPlan.code == "free"))).scalar_one()
    orig_limit = free_plan.monthly_tts_chars_limit
    free_plan.monthly_tts_chars_limit = 100.0
    await db_session.commit()

    blocked_tts = await client.post(
        "/api/v1/audio/synthesize",
        headers=headers_u,
        json={
            "title": "Blocked Over Quota",
            "text": "X" * 120,
            "language": "en",
            "voice_identifier": "alloy",
        },
    )
    assert blocked_tts.status_code == 402

    free_plan.monthly_tts_chars_limit = orig_limit
    await db_session.commit()
