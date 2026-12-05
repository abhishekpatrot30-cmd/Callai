"""Add workspaces, workspace_members, customer_categories, subscription_plans, subscriptions, and usage_ledger tables.

Revision ID: 0005_saas_modules
Revises: 0004_inbound_msg
Create Date: 2026-12-04 19:45:00+00:00
"""

from typing import Sequence, Union
from alembic import op
import sqlalchemy as sa
from sqlalchemy import inspect

revision: str = "0005_saas_modules"
down_revision: Union[str, Sequence[str], None] = "0004_inbound_msg"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)

    if not insp.has_table("workspaces"):
        op.create_table(
            "workspaces",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("owner_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(length=160), nullable=False),
            sa.Column("mode", sa.String(length=24), nullable=False, server_default="personal"),
            sa.Column("default_language", sa.String(length=10), nullable=False, server_default="en"),
            sa.Column("timezone", sa.String(length=64), nullable=False, server_default="Asia/Kolkata"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_workspaces_owner_user_id", "workspaces", ["owner_user_id"], unique=False)

    if not insp.has_table("workspace_members"):
        op.create_table(
            "workspace_members",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("workspace_id", sa.Uuid(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("role", sa.String(length=24), nullable=False, server_default="MEMBER"),
            sa.Column("invited_by_user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.UniqueConstraint("workspace_id", "user_id", name="uq_workspace_member_user"),
        )
        op.create_index("ix_workspace_members_workspace_id", "workspace_members", ["workspace_id"], unique=False)
        op.create_index("ix_workspace_members_user_id", "workspace_members", ["user_id"], unique=False)

    if not insp.has_table("customer_categories"):
        op.create_table(
            "customer_categories",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("workspace_id", sa.Uuid(as_uuid=True), sa.ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(length=100), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_customer_categories_workspace_id", "customer_categories", ["workspace_id"], unique=False)
        op.create_index("ix_customer_categories_user_id", "customer_categories", ["user_id"], unique=False)

    if not insp.has_table("subscription_plans"):
        op.create_table(
            "subscription_plans",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("code", sa.String(length=40), nullable=False),
            sa.Column("name", sa.String(length=100), nullable=False),
            sa.Column("monthly_price_inr", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("monthly_call_minutes_limit", sa.Integer(), nullable=False, server_default="60"),
            sa.Column("monthly_ai_tokens_limit", sa.Integer(), nullable=False, server_default="100000"),
            sa.Column("monthly_stt_seconds_limit", sa.Integer(), nullable=False, server_default="1800"),
            sa.Column("monthly_tts_chars_limit", sa.Integer(), nullable=False, server_default="50000"),
            sa.Column("storage_mb_limit", sa.Integer(), nullable=False, server_default="100"),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_subscription_plans_code", "subscription_plans", ["code"], unique=True)

    if not insp.has_table("subscriptions"):
        op.create_table(
            "subscriptions",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("plan_id", sa.Uuid(as_uuid=True), sa.ForeignKey("subscription_plans.id", ondelete="RESTRICT"), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="ACTIVE"),
            sa.Column("auto_renew", sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column("started_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("current_period_end", sa.DateTime(timezone=True), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_subscriptions_user_id", "subscriptions", ["user_id"], unique=True)
        op.create_index("ix_subscriptions_plan_id", "subscriptions", ["plan_id"], unique=False)
        op.create_index("ix_subscriptions_status", "subscriptions", ["status"], unique=False)

    if not insp.has_table("usage_ledger"):
        op.create_table(
            "usage_ledger",
            sa.Column("id", sa.Uuid(as_uuid=True), primary_key=True, nullable=False),
            sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("metric_type", sa.String(length=48), nullable=False),
            sa.Column("quantity", sa.Float(), nullable=False),
            sa.Column("reference_type", sa.String(length=64), nullable=True),
            sa.Column("reference_id", sa.String(length=128), nullable=True),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
        op.create_index("ix_usage_ledger_user_id", "usage_ledger", ["user_id"], unique=False)
        op.create_index("ix_usage_ledger_metric_type", "usage_ledger", ["metric_type"], unique=False)
        op.create_index("ix_usage_ledger_user_metric_created", "usage_ledger", ["user_id", "metric_type", "created_at"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    insp = inspect(bind)
    for tbl in ("usage_ledger", "subscriptions", "subscription_plans", "customer_categories", "workspace_members", "workspaces"):
        if insp.has_table(tbl):
            op.drop_table(tbl)
