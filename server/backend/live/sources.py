"""Source adapters for the live Caribbean scanner.

Each adapter returns an ``AdapterResult``: the raw items it fetched and the
outcome of every request it made. An adapter never raises for a network
problem; a blocked, rate-limited or failed request is an outcome to record, not
a reason to stop the scan (OVNIS evidence rules: zero-result, blocked and failed
acquisition attempts are recorded, not hidden).

Only the Python standard library is used for HTTP, so the scanner adds no
dependencies to the backend.
"""

from __future__ import annotations

import html
import json
import os
import re
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SOURCES_PATH = ROOT / "data" / "live" / "sources.json"
USER_AGENT = "ovnis-live-scan/0.1 (+https://github.com/jotaele44/ovnis-pr)"
TIMEOUT_S = 15

# Status vocabulary for one request or one adapter run.
OK = "ok"
ZERO = "zero_results"
BLOCKED = "blocked"
RATE_LIMITED = "rate_limited"
FAILED = "failed"
NO_CREDENTIALS = "no_credentials"
SKIPPED = "skipped"
DISABLED = "disabled"


@dataclass
class RawItem:
    platform: str
    url: str
    title: str
    text: str = ""
    author: str | None = None
    outlet: str | None = None
    published_at: str | None = None
    thumbnail_url: str | None = None
    region_hint: str | None = None
    # Place the find at region_hint's territory when the text names nothing
    # more specific (local communities only; see gazetteer.geolocate).
    place_by_hint: bool = False
    query: str | None = None
    # True when the source already filtered for anomaly terms (a search API),
    # so a weak keyword score is not a reason to drop it.
    prefiltered: bool = False


@dataclass
class RequestOutcome:
    target: str
    status: str
    http_status: int | None = None
    items: int = 0
    error: str | None = None


@dataclass
class AdapterResult:
    adapter: str
    items: list[RawItem] = field(default_factory=list)
    requests: list[RequestOutcome] = field(default_factory=list)
    status: str = OK
    note: str | None = None

    def finish(self) -> AdapterResult:
        statuses = {r.status for r in self.requests}
        if not self.requests:
            return self
        if self.items:
            self.status = OK
        elif statuses <= {ZERO, OK}:
            self.status = ZERO
        elif RATE_LIMITED in statuses:
            self.status = RATE_LIMITED
        elif BLOCKED in statuses:
            self.status = BLOCKED
        else:
            self.status = FAILED
        return self


class FetchError(Exception):
    def __init__(self, status: str, http_status: int | None, message: str):
        super().__init__(message)
        self.status = status
        self.http_status = http_status


Fetcher = Callable[[str, dict[str, str] | None, bytes | None], bytes]


def http_fetch(url: str, headers: dict[str, str] | None = None, data: bytes | None = None) -> bytes:
    request = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT, **(headers or {})})
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT_S) as response:  # noqa: S310 - fixed https sources
            return response.read()
    except urllib.error.HTTPError as exc:
        status = RATE_LIMITED if exc.code == 429 else BLOCKED if exc.code in (401, 403) else FAILED
        raise FetchError(status, exc.code, f"HTTP {exc.code}") from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise FetchError(FAILED, None, str(getattr(exc, "reason", exc))) from exc


def load_config(path: Path | None = None) -> dict[str, Any]:
    path = path or DEFAULT_SOURCES_PATH
    return json.loads(path.read_text(encoding="utf-8"))


_TAG_RE = re.compile(r"<[^>]+>")


def strip_html(value: str | None) -> str:
    return html.unescape(_TAG_RE.sub(" ", value or "")).replace("\xa0", " ").strip()


def to_iso(value: str | None) -> str | None:
    if not value:
        return None
    try:
        parsed = parsedate_to_datetime(value)
    except (TypeError, ValueError):
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc).isoformat(timespec="seconds")


def _get(fetch: Fetcher, url: str, outcomes: list[RequestOutcome], target: str, headers: dict[str, str] | None = None) -> bytes | None:
    try:
        body = fetch(url, headers, None)
    except FetchError as exc:
        outcomes.append(RequestOutcome(target, exc.status, exc.http_status, error=str(exc)))
        return None
    return body


