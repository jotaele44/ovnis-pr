# Run OVNIS as a desktop app

Double-click the launcher for your system in the repo root:

| System | File |
|---|---|
| macOS | `PRII-OVNIS.command` |
| Windows | `PRII-OVNIS.bat` |
| Linux | `PRII-OVNIS.sh` |

The **first run** needs an internet connection once: it creates a private
`.venv`, installs the Python dependencies, and builds the dashboard
(requires [Python 3.10+](https://www.python.org/downloads/) and
[Node.js](https://nodejs.org) to be installed). Every later run starts
instantly and **works offline** — the app serves the data committed in this
repository from a local server and shows it in a native window.

Offline caveat: map basemap tiles are fetched from the internet
(OpenStreetMap), so without a connection the map background is blank while
all data, tables, and charts keep working.

## The Launch Pad

`desktop/config.py` declares a **Launch Pad**: a screen the shared desktop
runtime shows before the app starts. For OVNIS it says what the app is for and
reports readiness (how many cases are in the corpus, candidates awaiting review,
and the latest map release), then opens the dashboard when you press
**Launch**. OVNIS serves a read-only corpus, so there is no Guest/Operator
choice and there are no launch options; the dashboard has one page, so there is
one place to start. You can tick "skip next time" to go straight in.

Without a Guest/Operator choice the runtime installs no Guest guard, which is
only right while the API has no route that changes anything.
`tests/test_desktop_launchpad.py` fails if any module under `server/backend`
gains a POST, PUT, PATCH or DELETE route. It needs the pinned `prii-desktop`,
so it skips in ordinary test runs and runs in `desktop-build`, which also
starts on changes to `server/backend`.

`requirements-desktop.txt` pins a `prii-desktop` that includes the Launch Pad
(0.4.0). If you set the app up before that pin moved, run
`python desktop/setup.py --force` once to install the newer runtime.

## How it works

- `desktop/config.py` — the only per-repo file (title, paths, requirements, and
  the `LAUNCHPAD` declaration).
- `desktop/app_server.py` — reuses the existing FastAPI backend and also
  serves the built dashboard from the same port (no CORS, one process).
- `desktop/launch.py` — picks a free port, starts uvicorn, opens a native
  [pywebview](https://pywebview.flowrl.com/) window (falls back to the
  default browser). Flags: `--no-window`, `--browser`, `--smoke`.
- `desktop/workspace_preferences.py` — keeps the chosen language in
  `ovnis-workspace-prefs-v1.json` in the app's per-user state directory. The
  app is served from a different local port at each launch, so the browser
  storage the dashboard otherwise uses starts empty every time; this file is
  what makes the language stick. `launch.py` exposes it to the dashboard page
  (and only that page) as two calls on the window's bridge, by extending the
  shared runtime's bridge class; `tests/test_workspace_preferences.py` covers
  the store everywhere and the wiring in `desktop-build`.
- `desktop/setup.py` — idempotent one-time setup (`--force` to redo).

## Command line

```bash
python desktop/setup.py          # one-time setup
.venv/bin/python desktop/launch.py            # native window
.venv/bin/python desktop/launch.py --browser  # browser tab instead
.venv/bin/python desktop/launch.py --no-window  # server only
```

## macOS app icon

`PRII-OVNIS.app` is a double-click macOS app (Apple-silicon and Intel). Double-click
it in Finder and the dashboard opens in its own window — no Terminal. The first
launch runs the one-time setup (needs internet once, plus Node.js for the
dashboard build); after that it starts straight away and works offline.

Because the app is a small self-locating wrapper around `desktop/launch.py`, it
must stay at the repo root (it finds the repo from its own location). If macOS
blocks the first open, see **If macOS won't open the app** below.
No-Python-required standalone builds are still produced separately by the
`desktop-build` workflow.

## If macOS won't open the app

The app is safe — it's an open-source launcher script you can read in
`Contents/MacOS/`. macOS blocks it only because it isn't signed with a paid
Apple Developer ID or notarized by Apple, so the first open may show *"cannot be
opened because Apple cannot check it for malicious software"* or an
*"unidentified developer"* notice. That's macOS quarantining files downloaded
from the internet (it happens especially with GitHub's **Download ZIP**). Any
one of the following clears it — you only do this once per download:

- **Easiest — run the helper.** Double-click **`Fix-Gatekeeper.command`** in the
  repo root, then open the app normally. If the helper is itself blocked,
  right-click it → **Open** to run it once.
- **Terminal (always works).** Paste this into Terminal (pasting a command is
  never blocked), then press Return:
  ```bash
  xattr -dr com.apple.quarantine "/path/to/ovnis-pr/PRII-OVNIS.app"
  ```
  Tip: type `xattr -dr com.apple.quarantine ` (with a trailing space) and drag
  the app onto the Terminal window to fill in its path.
- **System Settings.** Double-click the app, let macOS block it, then open
  **System Settings → Privacy & Security**, scroll to the message naming the app,
  and click **Open Anyway**. On macOS Sequoia 15 and later this replaces the old
  right-click → **Open** trick.
