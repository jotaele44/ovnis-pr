# Live Caribbean scanner

The live scanner watches public social media and news for reports of anomalous aerial
objects, cryptids and sky phenomena anywhere in the Caribbean, and shows them on a
globe at `/live` in the dashboard (the **Live Caribbean scan** button in the header).

It is a lead finder, not a case pipeline. A live find is an unverified public post or
article. It never enters `data/master/` or `data/candidates/` on its own, and the
Puerto Rico case corpus, its promotion standard and the federation export are unchanged.

## What a scan does

```text
sources ──► fetch ──► classify ──► geolocate ──► de-duplicate ──► data/live/live_finds.jsonl
                         │             │               │
                         └─ not_anomaly└─ out_of_region└─ duplicates   (counted in data/live/scan_runs.jsonl)
```

1. **Fetch.** Each source adapter (`server/backend/live/sources.py`) requests its
   feeds or search endpoints. Every request's outcome is recorded: `ok`,
   `zero_results`, `blocked`, `rate_limited`, `failed`, `no_credentials`, `skipped` or
   `disabled`. A blocked or failed source does not stop the other sources.
2. **Classify** (`classify.py`). An English, Spanish and French keyword lexicon scores
   how strongly the text talks about an anomaly. It gives a category (`uap`, `cryptid` or `sky`) and
   a 0–1 score. Words that point to an ordinary explanation (SpaceX, Starlink,
   lanterns, fireworks, Venus) are kept as `prosaic_hints` and lower the score; they
   never delete a find. Items from a search API that already filtered for anomaly
   words need a weaker signal than items from a general news feed.
3. **Geolocate** (`gazetteer.py`). The most specific Caribbean place named in the text
   wins: a town or landmark, then an island or country. All 78 Puerto Rico municipios
   are loaded from `dashboard/public/geo/pr_municipios.geojson`.
   - Names that are common elsewhere (Kingston, Nassau, Florida, Salinas, San Juan…)
     count only when their island is also named, or when the source is from that island.
   - When two places tie and nothing decides between them, the find gets no place and
     every candidate is kept in `place_candidates`, so a curator can settle it.
   - A text that names a place outside the Caribbean (Utah, México, Ontario…) and no
     Caribbean place is out of region, even when a Caribbean outlet ran it.
   - A post in a local community (r/PuertoRico) that names no place is placed at its
     island (`precision: source_region`). An outlet's article that names no place stays
     in the region **without a place**.
   - "Caribbean" or "Bermuda Triangle" alone keeps a find in the region without a place.
4. **De-duplicate.** A find's id is a hash of its URL with tracking parameters,
   `www.`/`m.` and fragments removed, so the same post seen twice is one find.
5. **Record.** New finds are appended to `live_finds.jsonl`. One receipt per source per
   scan goes to `scan_runs.jsonl`, with how many items were fetched, kept, already
   seen, not about an anomaly and outside the Caribbean.

`radius_km` on a place is how far the event could be from the marker given how it was
located. The globe draws it as the ring around each marker.

## Sources

Configured in [`data/live/sources.json`](../data/live/sources.json). Any adapter can be
switched off with `"enabled": false`.

| Adapter | What it searches | Key needed |
|---|---|---|
| `google_news` | Google News search RSS, in Spanish, English and French editions, with anomaly words × Caribbean place names | none |
| `rss` | The RSS feeds of Caribbean outlets (El Nuevo Día, Primera Hora, NotiCel, Metro, El Vocero, Jamaica Gleaner, Jamaica Observer, Trinidad Express, CiberCuba, 14ymedio, The Tribune, Barbados Today) | none |
| `gdelt` | GDELT DOC 2.0 article search, limited to Caribbean source countries | none (one request every 5 s) |
| `reddit` | Caribbean subreddits for anomaly words, and UFO subreddits for Caribbean place words | optional: `REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET` |
| `youtube` | YouTube Data API v3 video search, at most once an hour | `YOUTUBE_API_KEY` |

- **Reddit** refuses its public JSON endpoint from many cloud and datacenter
  addresses, which shows as `blocked`. A Reddit "script" app's client id and secret
  (reddit.com/prefs/apps) switch the adapter to OAuth.
