"""Add token_version column for server-side JWT revocation on logout/password reset.

Revision ID: 0008_security_hardening
Revises: 0007_inbound_voicemail_autopickup
Create Date: 2026-12-08 02:00:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0008_security_hardening"
down_revision: Union[str, Sequence[str], None] = "0007_inbound_voicemail_autopickup"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("users"):
        existing = {c["name"] for c in insp.get_columns("users")}
        if "token_version" not in existing:
            op.add_column(
                "users",
                sa.Column("token_version", sa.Integer(), nullable=False, server_default="1"),
            )


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    if insp.has_table("users"):
        existing = {c["name"] for c in insp.get_columns("users")}
        if "token_version" in existing:
            op.drop_column("users", "token_version")
