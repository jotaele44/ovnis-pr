# OVNIS — Puerto Rico Historical Case Corpus Producer (PRII federation)

`OVNIS` is the historical case-corpus producer for Puerto Rico-centered anomalous-event research in the Puerto Rico Integrated Intelligence (PRII) federation.

Its federation alias is `ovnis-pr`. It should preserve case provenance, chronology, location references, witness/source tiers, document lineage, and review state for downstream analysis in [`thehub-pr`](https://github.com/jotaele44/thehub-pr) and analytical consumers.

> **Diagnostic-only surface (ADR 0001, Phase 2).** This repo's dashboard is a
> development and diagnostic tool for this producer only. The supported product
> surface for the PRII federation is the hub app
> (`thehub-pr/server/frontend`), which renders this producer's data alongside
> the other engines. See `thehub-pr/docs/adr/0001-federated-engines-single-hub.md`.

## Federation role

| Field | Value |
|---|---|
| Repository | `jotaele44/ovnis-pr` |
| Federation alias | `ovnis-pr` |
| Parent hub | [`thehub-pr`](https://github.com/jotaele44/thehub-pr) |
| Primary function | Historical case corpus and review pipeline |
| Jurisdiction focus | Puerto Rico (case corpus); the Caribbean (live intake of unverified leads) |

## Desktop app

Double-click launchers at the repo root start the local desktop app (first run
installs dependencies, later runs work offline):

- `PRII-OVNIS.command` (macOS) / `PRII-OVNIS.app`
- `PRII-OVNIS.bat` (Windows)
- `PRII-OVNIS.sh` (Linux)

When setup is needed, or the app fails to start, `PRII-OVNIS.app` opens
`PRII-OVNIS.app/Contents/Resources/first-run-setup.command` in Terminal. It runs
`desktop/setup.py`, which shows each step, retries on Return and reopens the app
when it is done.

See [`desktop/README.md`](desktop/README.md) for details, including the
Launch Pad the app shows before it starts.

## Setup / Development

Requires **Python 3.10+** (CI's `validate` job tests 3.10–3.12; the `OVNIS CI`
job runs on 3.12). This repo is a flat-layout application — modules run in place,
there is no package install — so setup is just the runtime/test dependencies.

```bash
git clone https://github.com/jotaele44/ovnis-pr.git
cd ovnis-pr
python3 -m venv .venv
source .venv/bin/activate

# requirements.txt pins the shared prii-* packages to an immutable TheHub git
# SHA, fetched straight from GitHub — no sibling ../thehub-pr checkout needed
# (CI asserts one is absent). CI also needs the backend deps to run the suite:
python -m pip install -r requirements.txt httpx -r server/backend/requirements.txt
```

> `requirements.txt` pins the shared federation packages to immutable git SHAs
> in `thehub-pr` (`prii-maintenance` at `git+...@f2b8176...`,
> `prii-export-utils` at `git+...@0f62e4b...`), not a live local path. Picking
> up a change made in the hub requires bumping that pinned SHA here and
> regenerating `requirements.lock` — it does not propagate automatically.

Run the checks CI runs:

```bash
python3 scripts/validate_case_ledgers.py            # ledger integrity
python -m pytest -q                                 # unit tests
python3 scripts/federation_export.py --mode test    # canonical export smoke
```

## Operating doctrine

| Rule | Requirement |
|---|---|
| Provenance first | Every promoted case should retain source, date, location, and review trail where available |
| No silent substitution | Unknown values stay unknown rather than inferred as fact |
| Tiered evidence | Separate technical records, operational records, eyewitness material, and secondary sources |
| Review queue | Ambiguous cases remain staged until enough metadata exists for promotion |
| Federation boundary | OVNIS exports case records; Hub performs cross-producer correlation |

## Repository layout

```text
data/             case ledgers, source registries, research ledgers and the case schema
scripts/          import, validation, deduplication, promotion, export and reporting tools
server/           FastAPI backend for the diagnostic dashboard (read-only over the case ledgers;
                  the live scanner under server/backend/live/ writes only data/live/)
dashboard/        diagnostic dashboard (React)
desktop/          local desktop app launcher
federation/       pinned spatial and road-reference modules shared with the federation
lockstep/         federation lockstep engine and gates
schemas/          federation record schemas
docs/             methodology, roadmap, audits and receipts
tests/            validation and regression tests
```

`exports/federation/` is where the export package is written. It is generated and not committed.

## Minimum promotion fields

Field names are those of `data/schemas/case.schema.json`. See
[`docs/CASE_PROMOTION_STANDARD.md`](docs/CASE_PROMOTION_STANDARD.md) for the full standard.

| Field | Purpose |
|---|---|
| `case_id` | Stable local identifier |
| `date_local` | Known or bounded date (`YYYY`, `YYYY-MM` or `YYYY-MM-DD`) |
| `municipality` / `location_name` | Spatial anchor for Puerto Rico analysis |
| `evidence_tier` | Evidence tier classification (`T1` to `T4`) |
| `source_url` | Document, URL, archive, interview, or file reference |
| `description` | Controlled, non-dramatized case summary |
| `case_confidence` | Review-grade confidence score |
| `review_action` | `promote`, `merge`, `reject`, `monitor` or `pending` |

## Federation export target

OVNIS should emit canonical Hub-compatible records:

```text
sources.jsonl
entities.jsonl
relationships.jsonl
observations.jsonl
source_monitors.jsonl
manifest.json
```

Do not treat exported cases as conclusions. Treat them as structured historical records available for correlation and review.

The export also carries the research ledgers (`data/research/`) as typed `entities` and `relationships`
rows, plus computed duplicate-manifestation CANDIDATE pairs and a deterministic report per case.

`source_monitors.jsonl` (thehub-pr ADR 0013) has one row per source in
`data/reference/source_registry.csv`: what the registry declares about it (status, cadence, tier,
family), mapped as thehub-pr's registry reader maps it, and when it last succeeded. That time comes only
from a fetch-run receipt in `data/source_run_state.json`. No OVNIS fetch run writes one yet and no
OVNIS output records a per-source success time, so every source is reported as not recorded
(`tests/test_federation_source_monitors.py`). The curator-maintained sweep ledger
(`data/reference/source_sweep_ledger.csv`) records when a curator swept a source, not when a fetch ran.
It does not feed `source_monitors.jsonl`.

## Research ledgers

Curators record topics, findings, hypotheses and their falsification checks, contradictions,
manifestation adjudications, research questions and media episodes in the JSONL ledgers under
`data/research/`. They are committed empty and are filled only by real research.

- `python3 scripts/validate_research_ledgers.py` checks them. A finding is never an established fact,
  similarity never decides that two cases are one event, and no record is deleted.
- `python3 scripts/dedupe_candidates.py --master-pairs` regenerates the CANDIDATE pairs.
- `python3 scripts/generate_case_report.py --case <id>` writes a case report with a reproducibility
  receipt.
- `python3 scripts/resolve_road_refs.py` lists road references in case locations and narratives
  ("Route PR-303", "Hwy 2", "road 191") as CANDIDATES in `reports/road_refs.json`. It never edits a
  case. Route parsing is pinned from spiderweb-pr (`federation/roads/pr_route_ref.pin.json`).

See [`docs/RESEARCH_LEDGERS.md`](docs/RESEARCH_LEDGERS.md).

## Source sweeps and duplicate checks

`python3 scripts/sweep_ledger.py status` lists which sources still need a sweep, and
`python3 scripts/sweep_ledger.py check --url <URL> --date <date> --municipality <place>` places a candidate
against the known cases before it is staged (`EXACT_SOURCE`, `POSSIBLE_DUPLICATE` or `NEW`). Neither command
edits a case or the master ledger. See [`docs/SOURCE_SWEEP_LEDGER.md`](docs/SOURCE_SWEEP_LEDGER.md).

## Live Caribbean scanner

The dashboard's **Live Caribbean scan** view (`/live`) is a globe of public posts and
articles about UAP, cryptid and sky reports anywhere in the Caribbean. It scans Google
News, Caribbean outlets' RSS feeds, GDELT, Reddit and YouTube (YouTube needs
`YOUTUBE_API_KEY`), takes pasted TikTok, X, Instagram and Facebook links, and offers a
tour that flies from find to find. Finds are unverified leads in the git-ignored
`data/live/` intake; they never enter the case ledgers or the federation export. See
[`docs/LIVE_SCANNER.md`](docs/LIVE_SCANNER.md).

## Corpus completeness

`python3 scripts/corpus_quality_report.py` prints how many master cases carry each provenance field,
how coordinates and confidence are distributed, how many real candidates are staged and how many rows
each research ledger holds. It never edits a ledger. The roadmap in
[`docs/ROAD_TO_100.md`](docs/ROAD_TO_100.md) states its exit criteria against these counts.

`python3 scripts/derive_municipalities.py` tests each case's coordinate against the municipio polygons and
writes CANDIDATE municipios to `reports/municipality_derivations.json`, each with a review class. Many
coordinates are a place-name centroid or a regional default point, so a derivation is never source
evidence. The script never edits a case.

<!-- PROJECT-OPERATING-CONTRACT:START -->
## Current development and certification contract

OVNIS is the Puerto Rico UAP/USO historical case-corpus producer and evidence-analysis system. Research completeness, case/source identity, provenance, chronology, spatial precision, contradictions, and source manifestations take priority over speculative interface growth.

**Evidence rules:** preserve atomic claims and their source/time/page context; record successful, zero-result, blocked, stale, and failed acquisition attempts; source taxonomy is not canonical identity; never merge cases from name/date/proximity/normalization/count equality alone. Preserve full candidate sets and unresolved ties. Spatial outputs must distinguish FULLY_WITHIN, PARTIAL, TOUCH_ONLY, OUTSIDE, NULL_EMPTY, and UNRESOLVED where applicable.

**Certification:** corpus, runtime, federation package, rendered desktop+iPhone, and native claims are separate gates. Historical or local PASS receipts do not prove current production state. Certify only a bounded declared universe with frozen inputs/hashes, explicit inclusion/exclusion, closed arithmetic, adjudicated duplicates/edges, validated IDs, positive/negative regressions, and zero material unresolved residue inside the claim.
<!-- PROJECT-OPERATING-CONTRACT:END -->
