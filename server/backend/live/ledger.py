"""Append-only storage for the live intake.

Three JSONL files under the live directory (``data/live/`` by default,
``OVNIS_LIVE_DIR`` to override):

* ``live_finds.jsonl``   one row per find, never rewritten.
* ``live_reviews.jsonl`` one row per curator action; the latest row for a find
  is its current review state. Earlier actions stay as history.
* ``scan_runs.jsonl``    one receipt per adapter per scan, including zero
  results, blocked and failed requests.

These files are local working state and are git-ignored; nothing here touches
the case ledgers.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
import urllib.parse
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
REVIEW_ACTIONS = ("keep", "dismiss", "stage", "unreviewed")

_lock = threading.Lock()


def live_dir() -> Path:
    override = os.getenv("OVNIS_LIVE_DIR")
    return Path(override) if override else ROOT / "data" / "live"


def finds_path() -> Path:
    return live_dir() / "live_finds.jsonl"


def reviews_path() -> Path:
    return live_dir() / "live_reviews.jsonl"


def runs_path() -> Path:
    return live_dir() / "scan_runs.jsonl"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


_TRACKING_PARAMS = {"utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "fbclid", "gclid", "igshid", "si", "is_from_webapp", "sender_device"}


def canonical_url(url: str) -> str:
    """Strip tracking parameters and fragments so one post has one id."""
    parts = urllib.parse.urlsplit(url.strip())
    query = [(k, v) for k, v in urllib.parse.parse_qsl(parts.query) if k.lower() not in _TRACKING_PARAMS]
    host = (parts.hostname or "").lower().removeprefix("www.").removeprefix("m.")
    path = parts.path.rstrip("/") or "/"
    return urllib.parse.urlunsplit((parts.scheme.lower() or "https", host, path, urllib.parse.urlencode(query), ""))


def find_id_for(url: str) -> str:
    return "LF-" + hashlib.sha1(canonical_url(url).encode("utf-8")).hexdigest()[:12]


def _read(path: Path) -> list[dict[str, Any]]:
    if not path.exists():
        return []
    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line in handle:
            line = line.strip()
            if not line:
                continue
            try:
                value = json.loads(line)
            except json.JSONDecodeError:
                # A torn last line from an interrupted write must not take the
                # whole intake down; it is skipped and the rest stays readable.
                continue
            if isinstance(value, dict):
                rows.append(value)
    return rows


def _append(path: Path, rows: list[dict[str, Any]]) -> None:
    if not rows:
        return
    path.parent.mkdir(parents=True, exist_ok=True)
    with _lock, path.open("a", encoding="utf-8") as handle:
        for row in rows:
            handle.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + "\n")


def read_finds() -> list[dict[str, Any]]:
    return _read(finds_path())


def known_ids() -> set[str]:
    return {row["find_id"] for row in read_finds() if "find_id" in row}


def append_finds(rows: list[dict[str, Any]]) -> None:
    _append(finds_path(), rows)


def read_runs() -> list[dict[str, Any]]:
    return _read(runs_path())


def append_runs(rows: list[dict[str, Any]]) -> None:
    _append(runs_path(), rows)


def review_states() -> dict[str, dict[str, Any]]:
    latest: dict[str, dict[str, Any]] = {}
    for row in _read(reviews_path()):
        if row.get("find_id"):
            latest[row["find_id"]] = row
    return latest


def append_review(find_id: str, action: str, note: str | None = None) -> dict[str, Any]:
    if action not in REVIEW_ACTIONS:
        raise ValueError(f"unknown review action: {action}")
    row = {"find_id": find_id, "action": action, "note": note or None, "reviewed_at": now_iso()}
    _append(reviews_path(), [row])
    return row
