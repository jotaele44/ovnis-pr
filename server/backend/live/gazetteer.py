"""Caribbean gazetteer and text geolocation for live finds.

``geolocate`` finds Caribbean place names in free text (titles, captions, news
summaries) and returns the most specific one. It never guesses: when two places
share a name and nothing in the text or the source's own region decides between
them, the find is left without a place and every candidate is kept
(``place_candidates``), so a curator can settle it.

Coordinates are approximate centroids. ``radius_km`` is how far the real event
could be from that point given the precision of the match; the globe draws it as
the uncertainty ring.
"""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass, field
from functools import cache, lru_cache
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[3]
MUNICIPIOS_PATH = ROOT / "dashboard" / "public" / "geo" / "pr_municipios.geojson"

# West, south, east, north. The Greater and Lesser Antilles, the Bahamas, the
# Turks and Caicos and the ABC islands.
CARIBBEAN_BBOX = (-85.5, 9.5, -59.0, 27.5)


def fold(text: str) -> str:
    """Lower-case and strip accents so 'Mayagüez' matches 'mayaguez'."""
    decomposed = unicodedata.normalize("NFKD", text or "")
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch)).lower()


@dataclass(frozen=True)
class Territory:
    code: str
    name: str
    lat: float
    lon: float
    radius_km: float
    aliases: tuple[str, ...]


@dataclass(frozen=True)
class Place:
    name: str
    territory: str
    lat: float
    lon: float
    radius_km: float
    aliases: tuple[str, ...] = ()
    # A name that is also common outside the Caribbean (Florida, Kingston,
    # Salinas) only counts when its territory is also named or is the source's
    # own region.
    needs_context: bool = False
    precision: str = "city"


TERRITORIES: tuple[Territory, ...] = (
    Territory("PR", "Puerto Rico", 18.22, -66.43, 80, ("puerto rico", "borinquen", "boriken", "borinken", "boricua")),
    Territory("VI", "U.S. Virgin Islands", 18.06, -64.83, 45, ("us virgin islands", "u.s. virgin islands", "usvi", "islas virgenes estadounidenses")),
    Territory("VG", "British Virgin Islands", 18.43, -64.62, 30, ("british virgin islands", "bvi", "tortola", "virgin gorda")),
    Territory("DO", "Dominican Republic", 18.74, -70.16, 190, ("dominican republic", "republica dominicana", "quisqueya", "dominicana")),
    Territory("HT", "Haiti", 18.97, -72.29, 140, ("haiti", "ayiti")),
    Territory("CU", "Cuba", 21.52, -77.78, 420, ("cuba",)),
    Territory("JM", "Jamaica", 18.11, -77.30, 120, ("jamaica",)),
    Territory("BS", "The Bahamas", 24.25, -76.00, 380, ("bahamas",)),
    Territory("TC", "Turks and Caicos", 21.69, -71.80, 70, ("turks and caicos", "turks & caicos", "providenciales")),
    Territory("KY", "Cayman Islands", 19.31, -81.25, 80, ("cayman islands", "grand cayman", "islas caiman")),
    Territory("AI", "Anguilla", 18.22, -63.07, 15, ("anguilla",)),
    Territory("SX", "Sint Maarten / Saint-Martin", 18.07, -63.06, 12, ("sint maarten", "st maarten", "st. maarten", "saint-martin", "saint martin", "st martin", "st. martin")),
    Territory("BL", "Saint Barthélemy", 17.90, -62.83, 8, ("saint barthelemy", "saint-barthelemy", "st barts", "st. barts", "st barth")),
    Territory("KN", "Saint Kitts and Nevis", 17.33, -62.75, 25, ("st kitts", "st. kitts", "saint kitts", "nevis")),
    Territory("AG", "Antigua and Barbuda", 17.08, -61.80, 40, ("antigua and barbuda", "antigua", "barbuda")),
    Territory("MS", "Montserrat", 16.74, -62.19, 12, ("montserrat",)),
    Territory("GP", "Guadeloupe", 16.25, -61.55, 50, ("guadeloupe", "guadalupe island")),
    Territory("DM", "Dominica", 15.41, -61.37, 30, ("dominica",)),
    Territory("MQ", "Martinique", 14.64, -61.02, 40, ("martinique", "martinica")),
    Territory("LC", "Saint Lucia", 13.91, -60.98, 25, ("saint lucia", "st lucia", "st. lucia")),
    Territory("VC", "Saint Vincent and the Grenadines", 13.25, -61.20, 45, ("saint vincent", "st vincent", "st. vincent", "grenadines")),
    Territory("GD", "Grenada", 12.12, -61.68, 25, ("grenada",)),
    Territory("BB", "Barbados", 13.19, -59.54, 20, ("barbados",)),
    Territory("TT", "Trinidad and Tobago", 10.69, -61.22, 75, ("trinidad and tobago", "trinidad", "tobago")),
    Territory("AW", "Aruba", 12.52, -69.97, 20, ("aruba",)),
    Territory("CW", "Curaçao", 12.17, -68.99, 30, ("curacao", "korsou")),
    Territory("BQ", "Bonaire", 12.15, -68.27, 20, ("bonaire",)),
)

