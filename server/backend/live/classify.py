"""Keyword classifier for live finds (English, Spanish, French).

The score says how strongly the text *talks about* an anomaly, not whether
anything anomalous happened. Words that point to an ordinary explanation
(rocket launches, Starlink, drones flown by a known operator, lanterns) are
recorded as ``prosaic_hints`` and lower the score; they never delete a find.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from functools import cache

from server.backend.live.gazetteer import fold

# term -> (category, weight). Terms are matched accent-folded on word
# boundaries, so "ovnis" and "OVNI" both match and "ufc" does not.
LEXICON: dict[str, tuple[str, float]] = {
    # Unidentified aerial / submerged objects
    "ufo": ("uap", 0.6), "ufos": ("uap", 0.6), "uap": ("uap", 0.6), "uaps": ("uap", 0.6),
    "ovni": ("uap", 0.6), "ovnis": ("uap", 0.6),
    "uso": ("uap", 0.0),  # also a common Spanish word; only counts with "submarino"/"submerged" below
    "unidentified flying object": ("uap", 0.7), "unidentified aerial": ("uap", 0.7),
    "unidentified anomalous": ("uap", 0.7), "unidentified submerged": ("uap", 0.7),
    "objeto volador no identificado": ("uap", 0.7), "objeto submarino no identificado": ("uap", 0.7),
    "objet volant non identifie": ("uap", 0.7),
    "flying saucer": ("uap", 0.6), "platillo volador": ("uap", 0.6), "platillos voladores": ("uap", 0.6),
    "soucoupe volante": ("uap", 0.6),
    "strange lights": ("uap", 0.5), "mysterious lights": ("uap", 0.5), "lights in the sky": ("uap", 0.5),
    "strange light": ("uap", 0.45), "mysterious light": ("uap", 0.45),
    "luces extranas": ("uap", 0.5), "luces misteriosas": ("uap", 0.5), "luces en el cielo": ("uap", 0.5),
    "luz extrana": ("uap", 0.45), "luz misteriosa": ("uap", 0.45),
    "lumieres etranges": ("uap", 0.5), "lumiere mysterieuse": ("uap", 0.45),
    "objeto extrano": ("uap", 0.45), "objeto misterioso": ("uap", 0.45), "mysterious object": ("uap", 0.45),
    "strange object": ("uap", 0.45), "objet mysterieux": ("uap", 0.45),
    "orb": ("uap", 0.35), "orbs": ("uap", 0.35), "orbe": ("uap", 0.35), "orbes": ("uap", 0.35),
    "tic tac": ("uap", 0.4), "mysterious drones": ("uap", 0.45), "drones misteriosos": ("uap", 0.45),
    "nave extraterrestre": ("uap", 0.6), "alien craft": ("uap", 0.6), "alien spacecraft": ("uap", 0.6),
    "extraterrestre": ("uap", 0.35), "extraterrestres": ("uap", 0.35),
    "extraterrestrial": ("uap", 0.35), "alien": ("uap", 0.15), "aliens": ("uap", 0.2),
    "abduccion": ("uap", 0.4), "abduction": ("uap", 0.3), "avistamiento": ("uap", 0.3),
    "avistamientos": ("uap", 0.3), "sighting": ("uap", 0.25), "sightings": ("uap", 0.25),
    # Cryptids
    "chupacabra": ("cryptid", 0.7), "chupacabras": ("cryptid", 0.7),
    "criatura extrana": ("cryptid", 0.5), "criatura misteriosa": ("cryptid", 0.5),
    "strange creature": ("cryptid", 0.5), "mysterious creature": ("cryptid", 0.5),
    "animal misterioso": ("cryptid", 0.45), "creature etrange": ("cryptid", 0.5),
    "cryptid": ("cryptid", 0.6), "bigfoot": ("cryptid", 0.5),
    # Sky phenomena
    "bola de fuego": ("sky", 0.5), "fireball": ("sky", 0.5), "boule de feu": ("sky", 0.5),
    "meteoro": ("sky", 0.35), "meteor": ("sky", 0.35), "meteorito": ("sky", 0.35), "bolide": ("sky", 0.45),
    "mysterious boom": ("sky", 0.5), "boom misterioso": ("sky", 0.5), "estruendo misterioso": ("sky", 0.5),
    "explosion en el cielo": ("sky", 0.45), "sky quake": ("sky", 0.5),
}

# These lift "uso" (Spanish for "use") only when it is clearly the acronym.
USO_CONTEXT = ("submarino", "submerged", "underwater", "bajo el agua", "sous-marin")

PROSAIC: tuple[str, ...] = (
    "spacex", "starlink", "falcon 9", "rocket launch", "lanzamiento", "cohete", "fusee",
    "satelite", "satellite", "chinese lantern", "linterna", "farolillos", "globo", "balloon",
    "drone show", "show de drones", "espectaculo de drones", "venus", "jupiter", "iss",
    "estacion espacial", "space station", "fuegos artificiales", "fireworks", "flare", "bengala",
)

# Words that mean the text is about something else that shares a keyword
# (a nightclub called UFO, the band, a movie review).
NOISE: tuple[str, ...] = (
    "pelicula", "movie review", "trailer", "videojuego", "video game", "album", "concierto",
    "concert", "discoteca", "nightclub", "jersey", "camiseta", "sorteo",
)

THRESHOLD = 0.4


@cache
def _rx(term: str) -> re.Pattern[str]:
    return re.compile(r"(?<![\w-])" + re.escape(term) + r"(?![\w-])")


@dataclass
class Classification:
    category: str | None
    score: float
    matched_terms: list[str] = field(default_factory=list)
    prosaic_hints: list[str] = field(default_factory=list)
    noise_hints: list[str] = field(default_factory=list)

    @property
    def is_anomaly(self) -> bool:
        return self.category is not None and self.score >= THRESHOLD


def classify(text: str) -> Classification:
    folded = fold(text)
    matched: list[str] = []
    by_category: dict[str, float] = {}
    for term, (category, weight) in LEXICON.items():
        if not _rx(term).search(folded):
            continue
        if term == "uso":
            if not any(ctx in folded for ctx in USO_CONTEXT):
                continue
            weight = 0.6
        if weight <= 0:
            continue
        matched.append(term)
        by_category[category] = by_category.get(category, 0.0) + weight

    prosaic = [term for term in PROSAIC if _rx(term).search(folded)]
    noise = [term for term in NOISE if _rx(term).search(folded)]
    if not by_category:
        return Classification(None, 0.0, [], prosaic, noise)

    category = max(by_category, key=by_category.get)
    score = min(1.0, sum(by_category.values()))
    score -= 0.15 * min(len(prosaic), 2)
    score -= 0.25 * min(len(noise), 2)
    return Classification(category, round(max(score, 0.0), 2), matched, prosaic, noise)
