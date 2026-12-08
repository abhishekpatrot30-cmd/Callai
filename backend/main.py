"""Backend ASGI entrypoint for deployments rooted at backend/ (e.g. Render Root Directory: backend)."""

import sys
from pathlib import Path

_REPO_ROOT = Path(__file__).resolve().parent.parent
if str(_REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(_REPO_ROOT))

from backend.app.main import app

__all__ = ["app"]
