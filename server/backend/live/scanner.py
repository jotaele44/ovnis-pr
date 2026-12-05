"""Run the live scan: fetch, classify, geolocate, de-duplicate, record.

A raw item becomes a find only when it

1. talks about an anomaly (``classify``; a search-API item that the source
   already filtered needs only a weaker signal), and
2. names a Caribbean place, or comes from a Caribbean source.

Everything else is counted in the run receipt (``not_anomaly``,
``out_of_region``, ``duplicates``) rather than silently dropped.
"""

from __future__ import annotations

import contextlib
import threading
import time
import uuid
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any

from server.backend.live import ledger
from server.backend.live.classify import THRESHOLD, classify
from server.backend.live.gazetteer import geolocate
from server.backend.live.sources import (
    ADAPTERS,
    DISABLED,
    NO_CREDENTIALS,
    SKIPPED,
    AdapterResult,
    RawItem,
    fetch_link_metadata,
    http_fetch,
    load_config,
)

PREFILTERED_THRESHOLD = 0.15
EXCERPT_CHARS = 500


def build_find(item: RawItem, adapter: str, *, require_anomaly: bool = True) -> tuple[dict[str, Any] | None, str]:
    """Turn a raw item into a find row, or say why it was not kept."""
    if not item.url:
        return None, "no_url"
    text = f"{item.title}\n{item.text}"
    verdict = classify(text)
    threshold = PREFILTERED_THRESHOLD if item.prefiltered else THRESHOLD
    if require_anomaly and (verdict.category is None or verdict.score < threshold):
        return None, "not_anomaly"
    location = geolocate(text, item.region_hint, item.place_by_hint)
    if require_anomaly and not location.in_region:
        return None, "out_of_region"
    excerpt = " ".join(item.text.split())
    return (
        {
            "find_id": ledger.find_id_for(item.url),
            "url": item.url,
            "platform": item.platform,
            "adapter": adapter,
            "outlet": item.outlet,
            "title": item.title.strip() or item.url,
            "excerpt": excerpt[:EXCERPT_CHARS] + ("…" if len(excerpt) > EXCERPT_CHARS else ""),
            "author": item.author,
            "published_at": item.published_at,
            "discovered_at": ledger.now_iso(),
            "category": verdict.category,
            "anomaly_score": verdict.score,
            "matched_terms": verdict.matched_terms,
            "prosaic_hints": verdict.prosaic_hints,
            "place": location.place,
            "place_candidates": location.place_candidates,
            "territories": location.territories,
            "region": location.region,
            "region_hint": item.region_hint,
            "thumbnail_url": item.thumbnail_url,
            "query": item.query,
            "schema_version": "ovnis_live_find_v1",
        },
        "kept",
    )