TERRITORY_BY_CODE = {t.code: t for t in TERRITORIES}

PLACES: tuple[Place, ...] = (
    # Puerto Rico — the distinctive names. Every municipio is also loaded from
    # the dashboard's municipio GeoJSON, but only with Puerto Rico context.
    Place("San Juan", "PR", 18.4655, -66.1057, 12, ("viejo san juan", "old san juan", "santurce", "condado", "rio piedras", "san juan, pr", "san juan, puerto rico")),
    Place("San Juan", "PR", 18.4655, -66.1057, 12, ("san juan",), needs_context=True),
    Place("Bayamón", "PR", 18.3985, -66.1557, 10, ("bayamon",)),
    Place("Carolina", "PR", 18.3808, -65.9574, 10, ("carolina, pr", "carolina puerto rico", "isla verde")),
    Place("Ponce", "PR", 18.0111, -66.6141, 12, ("ponce",)),
    Place("Caguas", "PR", 18.2341, -66.0485, 10, ("caguas",)),
    Place("Mayagüez", "PR", 18.2013, -67.1397, 12, ("mayaguez",)),
    Place("Arecibo", "PR", 18.4724, -66.7157, 12, ("arecibo",)),
    Place("Aguadilla", "PR", 18.4274, -67.1541, 10, ("aguadilla", "ramey")),
    Place("Fajardo", "PR", 18.3258, -65.6524, 10, ("fajardo",)),
    Place("Humacao", "PR", 18.1497, -65.8277, 10, ("humacao",)),
    Place("Guaynabo", "PR", 18.3575, -66.1110, 8, ("guaynabo",)),
    Place("Vieques", "PR", 18.1263, -65.4401, 15, ("vieques",)),
    Place("Culebra", "PR", 18.3030, -65.3010, 8, ("culebra",)),
    Place("Cabo Rojo", "PR", 18.0866, -67.1457, 12, ("cabo rojo", "los morrillos", "boqueron")),
    Place("Lajas", "PR", 18.0497, -67.0593, 10, ("lajas", "la parguera", "sierra bermeja")),
    Place("Adjuntas", "PR", 18.1627, -66.7224, 10, ("adjuntas",)),
    Place("El Yunque", "PR", 18.2950, -65.7900, 10, ("el yunque",), precision="feature"),
    Place("Rincón", "PR", 18.3402, -67.2499, 8, ("rincon, pr", "rincon puerto rico")),
    Place("Mona Island", "PR", 18.0880, -67.8910, 12, ("isla de mona", "mona island"), precision="feature"),
    Place("Mona Passage", "PR", 18.2000, -67.7000, 60, ("mona passage", "canal de la mona", "pasaje de la mona"), precision="feature"),
    # Dominican Republic
    Place("Santo Domingo", "DO", 18.4861, -69.9312, 15, ("santo domingo",)),
    Place("Santiago de los Caballeros", "DO", 19.4517, -70.6970, 12, ("santiago de los caballeros",)),
    Place("Punta Cana", "DO", 18.5601, -68.3725, 15, ("punta cana", "bavaro")),
    Place("Puerto Plata", "DO", 19.7934, -70.6884, 12, ("puerto plata", "sosua", "cabarete")),
    Place("La Romana", "DO", 18.4273, -68.9728, 10, ("la romana",)),
    Place("Samaná", "DO", 19.2056, -69.3369, 15, ("samana", "las terrenas")),
    Place("San Pedro de Macorís", "DO", 18.4539, -69.3086, 10, ("san pedro de macoris",)),
    Place("Barahona", "DO", 18.2085, -71.1008, 12, ("barahona",)),
    # Haiti
    Place("Port-au-Prince", "HT", 18.5944, -72.3074, 15, ("port-au-prince", "port au prince", "puerto principe")),
    Place("Cap-Haïtien", "HT", 19.7570, -72.2040, 12, ("cap-haitien", "cap haitien", "okap")),
    Place("Jacmel", "HT", 18.2342, -72.5347, 10, ("jacmel",)),
    # Cuba
    Place("Havana", "CU", 23.1136, -82.3666, 18, ("havana", "la habana", "habana")),
    Place("Santiago de Cuba", "CU", 20.0247, -75.8219, 15, ("santiago de cuba",)),
    Place("Camagüey", "CU", 21.3808, -77.9169, 15, ("camaguey",)),
    Place("Holguín", "CU", 20.8872, -76.2631, 15, ("holguin",)),
    Place("Varadero", "CU", 23.1540, -81.2448, 10, ("varadero",)),
    Place("Cienfuegos", "CU", 22.1460, -80.4356, 12, ("cienfuegos",)),
    Place("Matanzas", "CU", 23.0411, -81.5775, 12, ("matanzas",)),
    Place("Pinar del Río", "CU", 22.4175, -83.6981, 15, ("pinar del rio", "vinales")),
    Place("Guantánamo", "CU", 20.1453, -75.2061, 15, ("guantanamo",)),
    Place("Santa Clara", "CU", 22.4067, -79.9653, 12, ("santa clara",), needs_context=True),
    Place("Bayamo", "CU", 20.3792, -76.6433, 12, ("bayamo",)),
    # Jamaica
    Place("Kingston", "JM", 17.9714, -76.7920, 15, ("kingston",), needs_context=True),
    Place("Montego Bay", "JM", 18.4762, -77.8939, 12, ("montego bay", "mobay")),
    Place("Ocho Rios", "JM", 18.4074, -77.1031, 10, ("ocho rios",)),
    Place("Negril", "JM", 18.2683, -78.3472, 10, ("negril",)),
    Place("Spanish Town", "JM", 17.9911, -76.9574, 10, ("spanish town",)),
    # Bahamas
    Place("Nassau", "BS", 25.0443, -77.3504, 12, ("nassau",), needs_context=True),
    Place("Grand Bahama", "BS", 26.6594, -78.5206, 40, ("grand bahama",)),
    Place("Bimini", "BS", 25.7270, -79.2970, 12, ("bimini",)),
    Place("Andros", "BS", 24.4300, -77.9500, 60, ("andros",), needs_context=True),
    Place("Exuma", "BS", 23.6200, -75.9700, 50, ("exuma",)),
    Place("Eleuthera", "BS", 25.1300, -76.1400, 50, ("eleuthera",)),
    # Lesser Antilles and the rest
    Place("Charlotte Amalie", "VI", 18.3419, -64.9307, 8, ("charlotte amalie", "st thomas", "st. thomas", "saint thomas")),
    Place("St. Croix", "VI", 17.7290, -64.7470, 20, ("st croix", "st. croix", "saint croix", "santa cruz island")),
    Place("St. John", "VI", 18.3350, -64.7330, 8, ("st john usvi", "st. john usvi"), needs_context=True),
    Place("Port of Spain", "TT", 10.6603, -61.5086, 10, ("port of spain",)),
    Place("Bridgetown", "BB", 13.0975, -59.6167, 8, ("bridgetown",)),
    Place("Oranjestad", "AW", 12.5240, -70.0270, 8, ("oranjestad",)),
    Place("Willemstad", "CW", 12.1091, -68.9316, 8, ("willemstad",)),
    Place("Fort-de-France", "MQ", 14.6161, -61.0588, 8, ("fort-de-france", "fort de france")),
    Place("Pointe-à-Pitre", "GP", 16.2411, -61.5331, 8, ("pointe-a-pitre", "pointe a pitre")),
    Place("Castries", "LC", 14.0101, -60.9875, 8, ("castries",)),
    Place("Roseau", "DM", 15.3017, -61.3881, 8, ("roseau",)),
    Place("St. George's", "GD", 12.0561, -61.7488, 8, ("st. george's", "st georges"), needs_context=True),
    Place("Basseterre", "KN", 17.3026, -62.7177, 8, ("basseterre",)),
    Place("St. John's", "AG", 17.1274, -61.8468, 8, ("st. john's", "st johns"), needs_context=True),
    Place("Kingstown", "VC", 13.1600, -61.2248, 8, ("kingstown",)),
    Place("Philipsburg", "SX", 18.0260, -63.0458, 6, ("philipsburg",)),
)

