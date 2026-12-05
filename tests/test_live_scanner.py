"""Live Caribbean scanner: classification, geolocation, adapters, ledger and API.

No test touches the network. Adapters are driven through a fake fetcher that
returns canned bodies or raises the same FetchError the real one would.
"""

from __future__ import annotations

import json

import pytest
from server.backend.live import ledger
from server.backend.live.classify import classify
from server.backend.live.gazetteer import geolocate
from server.backend.live.scanner import Scanner, build_find, submit_link
from server.backend.live.sources import (
    BLOCKED,
    NO_CREDENTIALS,
    RATE_LIMITED,
    FetchError,
    RawItem,
    platform_for_url,
    scan_gdelt,
    scan_google_news,
    scan_reddit,
    scan_rss,
    scan_youtube,
)


@pytest.fixture(autouse=True)
def live_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("OVNIS_LIVE_DIR", str(tmp_path))
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    monkeypatch.delenv("REDDIT_CLIENT_ID", raising=False)
    monkeypatch.delenv("OVNIS_YOUTUBE_KEY_VIA_PROXY", raising=False)
    return tmp_path


RSS = b"""<?xml version="1.0"?><rss><channel>
<item><title>Captan luces extra\xc3\xb1as sobre Cabo Rojo - Primera Hora</title>
<link>https://example.pr/luces?utm_source=x</link>
<description>Vecinos grabaron un objeto luminoso.</description>
<pubDate>Fri, 27 Nov 2026 22:10:00 GMT</pubDate><source url="https://primerahora.com">Primera Hora</source></item>
<item><title>Strange lights over Utah national park</title><link>https://example.com/utah</link>
<pubDate>Fri, 27 Nov 2026 20:00:00 GMT</pubDate></item>
<item><title>Alcald\xc3\xada aprueba presupuesto</title><link>https://example.pr/budget</link></item>
</channel></rss>"""


def fake_fetch(responses):
    """responses: list of (url substring, body bytes | FetchError)."""

    def fetch(url, headers=None, data=None):
        for needle, body in responses:
            if needle in url:
                if isinstance(body, Exception):
                    raise body
                return body
        raise FetchError("failed", None, f"unexpected url {url}")

    return fetch


# ---------------------------------------------------------------- classify


def test_classify_matches_spanish_without_accents_and_ignores_lookalikes():
    assert classify("Avistan OVNI en Arecibo").is_anomaly
    assert classify("luces extranas en el cielo").category == "uap"
    assert not classify("Pelea de UFC esta noche").is_anomaly
    assert not classify("Hagan buen uso del agua").is_anomaly
    assert classify("Un USO submarino frente a Vieques").category == "uap"


def test_prosaic_and_noise_lower_the_score_but_keep_the_terms():
    plain = classify("Strange lights over Ponce")
    launch = classify("Strange lights over Ponce were a SpaceX rocket launch")
    assert launch.score < plain.score
    assert "spacex" in launch.prosaic_hints
    assert launch.matched_terms == plain.matched_terms


# ---------------------------------------------------------------- geolocate


def test_most_specific_place_wins():
    loc = geolocate("OVNI sobre Santiago de Cuba anoche")
    assert loc.place["name"] == "Santiago de Cuba"
    assert loc.place["territory"] == "CU"


def test_ambiguous_names_need_context():
    assert geolocate("UFO over Kingston, Ontario").place is None
    assert geolocate("UFO over Kingston, Jamaica").place["name"] == "Kingston"
    assert geolocate("Luces en Florida").place is None
    assert geolocate("Luces en Florida, Puerto Rico").place["name"] == "Florida"
    assert geolocate("Luces en San Juan", region_hint="PR").place["name"] == "San Juan"


def test_dominica_does_not_match_inside_dominicana():
    loc = geolocate("Ovni en República Dominicana")
    assert loc.place["territory"] == "DO"


def test_several_countries_and_no_town_keeps_every_candidate():
    loc = geolocate("Lights reported from Cuba and Jamaica")
    assert loc.place is None
    assert {c["territory"] for c in loc.place_candidates} == {"CU", "JM"}
    assert loc.in_region


