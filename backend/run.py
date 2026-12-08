import os
import socket
import sys
from pathlib import Path
import uvicorn

backend_dir = Path(__file__).resolve().parent
root_dir = backend_dir.parent

if str(root_dir) not in sys.path:
    sys.path.insert(0, str(root_dir))
if str(backend_dir) not in sys.path:
    sys.path.insert(0, str(backend_dir))


def _is_port_listening(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.settimeout(0.5)
        return sock.connect_ex(("127.0.0.1", port)) == 0


if __name__ == "__main__":
    from backend.app.core.config import settings

    target_port = int(os.getenv("PORT", "8000"))
    if _is_port_listening(target_port) and not os.getenv("FORCE_SECOND_BACKEND"):
        print(
            f"[CallMate Backend] Server is already running on http://127.0.0.1:{target_port}. "
            "Stop the existing process before starting another instance."
        )
        sys.exit(0)

    backend_dir = root_dir / "backend"
    is_dev = settings.APP_ENV.lower() != "production"
    uvicorn_kwargs = {
        "host": "0.0.0.0",
        "port": target_port,
        "reload": is_dev,
    }
    if is_dev:
        uvicorn_kwargs["reload_dirs"] = [str(backend_dir)]
        uvicorn_kwargs["reload_excludes"] = [
            "*.db",
            "*.db-journal",
            "*.sqlite*",
            "storage/*",
            "__pycache__/*",
            "*.pyc",
        ]
    uvicorn.run("backend.app.main:app", **uvicorn_kwargs)
