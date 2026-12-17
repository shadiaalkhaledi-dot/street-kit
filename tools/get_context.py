"""Get the real place round a site: streets and buildings from OpenStreetMap, ground heights from free elevation tiles.

    python tools/get_context.py "15.3694, 44.1910" -o projects/mysite/site.json
    python tools/get_context.py "<Google Maps link>" --radius 200 -o projects/mysite/site.json

Writes site.json (the one file everything else reads):
  geo        where it is (lat, lon)
  verts      your plot: the OSM building standing on the point (it is taken out of the neighbours, your building goes
             there), or --plot "x,y x,y x,y ..." in metres, or none
  ways       every street within the radius, with a cross-section guessed from its OSM tags (lanes, sidewalks, bike
             lanes, parking); edit the strips or use a preset ("preset": "boulevard")
  context    every building within the radius with its floors (building:levels, or height / 3.2, or a guess);
             the ones within --detail metres get floor edges and window bands
  terrain    the ground heights round the site (only when it is not flat); the modelled area stays level
  my_building  a simple massing on the plot (floors, floor height, setback); or "model": "path/to/forma.glb"

Data: (c) OpenStreetMap contributors (ODbL) via the Overpass API (free, fair use); Terrain Tiles (Mapzen, SRTM) on AWS.
Metres, x = east, y = north, the point is (0, 0).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import osm  # noqa: E402
import terrain  # noqa: E402
from shapely.geometry import Point, Polygon  # noqa: E402


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("where", help='"lat, lon" or a Google Maps / OpenStreetMap link')
    ap.add_argument("-o", "--out", default="site.json")
    ap.add_argument("--radius", type=float, default=150.0, help="metres round the point to model (default 150)")
    ap.add_argument("--detail", type=float, default=70.0, help="buildings this close get floor edges and windows")
    ap.add_argument("--plot", help='your plot as "x,y x,y x,y ..." in metres from the point (else the building on the point)')
    ap.add_argument("--floors", type=int, default=6, help="floors of your massing (default 6)")
    ap.add_argument("--no-terrain", action="store_true")
    ap.add_argument("--osm-json", help="use a saved Overpass answer (streets + buildings) instead of asking the internet")
    a = ap.parse_args(argv)

    lat, lon = osm.parse_location(a.where)
    print(f"site at {lat:.6f}, {lon:.6f}, radius {a.radius:.0f} m")
    if a.osm_json:
        data = json.loads(Path(a.osm_json).read_text(encoding="utf-8"))
        roads, blds = data, data
    else:
        roads = osm.fetch(lat, lon, a.radius)
        blds = osm.fetch_buildings(lat, lon, a.radius)
    streets = osm.to_streets(roads, lat, lon)
    buildings = osm.to_buildings(blds, lat, lon)

    verts, here = [], Point(0, 0)
    if a.plot:
        pts = [tuple(float(v) for v in p.split(",")) for p in a.plot.split()]
        verts = [[chr(65 + i), x, y] for i, (x, y) in enumerate(pts)]
    else:
        on = [b for b in buildings if Polygon(b["pts"]).buffer(0.5).contains(here)]
        if on:
            mine = on[0]
            buildings.remove(mine)
            verts = [[chr(65 + i), p[0], p[1]] for i, p in enumerate(mine["pts"])]
            print(f"plot: the OSM building on the point ({len(verts)} corners, {Polygon(mine['pts']).area:.0f} m2); your building replaces it")
        else:
            print("plot: no building on the point; add verts to site.json or use --plot")

    ways = [{"id": f"osm{s['osm']}", "name": s["name"], "osm": s["osm"], "highway": s["highway"], "pts": s["pts"],
             "bulge": [0] * len(s["pts"]), "strips": s["strips"]} for s in streets]
    context = []
    for b in buildings:
        c = {"id": f"osm{b['osm']}", "kind": "building", "name": b["name"], "pts": b["pts"], "floors": b["floors"]}
        if Polygon(b["pts"]).distance(here) <= a.detail:
            c["detail"] = {}
        context.append(c)
    site = {"about": "made by tools/get_context.py; edit freely", "geo": {"lat": lat, "lon": lon, "north": 0},
            "verts": verts, "setbacks": {}, "ways": ways, "context": context,
            "my_building": {"floors": a.floors, "floor_height": 3.2, "setback": 0.0},
            "credit": "Map data (c) OpenStreetMap contributors (ODbL)"}
    if not a.no_terrain:
        try:
            t = terrain.sample(lat, lon, radius=a.radius + 700, step=25.0)
            if t["relief"] >= terrain.MIN_RELIEF:
                site["terrain"] = t
                print(f"terrain: {t['relief']:.1f} m of relief within {a.radius + 700:.0f} m")
            else:
                print("terrain: flat, none needed")
        except OSError as e:
            print("terrain: could not get the elevation tiles:", e)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    Path(a.out).write_text(json.dumps(site, indent=1), encoding="utf-8")
    print(f"{len(ways)} streets, {len(context)} buildings ({sum('detail' in c for c in context)} with facade detail) -> {a.out}")


if __name__ == "__main__":
    main()
