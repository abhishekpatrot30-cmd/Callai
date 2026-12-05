import sqlite3
from pathlib import Path
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.schema import CreateIndex, CreateTable

from backend.app.models.assistant import Conversation, ConversationMessage, UserPreference


def _build_alembic_config(db_url: str) -> Config:
    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))
    cfg.set_main_option("sqlalchemy.url", db_url)
    return cfg


def test_alembic_upgrade_downgrade_and_preserves_existing_data(tmp_path: Path):
    db_file = tmp_path / "migration_test.sqlite3"
    db_url = f"sqlite+aiosqlite:///{db_file.as_posix()}"
    cfg = _build_alembic_config(db_url)

    # 1. Clean upgrade to baseline then head
    command.upgrade(cfg, "0001_baseline")
    with sqlite3.connect(db_file) as conn:
        tables_v1 = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "users" in tables_v1
        assert "automations" in tables_v1
        assert "user_preferences" not in tables_v1

        # Insert existing user record that must survive subsequent upgrades/downgrades
        conn.execute(
            "INSERT INTO users (email, hashed_password, full_name, role, status, is_verified, email_verified, phone_verified, onboarding_completed, preferred_language, preferred_voice, timezone, notification_preferences, allow_profile_sharing, created_at, updated_at) "
            "VALUES ('persist@example.com', 'hash', 'Persist User', 'USER', 'ACTIVE', 1, 1, 0, 1, 'en', 'alloy', 'Asia/Kolkata', '{}', 0, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')"
        )
        conn.commit()

    # 2. Upgrade to head -> adds assistant & intelligence tables without losing user data
    command.upgrade(cfg, "head")
    with sqlite3.connect(db_file) as conn:
        tables_v2 = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "user_preferences" in tables_v2
        assert "conversations" in tables_v2
        assert "conversation_messages" in tables_v2
        assert "assistant_memories" in tables_v2
        assert "notifications" in tables_v2
        assert "call_summaries" in tables_v2
        assert "inbound_routes" in tables_v2
        assert "message_dispatches" in tables_v2
        assert "workspaces" in tables_v2
        assert "subscription_plans" in tables_v2
        assert "usage_ledger" in tables_v2
        persisted = conn.execute("SELECT email FROM users WHERE email='persist@example.com'").fetchone()
        assert persisted is not None and persisted[0] == "persist@example.com"

    # 3. Clean downgrade back to baseline preserves baseline tables and user rows
    command.downgrade(cfg, "0001_baseline")
    with sqlite3.connect(db_file) as conn:
        tables_after_down = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "user_preferences" not in tables_after_down
        assert "assistant_memories" not in tables_after_down
        assert "notifications" not in tables_after_down
        assert "users" in tables_after_down
        persisted = conn.execute("SELECT email FROM users WHERE email='persist@example.com'").fetchone()
        assert persisted is not None

    # 4. Re-upgrade to head cleanly
    command.upgrade(cfg, "head")
    with sqlite3.connect(db_file) as conn:
        tables_reup = {row[0] for row in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        assert "user_preferences" in tables_reup
        assert "conversations" in tables_reup
        assert "assistant_memories" in tables_reup
        assert "notifications" in tables_reup
        assert "call_summaries" in tables_reup
        assert "inbound_routes" in tables_reup
        assert "message_dispatches" in tables_reup
        assert "workspaces" in tables_reup
        assert "subscriptions" in tables_reup
        assert "usage_ledger" in tables_reup


def test_assistant_models_postgresql_and_sqlite_ddl():
    pg = postgresql.dialect()
    sq = sqlite.dialect()

    for model in (UserPreference, Conversation, ConversationMessage):
        pg_ddl = str(CreateTable(model.__table__).compile(dialect=pg))
        sq_ddl = str(CreateTable(model.__table__).compile(dialect=sq))
        assert "UUID" in pg_ddl
        assert "TIMESTAMP WITH TIME ZONE" in pg_ddl
        assert "CREATE TABLE" in sq_ddl
        for idx in model.__table__.indexes:
            assert "INDEX" in str(CreateIndex(idx).compile(dialect=pg))
            assert "INDEX" in str(CreateIndex(idx).compile(dialect=sq))