def test_region_hint_places_at_source_region_and_region_words_count_as_in_region():
    loc = geolocate("strange orb tonight", region_hint="BS", place_by_hint=True)
    assert loc.place["precision"] == "source_region"
    outlet = geolocate("strange orb tonight", region_hint="BS")
    assert outlet.place is None and outlet.in_region
    assert not geolocate("Strange lights over Utah", region_hint="PR").in_region
    regional = geolocate("UFO in the Bermuda Triangle")
    assert regional.place is None and regional.region == "Bermuda Triangle"
    assert not geolocate("UFO in Nevada").in_region


# ---------------------------------------------------------------- adapters


def test_rss_adapter_parses_items_and_records_outcomes():
    config = {"feeds": [{"id": "pr", "label": "PR", "url": "https://feeds.example/pr", "region_hint": "PR"},
                        {"id": "down", "label": "Down", "url": "https://feeds.example/down"}]}
    result = scan_rss(config, fake_fetch([("/pr", RSS), ("/down", FetchError(RATE_LIMITED, 429, "HTTP 429"))]))
    assert len(result.items) == 3
    assert result.items[0].published_at == "2026-11-27T22:10:00+00:00"
    assert {r.status for r in result.requests} == {"ok", RATE_LIMITED}
    assert result.status == "ok"


def test_google_news_strips_outlet_suffix():
    config = {"editions": [{"hl": "es-419", "gl": "PR", "ceid": "PR:es-419"}], "queries": ["ovni"]}
    result = scan_google_news(config, fake_fetch([("news.google.com", RSS)]))
    assert result.items[0].title == "Captan luces extrañas sobre Cabo Rojo"
    assert result.items[0].outlet == "Primera Hora"
    assert result.items[0].prefiltered


def test_gdelt_plain_text_rate_limit_is_recorded():
    result = scan_gdelt({"query": "ufo", "source_countries": ["RQ"]}, fake_fetch([("gdeltproject", b"Please limit requests to one every 5 seconds")]))
    assert result.status == RATE_LIMITED


def test_reddit_block_page_is_blocked_not_empty():
    config = {"subreddits": [{"name": "PuertoRico", "region_hint": "PR"}], "global_subreddits": []}
    result = scan_reddit(config, fake_fetch([("reddit.com", FetchError(BLOCKED, 403, "HTTP 403"))]))
    assert result.status == BLOCKED


def test_reddit_listing_becomes_items():
    listing = {"data": {"children": [{"data": {"title": "Orb over Rincón last night", "permalink": "/r/PuertoRico/comments/abc/orb/", "author": "someone", "subreddit": "PuertoRico", "created_utc": 1795000000}}]}}
    config = {"subreddits": [{"name": "PuertoRico", "region_hint": "PR"}], "global_subreddits": []}
    result = scan_reddit(config, fake_fetch([("reddit.com", json.dumps(listing).encode())]))
    item = result.items[0]
    assert item.url == "https://www.reddit.com/r/PuertoRico/comments/abc/orb/"
    assert item.region_hint == "PR" and item.author == "u/someone"


def test_youtube_without_a_key_is_no_credentials_and_makes_no_request():
    def boom(*_args):
        raise AssertionError("must not fetch without a key")

    assert scan_youtube({"queries": ["ovni"]}, boom).status == NO_CREDENTIALS


