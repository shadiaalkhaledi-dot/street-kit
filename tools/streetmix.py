"""Streetmix street sections in Plan Studio (Adel 2026-12-02: "can we connect to https://streetmix.net/-/3600150").

Streetmix (free, open source) has a public JSON API, no key: https://streetmix.net/api/v1/streets/?namespacedId=<id>
for a shared street (https://streetmix.net/-/<id>), plus &creatorId=<user> for a user's street
(https://streetmix.net/<user>/<id>/<slug>). The section is data.street.segments, left to right: {type, variantString,
width, elevation}; data.street.units 0 = metric (widths in metres; checked on street 3600150: segments sum to the 24 m
street width), 1 = imperial (feet). Directions are in the variant ("inbound|car", "outbound|right").

    to_strips(street) -> [{kind, w, dir?, src}]   our cross-section strips (sitegeo.ts Strip)
    fetch(url) -> street dict                     needs the internet (runs on Adel's computer through the app)
"""
from __future__ import annotations

import json
import re
import urllib.parse
import urllib.request

API = "https://streetmix.net/api/v1/streets/"
KIND = {  # Streetmix segment type -> our strip kind
    "sidewalk": "sidewalk", "sidewalk-tree": "trees", "sidewalk-lamp": "sidewalk", "sidewalk-bench": "sidewalk",
    "sidewalk-bike-rack": "sidewalk", "sidewalk-wayfinding": "sidewalk", "transit-shelter": "sidewalk", "utilities": "sidewalk",
    "parking-lane": "parking", "food-truck": "parking", "flex-zone": "parking", "flex-zone-curb": "parking",
    "bike-lane": "bike", "scooter": "bike", "bikeshare": "sidewalk",
    "drive-lane": "lane", "turn-lane": "lane", "temporary": "lane", "bus-lane": "bus", "light-rail": "bus", "streetcar": "bus",
    "divider": "median", "planting-strip": "trees", "brt-station": "median",
}
MOVING = {"lane", "bus", "bike"}


def api_url(url_or_id: str) -> str:
    """The API call for a share link, a user's street link, or a bare id."""
    s = str(url_or_id).strip()
    if re.fullmatch(r"\d+", s):
        return f"{API}?namespacedId={s}"
    path = urllib.parse.urlparse(s).path.strip("/").split("/")
    if len(path) >= 2 and path[0] == "-" and path[1].isdigit():
        return f"{API}?namespacedId={path[1]}"
    if len(path) >= 2 and path[1].isdigit():
        return f"{API}?namespacedId={path[1]}&creatorId={urllib.parse.quote(path[0])}"
    raise ValueError(f"not a Streetmix street link: {s}")


def to_strips(street: dict) -> list[dict]:
    st = street.get("data", {}).get("street", street)
    k = 0.3048 if st.get("units") == 1 else 1.0
    out = []
    for seg in st.get("segments", []):
        kind = KIND.get(seg.get("type", ""), "median")
        strip = {"kind": kind, "w": round(float(seg.get("width", 0)) * k, 3), "src": f"{seg.get('type')}|{seg.get('variantString', '')}"}
        v = seg.get("variantString", "") or ""
        # finer kinds (learned from osm2streets' lane types): a shared centre turn lane, a striped buffer, angled parking
        if seg.get("type") == "turn-lane" and "shared" in v:
            strip["kind"] = kind = "turn"
        elif seg.get("type") == "divider" and "striped-buffer" in v:
            strip["kind"] = kind = "buffer"
        elif kind == "parking" and "angled" in v:
            strip["park"] = "angle"
        if kind in MOVING:
            v = seg.get("variantString", "")
            strip["dir"] = -1 if v.startswith("inbound") else 1
        out.append(strip)
    return out


def fetch(url_or_id: str, timeout: float = 15.0) -> dict:
    req = urllib.request.Request(api_url(url_or_id), headers={"User-Agent": "adel-office Plan Studio", "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


if __name__ == "__main__":  # python tools/streetmix.py https://streetmix.net/-/3600150  -> the strips for site.json
    import sys
    print(json.dumps(to_strips(fetch(sys.argv[1])), indent=1))