class Scanner:
    """Single scan at a time, optionally repeating on a timer."""

    def __init__(self) -> None:
        self._scan_lock = threading.Lock()
        self.running = False
        self.current_run_id: str | None = None
        self.last_started_at: str | None = None
        self.last_finished_at: str | None = None
        self.autoscan_minutes = 0
        self.next_run_at: float | None = None
        self._timer: threading.Thread | None = None
        self._stop = threading.Event()
        self._last_adapter_run: dict[str, float] = {}

    # ----------------------------------------------------------- one scan
    def run(self, adapters: list[str] | None = None, fetch: Callable = http_fetch, config: dict[str, Any] | None = None) -> list[dict[str, Any]]:
        if not self._scan_lock.acquire(blocking=False):
            raise RuntimeError("a scan is already running")
        try:
            self.running = True
            self.current_run_id = "RUN-" + uuid.uuid4().hex[:10]
            self.last_started_at = ledger.now_iso()
            config = config if config is not None else load_config()
            receipts = [self._run_adapter(name, config, fetch) for name in (adapters or list(ADAPTERS))]
            ledger.append_runs(receipts)
            return receipts
        finally:
            self.running = False
            self.last_finished_at = ledger.now_iso()
            self._scan_lock.release()

    def _run_adapter(self, name: str, config: dict[str, Any], fetch: Callable) -> dict[str, Any]:
        spec = ADAPTERS[name]
        adapter_config = config.get(name) or {}
        started = ledger.now_iso()
        receipt: dict[str, Any] = {
            "run_id": self.current_run_id,
            "adapter": name,
            "started_at": started,
            "fetched": 0,
            "kept": 0,
            "duplicates": 0,
            "not_anomaly": 0,
            "out_of_region": 0,
            "requests": [],
        }
        if not adapter_config.get("enabled", False):
            receipt.update(status=DISABLED, finished_at=ledger.now_iso())
            return receipt
        min_interval = float(adapter_config.get("min_interval_minutes", 0)) * 60
        last = self._last_adapter_run.get(name)
        if min_interval and last and time.time() - last < min_interval:
            receipt.update(status=SKIPPED, note=f"runs at most every {adapter_config['min_interval_minutes']} min", finished_at=ledger.now_iso())
            return receipt

        try:
            result: AdapterResult = spec["scan"](adapter_config, fetch)
        except Exception as exc:  # noqa: BLE001 - an adapter bug must not stop the other adapters
            receipt.update(status="failed", error=f"{type(exc).__name__}: {exc}", finished_at=ledger.now_iso())
            return receipt
        if result.status != NO_CREDENTIALS:
            self._last_adapter_run[name] = time.time()

        known = ledger.known_ids()
        new_rows: list[dict[str, Any]] = []
        for item in result.items:
            find, reason = build_find(item, name)
            if find is None:
                receipt[reason] = receipt.get(reason, 0) + 1
                continue
            if find["find_id"] in known:
                receipt["duplicates"] += 1
                continue
            find["run_id"] = self.current_run_id
            known.add(find["find_id"])
            new_rows.append(find)
        inserted = ledger.insert_new_finds(new_rows)
        # Rows another writer added between the first check and the write.
        receipt["duplicates"] += len(new_rows) - len(inserted)
        receipt.update(
            status=result.status,
            note=result.note,
            fetched=len(result.items),
            kept=len(inserted),
            requests=[vars(r) for r in result.requests],
            finished_at=ledger.now_iso(),
        )
        return receipt

    def run_in_background(self, adapters: list[str] | None = None) -> bool:
        if self.running:
            return False
        threading.Thread(target=self._safe_run, args=(adapters,), daemon=True, name="ovnis-live-scan").start()
        return True

    def _safe_run(self, adapters: list[str] | None = None) -> None:
        # RuntimeError here means another scan is already running; that scan
        # covers this request.
        with contextlib.suppress(RuntimeError):
            self.run(adapters)

    # ----------------------------------------------------------- auto scan
    def set_autoscan(self, minutes: int) -> None:
        self.autoscan_minutes = max(0, int(minutes))
        self._stop.set()
        if self._timer and self._timer.is_alive():
            self._timer.join(timeout=1)
        self._stop = threading.Event()
        if self.autoscan_minutes <= 0:
            self.next_run_at = None
            return
        self.next_run_at = time.time()
        self._timer = threading.Thread(target=self._loop, args=(self._stop,), daemon=True, name="ovnis-live-autoscan")
        self._timer.start()

    def _loop(self, stop: threading.Event) -> None:
        while not stop.is_set():
            self._safe_run()
            self.next_run_at = time.time() + self.autoscan_minutes * 60
            if stop.wait(self.autoscan_minutes * 60):
                break

    def status(self) -> dict[str, Any]:
        return {
            "running": self.running,
            "current_run_id": self.current_run_id if self.running else None,
            "last_started_at": self.last_started_at,
            "last_finished_at": self.last_finished_at,
            "autoscan_minutes": self.autoscan_minutes,
            "next_run_at": datetime.fromtimestamp(self.next_run_at, timezone.utc).isoformat(timespec="seconds") if self.next_run_at else None,
        }


def submit_link(url: str, *, title: str | None = None, note: str | None = None, fetch: Callable = http_fetch) -> tuple[dict[str, Any], bool]:
    """Add a link someone pasted. Returns (find, created).

    A pasted link is kept even when its text names no anomaly or place: a
    person chose it. Its score and place are still computed from whatever text
    there is, so the globe and the curator see how much the post itself says.
    """
    find_id = ledger.find_id_for(url)
    existing = _find_by_id(find_id)
    if existing is not None:
        # Known already: skip the metadata fetch.
        return existing, False
    item, outcome = fetch_link_metadata(url, fetch)
    if title:
        item.title = title
    if note:
        item.text = note
    find, _ = build_find(item, "submitted", require_anomaly=False)
    assert find is not None
    find["submitted_note"] = note or None
    find["metadata_fetch"] = vars(outcome)
    if not ledger.insert_new_finds([find]):
        # Someone else added the same link while its metadata was fetched.
        winner = _find_by_id(find_id)
        return (winner if winner is not None else find), False
    return find, True


def _find_by_id(find_id: str) -> dict[str, Any] | None:
    for row in ledger.read_finds():
        if row.get("find_id") == find_id:
            return row
    return None


SCANNER = Scanner()
