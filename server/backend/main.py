"""FastAPI backend for the OVNIS dashboard.

The Git ledgers remain the authority. This service does not mutate case records and
does not infer production case counts from README copy; it reports the actual files
on disk, including placeholder-only ledgers.

The one writer is the live Caribbean scanner (``/live/*``, ``live_api.py``). It
appends only to the git-ignored live intake under ``data/live/`` and never to the
case ledgers. See ``docs/LIVE_SCANNER.md``.
"""

from __future__ import annotations

import hashlib
import json
import os
from collections import Counter
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from server.backend.grid_v2_api import router as grid_v2_router
from server.backend.live.scanner import SCANNER
from server.backend.live_api import router as live_router

ROOT = Path(__file__).resolve().parents[2]
MASTER_PATH = ROOT / "data" / "master" / "master_cases.jsonl"
CANDIDATE_PATH = ROOT / "data" / "candidates" / "candidate_cases.jsonl"
RELEASES_DIR = ROOT / "releases"
MUNICIPIOS_PATH = ROOT / "dashboard" / "public" / "geo" / "pr_municipios.geojson"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    # Auto-scan is off unless OVNIS_LIVE_AUTOSCAN_MINUTES is set; the globe's
    # Auto-scan control turns it on and off at runtime.
    minutes = os.getenv("OVNIS_LIVE_AUTOSCAN_MINUTES", "0")
    if minutes.isdigit() and int(minutes) > 0:
        SCANNER.set_autoscan(int(minutes))
    yield
    SCANNER.set_autoscan(0)


app = FastAPI(
    title="OVNIS Dashboard API",
    description="Read-only API over OVNIS JSONL ledgers and release GeoJSON, plus the live Caribbean scanner.",
    version="0.2.0",
    lifespan=lifespan,
)

# CORS: allow the Vite dev server and any configured ALLOWED_ORIGINS
_cors_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
_extra_origins = os.getenv("ALLOWED_ORIGINS", "")
if _extra_origins:
    _cors_origins.extend(o.strip() for o in _extra_origins.split(",") if o.strip())

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)
app.include_router(grid_v2_router)
app.include_router(live_router)


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    """Read a JSONL ledger, skipping blank lines and surfacing bad JSON clearly."""
    if not path.exists():
        return []

    rows: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as handle:
        for line_no, line in enumerate(handle, start=1):
            line = line.strip()
            if not line:
                continue
            try:
                value = json.loads(line)
            except json.JSONDecodeError as exc:
                raise HTTPException(
                    status_code=500,
                    detail=f"Invalid JSON in {path.relative_to(ROOT)} line {line_no}: {exc.msg}",
                ) from exc
            if isinstance(value, dict):
                rows.append(value)
    return rows


def first_present(row: dict[str, Any], keys: tuple[str, ...], default: Any = None) -> Any:
    """Return the first non-null/non-empty value without discarding explicit 0 values."""
    for key in keys:
        value = row.get(key)
        if value is not None and value != "":
            return value
    return default


def write_safe_int(value: Any) -> int | None:
    try:
        return int(str(value)[:4])
    except (TypeError, ValueError):
        return None


def decade_from_date(value: Any) -> str | None:
    year = write_safe_int(value)
    if year is None:
        return None
    return f"{year // 10 * 10}s"


def as_float(value: Any) -> float | None:
    if value in (None, ""):
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def location_string(row: dict[str, Any]) -> str:
    parts = [
        row.get("location_name"),
        row.get("municipality"),
        row.get("nearest_feature"),
    ]
    return " · ".join(str(part) for part in parts if part) or "—"


