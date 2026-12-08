"""Add multi-provider voice orchestration, call purpose, direction, and inbound handoff columns.

Revision ID: 0006_voice_orchestration
Revises: 0005_saas_modules
Create Date: 2026-12-07 00:45:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0006_voice_orchestration"
down_revision: Union[str, Sequence[str], None] = "0005_saas_modules"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _add_column_if_missing(insp, table_name: str, col: sa.Column) -> None:
    if insp.has_table(table_name):
        existing = {c["name"] for c in insp.get_columns(table_name)}
        if col.name not in existing:
            op.add_column(table_name, col)


def _create_index_if_missing(insp, table_name: str, index_name: str, cols: list[str]) -> None:
    if insp.has_table(table_name):
        existing_idx = {idx["name"] for idx in insp.get_indexes(table_name)}
        if index_name not in existing_idx:
            op.create_index(index_name, table_name, cols, unique=False)


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)

    _add_column_if_missing(insp, "call_schedules", sa.Column("call_purpose", sa.String(length=255), nullable=True))
    _add_column_if_missing(insp, "call_schedules", sa.Column("ai_instructions", sa.Text(), nullable=True))

    _add_column_if_missing(
        insp,
        "call_logs",
        sa.Column("direction", sa.String(length=16), nullable=False, server_default="OUTBOUND"),
    )
    _add_column_if_missing(insp, "call_logs", sa.Column("call_outcome", sa.String(length=32), nullable=True))
    _add_column_if_missing(insp, "call_logs", sa.Column("call_purpose", sa.String(length=255), nullable=True))
    _add_column_if_missing(insp, "call_logs", sa.Column("ai_provider_used", sa.String(length=64), nullable=True))
    _add_column_if_missing(
        insp,
        "call_logs",
        sa.Column("recording_disclosed", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    _create_index_if_missing(insp, "call_logs", "ix_call_logs_direction", ["direction"])
    _create_index_if_missing(insp, "call_logs", "ix_call_logs_call_outcome", ["call_outcome"])

    _add_column_if_missing(insp, "inbound_routes", sa.Column("handoff_phone_number", sa.String(length=32), nullable=True))
    _add_column_if_missing(
        insp,
        "inbound_routes",
        sa.Column("enable_recording", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    _add_column_if_missing(
        insp,
        "inbound_routes",
        sa.Column("ai_disclosure_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    for table_name, col_name in (
        ("inbound_routes", "ai_disclosure_enabled"),
        ("inbound_routes", "enable_recording"),
        ("inbound_routes", "handoff_phone_number"),
        ("call_logs", "recording_disclosed"),
        ("call_logs", "ai_provider_used"),
        ("call_logs", "call_purpose"),
        ("call_logs", "call_outcome"),
        ("call_logs", "direction"),
        ("call_schedules", "ai_instructions"),
        ("call_schedules", "call_purpose"),
    ):
        if insp.has_table(table_name):
            for idx in insp.get_indexes(table_name):
                if col_name in (idx.get("column_names") or []):
                    op.drop_index(idx["name"], table_name=table_name)
            existing = {c["name"] for c in insp.get_columns(table_name)}
            if col_name in existing:
                op.drop_column(table_name, col_name)