def parse_rss(body: bytes) -> list[dict[str, Any]]:
    """Parse RSS 2.0 or Atom into plain dicts."""
    root = ET.fromstring(body)
    entries: list[dict[str, Any]] = []
    for item in root.iter("item"):
        source = item.find("source")
        entries.append(
            {
                "title": strip_html(item.findtext("title")),
                "link": (item.findtext("link") or "").strip(),
                "summary": strip_html(item.findtext("description")),
                "published": item.findtext("pubDate"),
                "author": item.findtext("{http://purl.org/dc/elements/1.1/}creator"),
                "source": source.text.strip() if source is not None and source.text else None,
            }
        )
    atom = "{http://www.w3.org/2005/Atom}"
    for entry in root.iter(f"{atom}entry"):
        link = entry.find(f"{atom}link")
        entries.append(
            {
                "title": strip_html(entry.findtext(f"{atom}title")),
                "link": link.get("href", "") if link is not None else "",
                "summary": strip_html(entry.findtext(f"{atom}summary") or entry.findtext(f"{atom}content")),
                "published": entry.findtext(f"{atom}published") or entry.findtext(f"{atom}updated"),
                "author": entry.findtext(f"{atom}author/{atom}name"),
                "source": None,
            }
        )
    return entries


# ---------------------------------------------------------------- adapters


def scan_google_news(config: dict[str, Any], fetch: Fetcher = http_fetch) -> AdapterResult:
    """Google News search RSS: keyless keyword search across news outlets."""
    result = AdapterResult("google_news")
    for edition in config.get("editions", []):
        for query in config.get("queries", []):
            params = {"q": query, **edition}
            url = "https://news.google.com/rss/search?" + urllib.parse.urlencode(params)
            target = f"google_news:{edition.get('ceid')}:{query[:40]}"
            body = _get(fetch, url, result.requests, target)
            if body is None:
                continue
            try:
                entries = parse_rss(body)
            except ET.ParseError as exc:
                result.requests.append(RequestOutcome(target, FAILED, error=f"bad RSS: {exc}"))
                continue
            result.requests.append(RequestOutcome(target, OK if entries else ZERO, items=len(entries)))
            for entry in entries:
                title = entry["title"]
                outlet = entry["source"]
                if outlet and title.endswith(f" - {outlet}"):
                    title = title[: -len(outlet) - 3]
                result.items.append(
                    RawItem(
                        platform="news",
                        url=entry["link"],
                        title=title,
                        text=entry["summary"],
                        outlet=outlet,
                        published_at=to_iso(entry["published"]),
                        query=query,
                        prefiltered=True,
                    )
                )
    return result.finish()


def scan_rss(config: dict[str, Any], fetch: Fetcher = http_fetch) -> AdapterResult:
    """Caribbean outlets' own RSS feeds; every item is keyword-filtered later."""
    result = AdapterResult("rss")
    for feed in config.get("feeds", []):
        target = f"rss:{feed['id']}"
        body = _get(fetch, feed["url"], result.requests, target)
        if body is None:
            continue
        try:
            entries = parse_rss(body)
        except ET.ParseError as exc:
            result.requests.append(RequestOutcome(target, FAILED, error=f"bad RSS: {exc}"))
            continue
        result.requests.append(RequestOutcome(target, OK if entries else ZERO, items=len(entries)))
        for entry in entries:
            result.items.append(
                RawItem(
                    platform="news",
                    url=entry["link"],
                    title=entry["title"],
                    text=entry["summary"],
                    author=entry["author"],
                    outlet=feed.get("label"),
                    published_at=to_iso(entry["published"]),
                    region_hint=feed.get("region_hint"),
                    query=f"feed:{feed['id']}",
                )
            )
    return result.finish()