def normalize_case(row: dict[str, Any]) -> dict[str, Any]:
    """Return dashboard-friendly case fields while preserving original ledger keys."""
    lat = as_float(row.get("latitude"))
    lon = as_float(row.get("longitude"))
    date_raw = row.get("date_raw") or row.get("date_local")
    case_id = row.get("case_id") or row.get("record_id")
    confidence = first_present(
        row,
        ("case_confidence", "chronology_confidence", "source_reliability"),
        "unknown",
    )

    normalized = dict(row)
    normalized.update(
        {
            "case_id": case_id,
            "date_raw": date_raw,
            "decade": row.get("decade") or decade_from_date(date_raw),
            "confidence": confidence,
            "location_string": location_string(row),
            "location": {
                "string": location_string(row),
                "municipality": row.get("municipality"),
                "nearest_feature": row.get("nearest_feature"),
                "lat": lat,
                "lon": lon,
                "confidence": row.get("location_confidence"),
            },
            "witness": {
                "class": row.get("witness_type"),
                "count": row.get("witness_count"),
                "name": row.get("witness_name"),
            },
            "evidence_type": row.get("evidence_type") or row.get("object_type"),
            "source": row.get("source_citation") or row.get("source_url") or row.get("source_family"),
            "contradictions_or_gaps": row.get("contradiction_note") or row.get("gap_note"),
            "reviewer_action": row.get("review_action"),
            "promoted_from": row.get("candidate_id"),
            "promoted_at": row.get("updated_at") or row.get("created_at"),
            "promoted_by": row.get("promoted_by"),
        }
    )
    return normalized


def normalize_candidate(row: dict[str, Any]) -> dict[str, Any]:
    normalized = normalize_case(row)
    normalized["candidate_id"] = row.get("candidate_id") or row.get("record_id")
    normalized["review_status"] = row.get("review_status") or row.get("review_action") or "pending"
    normalized["intake_channel"] = row.get("intake_channel") or row.get("source_family")
    return normalized


def all_cases() -> list[dict[str, Any]]:
    return [normalize_case(row) for row in read_jsonl(MASTER_PATH)]


def raw_candidates() -> list[dict[str, Any]]:
    return [normalize_candidate(row) for row in read_jsonl(CANDIDATE_PATH)]


def partition_candidates(rows: list[dict[str, Any]] | None = None) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    source_rows = raw_candidates() if rows is None else rows
    retained = [row for row in source_rows if not is_placeholder(row)]
    excluded_placeholders = [row for row in source_rows if is_placeholder(row)]
    return retained, excluded_placeholders


def all_candidates() -> list[dict[str, Any]]:
    retained, _ = partition_candidates()
    return retained


def latest_geojson_path() -> Path | None:
    if not RELEASES_DIR.exists():
        return None
    matches = sorted(RELEASES_DIR.rglob("ovnis_cases_master.geojson"))
    return matches[-1] if matches else None


def feature_from_case(case: dict[str, Any]) -> dict[str, Any] | None:
    location = case.get("location") or {}
    lat = as_float(location.get("lat"))
    lon = as_float(location.get("lon"))
    if lat is None or lon is None:
        return None
    return {
        "type": "Feature",
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "properties": {
            "case_id": case.get("case_id"),
            "date_raw": case.get("date_raw"),
            "decade": case.get("decade"),
            "location_string": case.get("location_string"),
            "municipality": location.get("municipality"),
            "evidence_tier": case.get("evidence_tier"),
            "confidence": case.get("confidence"),
            "description": case.get("description"),
        },
    }


def release_geojson() -> dict[str, Any]:
    path = latest_geojson_path()
    if path is not None:
        with path.open("r", encoding="utf-8") as handle:
            value = json.load(handle)
        if isinstance(value, dict) and value.get("type") == "FeatureCollection":
            return value
        raise HTTPException(
            status_code=500,
            detail=f"Invalid GeoJSON FeatureCollection in {path.relative_to(ROOT)}",
        )

    # Fallback for early/non-production repo state: derive mapped points from the
    # master ledger if coordinates exist. Placeholder rows therefore return empty.
    features = [feature for case in all_cases() if (feature := feature_from_case(case))]
    return {"type": "FeatureCollection", "features": features}


def is_placeholder(row: dict[str, Any]) -> bool:
    text = " ".join(
        str(row.get(key) or "")
        for key in ("case_id", "candidate_id", "source_url", "source_citation", "description", "gap_note")
    ).lower()
    return "placeholder" in text or "ovnis-0000" in text or "cand-0000" in text


def data_status(cases: list[dict[str, Any]], candidates: list[dict[str, Any]]) -> str:
    rows = [*cases, *candidates]
    if not rows:
        return "empty"
    if all(is_placeholder(row) for row in rows):
        return "placeholder_only"
    return "loaded"


