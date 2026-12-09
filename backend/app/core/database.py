import logging
from typing import AsyncGenerator, List, Tuple
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import create_async_engine, AsyncSession, async_sessionmaker
from sqlalchemy.orm import declarative_base
from backend.app.core.config import settings

logger = logging.getLogger(__name__)

_is_sqlite_url = "sqlite" in settings.DATABASE_URL
_engine_kwargs = (
    {"connect_args": {"check_same_thread": False, "timeout": 15}}
    if _is_sqlite_url
    else {"pool_pre_ping": True, "pool_recycle": 300}
)
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    future=True,
    **_engine_kwargs,
)

if _is_sqlite_url:
    @event.listens_for(engine.sync_engine, "connect")
    def _configure_sqlite_pragmas(dbapi_connection, _connection_record):
        cursor = dbapi_connection.cursor()
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=5000")
        cursor.execute("PRAGMA temp_store=MEMORY")
        cursor.execute("PRAGMA cache_size=-16000")
        cursor.close()

AsyncSessionLocal = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autoflush=False
)

Base = declarative_base()

async def get_db() -> AsyncGenerator[AsyncSession, None]:
    """Dependency that provides a transactional database session."""
    async with AsyncSessionLocal() as session:
        try:
            yield session
        finally:
            await session.close()

async def _ensure_columns(
    conn,
    is_sqlite: bool,
    table_name: str,
    columns: List[Tuple[str, str, str]],
) -> None:
    """Safely add missing columns using isolated savepoints so one failure never aborts the transaction."""
    existing_cols: List[str] = []
    if is_sqlite:
        res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
        existing_cols = [row[1] for row in res.fetchall()]
        if not existing_cols:
            return

    for col_name, sqlite_def, pg_def in columns:
        if is_sqlite and col_name in existing_cols:
            continue
        ddl = (
            f"ALTER TABLE {table_name} ADD COLUMN {col_name} {sqlite_def}"
            if is_sqlite
            else f"ALTER TABLE {table_name} ADD COLUMN IF NOT EXISTS {col_name} {pg_def}"
        )
        try:
            async with conn.begin_nested():
                await conn.execute(text(ddl))
        except Exception as exc:
            logger.warning(f"Schema check note for {table_name}.{col_name}: {exc}")


