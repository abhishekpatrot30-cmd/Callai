"""Add inbound_routes and message_dispatches tables.

Revision ID: 0004_inbound_msg
Revises: 0003_intelligence
Create Date: 2026-12-04 01:38:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0004_inbound_msg"
down_revision: Union[str, Sequence[str], None] = "0003_intelligence"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)

    if not insp.has_table("inbound_routes"):
        op.create_table(
            "inbound_routes",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("phone_number", sa.String(length=32), nullable=False),
            sa.Column("language", sa.String(length=10), nullable=False, server_default="en"),
            sa.Column("greeting_en", sa.Text(), nullable=False),
            sa.Column("greeting_hi", sa.Text(), nullable=False),
            sa.Column("greeting_kn", sa.Text(), nullable=False),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_inbound_routes_user_id", "inbound_routes", ["user_id"], unique=False)
        op.create_index("ix_inbound_routes_phone_number", "inbound_routes", ["phone_number"], unique=True)

    if not insp.has_table("message_dispatches"):
        op.create_table(
            "message_dispatches",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("contact_id", sa.Integer(), sa.ForeignKey("contacts.id", ondelete="SET NULL"), nullable=True),
            sa.Column("channel", sa.String(length=16), nullable=False),
            sa.Column("recipient", sa.String(length=255), nullable=False),
            sa.Column("subject", sa.String(length=255), nullable=True),
            sa.Column("body", sa.Text(), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="SENT"),
            sa.Column("provider_message_id", sa.String(length=128), nullable=True),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_message_dispatches_user_id", "message_dispatches", ["user_id"], unique=False)
        op.create_index("ix_message_dispatches_contact_id", "message_dispatches", ["contact_id"], unique=False)
        op.create_index("ix_message_dispatches_channel", "message_dispatches", ["channel"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("message_dispatches"):
        op.drop_table("message_dispatches")
    if insp.has_table("inbound_routes"):
        op.drop_table("inbound_routes")
