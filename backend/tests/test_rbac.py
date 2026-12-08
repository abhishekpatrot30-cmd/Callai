import pytest
from httpx import AsyncClient
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.core.security import get_password_hash
from backend.app.models.user import User, UserRole, UserStatus


@pytest.mark.asyncio
async def test_rbac_and_admin_security(client: AsyncClient, db_session: AsyncSession):
    superadmin = User(
        email="superadmin.test@callmate.ai",
        hashed_password=get_password_hash("SuperSecureAdmin123!"),
        full_name="Tester A",
        role=UserRole.SUPERADMIN,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    regular_user = User(
        email="regular.user@example.com",
        hashed_password=get_password_hash("RegularUser123!"),
        full_name="Regular User",
        role=UserRole.USER,
        status=UserStatus.ACTIVE,
        is_verified=True,
    )
    db_session.add_all([superadmin, regular_user])
    await db_session.commit()
    await db_session.refresh(regular_user)

    user_login = await client.post("/api/v1/auth/login", json={
        "email": "regular.user@example.com",
        "password": "RegularUser123!",
    })
    user_token = user_login.json()["access_token"]
    assert (
        await client.get("/api/v1/admin/metrics", headers={"Authorization": f"Bearer {user_token}"})
    ).status_code == 404

    # Account with legacy SUPERADMIN role signs in as a normal user; admin routes stay disabled (404)
    admin_login = await client.post("/api/v1/auth/login", json={
        "email": "superadmin.test@callmate.ai",
        "password": "SuperSecureAdmin123!",
    })
    assert admin_login.status_code == 200
    admin_token = admin_login.json()["access_token"]
    assert (
        await client.get("/api/v1/admin/metrics", headers={"Authorization": f"Bearer {admin_token}"})
    ).status_code == 404
    assert (
        await client.put(
            f"/api/v1/admin/users/{regular_user.id}/role",
            headers={"Authorization": f"Bearer {admin_token}"},
            json={"role": "ADMIN"},
        )
    ).status_code == 404