def scan_gdelt(config: dict[str, Any], fetch: Fetcher = http_fetch) -> AdapterResult:
    """GDELT DOC 2.0 article search limited to Caribbean source countries."""
    result = AdapterResult("gdelt")
    countries = " OR ".join(f"sourcecountry:{c}" for c in config.get("source_countries", []))
    query = f"{config.get('query', 'ufo')} ({countries})" if countries else config.get("query", "ufo")
    params = {
        "query": query,
        "mode": "artlist",
        "format": "json",
        "sort": "datedesc",
        "timespan": config.get("timespan", "3d"),
        "maxrecords": str(config.get("max_records", 75)),
    }
    url = "https://api.gdeltproject.org/api/v2/doc/doc?" + urllib.parse.urlencode(params)
    body = _get(fetch, url, result.requests, "gdelt:doc")
    if body is None:
        return result.finish()
    try:
        payload = json.loads(body or b"{}")
    except json.JSONDecodeError:
        # GDELT answers rate limiting and query errors with a plain-text body.
        text = body.decode("utf-8", "replace")[:200]
        status = RATE_LIMITED if "limit requests" in text.lower() else FAILED
        result.requests.append(RequestOutcome("gdelt:doc", status, error=text))
        return result.finish()
    articles = payload.get("articles") or []
    result.requests.append(RequestOutcome("gdelt:doc", OK if articles else ZERO, items=len(articles)))
    for article in articles:
        seen = article.get("seendate")
        published = None
        if seen:
            try:
                published = datetime.strptime(seen, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc).isoformat()
            except ValueError:
                published = None
        result.items.append(
            RawItem(
                platform="news",
                url=article.get("url", ""),
                title=article.get("title", ""),
                outlet=article.get("domain"),
                published_at=published,
                thumbnail_url=article.get("socialimage") or None,
                query=config.get("query"),
                prefiltered=True,
            )
        )
    return result.finish()


def _reddit_token(fetch: Fetcher) -> str | None:
    client_id = os.getenv("REDDIT_CLIENT_ID")
    secret = os.getenv("REDDIT_CLIENT_SECRET")
    if not client_id or not secret:
        return None
    import base64

    auth = base64.b64encode(f"{client_id}:{secret}".encode()).decode()
    body = fetch(
        "https://www.reddit.com/api/v1/access_token",
        {"Authorization": f"Basic {auth}", "Content-Type": "application/x-www-form-urlencoded"},
        b"grant_type=client_credentials",
    )
    return json.loads(body).get("access_token")


def scan_reddit(config: dict[str, Any], fetch: Fetcher = http_fetch) -> AdapterResult:
    """Reddit search: Caribbean subreddits for anomaly words, and UFO
    subreddits for Caribbean place words.

    Uses OAuth (``REDDIT_CLIENT_ID``/``REDDIT_CLIENT_SECRET``) when set, and
    Reddit's public JSON otherwise. Reddit often refuses the public endpoint
    from cloud and datacenter addresses; that is recorded as ``blocked``.
    """
    result = AdapterResult("reddit")
    headers: dict[str, str] = {}
    base = "https://www.reddit.com"
    try:
        token = _reddit_token(fetch)
    except FetchError as exc:
        result.requests.append(RequestOutcome("reddit:oauth", exc.status, exc.http_status, error=str(exc)))
        return result.finish()
    if token:
        headers = {"Authorization": f"Bearer {token}"}
        base = "https://oauth.reddit.com"
    else:
        result.note = "public endpoint (set REDDIT_CLIENT_ID and REDDIT_CLIENT_SECRET for OAuth)"

    searches: list[tuple[str, str, str | None, bool]] = []
    for sub in config.get("subreddits", []):
        searches.append((sub["name"], config.get("query", "ufo"), sub.get("region_hint"), True))
    for name in config.get("global_subreddits", []):
        searches.append((name, config.get("global_query", "Caribbean"), None, False))

    for name, query, region_hint, prefiltered in searches:
        params = {"q": query, "restrict_sr": "1", "sort": "new", "t": "week", "limit": "50", "raw_json": "1"}
        url = f"{base}/r/{name}/search.json?" + urllib.parse.urlencode(params)
        target = f"reddit:r/{name}"
        body = _get(fetch, url, result.requests, target, headers)
        if body is None:
            continue
        try:
            listing = json.loads(body)
        except json.JSONDecodeError:
            result.requests.append(RequestOutcome(target, BLOCKED, error="non-JSON response (likely a block page)"))
            continue
        children = (listing.get("data") or {}).get("children") or []
        result.requests.append(RequestOutcome(target, OK if children else ZERO, items=len(children)))
        for child in children:
            post = child.get("data") or {}
            created = post.get("created_utc")
            thumb = post.get("thumbnail")
            result.items.append(
                RawItem(
                    platform="reddit",
                    url="https://www.reddit.com" + post.get("permalink", ""),
                    title=post.get("title", ""),
                    text=(post.get("selftext") or "")[:2000],
                    author=f"u/{post['author']}" if post.get("author") else None,
                    outlet=f"r/{post.get('subreddit', name)}",
                    published_at=datetime.fromtimestamp(created, timezone.utc).isoformat(timespec="seconds") if created else None,
                    thumbnail_url=thumb if isinstance(thumb, str) and thumb.startswith("http") else None,
                    region_hint=region_hint,
                    place_by_hint=region_hint is not None,
                    query=query,
                    # Posts found by a Caribbean place query in a UFO subreddit
                    # are already about anomalies.
                    prefiltered=not prefiltered,
                )
            )
        time.sleep(0.5)
    return result.finish()


