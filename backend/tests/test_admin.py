import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.security import get_password_hash
from backend.app.models.user import User, UserRole, UserStatus


@pytest.mark.asyncio
async def test_private_mode_disables_all_admin_access_and_user_inspection(
    client: AsyncClient,
    db_session: AsyncSession,
):
    """
    Verifies private-project enforcement:
    - All /api/v1/admin/* endpoints are unmounted (404) even for ADMIN / SUPERADMIN accounts.
    - get_current_admin-protected routes deny access (403).
    """
    superadmin = User(
        email="private_superadmin@callmate.ai",
        hashed_password=get_password_hash("SuperSecurePassword123!"),
        full_name="Private Account A",
        role=UserRole.SUPERADMIN,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    admin_user = User(
        email="private_admin@callmate.ai",
        hashed_password=get_password_hash("AdminPassword123!"),
        full_name="Private Account B",
        role=UserRole.ADMIN,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    regular_user = User(
        email="private_user@example.com",
        hashed_password=get_password_hash("UserPassword123!"),
        full_name="Private User C",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    db_session.add_all([superadmin, admin_user, regular_user])
    await db_session.commit()
    await db_session.refresh(regular_user)

    # Every account signs in cleanly as a standard user; all /api/v1/admin/* endpoints remain unmounted (404)
    for email, password in (
        ("private_superadmin@callmate.ai", "SuperSecurePassword123!"),
        ("private_admin@callmate.ai", "AdminPassword123!"),
        ("private_user@example.com", "UserPassword123!"),
    ):
        login_res = await client.post("/api/v1/auth/login", json={"email": email, "password": password})
        assert login_res.status_code == 200
        assert login_res.json()["user"]["role"] == "user"
        headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

        for path in (
            "/api/v1/admin/metrics",
            "/api/v1/admin/calls",
            "/api/v1/admin/users",
            f"/api/v1/admin/users/{regular_user.id}/contacts?reason=test",
            "/api/v1/admin/audit-logs",
            "/api/v1/admin/roles",
            "/api/v1/admin/permissions-matrix",
            "/api/v1/admin/health",
            "/api/v1/admin/monitoring",
            "/api/v1/admin/subadmins",
            "/api/v1/admin/settings",
            "/api/v1/admin/ai/health",
        ):
            res = await client.get(path, headers=headers)
            assert res.status_code == 404, f"Expected 404 for disabled {path}, got {res.status_code}"

        plan_mut = await client.put(
            "/api/v1/subscriptions/plans/free",
            headers=headers,
            json={"monthly_tts_chars_limit": 100},
        )
        assert plan_mut.status_code == 403
