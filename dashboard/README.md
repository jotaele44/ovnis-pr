# OVNIS Dashboard (Ovnis-PR)

> **Diagnostic-only surface (ADR 0001, Phase 2).** This dashboard is a
> development and diagnostic tool for this producer only. The supported product
> surface for the PRII federation is the hub app
> (`thehub-pr/server/frontend`), which renders this producer's data alongside
> the other engines. See `thehub-pr/docs/adr/0001-federated-engines-single-hub.md`.

Local-only React dashboard for the OVNIS UAP sighting registry. Same federation
frontend process — Vite + React (JSX) + Tailwind + shadcn/ui + react-query,
Auth stripped. **MapLibre GL** renders the sighting map.

## Run

```bash
# 1. Backend (from repo root) — thin FastAPI over the JSONL ledgers + GeoJSON, on :8000
pip install -r server/backend/requirements.txt   # fastapi, uvicorn (stdlib otherwise)
uvicorn server.backend.main:app --reload --port 8000

# 2. Frontend (this dir) on :5173
npm install
npm run dev
```

Open http://localhost:5173. (`VITE_API_BASE` overrides the API base; default
`http://localhost:8000`.)

## What it shows
- **Map** — the 364 mapped sightings from the release GeoJSON, colored by
  evidence tier (T1→T4). Hovering a point previews selected case fields at
  once, in a scrollable panel on the side of the map with fewer sightings:
  content previews, source categories, and selected fields with their data types. Where points
  overlap, ‹ › (or ← →) and a dropdown step between them; a section dropdown,
  a data-type filter and **Hide empty** / **Raw JSON** toggles move through the
  record. Clicking the point (or **Open full panel**) opens the case detail,
  which ends with the same display projection (**Selected record fields**).
- **Cases** — all **470** master cases (the ~106 without coordinates are kept and
  flagged with a "no coordinates" icon). The search box matches case id, year /
  date, decade, description, place and agency; the period (decade) and tier
  filters narrow it further, active filters show as removable chips, and the
  list is paginated (12 per page by default; 12 / 24 / 48 / 100). A search that
  matches nothing shows "No cases found" with a **Reset search** button.
- **Statistics** — total / mapped / unmapped KPIs, cases-by-decade and
  cases-by-tier charts (recharts).
- **Candidates** — the candidate intake queue awaiting promotion.
- **Activity** — the program timeline.

## Layout: desktop and mobile
The shell switches at **860 CSS px** (the federation GUI spec's mobile
breakpoint; `MOBILE_BREAKPOINT` in `src/hooks/use-mobile.jsx` and the
`shell-mobile` / `shell-desktop` variants in `src/index.css` must stay in step).

| | Desktop (≥ 860px) | Mobile (< 860px) |
|---|---|---|
| Navigation | four tabs in the header (Cases · Statistics · Candidates · Activity) and the glass sidebar | bottom nav: Cases · Map · Statistics · Candidates · **More** (Activity, backend status) — never more than five |
| Map | fills the window behind the header, sidebar and panels | fills the window in the Map view |
| Cases | table in a 440px panel floating over the map; the **Case list** button hides it | touch cards in a full sheet over the map; filters on labelled 44px fields |
| Statistics, Candidates, Activity | normal full-width pages (the map is hidden, not unmounted) | normal pages |
| Case detail | non-modal inspector on the right, below the header; the map stays usable | modal bottom sheet (≤ 85% of the screen) |
| Header | brand + tabs + health + controls, translucent over the map | 54px + top safe area; health collapses to its dot |

### Full-window map
The dashboard follows the federation's spatial-first profile (thehub-pr ADR 0020,
`FEDERATION_GUI_STANDARD.md` section 4.1):

- **One map for the whole visit.** `CaseMap` is mounted once by
  `src/pages/Dashboard.jsx` in a fixed region the size of the window. Changing
  view never unmounts it, so the camera, the Heatmap / Terrain / Density
  switches, the date filter and the spatial tools survive.
- **Chrome floats and never resizes the map.** The header, the glass sidebar,
  the case list and the case record sit over the map. The case list panel, its
  toggle and the remembered open/closed state are the shared overlay components
  of `@pr-federation/react` (`FederationOverlayPanel`, `FederationOverlayToggle`,
  `useFederationOverlayLayout`); this repository decides only where the panel
  sits (`.ovnis-overlay-panel` in `src/index.css`). Opening or closing any of them leaves the canvas at the window's size.
  The open sidebar still moves the header and panels aside, not the map.
- **Insets, not resizing.** `Dashboard.jsx` measures how much of each edge the
  chrome covers and passes it to `CaseMap` as `insets`. The map uses it twice:
  its legend, layer buttons and zoom control are laid out inside the free part,
  and selecting a case that has coordinates eases the camera so the case lands
  in the free part. A case without coordinates does not move the camera.
