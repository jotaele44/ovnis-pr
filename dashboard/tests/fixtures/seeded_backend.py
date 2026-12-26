"""Run the actual OVNIS read-only API on isolated synthetic ledgers, never repository data."""
import hashlib
import json
import tempfile
from pathlib import Path

import uvicorn
from server.backend import main as backend


def main():
    with tempfile.TemporaryDirectory(prefix="ovnis-parity-fixture-") as directory:
        root = Path(directory)
        source = b"synthetic document for GUI qualification only\n"
        digest = hashlib.sha256(source).hexdigest()
        (root / "source.txt").write_bytes(source)
        master = [
            {"case_id": "FIXTURE-MAPPED", "date_raw": "2001-01-01", "evidence_tier": "T2",
             "case_confidence": "medium", "description": "Synthetic mapped case", "latitude": 18.22,
             "longitude": -66.4, "source_citation": "Synthetic document",
             "source_ref": "fixture/private/archive-not-for-display", "source_hash": digest},
            {"case_id": "FIXTURE-UNMAPPED", "date_raw": "2002-01-01", "evidence_tier": "T4",
             "case_confidence": "low", "description": "Synthetic unmapped case",
             "latitude": None, "longitude": None, "source_ref": None, "source_hash": None},
            {"case_id": "FIXTURE-MALFORMED", "date_raw": "2003-01-01", "evidence_tier": "T3",
             "case_confidence": "unknown", "description": "Synthetic malformed source metadata",
             "source_ref": {"internal": "never-disclose"}, "source_hash": "not-a-digest"},
        ]
        candidate = [
            {"candidate_id": "FIXTURE-CANDIDATE", "record_id": "FIXTURE-CANDIDATE",
             "description": "Synthetic candidate in review", "review_status": "pending"},
            {"candidate_id": "FIXTURE-PLACEHOLDER", "description": "placeholder"},
        ]
        def write_jsonl(path, rows):
            path.write_text("".join(json.dumps(row) + "\n" for row in rows), encoding="utf-8")
        backend.ROOT = root
        backend.MASTER_PATH = root / "master.jsonl"
        backend.CANDIDATE_PATH = root / "candidates.jsonl"
        backend.RELEASES_DIR = root / "releases"
        backend.MUNICIPIOS_PATH = root / "municipios.geojson"
        write_jsonl(backend.MASTER_PATH, master)
        write_jsonl(backend.CANDIDATE_PATH, candidate)
        backend.MUNICIPIOS_PATH.write_text(json.dumps({"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"name": "Synthetic municipio", "geoid": "72999"},
             "geometry": {"type": "Polygon", "coordinates": [[[-66.5,18.1],[-66.3,18.1],
                 [-66.3,18.3],[-66.5,18.3],[-66.5,18.1]]]}}
        ]}), encoding="utf-8")
        uvicorn.run(backend.app, host="127.0.0.1", port=8000, log_level="warning")


if __name__ == "__main__":
    main()