def stats_payload() -> dict[str, Any]:
    cases = all_cases()
    candidate_source_rows = raw_candidates()
    candidates, candidate_excluded_placeholders = partition_candidates(candidate_source_rows)
    geojson = release_geojson()
    mapped = len(geojson.get("features") or [])
    by_decade = Counter(case.get("decade") or "unknown" for case in cases)
    by_tier = Counter(case.get("evidence_tier") or "unknown" for case in cases)
    return {
        "total": len(cases),
        "mapped": mapped,
        "unmapped": max(len(cases) - mapped, 0),
        "candidates": len(candidates),
        "candidateSourceRows": len(candidate_source_rows),
        "candidateExcludedPlaceholders": len(candidate_excluded_placeholders),
        "byDecade": dict(by_decade),
        "byTier": dict(by_tier),
        "dataStatus": data_status(cases, candidate_source_rows),
        "geojsonSource": str(latest_geojson_path().relative_to(ROOT)) if latest_geojson_path() else "derived_from_master_ledger",
    }


def matches_query(case: dict[str, Any], query: str) -> bool:
    query = query.lower().strip()
    haystack = " ".join(
        str(case.get(key) or "")
        for key in (
            "case_id",
            "record_id",
            "date_raw",
            "location_string",
            "municipality",
            "nearest_feature",
            "description",
            "description_en",
            "evidence_tier",
            "source",
        )
    ).lower()
    return query in haystack


@app.get("/health")
def health() -> dict[str, Any]:
    stats = stats_payload()
    return {
        "status": "ok",
        "master": stats["total"],
        "mapped": stats["mapped"],
        "unmapped": stats["unmapped"],
        "candidates": stats["candidates"],
        "candidate_source_rows": stats["candidateSourceRows"],
        "candidate_excluded_placeholders": stats["candidateExcludedPlaceholders"],
        "data_status": stats["dataStatus"],
        "source_files": {
            "master": str(MASTER_PATH.relative_to(ROOT)),
            "candidates": str(CANDIDATE_PATH.relative_to(ROOT)),
            "geojson": stats["geojsonSource"],
        },
    }


@app.get("/cases")
def cases(
    decade: str | None = Query(default=None),
    tier: str | None = Query(default=None),
    municipality: str | None = Query(default=None),
    q: str | None = Query(default=None),
) -> list[dict[str, Any]]:
    rows = all_cases()
    if decade and decade != "all":
        rows = [row for row in rows if row.get("decade") == decade]
    if tier and tier != "all":
        rows = [row for row in rows if row.get("evidence_tier") == tier]
    if municipality:
        m = municipality.lower()
        rows = [row for row in rows if m in str(row.get("municipality") or "").lower()]
    if q:
        rows = [row for row in rows if matches_query(row, q)]
    return rows


@app.get("/cases/{case_id}")
def case_detail(case_id: str) -> dict[str, Any]:
    for row in all_cases():
        if row.get("case_id") == case_id or row.get("record_id") == case_id:
            return row
    raise HTTPException(status_code=404, detail=f"Case not found: {case_id}")


@app.get("/candidates")
def candidates() -> list[dict[str, Any]]:
    return all_candidates()


@app.get("/geojson")
def geojson() -> dict[str, Any]:
    return release_geojson()


@app.get("/stats")
def stats() -> dict[str, Any]:
    return stats_payload()


@app.get("/search")
def search(q: str = Query(default="")) -> list[dict[str, Any]]:
    q = q.strip()
    if not q:
        return []
    return [row for row in all_cases() if matches_query(row, q)]


def _municipios_features() -> list[dict[str, Any]]:
    if not MUNICIPIOS_PATH.is_file():
        return []
    with MUNICIPIOS_PATH.open("r", encoding="utf-8") as handle:
        doc = json.load(handle)
    return doc.get("features", [])


def _municipios_name_to_geoid(features: list[dict[str, Any]]) -> dict[str, str]:
    mapping: dict[str, str] = {}
    geoid_to_name: dict[str, str] = {}
    for feature in features:
        props = feature.get("properties") or {}
        name = props.get("name")
        geoid = props.get("geoid")
        if not isinstance(name, str) or not name or geoid in (None, ""):
            raise ValueError("municipio feature requires non-empty name and geoid")
        geoid = str(geoid)
        if name in mapping:
            raise ValueError(f"duplicate municipio name: {name}")
        if geoid in geoid_to_name:
            raise ValueError(f"duplicate municipio geoid: {geoid}")
        mapping[name] = geoid
        geoid_to_name[geoid] = name
    return mapping