# Mentions that put a find in the region without placing it anywhere useful on
# the map. Such finds are kept and counted as "without a place".
REGIONS: tuple[tuple[str, tuple[str, ...]], ...] = (
    ("Caribbean", ("caribbean", "caribe", "caraibes", "antilles", "antillas", "west indies")),
    ("Bermuda Triangle", ("bermuda triangle", "triangulo de las bermudas", "triangle des bermudes")),
)

# Places outside the Caribbean that local outlets often report on. When one of
# these is named and no Caribbean place is, the story is about somewhere else,
# whatever outlet ran it.
FOREIGN: tuple[str, ...] = (
    "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware",
    "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana",
    "maine", "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana",
    "nebraska", "nevada", "new hampshire", "new jersey", "nueva jersey", "new mexico", "nuevo mexico",
    "new york", "nueva york", "north carolina", "carolina del norte", "north dakota", "ohio", "oklahoma",
    "oregon", "pennsylvania", "pensilvania", "rhode island", "south carolina", "carolina del sur",
    "south dakota", "tennessee", "texas", "utah", "vermont", "virginia", "washington", "wisconsin",
    "wyoming", "mexico", "colombia", "venezuela", "argentina", "chile", "peru", "brasil", "brazil",
    "ecuador", "bolivia", "uruguay", "paraguay", "espana", "spain", "francia", "england", "inglaterra",
    "canada", "ontario", "china", "japon", "japan", "rusia", "russia", "ukraine", "ucrania", "australia",
)

