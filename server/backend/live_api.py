"""HTTP API for the live Caribbean scanner (``/live/*``).

The read endpoints serve the live intake to the globe. The write endpoints only
ever append to the git-ignored files under ``data/live/`` (finds, curator
reviews, scan receipts); none of them touches the case ledgers.
"""

from __future__ import annotations

import os
import urllib.parse
from collections import Counter
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from server.backend.live import ledger
from server.backend.live.gazetteer import CARIBBEAN_BBOX, territory_list
from server.backend.live.scanner import SCANNER, submit_link
from server.backend.live.sources import ADAPTERS, load_config

router = APIRouter(prefix="/live", tags=["live"])


def merged_finds(include_dismissed: bool = True) -> list[dict[str, Any]]:
    """Finds with their current review state, newest first."""
    reviews = ledger.review_states()
    rows: list[dict[str, Any]] = []
    for row in ledger.read_finds():
        review = reviews.get(row.get("find_id", ""))
        state = review["action"] if review else "unreviewed"
        if state == "dismiss" and not include_dismissed:
            continue
        rows.append({**row, "review_state": state, "review_note": review.get("note") if review else None})
    rows.sort(key=lambda r: r.get("discovered_at") or "", reverse=True)
    return rows


def find_matches(row: dict[str, Any], query: str) -> bool:
    place = row.get("place") or {}
    haystack = " ".join(
        str(value or "")
        for value in (
            row.get("title"), row.get("excerpt"), row.get("author"), row.get("outlet"),
            row.get("platform"), row.get("category"), place.get("name"), place.get("territory_name"),
            row.get("region"), " ".join(row.get("matched_terms") or []),
        )
    ).lower()
    return all(part in haystack for part in query.lower().split())


def adapter_status() -> list[dict[str, Any]]:
    config = load_config()
    last: dict[str, dict[str, Any]] = {}
    for run in ledger.read_runs():
        last[run.get("adapter", "")] = run
    out = []
    for name, spec in ADAPTERS.items():
        needed = spec.get("credentials", [])
        has = all(os.getenv(var) for var in needed) if needed else True
        if name == "youtube" and os.getenv("OVNIS_YOUTUBE_KEY_VIA_PROXY") == "1":
            has = True
        out.append(
            {
                "id": name,
                "label": spec["label"],
                "platform": spec["platform"],
                "enabled": bool((config.get(name) or {}).get("enabled", False)),
                "credentials": needed,
                "credentials_optional": bool(spec.get("credentials_optional")),
                "has_credentials": has,
                "last_run": last.get(name),
            }
        )
    return out


@router.get("/finds")
def live_finds(
    q: str | None = Query(default=None),
    category: str | None = Query(default=None),
    territory: str | None = Query(default=None),
    platform: str | None = Query(default=None),
    placed: bool | None = Query(default=None),
    include_dismissed: bool = Query(default=False),
    limit: int = Query(default=500, ge=1, le=5000),
) -> list[dict[str, Any]]:
    rows = merged_finds(include_dismissed=include_dismissed)
    if category and category != "all":
        rows = [r for r in rows if r.get("category") == category]
    if platform and platform != "all":
        rows = [r for r in rows if r.get("platform") == platform]
    if territory and territory != "all":
        rows = [r for r in rows if territory in (r.get("territories") or []) or (r.get("place") or {}).get("territory") == territory]
    if placed is not None:
        rows = [r for r in rows if bool(r.get("place")) == placed]
    if q and q.strip():
        rows = [r for r in rows if find_matches(r, q.strip())]
    return rows[:limit]


@router.get("/status")
def live_status() -> dict[str, Any]:
    rows = merged_finds(include_dismissed=False)
    placed = [r for r in rows if r.get("place")]
    runs = ledger.read_runs()
    return {
        "scanner": SCANNER.status(),
        "totals": {
            "finds": len(rows),
            "placed": len(placed),
            "unplaced": len(rows) - len(placed),
            "dismissed": len(merged_finds(include_dismissed=True)) - len(rows),
            "by_platform": dict(Counter(r.get("platform") for r in rows)),
            "by_category": dict(Counter(r.get("category") for r in rows)),
            "by_territory": dict(Counter((r.get("place") or {}).get("territory") for r in placed)),
        },
        "last_scan_at": runs[-1].get("finished_at") if runs else None,
        "adapters": adapter_status(),
        "territories": territory_list(),
        "bbox": CARIBBEAN_BBOX,
        "live_dir": str(ledger.live_dir()),
    }


@router.post("/scan", status_code=202)
def live_scan() -> dict[str, Any]:
    if not SCANNER.run_in_background():
        raise HTTPException(status_code=409, detail="A scan is already running")
    return {"started": True}


class AutoscanBody(BaseModel):
    minutes: int = Field(ge=0, le=24 * 60)


@router.post("/autoscan")
def live_autoscan(body: AutoscanBody) -> dict[str, Any]:
    SCANNER.set_autoscan(body.minutes)
    return SCANNER.status()


class SubmitBody(BaseModel):
    url: str = Field(min_length=8, max_length=2000)
    title: str | None = Field(default=None, max_length=500)
    note: str | None = Field(default=None, max_length=2000)


@router.post("/submit")
def live_submit(body: SubmitBody) -> dict[str, Any]:
    parsed = urllib.parse.urlparse(body.url.strip())
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise HTTPException(status_code=422, detail="Paste a full http(s) link")
    find, created = submit_link(body.url.strip(), title=body.title, note=body.note)
    return {"created": created, "find": find}


class ReviewBody(BaseModel):
    action: Literal["keep", "dismiss", "stage", "unreviewed"]
    note: str | None = Field(default=None, max_length=2000)


@router.post("/finds/{find_id}/review")
def live_review(find_id: str, body: ReviewBody) -> dict[str, Any]:
    if find_id not in ledger.known_ids():
        raise HTTPException(status_code=404, detail=f"Find not found: {find_id}")
    return ledger.append_review(find_id, body.action, body.note)
