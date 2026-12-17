"""Streets from OpenStreetMap (Plan Studio 2b.8, Adel 2026-12-02): the real roads around a plot, as our streets.

The Overpass API is free (fair use: occasional queries, no key; the data is © OpenStreetMap contributors, ODbL, so the
site plan credits it). One query: every highway way within `radius` metres of the plot, with its node coordinates:
    [out:json][timeout:25];way(around:R,LAT,LON)["highway"];out geom;
Coordinates go to local metres around the plot's point (east = x, north = y; equirectangular, fine within a few hundred
metres); the app turns them by the site's north and moves them onto the plot. The cross-section comes from the tags
(lanes, oneway, sidewalk, cycleway, parking:lane, width) with defaults per road class, as a start Adel edits.

    parse_location("15.3694, 44.1910" | Google Maps / OSM link) -> (lat, lon)
    fetch(lat, lon, radius) -> Overpass JSON          (needs the internet: runs on Adel's computer through the app)
    to_streets(data, lat, lon) -> [{name, osm, highway, pts, strips}]

Neighbouring buildings (Step 3D.4, the context round the site for the renders): every building way within `radius`,
    [out:json][timeout:25];way(around:R,LAT,LON)["building"];out geom;
as outlines in the same local metres with a number of floors from building:levels (or height / 3.2 m, or a default per
building type: houses 2, the rest 3). They go into the site as neighbours Adel can edit; the renders show them plain grey.
    fetch_buildings(lat, lon, radius) -> Overpass JSON
    to_buildings(data, lat, lon) -> [{name, osm, pts, floors}]
"""
from __future__ import annotations

import json
import math
import re
import urllib.parse
import urllib.request

OVERPASS = "https://overpass-api.de/api/interpreter"
# the same data on other machines, for when the main one is busy
MIRRORS = (OVERPASS, "https://overpass.kumi.systems/api/interpreter", "https://overpass.private.coffee/api/interpreter")
DRIVE = {"motorway": 6, "trunk": 4, "primary": 4, "secondary": 2, "tertiary": 2, "unclassified": 2, "residential": 2,
         "living_street": 1, "service": 1, "motorway_link": 1, "trunk_link": 1, "primary_link": 1, "secondary_link": 1, "tertiary_link": 1}
LANE_W = {"motorway": 3.6, "trunk": 3.5, "primary": 3.5, "secondary": 3.25, "tertiary": 3.25}
WALK_W = {"primary": 3.0, "secondary": 2.5, "trunk": 3.0}


def parse_location(text: str) -> tuple[float, float]:
    s = urllib.parse.unquote(str(text))
    for pat in (r"@(-?\d+\.\d+),(-?\d+\.\d+)", r"[?&](?:q|query|ll|mlat)=(-?\d+\.\d+)[,&](?:mlon=)?(-?\d+\.\d+)", r"#map=\d+/(-?\d+\.\d+)/(-?\d+\.\d+)", r"(-?\d+\.\d+)\s*[, ]\s*(-?\d+\.\d+)"):
        m = re.search(pat, s)
        if m:
            lat, lon = float(m.group(1)), float(m.group(2))
            if -90 <= lat <= 90 and -180 <= lon <= 180:
                return lat, lon
    raise ValueError("give the plot's location as 'lat, lon' (e.g. 15.3694, 44.1910) or a Google Maps / OpenStreetMap link")


def local(lat: float, lon: float, lat0: float, lon0: float) -> list[float]:
    return [round((lon - lon0) * 111320.0 * math.cos(math.radians(lat0)), 3), round((lat - lat0) * 110574.0, 3)]


