"""Root ASGI compatibility entrypoint exporting the single canonical CallMate AI FastAPI app."""

from backend.app.main import app

__all__ = ["app"]