def scan_youtube(config: dict[str, Any], fetch: Fetcher = http_fetch) -> AdapterResult:
    """YouTube Data API v3 search for recent videos. Needs ``YOUTUBE_API_KEY``.

    The key is sent in the ``X-Goog-Api-Key`` header rather than the URL, so it
    never lands in a request log and a proxy can inject it.
    """
    result = AdapterResult("youtube")
    key = os.getenv("YOUTUBE_API_KEY")
    if not key and os.getenv("OVNIS_YOUTUBE_KEY_VIA_PROXY") != "1":
        result.status = NO_CREDENTIALS
        result.note = "set YOUTUBE_API_KEY to scan YouTube"
        return result
    headers = {"X-Goog-Api-Key": key} if key else {}
    after = (datetime.now(timezone.utc) - timedelta(days=int(config.get("lookback_days", 7)))).strftime("%Y-%m-%dT%H:%M:%SZ")
    for query in config.get("queries", []):
        params = {
            "part": "snippet",
            "q": query,
            "type": "video",
            "order": "date",
            "maxResults": "25",
            "publishedAfter": after,
        }
        url = "https://www.googleapis.com/youtube/v3/search?" + urllib.parse.urlencode(params)
        target = f"youtube:{query[:40]}"
        body = _get(fetch, url, result.requests, target, headers)
        if body is None:
            continue
        items = json.loads(body).get("items") or []
        result.requests.append(RequestOutcome(target, OK if items else ZERO, items=len(items)))
        for item in items:
            video_id = (item.get("id") or {}).get("videoId")
            snippet = item.get("snippet") or {}
            if not video_id:
                continue
            thumbs = snippet.get("thumbnails") or {}
            thumb = (thumbs.get("medium") or thumbs.get("default") or {}).get("url")
            result.items.append(
                RawItem(
                    platform="youtube",
                    url=f"https://www.youtube.com/watch?v={video_id}",
                    title=html.unescape(snippet.get("title", "")),
                    text=html.unescape(snippet.get("description", "")),
                    author=snippet.get("channelTitle"),
                    outlet="YouTube",
                    published_at=to_iso(snippet.get("publishedAt")),
                    thumbnail_url=thumb,
                    query=query,
                    prefiltered=True,
                )
            )
    return result.finish()


ADAPTERS: dict[str, dict[str, Any]] = {
    "google_news": {"label": "Google News search", "platform": "news", "scan": scan_google_news, "credentials": []},
    "rss": {"label": "Caribbean outlet RSS", "platform": "news", "scan": scan_rss, "credentials": []},
    "gdelt": {"label": "GDELT news index", "platform": "news", "scan": scan_gdelt, "credentials": []},
    "reddit": {"label": "Reddit", "platform": "reddit", "scan": scan_reddit, "credentials": ["REDDIT_CLIENT_ID", "REDDIT_CLIENT_SECRET"], "credentials_optional": True},
    "youtube": {"label": "YouTube", "platform": "youtube", "scan": scan_youtube, "credentials": ["YOUTUBE_API_KEY"]},
}


# ------------------------------------------------------- submitted links