def _source_manifestation(path: Path, row_count: int) -> dict[str, Any]:
    try:
        display_path = str(path.relative_to(ROOT))
    except ValueError:
        display_path = str(path)
    return {
        "path": display_path,
        "exists": path.exists(),
        "sha256": hashlib.sha256(path.read_bytes()).hexdigest() if path.exists() else None,
        "row_count": row_count,
    }


def _point_in_ring(lon: float, lat: float, ring: list[list[float]]) -> bool:
    """Standard even-odd ray-casting test, run once per ring so a caller can
    apply it to a polygon's exterior and then its holes."""
    inside = False
    j = len(ring) - 1
    for i, (xi, yi) in enumerate(ring):
        xj, yj = ring[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside


def _point_in_geometry(lon: float, lat: float, geometry: dict[str, Any]) -> bool:
    gtype = geometry.get("type")
    coords = geometry.get("coordinates") or []
    polygons = coords if gtype == "MultiPolygon" else [coords] if gtype == "Polygon" else []
    for rings in polygons:
        if not rings or not _point_in_ring(lon, lat, rings[0]):
            continue
        if not any(_point_in_ring(lon, lat, hole) for hole in rings[1:]):
            return True
    return False


@app.get("/municipios/case_density")
def municipios_case_density() -> dict[str, Any]:
    """Case count per municipio, keyed by GEOID, for the map's density
    choropleth.

    Tries a name join first — cases carry either a `municipality` or
    `municipio` field (schemas/case_record.schema.json) — the same
    name->GEOID `Counter` pattern aguayluz-pr's event_density and
    spiderweb-pr's gazetteer density endpoints use. In production this
    field is populated with coarse region labels ("southwest", "vieques",
    "island-wide") rather than real municipio names on every case that has
    it at all (over 80% are null), so the name join alone would report
    ~100% unmatched despite 364/470 cases actually carrying real
    coordinates. Falling back to a point-in-polygon test against each
    case's own latitude/longitude closes that gap with the corpus's most
    precise location data instead of leaving the choropleth empty.
    """
    features = _municipios_features()
    try:
        name_to_geoid = _municipios_name_to_geoid(features)
    except ValueError as exc:
        raise HTTPException(500, str(exc)) from exc
    by_geoid: Counter[str] = Counter()
    matched_by_method: Counter[str] = Counter()
    unresolved_by_reason: Counter[str] = Counter()
    cases = all_cases()
    for case in cases:
        name = case.get("municipality") or case.get("municipio")
        geoid = name_to_geoid.get(name) if name else None
        method = "exact_name" if geoid is not None else None
        if geoid is None:
            lat = as_float(case.get("latitude"))
            lon = as_float(case.get("longitude"))
            if lat is not None and lon is not None:
                candidates = [
                    str((feature.get("properties") or {}).get("geoid"))
                    for feature in features
                    if _point_in_geometry(lon, lat, feature.get("geometry") or {})
                ]
                candidates = [candidate for candidate in candidates if candidate not in ("", "None")]
                if len(candidates) == 1:
                    geoid = candidates[0]
                    method = "point_in_polygon"
                elif len(candidates) > 1:
                    unresolved_by_reason["AMBIGUOUS_POINT_IN_POLYGON"] += 1
                    continue
        if geoid is None:
            unresolved_by_reason[
                "NO_COORDINATES" if as_float(case.get("latitude")) is None or as_float(case.get("longitude")) is None else "OUTSIDE_MUNICIPIOS"
            ] += 1
            continue
        by_geoid[geoid] += 1
        matched_by_method[method or "UNRESOLVED_METHOD"] += 1
    matched_count = sum(by_geoid.values())
    unmatched = sum(unresolved_by_reason.values())
    return {
        "by_geoid": dict(by_geoid),
        "matched_count": matched_count,
        "matched_by_method": dict(matched_by_method),
        "total_cases": len(cases),
        "unmatched": unmatched,
        "unresolved_by_reason": dict(unresolved_by_reason),
        "scope": {
            "identity_effect": "NONE",
            "binding_effect": "AGGREGATION_ONLY",
            "name_normalization": "NONE",
            "geometry_predicate": "point_in_polygon",
            "state": "CANDIDATE_NOT_IDENTITY" if unmatched else "PASS",
        },
        "provenance": {
            "case_source": _source_manifestation(MASTER_PATH, len(cases)),
            "municipio_source": _source_manifestation(MUNICIPIOS_PATH, len(features)),
            "loaded_at": "request_time",
        },
    }
