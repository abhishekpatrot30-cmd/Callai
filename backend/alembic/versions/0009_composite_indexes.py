"""Add composite indexes on call_logs and provider_webhook_events for faster queries and deduplication.

Revision ID: 0009_composite_indexes
Revises: 0008_security_hardening
Create Date: 2026-12-10 12:00:00+00:00
"""

from typing import Sequence, Union
from alembic import op
from sqlalchemy import inspect

revision: str = "0009_composite_indexes"
down_revision: Union[str, Sequence[str], None] = "0008_security_hardening"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_index(insp, table_name: str, index_name: str) -> bool:
    if not insp.has_table(table_name):
        return False
    return any(idx.get("name") == index_name for idx in insp.get_indexes(table_name))


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("call_logs"):
        if not _has_index(insp, "call_logs", "ix_call_logs_user_created"):
            op.create_index("ix_call_logs_user_created", "call_logs", ["user_id", "created_at"])
        if not _has_index(insp, "call_logs", "ix_call_logs_user_status"):
            op.create_index("ix_call_logs_user_status", "call_logs", ["user_id", "status"])
    if insp.has_table("provider_webhook_events"):
        if not _has_index(insp, "provider_webhook_events", "ix_provider_webhook_sid_event_proc"):
            op.create_index(
                "ix_provider_webhook_sid_event_proc",
                "provider_webhook_events",
                ["call_sid", "event_type", "processed"],
            )


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if _has_index(insp, "provider_webhook_events", "ix_provider_webhook_sid_event_proc"):
        op.drop_index("ix_provider_webhook_sid_event_proc", table_name="provider_webhook_events")
    if _has_index(insp, "call_logs", "ix_call_logs_user_status"):
        op.drop_index("ix_call_logs_user_status", table_name="call_logs")
    if _has_index(insp, "call_logs", "ix_call_logs_user_created"):
        op.drop_index("ix_call_logs_user_created", table_name="call_logs")
