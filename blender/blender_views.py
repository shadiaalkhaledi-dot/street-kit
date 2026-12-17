"""Blender side of the camera views (runs inside Blender; views come from views3d.for_blender via scene.json "cameras").

Per view: a camera named "view <id>" (all of them stay in the .blend, so Adel can switch cameras there), the sun and
sky for the view's date and time, the picture size and quality, what context shows, and a render.

Skies:
  sun       Blender's physical sky (sky texture) with the sun lamp at the view's sun direction and height
  photo     the Poly Haven partly-cloudy sky (HDRI) turned so its sun comes from the view's sun direction (its height
            is the photo's own)
  overcast  a flat grey-blue sky, no sun lamp: soft light, no hard shadows
"""
import math
import os

import bpy

SUN_ENERGY = 4.5            # W/m² on the sun lamp under the physical sky (Cycles, AgX, exposure below)
SKY_STRENGTH = 0.22         # physical sky (sun disc off: the lamp casts the shadows)
EXPOSURE = {"sun": -0.6, "photo": -0.3, "overcast": 0.4}
SENSOR = 36.0               # mm, full frame: the lens numbers mean what they do on a camera


def _world(name):
    w = bpy.data.worlds.get(name) or bpy.data.worlds.new(name)
    w.use_nodes = True
    return w


def _sun_lamp():
    obj = bpy.data.objects.get("sun")
    if obj is None or obj.type != "LIGHT":
        lamp = bpy.data.lights.new("sun", "SUN")
        obj = bpy.data.objects.new("sun", lamp)
        bpy.context.scene.collection.objects.link(obj)
    obj.data.color = (1.0, 0.93, 0.82)
    obj.data.angle = math.radians(1.5)
    return obj


def _physical_sky(world, el_deg, rot_deg):
    nt = world.node_tree
    for n in [n for n in nt.nodes if n.type not in ("BACKGROUND", "OUTPUT_WORLD")]:
        nt.nodes.remove(n)
    bg = nt.nodes["Background"]
    try:
        sky = nt.nodes.new("ShaderNodeTexSky")
        for kind in ("MULTIPLE_SCATTERING", "NISHITA", "HOSEK_WILKIE"):
            try:
                sky.sky_type = kind
                break
            except TypeError:
                continue
        if hasattr(sky, "sun_elevation"):
            sky.sun_elevation = math.radians(el_deg)
            sky.sun_rotation = math.radians(rot_deg)
            sky.sun_disc = False
        elif hasattr(sky, "sun_direction"):
            a, e = math.radians(rot_deg), math.radians(el_deg)
            sky.sun_direction = (math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))
        nt.links.new(sky.outputs["Color"], bg.inputs["Color"])
        bg.inputs["Strength"].default_value = SKY_STRENGTH
    except Exception as err:  # very old Blender: a plain blue sky
        print("sky texture not available:", err)
        bg.inputs["Color"].default_value = (0.52, 0.68, 0.90, 1)
        bg.inputs["Strength"].default_value = 0.8


def light(view, hdri_path):
    """Sun and sky for one view."""
    scn = bpy.context.scene
    sun = view["sun"]
    el, rot = sun["light_elevation"], sun["rotation"]
    lamp = _sun_lamp()
    lamp.rotation_euler = (math.radians(90 - el), 0.0, math.radians(rot))
    sky = view.get("sky", "sun")
    if sky == "photo" and hdri_path and os.path.exists(hdri_path):
        import blender_scene as bs
        bs.hdri_world(hdri_path, 1.0, sun_dir=sun["dir"])
        lamp.hide_render = True
    elif sky == "overcast":
        w = _world("overcast sky")
        nt = w.node_tree
        for n in [n for n in nt.nodes if n.type not in ("BACKGROUND", "OUTPUT_WORLD")]:
            nt.nodes.remove(n)
        nt.nodes["Background"].inputs["Color"].default_value = (0.78, 0.81, 0.86, 1)
        nt.nodes["Background"].inputs["Strength"].default_value = 1.2
        scn.world = w
        lamp.hide_render = True
    else:
        sky = "sun"
        w = _world("physical sky")
        _physical_sky(w, el, rot)
        scn.world = w
        lamp.hide_render = False
        lamp.data.energy = SUN_ENERGY
    scn.view_settings.exposure = EXPOSURE.get(sky, -0.3)


def camera(view):
    """Camera "view <id>": lens, full-frame sensor; straight verticals = level camera + vertical shift onto the target."""
    scn = bpy.context.scene
    name = f"view {view['id']}"
    obj = bpy.data.objects.get(name)
    if obj is None:
        cam = bpy.data.cameras.new(name)
        obj = bpy.data.objects.new(name, cam)
        scn.collection.objects.link(obj)
    cam = obj.data
    cam.lens = float(view["lens"])
    cam.sensor_width = SENSOR
    cam.sensor_fit = "AUTO"
    cam.clip_end = 2000.0
    ex, ey, ez = view["eye"]
    tx, ty, tz = view["target"]
    obj.location = (ex, ey, ez)
    dx, dy, dz = tx - ex, ty - ey, tz - ez
    flat = math.hypot(dx, dy) or 1e-6
    yaw = math.atan2(dy, dx) - math.pi / 2           # camera looks along its -Z; +Y of the picture is up
    if view.get("straight", True):
        obj.rotation_euler = (math.pi / 2, 0.0, yaw)
        cam.shift_y = max(-0.6, min(0.6, cam.lens * dz / (flat * SENSOR)))
        cam.shift_x = 0.0
    else:
        pitch = math.atan2(dz, flat)
        obj.rotation_euler = (math.pi / 2 + pitch, 0.0, yaw)
        cam.shift_y = 0.0
    return obj


def context(view):
    """Show or hide the neighbours, trees and cars."""
    c = view.get("context") or {}
    want = {"NEIGH": c.get("neighbours", True), "tree": c.get("trees", True), "palm": c.get("trees", True),
            "car": c.get("cars", True)}
    for o in bpy.data.objects:
        root = o
        while root.parent is not None:
            root = root.parent
        for key, on in want.items():
            if (key == "NEIGH" and key in o.name) or (key != "NEIGH" and root.name.startswith(key + " ")):
                o.hide_render = not on


def render_all(views, out_for, hdri_path=None, base_samples=None):
    """Render each view to out_for(view id); returns [(id, path)]."""
    scn = bpy.context.scene
    done = []
    for v in views:
        scn.camera = camera(v)
        light(v, hdri_path)
        context(v)
        w, h = v["size"]
        scn.render.resolution_x, scn.render.resolution_y = int(w), int(h)
        scn.render.resolution_percentage = int(v.get("scale", 100))
        if scn.render.engine == "CYCLES":
            scn.cycles.samples = int(base_samples or v.get("samples", 128))
        path = out_for(v["id"])
        scn.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print(f"VIEW OK {v['id']}: lens {v['lens']} mm, {v['sky']} sky, sun {v['sun']['azimuth']}° / "
              f"{v['sun']['elevation']}° ({v['sun']['when']}) -> {os.path.basename(path)}")
        done.append((v["id"], path))
    return done