def strips_for(tags: dict) -> list[dict]:
    hw = tags.get("highway", "")
    try:
        lanes = max(1, int(str(tags.get("lanes", "")).split(";")[0]))
    except ValueError:
        lanes = DRIVE.get(hw, 2)
    lw = LANE_W.get(hw, 3.25)
    try:  # a mapped width: spread over the lanes
        w = float(str(tags.get("width", "")).replace("m", "").strip())
        lw = max(2.75, min(3.75, w / lanes))
    except ValueError:
        pass
    oneway = tags.get("oneway") in ("yes", "1", "true") or hw in ("motorway",) or tags.get("junction") == "roundabout"
    walk = tags.get("sidewalk", "both" if hw in ("residential", "tertiary", "secondary", "primary", "unclassified", "living_street") else "no")
    ww = WALK_W.get(hw, 2.0)
    bike = tags.get("cycleway", tags.get("cycleway:both", ""))
    park = tags.get("parking:lane:both", tags.get("parking:both", ""))
    left, right = [], []
    if walk in ("both", "left", "separate"):
        left.append({"kind": "sidewalk", "w": ww})
    if walk in ("both", "right", "separate"):
        right.append({"kind": "sidewalk", "w": ww})
    if park in ("parallel", "lane", "diagonal", "perpendicular"):
        left.append({"kind": "parking", "w": 2.4}); right.insert(0, {"kind": "parking", "w": 2.4})
    if bike in ("lane", "track"):
        left.append({"kind": "bike", "w": 1.8, "dir": 1 if oneway else -1}); right.insert(0, {"kind": "bike", "w": 1.8, "dir": 1})
    if oneway:
        mid = [{"kind": "lane", "w": lw, "dir": 1} for _ in range(lanes)]
    else:
        back = lanes // 2
        mid = [{"kind": "lane", "w": lw, "dir": -1} for _ in range(back)] + [{"kind": "lane", "w": lw, "dir": 1} for _ in range(lanes - back)]
    return left + mid + right


def to_streets(data: dict, lat0: float, lon0: float) -> list[dict]:
    out = []
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        if el.get("type") != "way" or tags.get("highway") not in DRIVE or not el.get("geometry"):
            continue
        pts = [local(g["lat"], g["lon"], lat0, lon0) for g in el["geometry"]]
        if len(pts) < 2:
            continue
        out.append({"name": tags.get("name:en") or tags.get("name") or tags.get("highway", "street"), "osm": el.get("id"),
                    "highway": tags["highway"], "pts": pts, "strips": strips_for(tags)})
    return out


def ask(q: str, timeout: float = 30.0) -> dict:
    """An Overpass question to the first server that answers."""
    body, last = urllib.parse.urlencode({"data": q}).encode(), None
    for url in MIRRORS:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=body, headers={"User-Agent": "plan-studio/1.0"}), timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except (OSError, ValueError) as e:
            last = e
    raise OSError(f"no OpenStreetMap server answered, the last one said: {last}")


def fetch(lat: float, lon: float, radius: float = 150.0, timeout: float = 30.0) -> dict:
    q = f'[out:json][timeout:25];way(around:{int(radius)},{lat},{lon})["highway"];out geom;'
    return ask(q, timeout)


FLOOR_H = 3.2
LOW = {"house", "detached", "semidetached_house", "bungalow", "garage", "garages", "shed", "hut", "kiosk", "roof"}


def floors_of(tags: dict) -> int:
    try:
        return max(1, min(60, round(float(str(tags.get("building:levels", "")).split(";")[0]))))
    except ValueError:
        pass
    try:
        return max(1, min(60, round(float(str(tags.get("height", "")).replace("m", "").strip()) / FLOOR_H)))
    except ValueError:
        return 1 if tags.get("building") in ("garage", "garages", "shed", "hut", "kiosk", "roof") else 2 if tags.get("building") in LOW else 3


def to_buildings(data: dict, lat0: float, lon0: float) -> list[dict]:
    out = []
    for el in data.get("elements", []):
        tags = el.get("tags") or {}
        if el.get("type") != "way" or not tags.get("building") or not el.get("geometry"):
            continue
        pts = [local(g["lat"], g["lon"], lat0, lon0) for g in el["geometry"]]
        if len(pts) > 1 and pts[0] == pts[-1]:
            pts = pts[:-1]
        if len(pts) < 3:
            continue
        out.append({"name": tags.get("name:en") or tags.get("name") or "", "osm": el.get("id"), "pts": pts, "floors": floors_of(tags)})
    return out


def fetch_buildings(lat: float, lon: float, radius: float = 120.0, timeout: float = 30.0) -> dict:
    q = f'[out:json][timeout:25];way(around:{int(radius)},{lat},{lon})["building"];out geom;'
    return ask(q, timeout)