# (platform, host suffix, oEmbed endpoint or None when it needs a token).
# An endpoint is a fixed base URL plus fixed parameters; the pasted link only
# ever becomes the value of its "url" parameter (see _oembed_request_url).
OEmbed = tuple[str, tuple[tuple[str, str], ...]]
SUBMIT_PLATFORMS: tuple[tuple[str, str, OEmbed | None], ...] = (
    ("tiktok", "tiktok.com", ("https://www.tiktok.com/oembed", ())),
    ("x", "twitter.com", ("https://publish.twitter.com/oembed", (("omit_script", "1"),))),
    ("x", "x.com", ("https://publish.twitter.com/oembed", (("omit_script", "1"),))),
    ("youtube", "youtube.com", ("https://www.youtube.com/oembed", (("format", "json"),))),
    ("youtube", "youtu.be", ("https://www.youtube.com/oembed", (("format", "json"),))),
    ("instagram", "instagram.com", None),
    ("facebook", "facebook.com", None),
    ("facebook", "fb.watch", None),
    ("reddit", "reddit.com", ("https://www.reddit.com/oembed", ())),
)

# Only YouTube needs the link's query string (watch?v=...); every other
# platform identifies a post by its path alone.
_KEEP_QUERY = {"youtube": ("v",)}


def _platform_entry(host: str) -> tuple[str, str, OEmbed | None] | None:
    host = host.lower()
    for platform, suffix, oembed in SUBMIT_PLATFORMS:
        if host == suffix or host.endswith("." + suffix):
            return platform, suffix, oembed
    return None


def platform_for_url(url: str) -> tuple[str, OEmbed | None]:
    entry = _platform_entry(urllib.parse.urlsplit(url).hostname or "")
    if entry is None:
        return "web", None
    return entry[0], entry[2]


def _oembed_request_url(url: str) -> tuple[str | None, str | None]:
    """Build the oEmbed request for a pasted link, or say why there is none.

    The pasted link is parsed and rebuilt from parts that were checked: an
    http(s) scheme, a host on the platform allowlist, no credentials or port.
    The request goes to the platform's fixed endpoint, and the rebuilt link is
    only the value of its ``url`` parameter, encoded by ``urlencode``, so
    nothing pasted can change which host is asked.
    """
    parts = urllib.parse.urlsplit(url.strip())
    if parts.scheme not in ("http", "https"):
        return None, "not an http(s) link"
    if parts.username or parts.password or parts.port is not None:
        return None, "links with credentials or a port are not fetched"
    host = (parts.hostname or "").lower()
    entry = _platform_entry(host)
    if entry is None:
        return None, "no public oEmbed endpoint for this site"
    platform, _suffix, oembed = entry
    if oembed is None:
        return None, "no public oEmbed endpoint for this platform"
    keep = _KEEP_QUERY.get(platform, ())
    query = urllib.parse.urlencode([(k, v) for k, v in urllib.parse.parse_qsl(parts.query) if k in keep])
    canonical = urllib.parse.urlunsplit(("https", host, parts.path or "/", query, ""))
    base, fixed = oembed
    return f"{base}?{urllib.parse.urlencode([*fixed, ('url', canonical)])}", None


def fetch_link_metadata(url: str, fetch: Fetcher = http_fetch) -> tuple[RawItem, RequestOutcome]:
    """Describe a link someone pasted (TikTok, X, Instagram...).

    Platforms with a public oEmbed endpoint give a title, author and thumbnail.
    Instagram and Facebook require an app token for oEmbed, so their links are
    kept with whatever title and note the person typed.
    """
    platform, _oembed = platform_for_url(url)
    item = RawItem(platform=platform, url=url, title="", outlet=platform.title(), prefiltered=True, query="submitted")
    request_url, reason = _oembed_request_url(url)
    if request_url is None:
        return item, RequestOutcome(f"oembed:{platform}", SKIPPED, error=reason)
    try:
        body = fetch(request_url, None, None)
        meta = json.loads(body)
    except FetchError as exc:
        return item, RequestOutcome(f"oembed:{platform}", exc.status, exc.http_status, error=str(exc))
    except json.JSONDecodeError:
        return item, RequestOutcome(f"oembed:{platform}", FAILED, error="oEmbed response was not JSON")
    title = meta.get("title") or ""
    if not title and meta.get("html"):
        title = strip_html(meta["html"])[:280]
    item.title = title
    item.author = meta.get("author_name")
    item.thumbnail_url = meta.get("thumbnail_url")
    return item, RequestOutcome(f"oembed:{platform}", OK, items=1)