- **Pin panel.** `src/components/pin-info/` is the hover preview: the side is
  the half of the free part (inside `insets`) with fewer rendered sightings,
  clusters weighted by their count, and ties go away from the pointer. If the
  panel there would cover the sighting under the pointer it takes the other
  side, and on a narrow map a preview keeps to half the free part, so the
  sighting can always still be clicked. On a phone it is a bottom sheet clear
  of the chrome above and below it. It opens
  with no delay, stays while the pointer is on it or heading to it, and closes
  on `Esc`, on its close button or once the pointer rests elsewhere. It is not
  shown while a spatial tool holds the map or while the map is hidden. The
  panel shows the full case from the Cases data, not only the GeoJSON
  properties; links and images are drawn only for http(s) values.
- **Only map data floats over the map.** Cases are drawn on the map, so the case
  list is a panel over it. Statistics, Candidates and Activity are not, so they
  are ordinary pages and the map is hidden (and inert) while one is open.
- **Map only.** The header's map-only button, or `Alt+M`, hides every control;
  **Show controls**, `Esc` or `Alt+M` brings them back, and focus follows.
- **Stacking** uses the federation layer variables (`--fd-layer-*` in
  `src/index.css`): map 0, map controls 10 (the pin panel one above them,
  inside the map), header 20, panels 30, sidebar and case record 50.

Touch targets on the mobile shell are at least 44px, the document never scrolls
sideways, `viewport-fit=cover` plus `env(safe-area-inset-*)` keep content clear
of the notch and home indicator, and landscape phones (< 500px tall) put the
case filters on one row. Toasts sit above the bottom nav on mobile.

## Theme and language
- **Theme** — the header button cycles dark (default) → light → system. The
  choice is stored in `localStorage` (`ovnis.theme`) and applied before first
  paint. Light mode remaps the slate colour scale in `src/index.css` rather than
  restyling each component.
- **Language** — the 🇺🇸 / 🇵🇷 buttons switch English / Spanish (stored as
  `ovnis.locale`; defaults to the device language). Strings live in
  `src/lib/locale.js`; a test fails if a key exists in one language but not the
  other. The shell, navigation, Cases list, case detail and pin panel are translated; the
  Statistics, Candidates and Activity panels are not yet.

## Native wrapper (Capacitor)
`ios/` and `android/` wrap the **offline** build (`VITE_OFFLINE=1`, output
`export-standalone/`, data baked in from `src/lib/snapshot.json`) with Capacitor
8. The app id `pr.ovnis.app` is a placeholder — set the real one in
`capacitor.config.json` (and re-run `npx cap sync`) **before** publishing, since
store bundle ids cannot be changed later.

```bash
npm run cap:sync      # offline build + copy into ios/ and android/
npm run cap:ios       # ...then open Xcode   (macOS only)
npm run cap:android   # ...then open Android Studio
```

Launcher icons and splash screens were generated from
`assets/branding/icon.png`. Synced web assets (`ios/App/App/public`,
`android/app/src/main/assets/public`) are git-ignored. Native builds, signing
and on-device checks (safe areas, status bar, keyboard) have **not** been run.

## Tests
`npm test` (vitest, including axe checks on the mobile list, nav and controls)
and `npm run test:gui-parity` (Playwright against the real backend: the desktop
spec plus `tests/gui-parity-mobile.spec.mjs` at 390×844, 430×932 and 844×390).
Emulated viewports are not a physical iPhone run.

## Backend (`server/backend/main.py`)
Reads `data/master/master_cases.jsonl`, `data/candidates/candidate_cases.jsonl`,
and the latest `releases/*/ovnis_cases_master.geojson` (stdlib json/csv — no DB,
the Git files are the authority). Lists/stats include unmapped cases; `/geojson`
serves only the 364 mapped features. CORS allows `:5173`.

### Isolated seeded GUI qualification

Run `npm run test:seeded-parity` after installing the backend requirements and Playwright Chromium. The dedicated configuration starts the real read-only FastAPI application with temporary synthetic ledgers and Vite, with external routes blocked. It checks the case list and keyboard/touch selection, an actual map pin round-trip, case detail provenance availability, statistics, candidate placeholder exclusion, and unknown-page recovery at desktop/mobile widths. Results are written to `test-results/seeded-parity/results.json`. It does not certify live corpus completeness, source byte verification, unrestricted source metadata display, or native devices.

The seeded replay emits a subject-bound federation runtime receipt at `test-results/seeded-parity/runtime-receipt.json` only after both tests and all required observations pass. On initial bootstrap all runtime dimensions stay OPEN; once a receipt is bound in the contract, subsequent CI compares every check using the federation canonical comparator. The recorded scope is the isolated seeded browser run, not live corpus, evidence authenticity, or native certification.
