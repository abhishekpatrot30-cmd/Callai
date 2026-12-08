"""Add inbound voicemail and unanswered call auto-pickup columns.

Revision ID: 0007_inbound_voicemail_autopickup
Revises: 0006_voice_orchestration
Create Date: 2026-12-08 01:15:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0007_inbound_voicemail_autopickup"
down_revision: Union[str, Sequence[str], None] = "0006_voice_orchestration"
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

    _add_column_if_missing(
        insp,
        "inbound_routes",
        sa.Column("answer_mode", sa.String(length=32), nullable=False, server_default="ALWAYS_AI"),
    )
    _add_column_if_missing(
        insp,
        "inbound_routes",
        sa.Column("ring_timeout_seconds", sa.Integer(), nullable=False, server_default="15"),
    )
    _add_column_if_missing(
        insp,
        "inbound_routes",
        sa.Column("voicemail_enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
    )

    _add_column_if_missing(insp, "call_logs", sa.Column("voicemail_url", sa.Text(), nullable=True))
    _add_column_if_missing(insp, "call_logs", sa.Column("voicemail_duration_seconds", sa.Float(), nullable=True))
    _add_column_if_missing(
        insp,
        "call_logs",
        sa.Column("voicemail_saved", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    _create_index_if_missing(insp, "call_logs", "ix_call_logs_voicemail_saved", ["voicemail_saved"])


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    for table_name, col_name in (
        ("call_logs", "voicemail_saved"),
        ("call_logs", "voicemail_duration_seconds"),
        ("call_logs", "voicemail_url"),
        ("inbound_routes", "voicemail_enabled"),
        ("inbound_routes", "ring_timeout_seconds"),
        ("inbound_routes", "answer_mode"),
    ):
        if insp.has_table(table_name):
            for idx in insp.get_indexes(table_name):
                if col_name in (idx.get("column_names") or []):
                    op.drop_index(idx["name"], table_name=table_name)
            existing = {c["name"] for c in insp.get_columns(table_name)}
            if col_name in existing:
                op.drop_column(table_name, col_name)