- **YouTube** search costs 100 quota units per query out of a default 10,000 a day; two
  queries an hour use about 4,800. The key is sent in the `X-Goog-Api-Key` header, not
  the URL.
- **TikTok, X, Instagram and Facebook** offer no free search API. Their posts reach
  the globe through **Add link**: paste the post's URL with a note saying what it shows
  and where. TikTok, X, YouTube and Reddit links get a title and author from the
  platform's public oEmbed endpoint (the link is checked against the platform list and
  rebuilt before it is sent, and links with a login or a port are not fetched);
  Instagram and Facebook need an app token for
  oEmbed, so their links keep the title and note typed in. A pasted link is kept even
  when its text names no anomaly or place, because a person chose it.

Credentials are read from the backend's environment and are never stored in the
repository or sent to the browser.

## Using the globe

- **Scan now** runs every enabled source once. **Auto-scan** repeats it every 10, 30
  or 60 minutes while the backend runs (`OVNIS_LIVE_AUTOSCAN_MINUTES` sets it at start;
  off by default).
- **Start tour** flies from find to find, hottest first, one stop every 12 seconds.
  Hotness is the score fading over three days. The card shows the stop and the
  distance from the previous one.
- **Search** matches title, text, author, outlet, platform, place and matched words.
  The **Sat / Night / Today / Map** layers are Esri World Imagery, NASA GIBS Black
  Marble night lights, NASA GIBS VIIRS true colour from yesterday's pass, and
  OpenStreetMap; **Relief** and **Labels** are overlays. The category chips filter by
  UAP, cryptid and sky.
- **N without a place** lists the finds that could not be put on the map.
- **Sources** shows each adapter's last outcome, so "no finds" can be told apart from
  "a source was blocked" or "a key is missing".
- Each find can be **kept**, **staged** for case review, or **dismissed**. A review is
  an appended row in `live_reviews.jsonl`; the latest row is the find's state and
  earlier ones stay as history. Staging is a marker for a curator. It does not write a
  candidate case; that is still done through the case intake
  ([`CASE_PROMOTION_STANDARD.md`](CASE_PROMOTION_STANDARD.md)).

## Files and API

| Path | Committed | Contents |
|---|---|---|
| `data/live/sources.json` | yes | source configuration |
| `data/live/live_finds.jsonl` | no (git-ignored) | one row per find, never rewritten |
| `data/live/live_reviews.jsonl` | no | curator actions, append-only |
| `data/live/scan_runs.jsonl` | no | one receipt per source per scan |

A find is added only if its id is not in `live_finds.jsonl` yet, and that check and the
write happen under one lock, so a link pasted twice at once, or pasted during a scan, is
stored once. If a write was interrupted and left half a line, the next write first ends
that line: the fragment stays in the file (and is skipped when read), and the new rows
are not lost.

`OVNIS_LIVE_DIR` moves the three JSONL files elsewhere (the tests and the browser
specs use a temporary directory).

Endpoints (`server/backend/live_api.py`):

| Endpoint | Purpose |
|---|---|
| `GET /live/finds` | finds with review state, newest first; `q`, `category`, `territory`, `platform`, `placed`, `include_dismissed`, `limit` |
| `GET /live/status` | scanner state, totals, each adapter's last receipt and whether its key is set, territories, scan area |
| `POST /live/scan` | start a scan in the background (`409` if one is running) |
| `POST /live/autoscan` | `{"minutes": 0–1440}`; `0` turns it off |
| `POST /live/submit` | `{"url", "title"?, "note"?}`; adds a pasted link |
| `POST /live/finds/{find_id}/review` | `{"action": "keep" \| "stage" \| "dismiss" \| "unreviewed", "note"?}` |

These are the only routes in the backend that write, and they write only under the
live directory. `tests/test_live_scanner.py` checks that a submit and a review leave the
master and candidate ledgers byte-for-byte unchanged.

## Limits

- Keyword classification reads words, not video. A clip of a rocket launch titled
  "OVNI sobre Ponce" scores like a real report until a curator watches it.
- Geolocation uses the place named in the text, not where the video was filmed.
- The scan only sees what its sources return. Google News and outlet feeds cover
  articles, not most social posts; for those it needs Reddit and YouTube keys or pasted
  links.
- The dashboard remains the diagnostic surface for this producer (ADR 0001). The live
  intake is not part of the federation export.
