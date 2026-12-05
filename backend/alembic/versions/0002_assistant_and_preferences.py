"""Add user_preferences, conversations, and conversation_messages tables.

Revision ID: 0002_assistant
Revises: 0001_baseline
Create Date: 2026-12-04 01:00:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0002_assistant"
down_revision: Union[str, Sequence[str], None] = "0001_baseline"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)

    if not insp.has_table("user_preferences"):
        op.create_table(
            "user_preferences",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("assistant_name", sa.String(length=80), nullable=False, server_default="CallMate"),
            sa.Column("preferred_language", sa.String(length=10), nullable=False, server_default="en"),
            sa.Column("preferred_voice", sa.String(length=64), nullable=False, server_default="alloy"),
            sa.Column("communication_style", sa.String(length=32), nullable=False, server_default="polite"),
            sa.Column("timezone", sa.String(length=64), nullable=False, server_default="Asia/Kolkata"),
            sa.Column("quiet_hours_start", sa.Integer(), nullable=False, server_default="21"),
            sa.Column("quiet_hours_end", sa.Integer(), nullable=False, server_default="8"),
            sa.Column("require_call_confirmation", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("default_max_retries", sa.Integer(), nullable=False, server_default="3"),
            sa.Column("custom_instructions", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_user_preferences_user_id", "user_preferences", ["user_id"], unique=True)

    if not insp.has_table("conversations"):
        op.create_table(
            "conversations",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(length=255), nullable=False, server_default="Assistant Session"),
            sa.Column("language", sa.String(length=10), nullable=False, server_default="en"),
            sa.Column("channel", sa.String(length=32), nullable=False, server_default="web"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_conversations_user_id", "conversations", ["user_id"], unique=False)

    if not insp.has_table("conversation_messages"):
        op.create_table(
            "conversation_messages",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column(
                "conversation_id",
                sa.Uuid(as_uuid=True),
                sa.ForeignKey("conversations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("role", sa.String(length=20), nullable=False),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("language", sa.String(length=10), nullable=False, server_default="en"),
            sa.Column("intent_name", sa.String(length=64), nullable=True),
            sa.Column("structured_action_json", sa.Text(), nullable=True),
            sa.Column("action_status", sa.String(length=32), nullable=False, server_default="NONE"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_conversation_messages_conversation_id", "conversation_messages", ["conversation_id"], unique=False)
        op.create_index("ix_conversation_messages_user_id", "conversation_messages", ["user_id"], unique=False)
        op.create_index("ix_conversation_messages_intent_name", "conversation_messages", ["intent_name"], unique=False)
        op.create_index("ix_conversation_messages_action_status", "conversation_messages", ["action_status"], unique=False)
        op.create_index(
            "ix_conv_messages_conv_created",
            "conversation_messages",
            ["conversation_id", "created_at"],
            unique=False,
        )


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("conversation_messages"):
        op.drop_table("conversation_messages")
    if insp.has_table("conversations"):
        op.drop_table("conversations")
    if insp.has_table("user_preferences"):
        op.drop_table("user_preferences")