def test_youtube_sends_key_in_header(monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", "test-key")
    seen = {}

    def fetch(url, headers=None, data=None):
        seen["url"], seen["headers"] = url, headers
        return json.dumps({"items": [{"id": {"videoId": "v1"}, "snippet": {"title": "OVNI en Ponce", "channelTitle": "C", "publishedAt": "2026-11-28T01:00:00Z"}}]}).encode()

    result = scan_youtube({"queries": ["ovni"]}, fetch)
    assert seen["headers"] == {"X-Goog-Api-Key": "test-key"}
    assert "test-key" not in seen["url"]
    assert result.items[0].url == "https://www.youtube.com/watch?v=v1"


def test_platform_detection():
    assert platform_for_url("https://www.tiktok.com/@a/video/1")[0] == "tiktok"
    assert platform_for_url("https://x.com/a/status/1")[0] == "x"
    assert platform_for_url("https://www.instagram.com/reel/abc/") == ("instagram", None)


# ---------------------------------------------------------------- scanner + ledger


def test_build_find_keeps_caribbean_anomalies_only():
    kept, reason = build_find(RawItem("news", "https://a/1", "Captan luces extrañas sobre Cabo Rojo"), "rss")
    assert reason == "kept" and kept["place"]["name"] == "Cabo Rojo"
    assert build_find(RawItem("news", "https://a/2", "Strange lights over Utah"), "rss")[1] == "out_of_region"
    assert build_find(RawItem("news", "https://a/3", "Presupuesto aprobado en Ponce"), "rss")[1] == "not_anomaly"


def test_scan_writes_finds_and_receipts_and_dedupes(live_dir):
    config = {"rss": {"enabled": True, "feeds": [{"id": "pr", "label": "PR", "url": "https://feeds.example/pr", "region_hint": "PR"}]},
              "youtube": {"enabled": True, "queries": ["x"]}, "gdelt": {"enabled": False}}
    fetch = fake_fetch([("/pr", RSS)])
    scanner = Scanner()
    receipts = {r["adapter"]: r for r in scanner.run(["rss", "youtube", "gdelt"], fetch=fetch, config=config)}
    assert receipts["rss"]["kept"] == 1
    assert receipts["rss"]["out_of_region"] == 1
    assert receipts["rss"]["not_anomaly"] == 1
    assert receipts["youtube"]["status"] == NO_CREDENTIALS
    assert receipts["gdelt"]["status"] == "disabled"

    again = {r["adapter"]: r for r in scanner.run(["rss"], fetch=fetch, config=config)}
    assert again["rss"]["kept"] == 0 and again["rss"]["duplicates"] == 1
    assert len(ledger.read_finds()) == 1
    assert len(ledger.read_runs()) == 4


def test_canonical_url_ignores_tracking():
    assert ledger.find_id_for("https://www.Example.pr/a/?utm_source=x#top") == ledger.find_id_for("https://example.pr/a")


def test_submitted_instagram_link_is_kept_with_the_note():
    find, created = submit_link("https://www.instagram.com/reel/xyz/", note="Luces sobre Fajardo", fetch=fake_fetch([]))
    assert created
    assert find["platform"] == "instagram"
    assert find["place"]["name"] == "Fajardo"
    assert find["metadata_fetch"]["status"] == "skipped"
    again, created_again = submit_link("https://instagram.com/reel/xyz", fetch=fake_fetch([]))
    assert not created_again and again["find_id"] == find["find_id"]


def test_torn_last_line_does_not_break_reading(live_dir):
    ledger.append_finds([{"find_id": "LF-1", "url": "https://a"}])
    with ledger.finds_path().open("a") as handle:
        handle.write('{"find_id": "LF-2", "url"')
    assert [r["find_id"] for r in ledger.read_finds()] == ["LF-1"]


# ---------------------------------------------------------------- API


@pytest.fixture
def client():
    pytest.importorskip("fastapi")
    from server.backend.main import app
    from starlette.testclient import TestClient

    with TestClient(app) as test_client:
        yield test_client


def test_api_finds_review_and_status(client):
    ledger.append_finds([
        {"find_id": "LF-a", "url": "https://a", "title": "OVNI en Ponce", "platform": "news", "category": "uap", "discovered_at": "2026-11-28T00:00:00+00:00",
         "place": {"name": "Ponce", "territory": "PR", "territory_name": "Puerto Rico"}, "territories": ["PR"]},
        {"find_id": "LF-b", "url": "https://b", "title": "UFO in the Caribbean", "platform": "reddit", "category": "uap", "discovered_at": "2026-11-28T01:00:00+00:00",
         "place": None, "territories": []},
    ])
    rows = client.get("/live/finds").json()
    assert [r["find_id"] for r in rows] == ["LF-b", "LF-a"]
    assert client.get("/live/finds", params={"q": "ponce"}).json()[0]["find_id"] == "LF-a"
    assert len(client.get("/live/finds", params={"placed": "true"}).json()) == 1
    assert len(client.get("/live/finds", params={"territory": "PR"}).json()) == 1

    assert client.post("/live/finds/LF-b/review", json={"action": "dismiss"}).status_code == 200
    assert [r["find_id"] for r in client.get("/live/finds").json()] == ["LF-a"]
    assert len(client.get("/live/finds", params={"include_dismissed": "true"}).json()) == 2
    assert client.post("/live/finds/LF-zzz/review", json={"action": "keep"}).status_code == 404
    assert client.post("/live/finds/LF-a/review", json={"action": "promote"}).status_code == 422

    status = client.get("/live/status").json()
    assert status["totals"] == {**status["totals"], "finds": 1, "placed": 1, "unplaced": 0, "dismissed": 1}
    youtube = next(a for a in status["adapters"] if a["id"] == "youtube")
    assert youtube["has_credentials"] is False
    assert any(t["code"] == "PR" for t in status["territories"])


def test_api_submit_rejects_non_links(client):
    assert client.post("/live/submit", json={"url": "javascript:alert(1)"}).status_code == 422


def test_api_autoscan_toggle(client):
    assert client.post("/live/autoscan", json={"minutes": 0}).json()["autoscan_minutes"] == 0
    assert client.post("/live/autoscan", json={"minutes": -1}).status_code == 422


def test_live_scanner_never_writes_case_ledgers(client, live_dir):
    from server.backend.main import CANDIDATE_PATH, MASTER_PATH

    before = (MASTER_PATH.read_bytes(), CANDIDATE_PATH.read_bytes())
    submit_link("https://www.instagram.com/reel/q/", note="OVNI en Ponce", fetch=fake_fetch([]))
    client.post("/live/finds/" + ledger.read_finds()[0]["find_id"] + "/review", json={"action": "stage"})
    assert (MASTER_PATH.read_bytes(), CANDIDATE_PATH.read_bytes()) == before


# ---------------------------------------------------------------- write safety


def test_a_find_appended_after_a_torn_line_is_still_readable(live_dir):
    ledger.append_finds([{"find_id": "LF-1", "url": "https://a"}])
    with ledger.finds_path().open("a") as handle:
        handle.write('{"find_id": "LF-2", "url"')
    ledger.append_finds([{"find_id": "LF-3", "url": "https://c"}])
    assert [r["find_id"] for r in ledger.read_finds()] == ["LF-1", "LF-3"]
    # The fragment stays in the file as history, on a line of its own.
    assert '{"find_id": "LF-2", "url"\n' in ledger.finds_path().read_text()


def test_insert_new_finds_skips_known_and_repeated_ids(live_dir):
    row = {"find_id": "LF-x", "url": "https://x"}
    assert ledger.insert_new_finds([row, dict(row)]) == [row]
    assert ledger.insert_new_finds([row]) == []
    assert len(ledger.read_finds()) == 1


def test_concurrent_submits_of_one_link_store_it_once(live_dir):
    import threading
    import time

    def slow_fetch(url, headers=None, data=None):
        time.sleep(0.05)  # widen the window between the check and the write
        return json.dumps({"title": "OVNI en Ponce", "author_name": "a"}).encode()

    results = []
    barrier = threading.Barrier(8)

    def submit():
        barrier.wait()
        results.append(submit_link("https://www.tiktok.com/@a/video/123", fetch=slow_fetch))

    threads = [threading.Thread(target=submit) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(ledger.read_finds()) == 1
    assert sum(created for _, created in results) == 1
    assert {find["find_id"] for find, _ in results} == {ledger.read_finds()[0]["find_id"]}


def test_oembed_request_goes_to_the_fixed_endpoint_with_the_link_as_a_parameter():
    from urllib.parse import parse_qs, urlsplit

    seen = []

    def fetch(url, headers=None, data=None):
        seen.append(url)
        return b'{"title": "t"}'

    submit_link("https://www.tiktok.com/@a/video/9?is_from_webapp=1&x=y", fetch=fetch)
    parts = urlsplit(seen[0])
    assert (parts.scheme, parts.hostname, parts.path) == ("https", "www.tiktok.com", "/oembed")
    assert parse_qs(parts.query)["url"] == ["https://www.tiktok.com/@a/video/9"]

    seen.clear()
    submit_link("https://www.youtube.com/watch?v=abc&t=5", fetch=fetch)
    assert parse_qs(urlsplit(seen[0]).query)["url"] == ["https://www.youtube.com/watch?v=abc"]


def test_links_with_credentials_or_a_port_are_not_fetched():
    def boom(*_args):
        raise AssertionError("must not fetch")

    for url in ("https://user:pw@www.tiktok.com/@a/video/1", "https://www.tiktok.com:8443/@a/video/2"):
        find, _ = submit_link(url, fetch=boom)
        assert find["metadata_fetch"]["status"] == "skipped"
