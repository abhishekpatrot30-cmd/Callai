from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession

from backend.app.api.deps import get_current_user
from backend.app.core.database import get_db
from backend.app.models.user import User
from backend.app.schemas.saas import UsageSummaryResponse
from backend.app.services.billing_service import get_usage_summary

router = APIRouter()


@router.get("/summary", response_model=UsageSummaryResponse)
async def my_usage_summary(
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
):
    return await get_usage_summary(db, user_id=current_user.id)