# Distinctive municipio names that are safe without "Puerto Rico" in the text.
_PR_SAFE_MUNICIPIOS = {
    fold(n)
    for n in (
        "Aguadilla", "Aibonito", "Añasco", "Arecibo", "Barceloneta", "Barranquitas", "Bayamón",
        "Cabo Rojo", "Caguas", "Camuy", "Canóvanas", "Cataño", "Cayey", "Ceiba", "Ciales", "Cidra",
        "Coamo", "Comerío", "Corozal", "Culebra", "Fajardo", "Guayama", "Guayanilla", "Guaynabo",
        "Gurabo", "Hatillo", "Hormigueros", "Humacao", "Jayuya", "Juana Díaz", "Juncos", "Lajas",
        "Loíza", "Luquillo", "Manatí", "Maricao", "Maunabo", "Mayagüez", "Naguabo", "Naranjito",
        "Orocovis", "Patillas", "Peñuelas", "Ponce", "Quebradillas", "Sabana Grande", "San Germán",
        "San Sebastián", "Toa Alta", "Toa Baja", "Trujillo Alto", "Utuado", "Vega Alta", "Vega Baja",
        "Vieques", "Yabucoa", "Yauco", "Adjuntas", "Aguada", "Guánica",
    )
}


def _ring_centroid(geometry: dict[str, Any]) -> tuple[float, float] | None:
    coords = geometry.get("coordinates") or []
    if geometry.get("type") == "MultiPolygon":
        rings = [poly[0] for poly in coords if poly]
        ring = max(rings, key=len) if rings else []
    else:
        ring = coords[0] if coords else []
    if not ring:
        return None
    lon = sum(point[0] for point in ring) / len(ring)
    lat = sum(point[1] for point in ring) / len(ring)
    return lat, lon


@lru_cache(maxsize=1)
def municipio_places() -> tuple[Place, ...]:
    """Every Puerto Rico municipio, from the dashboard's municipio GeoJSON."""
    if not MUNICIPIOS_PATH.exists():
        return ()
    data = json.loads(MUNICIPIOS_PATH.read_text(encoding="utf-8"))
    named = {fold(alias) for place in PLACES if place.territory == "PR" for alias in place.aliases}
    places: list[Place] = []
    for feature in data.get("features", []):
        name = (feature.get("properties") or {}).get("name")
        centroid = _ring_centroid(feature.get("geometry") or {})
        if not name or centroid is None or fold(name) in named:
            continue
        places.append(
            Place(
                name=name,
                territory="PR",
                lat=round(centroid[0], 4),
                lon=round(centroid[1], 4),
                radius_km=10,
                aliases=(fold(name),),
                needs_context=fold(name) not in _PR_SAFE_MUNICIPIOS,
                precision="municipio",
            )
        )
    return tuple(places)


def all_places() -> tuple[Place, ...]:
    return PLACES + municipio_places()


def _pattern(alias: str) -> re.Pattern[str]:
    return re.compile(r"(?<![\w-])" + re.escape(fold(alias)) + r"(?![\w-])")


@cache
def _compiled(alias: str) -> re.Pattern[str]:
    return _pattern(alias)


@dataclass
class Geolocation:
    place: dict[str, Any] | None
    territories: list[str] = field(default_factory=list)
    place_candidates: list[dict[str, Any]] = field(default_factory=list)
    region: str | None = None

    @property
    def in_region(self) -> bool:
        return bool(self.place or self.territories or self.place_candidates or self.region)


