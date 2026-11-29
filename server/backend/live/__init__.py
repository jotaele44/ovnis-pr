"""Live Caribbean anomaly scanner.

Polls public social-media and news sources for reports of anomalous aerial or
creature sightings, keeps the ones that name a Caribbean place, and appends them
to the live intake ledger under ``data/live/``.

The live intake is separate from the historical Puerto Rico case corpus. A live
find is an unverified lead: nothing here writes to ``data/master/`` or
``data/candidates/``, and nothing is promoted automatically. See
``docs/LIVE_SCANNER.md``.
"""
