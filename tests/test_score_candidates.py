"""Tests for source-family scoring (scripts/score_candidates.py).

The scorer used to know only six generic family names, none of which the source
registry uses, so every real family scored the 0.50 fallback. These tests pin the
lookup to data/reference/source_registry.csv.
"""

import csv
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import score_candidates as sc  # noqa: E402

REGISTRY = ROOT / "data" / "reference" / "source_registry.csv"


def _registry_rows():
    with REGISTRY.open(encoding="utf-8", newline="") as f:
        return list(csv.DictReader(f))


def test_every_registry_family_has_its_registry_tier_score():
    rows = _registry_rows()
    assert rows, "source registry is empty"
    for row in rows:
        if row["source_family"] in sc.SOURCE_DEFAULT:
            continue  # legacy names keep their own score; covered below
        expected = sc.EVIDENCE_BASE[row["reliability_default"]]
        assert sc.source_reliability(row["source_family"]) == expected, row["source_family"]


def test_registry_families_no_longer_all_score_the_fallback():
    scores = {sc.source_reliability(r["source_family"]) for r in _registry_rows()}
    assert len(scores) > 1
    assert sc.source_reliability("government_archive") == 0.95
    assert sc.source_reliability("reporting_archive") == 0.35


def test_lookup_ignores_case_and_surrounding_space():
    assert sc.source_reliability("  u.s. navy ") == sc.source_reliability("U.S. Navy") == 0.95


def test_joined_families_score_as_the_strongest_known_one():
    assert sc.source_reliability("USAF; U.S. Navy") == 0.95
    assert sc.source_reliability("FAA; not-a-family") == 0.80


def test_legacy_generic_names_keep_their_scores():
    for name, score in sc.SOURCE_DEFAULT.items():
        assert sc.source_reliability(name) == score, name
    # "placeholder" is also a registry family; the legacy score still wins.
    assert "placeholder" in sc.registry_reliability()
    assert sc.source_reliability("placeholder") == 0.10


def test_unknown_or_missing_family_scores_the_fallback():
    assert sc.source_reliability("none") == sc.UNKNOWN_SOURCE
    assert sc.source_reliability(None) == sc.UNKNOWN_SOURCE
    assert sc.source_reliability("") == sc.UNKNOWN_SOURCE


def test_missing_registry_falls_back_to_legacy_names(tmp_path):
    registry = sc.registry_reliability(Path(tmp_path) / "absent.csv")
    assert registry == {}
    assert sc.source_reliability("official", registry) == 0.95
    assert sc.source_reliability("U.S. Navy", registry) == sc.UNKNOWN_SOURCE


def test_score_row_uses_the_registry_family():
    row = {"evidence_tier": "T2", "source_family": "government_archive", "date_local": "2020-01-01"}
    assert sc.score_row(row)["source_reliability"] == 0.95
