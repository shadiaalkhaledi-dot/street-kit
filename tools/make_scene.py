"""site.json + site3d.json -> scene.json for Blender (blender/build_street.py).

    python tools/make_scene.py site.json site3d.json scene.json

Pieces are flat outlines pushed up into solids: {group, outer, holes, z0, h, material}. Levels: sidewalk top 0.00,
road -0.14 (150 mm curb), paint 12 mm on the road. Buildings round the site: their outline x floors x floor height.
Your own building: a simple massing on the plot (my_building in site.json), unless you bring a model (GLB from Forma).
"""
from __future__ import annotations

import json
import math
import sys
from datetime import datetime, timedelta
from pathlib import Path

from shapely.geometry import LineString, Polygon
from shapely.validation import make_valid

HERE = Path(__file__).resolve().parent
LIB = json.loads((HERE / "material_library.json").read_text(encoding="utf-8"))["materials"]

# layer -> library material (change these to restyle the street; names are in material_library.json)
LAYERS = {
    "3D-ROAD": "asphalt", "3D-WALK": "concrete pavers", "3D-KERB": "kerb stone", "3D-PAVE": "concrete pavers",
    "3D-GRASS": "grass", "3D-MARK": "road paint", "3D-MARK-Y": "yellow road paint", "3D-MARK-G": "green bike paint",
    "3D-NEIGH": "plain render grey", "3D-NEIGH2": "warm white render", "3D-WALL-EXT": "white render",
    "3D-GLASS": "blue glass", "3D-SLAB": "white render", "3D-NEIGH-GLASS": "blue glass",
}
SURFACE = {  # surface kind -> (z0, h, layer)
    "road": (-0.20, 0.06, "3D-ROAD"), "walk": (-0.15, 0.15, "3D-WALK"), "apron": (-0.15, 0.15, "3D-KERB"),
    "green": (-0.15, 0.16, "3D-GRASS"), "island": (-0.15, 0.16, "3D-GRASS"),
}
KERB_H = 0.15
CAR_COLOURS = ([200, 200, 205], [40, 42, 48], [150, 20, 24], [230, 230, 228], [60, 80, 120], [120, 120, 118])


def poly(pts) -> Polygon | None:
    if len(pts) < 3:
        return None
    g = Polygon([tuple(p[:2]) for p in pts])
    if not g.is_valid:
        g = make_valid(g)
    return g if not g.is_empty and g.area > 1e-4 else None


def parts(g):
    if g.geom_type == "Polygon":
        return [g]
    return [p for p in getattr(g, "geoms", []) if p.geom_type == "Polygon"]


def piece(group, g, z0, h, layer, out):
    for p in parts(g):
        out.append({"group": group, "outer": [list(map(lambda v: round(v, 4), c)) for c in p.exterior.coords[:-1]],
                    "holes": [[list(map(lambda v: round(v, 4), c)) for c in r.coords[:-1]] for r in p.interiors],
                    "z0": z0, "h": h, "material": layer})


SITE_DIR = Path(".")


def model_path(site: dict) -> str | None:
    """my_building.model: a GLB / glTF / OBJ / FBX (from Forma or anything else), relative to site.json's folder."""
    m = (site.get("my_building") or {}).get("model")
    return str((SITE_DIR / m).resolve()) if m else None


