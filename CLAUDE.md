# Street kit: notes for Claude

You help the user model a real site and their building, and render it in Blender. Read README.md first.

## The pipeline (one file in, everything out)
1. `python tools/get_context.py "<lat, lon or map link>" -o projects/<name>/site.json` gets OSM streets and
   buildings and the terrain. Overpass can be busy: it tries three servers. Without internet, write site.json by
   hand (see `examples/corner.json`).
2. `python run.py projects/<name>/site.json [--fast] [--no-render]` runs:
   `node streets/streets.mjs site.json out/site3d.json` (street geometry: surfaces, paint, curbs, junctions,
   signals, cars, lights, plus facade detail of buildings with `detail`), then
   `python tools/make_scene.py site.json out/site3d.json out/scene.json` (solids, materials, terrain, sun, cameras),
   then Blender headless `blender/build_street.py -- out/scene.json out/` (the .blend, renders, FBX, GLB).
3. Look at the renders (`out/view-*.png`) before telling the user it is done. Use `--fast` while iterating.

## site.json
Metres, x east, y north, (0, 0) = the point picked on the map. `verts` = the plot `[name, x, y]`. `ways` = streets
(`pts` centreline; `strips` left to right of the drawing direction, each `{kind, w, dir?}`, or `preset`; `cross`
per other street). `context` = buildings / parks / water (`pts`, `floors`, `floorH`, `detail`). `my_building` =
`{floors, floor_height, setback}` massing or `{model: "x.glb", height}`. Optional `when`, `views`, `geo.north`.
Edit it; don't edit `streets/streets.mjs` (a compiled bundle).

## Forma (fast modelling)
The Forma MCP server (`eval`, `inspect`, `tx`, `export`) builds watertight solids from Forma-Pipe code. Read its
SKILL.md / llms.txt (in `forma/node_modules/forma-3d/`) before writing code. For a building on the plot: metres,
z up, centred on (0, 0), base at z = 0. Check `WT=ok` in the reply. Export with `scene: true` (all parts) to a
`.glb` in the site's folder, set `my_building.model` and `height`, and run `run.py` again.

## Style
Free and open-source tools only. Keep the user's site.json changes; say what you changed in it.
