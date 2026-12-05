"""Add assistant_memories, notifications, and call_summaries tables.

Revision ID: 0003_intelligence
Revises: 0002_assistant
Create Date: 2026-12-04 01:20:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0003_intelligence"
down_revision: Union[str, Sequence[str], None] = "0002_assistant"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)

    if not insp.has_table("assistant_memories"):
        op.create_table(
            "assistant_memories",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("category", sa.String(length=40), nullable=False, server_default="instruction"),
            sa.Column("memory_key", sa.String(length=120), nullable=False),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("approved_by_user", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_assistant_memories_user_id", "assistant_memories", ["user_id"], unique=False)
        op.create_index("ix_assistant_memories_is_active", "assistant_memories", ["is_active"], unique=False)

    if not insp.has_table("notifications"):
        op.create_table(
            "notifications",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("type", sa.String(length=64), nullable=False),
            sa.Column("title", sa.String(length=200), nullable=False),
            sa.Column("message", sa.Text(), nullable=False),
            sa.Column("is_read", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("reference_type", sa.String(length=64), nullable=True),
            sa.Column("reference_id", sa.String(length=128), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_notifications_user_id", "notifications", ["user_id"], unique=False)
        op.create_index("ix_notifications_type", "notifications", ["type"], unique=False)
        op.create_index("ix_notifications_is_read", "notifications", ["is_read"], unique=False)
        op.create_index("ix_notifications_user_read_created", "notifications", ["user_id", "is_read", "created_at"], unique=False)

    if not insp.has_table("call_summaries"):
        op.create_table(
            "call_summaries",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("call_log_id", sa.Integer(), sa.ForeignKey("call_logs.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("outcome", sa.String(length=48), nullable=False, server_default="ANSWERED"),
            sa.Column("sentiment", sa.String(length=32), nullable=False, server_default="neutral"),
            sa.Column("summary_text", sa.Text(), nullable=False),
            sa.Column("action_items_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("follow_up_suggested", sa.Boolean(), nullable=False, server_default=sa.false()),
            sa.Column("follow_up_prompt", sa.Text(), nullable=True),
            sa.Column("consent_verified", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_call_summaries_call_log_id", "call_summaries", ["call_log_id"], unique=True)
        op.create_index("ix_call_summaries_user_id", "call_summaries", ["user_id"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("call_summaries"):
        op.drop_table("call_summaries")
    if insp.has_table("notifications"):
        op.drop_table("notifications")
    if insp.has_table("assistant_memories"):
        op.drop_table("assistant_memories")