def build(site: dict, s3d: dict) -> dict:
    pieces, props = [], []
    for s in s3d.get("surfaces", []):
        g = poly(s.get("poly") or [])
        if g is not None:
            z0, h, lay = SURFACE.get(s.get("kind"), SURFACE["road"])
            piece("site", g, z0, h, lay, pieces)
    for m in s3d.get("paint", []):
        g = poly(m.get("poly") or [])
        if g is not None:
            lay = "3D-MARK-Y" if m.get("yellow") else "3D-MARK-G" if m.get("green") else "3D-MARK"
            piece("site", g, -0.14, 0.012, lay, pieces)
    for c in s3d.get("curbs", []):
        if len(c) >= 2:
            piece("site", LineString([tuple(p[:2]) for p in c]).buffer(0.10, cap_style=2), -KERB_H, KERB_H + 0.01, "3D-KERB", pieces)
    for t in s3d.get("trees", []):
        props.append({"type": "tree", "x": t[0], "y": t[1], "size": 1.0, "drawn": True})
    for i, c in enumerate(s3d.get("cars", [])):
        props.append({"type": "car", "x": c["at"][0], "y": c["at"][1], "angle": c.get("angle", 0.0), "z": -0.14,
                      "colour": CAR_COLOURS[i % len(CAR_COLOURS)]})
    for li in s3d.get("lights", []):
        props.append({"type": "light", "x": li["at"][0], "y": li["at"][1], "angle": li.get("angle", 0.0)})
    for sg in s3d.get("signals", []):
        fx, fy = (sg.get("face") or [1.0, 0.0])[:2]
        props.append({"type": "stop" if sg.get("kind") == "stop" else "signal", "x": sg["at"][0], "y": sg["at"][1],
                      "angle": math.atan2(fy, fx)})
    # buildings, parks and water round the site
    for i, k in enumerate(site.get("context", [])):
        g = poly(k.get("pts") or [])
        if g is None:
            continue
        kind = k.get("kind", "building")
        if kind == "building":
            h = (k.get("floors") or 3) * (k.get("floorH") or 3.2) + 0.05   # roof just over the top floor edge
            piece("context", g, 0.0, h, "3D-NEIGH" if i % 2 == 0 else "3D-NEIGH2", pieces)
        elif kind == "park":
            piece("site", g, -0.15, 0.16, "3D-GRASS", pieces)
            c = g.centroid
            for dx, dy in ((-5, -4), (4, -3), (0, 4), (6, 5), (-6, 5)):
                if g.contains(type(c)(c.x + dx, c.y + dy)):
                    props.append({"type": "tree", "x": c.x + dx, "y": c.y + dy, "size": 1.2, "drawn": True})
        else:
            piece("site", g, -0.15, 0.10, "3D-PAVE", pieces)
    # facade detail on the buildings next door (floor edges, window bands, balconies)
    for d in s3d.get("detail", []):
        for m in d.get("masses", []):
            g = poly(m.get("pts") or [])
            if g is not None:
                piece("context", g, m["z0"], m["h"], "3D-NEIGH-GLASS" if m.get("kind") == "ctxglass" else "3D-NEIGH", pieces)
    # the plot and your own building
    plot = poly([[v[1], v[2]] for v in site.get("verts", [])])
    look = [0.0, 0.0, 0.0]
    top = 10.0
    if plot is not None:
        piece("site", plot, -0.15, 0.15, "3D-PAVE", pieces)
        mb = site.get("my_building")
        c = plot.centroid
        look = [round(c.x, 2), round(c.y, 2), 0.0]
        if mb and not mb.get("model"):
            fp = plot.buffer(-float(mb.get("setback", 0.0)), join_style=2)
            fh, n = float(mb.get("floor_height", 3.2)), int(mb.get("floors", 4))
            for f in range(n):
                piece("building", fp, f * fh, 0.30, "3D-SLAB", pieces)                       # floor slab band
                piece("building", fp.buffer(-0.25, join_style=2), f * fh + 0.30, fh - 0.30, "3D-GLASS", pieces)  # glass between
            piece("building", fp, n * fh, 0.45, "3D-SLAB", pieces)                           # roof
            top = n * fh
        elif mb and mb.get("model"):
            top = float(mb.get("height", 30.0))
    ground = terrain_grid(site, look)
    if ground:  # pieces out where the ground is not level sit on it (the modelled area itself stays level)
        for p in pieces:
            xs, ys = [c[0] for c in p["outer"]], [c[1] for c in p["outer"]]
            z = height_at(ground, sum(xs) / len(xs), sum(ys) / len(ys))
            if abs(z) > 0.01:
                p["z0"] = round(p["z0"] + z - (1.0 if p["group"] == "context" else 0.0), 3)
                p["h"] = round(p["h"] + (1.0 if p["group"] == "context" else 0.0), 3)
        for pr in props:
            pr["z"] = round(pr.get("z", 0.0) + height_at(ground, pr["x"], pr["y"]), 3)
    used = sorted({p["material"] for p in pieces})
    mats = {k: {**LIB[LAYERS[k]], "name": LAYERS[k]} for k in used}
    return {"materials": mats, "pieces": pieces, "props": props, "look": look, "top": top, "terrain": ground,
            "cameras": views(site, look, top),
            "my_model": model_path(site)}


FLAT = 25.0   # the ground stays level this far past the furthest modelled piece, then meets the real heights …
FADE = 60.0   # … over this distance


def terrain_grid(site: dict, centre) -> dict | None:
    """The elevation grid (tools/terrain.py sample, east / north metres round the point) as a ground mesh grid in plan
    metres: level (0) over the modelled streets and buildings, the real hills and valleys beyond."""
    t = site.get("terrain")
    if not t:
        return None
    far = 0.0
    for w in site.get("ways", []):
        far = max([far] + [math.hypot(x, y) for x, y in w["pts"]])
    for k in site.get("context", []):
        far = max([far] + [math.hypot(x, y) for x, y in k["pts"]])
    far = min(far, t["radius"] - FADE - 10)
    n, step, r, H = t["n"], t["step"], t["radius"], t["h"]
    rows = []
    for j in range(n):
        row = []
        for i in range(n):
            x, y = -r + i * step, -r + j * step
            d = math.hypot(x, y)
            u = 0.0 if d <= far + FLAT else 1.0 if d >= far + FLAT + FADE else (d - far - FLAT) / FADE
            row.append(round(H[j][i] * u * u * (3 - 2 * u), 2))
        rows.append(row)
    return {"x0": -r, "y0": -r, "n": n, "step": step, "h": rows, "level_within": round(far + FLAT, 1)}