def _place_payload(place: Place, matched: str) -> dict[str, Any]:
    territory = TERRITORY_BY_CODE[place.territory]
    return {
        "name": place.name,
        "territory": place.territory,
        "territory_name": territory.name,
        "lat": place.lat,
        "lon": place.lon,
        "radius_km": place.radius_km,
        "precision": place.precision,
        "matched_text": matched,
    }


def _territory_payload(territory: Territory, matched: str) -> dict[str, Any]:
    return {
        "name": territory.name,
        "territory": territory.code,
        "territory_name": territory.name,
        "lat": territory.lat,
        "lon": territory.lon,
        "radius_km": territory.radius_km,
        "precision": "territory",
        "matched_text": matched,
    }


def territories_in(text: str) -> list[tuple[Territory, str]]:
    folded = fold(text)
    found: list[tuple[Territory, str]] = []
    for territory in TERRITORIES:
        for alias in territory.aliases:
            if _compiled(alias).search(folded):
                found.append((territory, alias))
                break
    # "Dominicana" alone is the Dominican Republic, but "Dominica" must not
    # match inside it; the boundary-aware pattern already guarantees that.
    return found


def foreign_places_in(text: str) -> list[str]:
    folded = fold(text)
    return [name for name in FOREIGN if _compiled(name).search(folded)]


def geolocate(text: str, region_hint: str | None = None, place_by_hint: bool = False) -> Geolocation:
    """Locate the most specific Caribbean place named in ``text``.

    ``region_hint`` is a territory code the source itself belongs to (a
    subreddit or an outlet's home island). It always supplies context for
    ambiguous names. With ``place_by_hint`` (a local community, such as
    r/PuertoRico, where posts are about home) it also places a find that names
    nothing more specific at the territory level; otherwise such a find is in
    the region but without a place. Either way, a text that names a place
    outside the Caribbean and no Caribbean place is out of region.
    """
    folded = fold(text)
    mentioned = territories_in(text)
    context = {t.code for t, _ in mentioned}
    if region_hint:
        context.add(region_hint)

    hits: dict[tuple[str, str], tuple[Place, str]] = {}
    for place in all_places():
        for alias in place.aliases:
            if _compiled(alias).search(folded):
                if place.needs_context and place.territory not in context:
                    break
                hits[(place.name, place.territory)] = (place, alias)
                break

    if hits:
        # Longest matched alias wins ("santiago de cuba" over "cuba"). Places
        # with equally long aliases in different territories are a tie.
        ranked = sorted(hits.values(), key=lambda pair: len(pair[1]), reverse=True)
        best_len = len(ranked[0][1])
        top = [pair for pair in ranked if len(pair[1]) == best_len]
        if len(top) > 1 and context:
            in_context = [pair for pair in top if pair[0].territory in context]
            if in_context:
                top = in_context
        candidates = [_place_payload(p, a) for p, a in ranked]
        if len({(p.name, p.territory) for p, _ in top}) == 1:
            place, alias = top[0]
            return Geolocation(
                place=_place_payload(place, alias),
                territories=sorted(context),
                place_candidates=candidates if len(candidates) > 1 else [],
            )
        return Geolocation(place=None, territories=sorted(context), place_candidates=candidates)

    if len(mentioned) == 1:
        territory, alias = mentioned[0]
        return Geolocation(place=_territory_payload(territory, alias), territories=sorted(context))
    if len(mentioned) > 1:
        # Several countries named and no town: a regional story, not a place.
        return Geolocation(
            place=None,
            territories=sorted(context),
            place_candidates=[_territory_payload(t, a) for t, a in mentioned],
        )
    if region_hint and region_hint in TERRITORY_BY_CODE and not foreign_places_in(text):
        if not place_by_hint:
            return Geolocation(place=None, territories=[region_hint])
        territory = TERRITORY_BY_CODE[region_hint]
        payload = _territory_payload(territory, f"source region: {territory.name}")
        payload["precision"] = "source_region"
        return Geolocation(place=payload, territories=[region_hint])

    for region, aliases in REGIONS:
        if any(_compiled(alias).search(folded) for alias in aliases):
            return Geolocation(place=None, region=region)
    return Geolocation(place=None)


def territory_list() -> list[dict[str, Any]]:
    return [
        {"code": t.code, "name": t.name, "lat": t.lat, "lon": t.lon, "radius_km": t.radius_km}
        for t in TERRITORIES
    ]
