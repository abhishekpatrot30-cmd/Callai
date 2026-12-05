"""Baseline schema covering pre-2.0 CallMate AI tables without destructive changes.

Revision ID: 0001_baseline
Revises:
Create Date: 2026-12-04 00:59:00+00:00
"""

from typing import Sequence, Union
from alembic import op
from sqlalchemy import inspect

from backend.app.core.database import Base
import backend.app.models  # noqa: F401 - register models

revision: str = "0001_baseline"
down_revision: Union[str, Sequence[str], None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

BASELINE_TABLE_NAMES = [
    "users",
    "roles",
    "permissions",
    "role_permissions",
    "system_settings",
    "audit_logs",
    "verification_codes",
    "contacts",
    "consent_records",
    "messages",
    "audio_assets",
    "call_schedules",
    "call_attempts",
    "call_logs",
    "provider_webhook_events",
    "automations",
    "automation_jobs",
]


def upgrade() -> None:
    bind = op.get_bind()
    tables_to_create = [
        Base.metadata.tables[name]
        for name in BASELINE_TABLE_NAMES
        if name in Base.metadata.tables
    ]
    Base.metadata.create_all(bind=bind, tables=tables_to_create, checkfirst=True)


def downgrade() -> None:
    # Baseline preserves existing production/dev user data on downgrade.
    bind = op.get_bind()
    insp = inspect(bind)
    for name in reversed(BASELINE_TABLE_NAMES):
        if name in ("automations", "automation_jobs") and insp.has_table(name):
            op.drop_table(name)