def height_at(g: dict, x: float, y: float) -> float:
    n, st, H = g["n"], g["step"], g["h"]
    fx = min(max((x - g["x0"]) / st, 0.0), n - 1.001)
    fy = min(max((y - g["y0"]) / st, 0.0), n - 1.001)
    i, j = int(fx), int(fy)
    a, b = fx - i, fy - j
    return (H[j][i] * (1 - a) + H[j][i + 1] * a) * (1 - b) + (H[j + 1][i] * (1 - a) + H[j + 1][i + 1] * a) * b


def sun_position(lat: float, lon: float, when: datetime, tz_hours: float) -> tuple[float, float]:
    """(azimuth degrees clockwise from true north, elevation degrees) of the sun at local time `when`."""
    utc = when - timedelta(hours=tz_hours)
    jd = (utc - datetime(2000, 1, 1, 12)).total_seconds() / 86400.0 + 2451545.0
    t = (jd - 2451545.0) / 36525.0
    l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360
    m = 357.52911 + t * (35999.05029 - 0.0001537 * t)
    e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t)
    mr = math.radians(m)
    c = (math.sin(mr) * (1.914602 - t * (0.004817 + 0.000014 * t)) + math.sin(2 * mr) * (0.019993 - 0.000101 * t)
         + math.sin(3 * mr) * 0.000289)
    om = 125.04 - 1934.136 * t
    lam = l0 + c - 0.00569 - 0.00478 * math.sin(math.radians(om))
    eps0 = 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60
    eps = math.radians(eps0 + 0.00256 * math.cos(math.radians(om)))
    decl = math.asin(math.sin(eps) * math.sin(math.radians(lam)))
    y = math.tan(eps / 2) ** 2
    l0r = math.radians(l0)
    eot = 4 * math.degrees(y * math.sin(2 * l0r) - 2 * e * math.sin(mr) + 4 * e * y * math.sin(mr) * math.cos(2 * l0r)
                           - 0.5 * y * y * math.sin(4 * l0r) - 1.25 * e * e * math.sin(2 * mr))
    minutes = utc.hour * 60 + utc.minute + utc.second / 60
    tst = (minutes + eot + 4 * lon) % 1440
    ha = math.radians(tst / 4 - 180)
    la = math.radians(lat)
    cz = math.sin(la) * math.sin(decl) + math.cos(la) * math.cos(decl) * math.cos(ha)
    zen = math.acos(max(-1.0, min(1.0, cz)))
    elev = 90 - math.degrees(zen)
    az = math.degrees(math.atan2(math.sin(ha), math.cos(ha) * math.sin(la) - math.tan(decl) * math.cos(la))) + 180
    return az % 360, elev


def views(site: dict, look, top: float) -> list[dict]:
    """The camera views (Blender views: eye, target, lens, sun, sky, size). site.json "views" can replace them, and
    "when": "2026-03-21 15:00" sets the sun (local time at the site; default 21 March, 3 pm)."""
    geo = site.get("geo") or {}
    lat, lon = float(geo.get("lat", 15.37)), float(geo.get("lon", 44.19))
    tz = float(geo.get("tz", round(lon / 15.0)))
    when = datetime.strptime(site.get("when", "2026-03-21 15:00"), "%Y-%m-%d %H:%M")
    az, el = sun_position(lat, lon, when, tz)
    north = math.radians(float(geo.get("north", 0.0)))
    a = math.radians(az)
    dx, dy = math.sin(a), math.cos(a)                     # toward the sun, east / north
    dx, dy = dx * math.cos(north) - dy * math.sin(north), dx * math.sin(north) + dy * math.cos(north)
    sun = {"azimuth": round(az, 1), "elevation": round(el, 1), "dir": [round(dx, 4), round(dy, 4)],
           "rotation": round(math.degrees(math.atan2(dx, -dy)), 1), "light_elevation": round(max(el, 3.0), 1),
           "when": when.strftime("%d %b %H:%M")}
    x, y = look[0], look[1]
    base = {"sun": sun, "sky": "sun", "size": [1600, 1000], "samples": 64, "straight": True}
    out = site.get("views") or [
        {"id": "aerial", "lens": 35, "eye": [x - 90, y - 120, top + 85], "target": [x, y, top * 0.35]},
        {"id": "street", "lens": 18, "eye": [x - 28, y - 22, 1.6], "target": [x, y, top * 0.45]},
        {"id": "overview", "lens": 30, "eye": [x + 210, y - 260, top + 190], "target": [x, y, 0.0]},
    ]
    return [{**base, **v, "sun": {**sun, **(v.get("sun") or {})}} for v in out]


def main():
    site_p, s3d_p, out_p = sys.argv[1:4]
    global SITE_DIR
    SITE_DIR = Path(site_p).resolve().parent
    site = json.loads(Path(site_p).read_text(encoding="utf-8"))
    s3d = json.loads(Path(s3d_p).read_text(encoding="utf-8"))
    scene = build(site, s3d)
    Path(out_p).write_text(json.dumps(scene), encoding="utf-8")
    print(f"scene: {len(scene['pieces'])} pieces, {len(scene['props'])} props -> {out_p}")


if __name__ == "__main__":
    main()