async def init_db() -> None:
    """Create tables if they don't exist, and ensure updated columns exist."""
    import backend.app.models  # noqa: F401 - register all ORM models on Base.metadata

    is_sqlite = "sqlite" in settings.DATABASE_URL
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)

        await _ensure_columns(
            conn,
            is_sqlite,
            "contacts",
            [
                ("organization", "VARCHAR(255)", "VARCHAR(255)"),
                ("preferred_language", "VARCHAR(10) DEFAULT 'en'", "VARCHAR(10) DEFAULT 'en'"),
                ("country_calling_code", "VARCHAR(10) DEFAULT '+91'", "VARCHAR(10) DEFAULT '+91'"),
                ("first_name", "VARCHAR(128)", "VARCHAR(128)"),
                ("last_name", "VARCHAR(128)", "VARCHAR(128)"),
                ("company", "VARCHAR(255)", "VARCHAR(255)"),
                ("country", "VARCHAR(100) DEFAULT 'India'", "VARCHAR(100) DEFAULT 'India'"),
                ("street_address", "TEXT", "TEXT"),
                ("city", "VARCHAR(100)", "VARCHAR(100)"),
                ("zip_code", "VARCHAR(20)", "VARCHAR(20)"),
                ("private_contact", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("inbound_handling", "VARCHAR(32) DEFAULT 'default'", "VARCHAR(32) DEFAULT 'default'"),
            ],
        )

        await _ensure_columns(
            conn,
            is_sqlite,
            "users",
            [
                ("allow_profile_sharing", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("email_verified", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("phone_verified", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("onboarding_completed", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("preferred_voice", "VARCHAR(64) DEFAULT 'alloy'", "VARCHAR(64) DEFAULT 'alloy'"),
                ("custom_role", "VARCHAR(64)", "VARCHAR(64)"),
                ("allowed_modules", "TEXT", "TEXT"),
                ("token_version", "INTEGER DEFAULT 1 NOT NULL", "INTEGER DEFAULT 1 NOT NULL"),
            ],
        )

        await _ensure_columns(
            conn,
            is_sqlite,
            "call_schedules",
            [
                ("attempts_count", "INTEGER DEFAULT 0", "INTEGER DEFAULT 0"),
                ("max_attempts", "INTEGER DEFAULT 3", "INTEGER DEFAULT 3"),
                ("next_retry_at", "TIMESTAMP", "TIMESTAMP WITH TIME ZONE"),
                ("telephony_session_id", "VARCHAR(128)", "VARCHAR(128)"),
                ("rescheduled_from_id", "INTEGER REFERENCES call_schedules(id)", "INTEGER"),
                ("call_purpose", "VARCHAR(255)", "VARCHAR(255)"),
                ("ai_instructions", "TEXT", "TEXT"),
            ],
        )

        await _ensure_columns(
            conn,
            is_sqlite,
            "call_logs",
            [
                ("audio_asset_id", "INTEGER REFERENCES audio_assets(id)", "INTEGER"),
                ("language", "VARCHAR(10) DEFAULT 'en'", "VARCHAR(10) DEFAULT 'en'"),
                ("recipient_phone", "VARCHAR(32) DEFAULT ''", "VARCHAR(32) DEFAULT ''"),
                ("telephony_provider", "VARCHAR(64) DEFAULT 'mock'", "VARCHAR(64) DEFAULT 'mock'"),
                ("telephony_call_sid", "VARCHAR(128)", "VARCHAR(128)"),
                ("direction", "VARCHAR(16) DEFAULT 'OUTBOUND'", "VARCHAR(16) DEFAULT 'OUTBOUND'"),
                ("call_outcome", "VARCHAR(32)", "VARCHAR(32)"),
                ("call_purpose", "VARCHAR(255)", "VARCHAR(255)"),
                ("ai_provider_used", "VARCHAR(64)", "VARCHAR(64)"),
                ("recording_disclosed", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("duration_seconds", "FLOAT DEFAULT 0.0", "FLOAT DEFAULT 0.0"),
                ("failure_reason", "TEXT", "TEXT"),
                ("transcript", "TEXT", "TEXT"),
                ("summary", "TEXT", "TEXT"),
                ("action_items", "TEXT", "TEXT"),
                ("started_at", "TIMESTAMP", "TIMESTAMP WITH TIME ZONE"),
                ("ended_at", "TIMESTAMP WITH TIME ZONE" if not is_sqlite else "TIMESTAMP", "TIMESTAMP WITH TIME ZONE"),
            ],
        )

        await _ensure_columns(
            conn,
            is_sqlite,
            "automations",
            [
                ("is_approved", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("approved_at", "TIMESTAMP", "TIMESTAMP WITH TIME ZONE"),
                ("approval_notes", "TEXT", "TEXT"),
            ],
        )

        await _ensure_columns(
            conn,
            is_sqlite,
            "inbound_routes",
            [
                ("handoff_phone_number", "VARCHAR(32)", "VARCHAR(32)"),
                ("enable_recording", "BOOLEAN DEFAULT 0", "BOOLEAN DEFAULT FALSE"),
                ("ai_disclosure_enabled", "BOOLEAN DEFAULT 1", "BOOLEAN DEFAULT TRUE"),
            ],
        )

        # Hot-path indexes for snappy queries across dashboard, history, contacts, and notifications
        index_statements = (
            "CREATE INDEX IF NOT EXISTS ix_call_logs_user_created ON call_logs (user_id, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_call_schedules_user_status ON call_schedules (user_id, status, scheduled_time)",
            "CREATE INDEX IF NOT EXISTS ix_contacts_user_name ON contacts (user_id, name)",
            "CREATE INDEX IF NOT EXISTS ix_notifications_user_read_created ON notifications (user_id, is_read, created_at DESC)",
            "CREATE INDEX IF NOT EXISTS ix_verification_codes_cleanup ON verification_codes (is_used, expires_at)",
        )
        for idx_sql in index_statements:
            try:
                async with conn.begin_nested():
                    await conn.execute(text(idx_sql))
            except Exception as exc:
                logger.warning(f"Index check note ({idx_sql}): {exc}")

