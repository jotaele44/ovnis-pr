"""Desktop preferences that survive a restart of the OVNIS window.

The dashboard keeps its preferences in ``localStorage``, which is scoped to an
origin. The desktop app serves it from ``127.0.0.1`` on a port picked at each
launch, so every launch is a new origin and that storage starts empty: a
language chosen yesterday is gone today. This module keeps the same choice in
one small JSON file in the app's per-user state directory instead.

Standard library only, so it imports (and is tested) without the desktop
runtime installed.
"""

from __future__ import annotations

import json
import os
import tempfile
from pathlib import Path
from threading import RLock
from typing import Any
from urllib.parse import urlsplit

#: Every preference this file may hold, and the values each may take. Must stay
#: in step with ``ALLOWED`` in dashboard/src/lib/desktopPreferences.js.
ALLOWED: dict[str, tuple[str, ...]] = {"locale": ("en", "es")}

FILE_NAME = "ovnis-workspace-prefs-v1.json"
_VERSION = 1
# The file holds a handful of short enumerated values; anything larger is not ours.
_MAX_BYTES = 2048
_LOCK = RLock()


def _allowed(field: object, value: object) -> bool:
    return isinstance(field, str) and isinstance(value, str) and value in ALLOWED.get(field, ())


def require_workspace_origin(expected: str | None, actual: str | None) -> None:
    """Raise unless ``actual`` is a page of the local app served at ``expected``.

    The bridge object is shared by every page the window shows (Setup, the
    Launch Pad, the dashboard); only the dashboard, on the loopback address and
    port this run is serving, may read or change preferences.
    """
    try:
        a, b = urlsplit(expected or ""), urlsplit(actual or "")
        if (
            a.scheme == b.scheme == "http"
            and a.hostname == b.hostname == "127.0.0.1"
            and a.port
            and a.netloc == b.netloc
            and a.username is None
            and a.password is None
        ):
            return
    except ValueError:
        pass
    raise PermissionError("Preferences are only available in the local OVNIS workspace.")


class PreferenceFile:
    """One JSON file of validated preferences, replaced atomically on every write."""

    def __init__(self, path: str | os.PathLike[str]) -> None:
        self.path = Path(path)

    def read(self) -> dict[str, str | None]:
        """Return every known preference, ``None`` where nothing valid is stored.

        Never raises: a missing, oversized, unparsable or wrong-version file, a
        symlink, and an out-of-range value all read as "not set".
        """
        with _LOCK:
            data: Any = None
            try:
                # O_NOFOLLOW: never read through a link planted at this path.
                # O_NONBLOCK: never hang if it is a FIFO. Neither exists on Windows,
                # which in turn needs O_BINARY to hand the bytes over untranslated.
                flags = os.O_RDONLY | getattr(os, "O_BINARY", 0)
                flags |= getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
                with os.fdopen(os.open(self.path, flags), "rb") as stream:
                    payload = stream.read(_MAX_BYTES + 1)
                if len(payload) <= _MAX_BYTES:
                    data = json.loads(payload)
            except (OSError, ValueError):
                data = None
            if not isinstance(data, dict) or data.get("version") != _VERSION:
                data = {}
            return {
                field: data.get(field) if _allowed(field, data.get(field)) else None
                for field in ALLOWED
            }

    def update(self, field: str, value: str) -> dict[str, str | None]:
        """Store one preference and return the new state.

        Raises ``ValueError``, without touching the file, for a field or value
        outside ``ALLOWED``. The new content is written to a temporary file in
        the same directory, flushed to disk, then renamed over the old one, so a
        crash leaves either the old file or the new one, never a partial write.
        """
        if not _allowed(field, value):
            raise ValueError("Unsupported OVNIS preference or value.")
        with _LOCK:
            state = self.read()
            state[field] = value
            self.path.parent.mkdir(parents=True, exist_ok=True)
            temp: Path | None = None
            try:
                with tempfile.NamedTemporaryFile(
                    mode="w",
                    encoding="utf-8",
                    dir=self.path.parent,
                    prefix=".ovnis-prefs-",
                    delete=False,
                ) as stream:
                    temp = Path(stream.name)
                    json.dump({"version": _VERSION, **state}, stream, separators=(",", ":"))
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temp, self.path)
            finally:
                if temp is not None:
                    temp.unlink(missing_ok=True)
            return state
