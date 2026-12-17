"""Terrain round the site from a free elevation map (Step 3D.4, Shadi 2026-12-02: "yes add the blender add on"): the
ground heights for the renders, so a sloping site looks like one.

Source: AWS Terrain Tiles ("terrarium" PNG tiles, Mapzen / Linux Foundation, public and free, no key; SRTM 30 m and
other open data underneath, credit "Terrain Tiles: Mapzen, SRTM, NASA"). Height in metres = R*256 + G + B/256 - 32768.
Done here rather than with the BlenderGIS add-on: BlenderGIS needs an OpenTopography key and its menus clicked in Blender;
this runs inside the headless pipeline the same way every time.

    sample(lat, lon, radius, step) -> {lat, lon, step, n, h: rows south → north of east → west… heights (m) rel. to the site point}
    to_plan(t, site) -> grid in plan metres (the site's north and the plot's centre, like the app's placeOsm)
    height_at(grid, x, y) -> metres (bilinear), flattened to 0 over the modelled site (fades out past `flat` m)
"""
from __future__ import annotations

import io
import json
import math
import urllib.request

TILES = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
ZOOM = 15                    # ~4.7 m a pixel at the equator (the data under it is ~30 m)
CREDIT = "Terrain Tiles: Mapzen, SRTM (NASA), open data on AWS"
FLAT_SITE = 70.0             # the modelled site (plot, streets, neighbours) stays level within this radius …
FADE = 50.0                  # … and the ground rises or falls to the real heights over this distance
MIN_RELIEF = 1.0             # less than this over the area: the site is flat, no terrain


def _tile_xy(lat: float, lon: float, z: int) -> tuple[float, float]:
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    y = (1.0 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2.0 * n
    return x, y


def _fetch_tile(z: int, x: int, y: int, cache: dict):
    key = (z, x, y)
    if key not in cache:
        from PIL import Image
        req = urllib.request.Request(TILES.format(z=z, x=x, y=y), headers={"User-Agent": "adel-office Plan Studio"})
        with urllib.request.urlopen(req, timeout=30) as r:
            cache[key] = Image.open(io.BytesIO(r.read())).convert("RGB")
    return cache[key]


def height(lat: float, lon: float, cache: dict, z: int = ZOOM, fetch=_fetch_tile) -> float:
    """Metres above sea level at a point (bilinear over the tile pixels)."""
    fx, fy = _tile_xy(lat, lon, z)
    px, py = fx * 256 - 0.5, fy * 256 - 0.5
    x0, y0 = math.floor(px), math.floor(py)
    tx, ty = px - x0, py - y0

    def h(ix, iy):
        img = fetch(z, ix // 256, iy // 256, cache)
        r, g, b = img.getpixel((ix % 256, iy % 256))
        return r * 256 + g + b / 256 - 32768
    a, b_, c, d = h(x0, y0), h(x0 + 1, y0), h(x0, y0 + 1), h(x0 + 1, y0 + 1)
    return (a * (1 - tx) + b_ * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty


def sample(lat: float, lon: float, radius: float = 400.0, step: float = 10.0, fetch=_fetch_tile) -> dict:
    """A square grid of heights round the point, east = x, north = y (local metres, row 0 = south), relative to the
    height at the point itself."""
    cache: dict = {}
    n = int(round(2 * radius / step)) + 1
    m_lat, m_lon = 110574.0, 111320.0 * math.cos(math.radians(lat))
    h0 = height(lat, lon, cache, fetch=fetch)
    rows = []
    for j in range(n):
        y = -radius + j * step
        rows.append([round(height(lat + y / m_lat, lon + (-radius + i * step) / m_lon, cache, fetch=fetch) - h0, 2) for i in range(n)])
    flat = [v for r in rows for v in r]
    return {"lat": lat, "lon": lon, "radius": radius, "step": step, "n": n, "h": rows, "base": round(h0, 2),
            "relief": round(max(flat) - min(flat), 2), "credit": CREDIT}


def _centre(site: dict) -> tuple[float, float]:
    vs = site.get("vertices") or []
    if not vs:
        return 0.0, 0.0
    return sum(v[1] for v in vs) / len(vs), sum(v[2] for v in vs) / len(vs)


def height_at(t: dict, site: dict, x: float, y: float) -> float:
    """Ground height (m, relative to the site) at a plan point: the map's height, level over the modelled site."""
    cx, cy = _centre(site)
    th = math.radians(-(site.get("geo") or {}).get("north", 0.0) or 0.0)   # plan → east / north (the inverse of placeOsm)
    dx, dy = x - cx, y - cy
    e, nn = dx * math.cos(th) - dy * math.sin(th), dx * math.sin(th) + dy * math.cos(th)
    r, step, n, H = t["radius"], t["step"], t["n"], t["h"]
    fx, fy = (e + r) / step, (nn + r) / step
    fx, fy = min(max(fx, 0.0), n - 1.001), min(max(fy, 0.0), n - 1.001)
    i, j = int(fx), int(fy)
    a, b = fx - i, fy - j
    v = (H[j][i] * (1 - a) + H[j][i + 1] * a) * (1 - b) + (H[j + 1][i] * (1 - a) + H[j + 1][i + 1] * a) * b
    d = math.hypot(dx, dy)
    k = 0.0 if d <= FLAT_SITE else 1.0 if d >= FLAT_SITE + FADE else (lambda u: u * u * (3 - 2 * u))((d - FLAT_SITE) / FADE)
    return v * k


def plan_samples(site: dict, radius: float = 60.0, step: float = 5.0, fetch=_fetch_tile) -> dict:
    """Step P2.1: spot levels for the site sheet from the elevation map, as a first survey before Adel's own: a grid of
    points every `step` m within `radius` m of the plot's centre, in plan metres (the site's north and the plot's centre,
    like the app's placeOsm), each with its height above sea level. Coarse (the data is ~30 m SRTM): a start, not a
    survey."""
    geo = site.get("geo") or {}
    lat, lon = float(geo["lat"]), float(geo["lon"])
    cx, cy = _centre(site)
    th = math.radians((geo.get("north") or 0.0))
    cache: dict = {}
    m_lat, m_lon = 110574.0, 111320.0 * math.cos(math.radians(lat))
    n = int(radius // step)
    spots = []
    for j in range(-n, n + 1):
        for i in range(-n, n + 1):
            e, nn = i * step, j * step
            if math.hypot(e, nn) > radius + 1e-9:
                continue
            z = height(lat + nn / m_lat, lon + e / m_lon, cache, fetch=fetch)
            spots.append([round(cx + e * math.cos(th) - nn * math.sin(th), 3), round(cy + e * math.sin(th) + nn * math.cos(th), 3), round(z, 2)])
    zs = [s[2] for s in spots]
    return {"spots": spots, "step": step, "radius": radius, "relief": round(max(zs) - min(zs), 2) if zs else 0.0, "credit": CREDIT}


def load(folder) -> dict | None:
    from pathlib import Path
    f = Path(folder) / "terrain.json"
    if not f.exists():
        return None
    t = json.loads(f.read_text(encoding="utf-8"))
    return t if t.get("relief", 0) >= MIN_RELIEF else None
