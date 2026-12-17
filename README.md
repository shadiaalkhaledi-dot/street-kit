# Street kit: a real site in Blender, fast

Pick a place on the map and get a Blender model of it: the real streets with lanes, curbs, sidewalks, crosswalks,
junctions, traffic lights, street lights and parked cars; the buildings round it at their real floor counts (the
ones next door with floor edges and windows); the hills and valleys beyond; the sun for that place and time. Put
your own building on the plot as a quick massing, or model it with Claude in **Forma** and drop it in. You get
the `.blend`, renders from three cameras, and FBX / GLB for any other program.

Everything here is free: Blender, Python, Node, OpenStreetMap, the elevation tiles and Forma.

## Install (once)

1. Install **Blender** 4.2 or newer (blender.org), **Python** 3.10+ (python.org, tick "Add to PATH") and
   **Node.js** 18+ (nodejs.org).
2. Unzip this kit anywhere, for example `C:\street-kit`.
3. Double-click `setup.cmd` (Windows) or run `./setup.sh` (Mac / Linux). It installs two Python libraries
   (shapely, pillow), installs Forma, and builds the example. When it says `done`, open
   `examples\out\scene.blend` in Blender and look at `examples\out\view-*.png`.
   Blender not found? Set `BLENDER` to the full path of `blender.exe` and run it again.
4. **Forma in Claude Desktop:** double-click `forma\dist\forma.mcpb` and press Install. It shows under
   Settings > Extensions as "Forma 3D". (In Claude Code, the kit's `.mcp.json` already has it.)

## Get the kit

On this page press **Code > Download ZIP** and unzip it, or `git clone https://github.com/shadiaalkhaledi-dot/street-kit`.

## Connect your Claude

Use **Claude Code** opened on the `street-kit` folder (the **Code** tab in Claude Desktop, or `claude` in a
terminal inside the folder). Run `setup.cmd` once first. Claude Code then reads this kit's `CLAUDE.md`, so it knows
the whole pipeline, can run the commands and look at the renders, and Forma is already connected through the
kit's `.mcp.json`. A plain Claude Desktop chat with the Forma extension can model your building but cannot run
Blender, so Claude Code is the way to go.

**Your first message to Claude:**

> Read README.md and CLAUDE.md. Then get the real context for my site at "&lt;paste a Google Maps link or lat, lon&gt;"
> with a 200 m radius into projects/mysite/site.json, run a fast preview, and show me the renders. Then let's model
> my building in Forma: &lt;describe it, e.g. "a 6-storey block with a 2-storey podium and a set-back top floor"&gt;.
> Put it on the plot and render again.

Then just talk to it: "make the main street a boulevard", "add balconies to the building next door",
"render at 5 pm in December", "make the tower 4 floors higher", "give me a street-level view from the corner".

## Use it yourself (the commands Claude runs)

**A real place:**
```
python tools\get_context.py "15.3694, 44.1910" -o projects\mysite\site.json
python run.py projects\mysite\site.json --fast        (quick previews, about a minute)
python run.py projects\mysite\site.json               (full renders)
```
The location can be "lat, lon" or a Google Maps / OpenStreetMap link. `--radius 200` takes more of the city.
The building standing on the point becomes your plot (or give `--plot "x,y x,y x,y ..."` in metres).

**Change things** in `site.json` (or ask Claude to):
- `my_building`: `floors`, `floor_height`, `setback`, or `"model": "tower.glb"` with `"height"` for your own model.
- `ways`: each street's `strips` from left to right (`sidewalk`, `trees`, `parking`, `bike`, `lane`, `bus`,
  `median`, `buffer`, `turn`, `drive`, each with a width `w`), or a `"preset"`: `local`, `parking`, `bike`,
  `oneway`, `boulevard`, `protected`, `centreturn`, `angled`, `alley`, `driveway`.
  A section designed on streetmix.net: `python tools\streetmix.py <streetmix link>` prints its strips.
- `cross` on a street: how it meets another (`{"other-id": "signals" | "stop" | "roundabout" | "none"}`).
- `context`: the buildings round it (`floors`; `"detail": {}` adds floor edges and windows; options
  `balconies`, `windows`, `canopy`, `piers`, `frame`, `terrace`).
- `when`: the sun, local time, `"2026-03-21 15:00"`. `views`: your own cameras (`eye`, `target`, `lens`).
- Colours and materials of road, sidewalk, buildings: `LAYERS` at the top of `tools\make_scene.py`
  (names from `tools\material_library.json`).

**Your building with Forma:** ask Claude (with the Forma extension) for a massing, for example "a 30 x 22 m
podium 7 m high with an 18 x 16 m glass tower on it, 30 m, and a stone crown". It is centred on (0, 0), which is
the plot's centre, in metres with z up. Export it with **all parts** (`scene: true`) as a `.glb` next to your
`site.json`, then set `"model"` in `my_building`. `examples\tower.forma` is one to start from.

## What you get (in the `out` folder next to site.json)

`scene.blend` (collections Site, Context, Building, Street props; ground; sun and sky; cameras "view aerial",
"view street", "view overview"), `view-*.png`, `scene.fbx`, `scene.glb`, and the in-between files `site3d.json`
and `scene.json`.

## Good to know

- The modelled area is kept level; the real terrain rises or falls beyond it. A steep site needs more work.
- OpenStreetMap is as good as the people who mapped the place: buildings without `building:levels` get a guess
  (houses 2 floors, the rest 3). Fix floors in `site.json`.
- The street look comes from a real street design tool (NACTO / MUTCD widths and markings); junctions are found
  where streets cross or meet.
- Map data (c) OpenStreetMap contributors (ODbL). Terrain Tiles: Mapzen, SRTM (NASA), on AWS.
  Forma: github.com/wrong-nebula/forma (GPL-3.0). See NOTICE.md.
