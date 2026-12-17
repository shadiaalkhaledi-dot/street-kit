"""Blender materials, world-space UVs and street props for the 3D pipeline (runs inside Blender).

material(name, d): a node material from a library definition (materials3d.resolve): base colour,
roughness, metal, glass, and a procedural texture (stone / brick / pavers: Brick Texture at the
real tile size; render, asphalt, grass: noise; wood: waves). UVs are world metres (box projection
by face direction), so a 0.60 x 0.30 stone is 0.60 x 0.30 m on every wall.
"""
import math

import bmesh
import bpy
from mathutils import Vector


def _rgb(c, k=1.0):
    return (min(c[0] * k / 255, 1), min(c[1] * k / 255, 1), min(c[2] * k / 255, 1), 1.0)


ASSETS = {"dir": None}  # set by blender_build from the scene (CAD/Assets/polyhaven)


def _photo_maps(N, L, d, uv):
    """Image maps of a Poly Haven texture at its real size: (colour, roughness, normal) outputs."""
    import os
    folder = os.path.join(ASSETS["dir"] or "", d["photo"])
    if not ASSETS["dir"] or not os.path.isdir(folder):
        return None
    files = os.listdir(folder)

    def load(key, colour):
        f = next((x for x in files if key in x), None)
        if not f:
            return None
        node = N.new("ShaderNodeTexImage")
        node.image = bpy.data.images.load(os.path.join(folder, f), check_existing=True)
        if not colour:
            node.image.colorspace_settings.name = "Non-Color"
        return node

    mapping = N.new("ShaderNodeMapping")
    s = 1.0 / d.get("photo_size", 2.0)
    mapping.inputs["Scale"].default_value = (s, s, s)
    L.new(uv.outputs["UV"], mapping.inputs["Vector"])
    out = {}
    for key, colour, name in (("diff", True, "colour"), ("rough", False, "rough"), ("nor_gl", False, "normal")):
        node = load(key, colour)
        if node:
            L.new(mapping.outputs["Vector"], node.inputs["Vector"])
            out[name] = node
    if "normal" in out:
        nmap = N.new("ShaderNodeNormalMap")
        nmap.inputs["Strength"].default_value = 0.6
        L.new(out["normal"].outputs["Color"], nmap.inputs["Color"])
        out["normal"] = nmap
    return out


def _mix_rgb(N, L, a, b, fac, mode="MIX"):
    """Colour mix that works across Blender versions (ShaderNodeMix in RGBA mode)."""
    node = N.new("ShaderNodeMix")
    node.data_type = "RGBA"
    node.blend_type = mode
    node.inputs[0].default_value = fac
    sock_a, sock_b = node.inputs[6], node.inputs[7]
    if isinstance(a, tuple):
        sock_a.default_value = a
    else:
        L.new(a, sock_a)
    if isinstance(b, tuple):
        sock_b.default_value = b
    else:
        L.new(b, sock_b)
    return node.outputs[2]


def _window_grid(N, L, nt, bsdf, uv, g):
    """Windows painted into a massing block's walls (not its roof): a grid of dark glass
    openings in the render. Two shaders mixed by the grid mask x how upright the face is."""
    brick = N.new("ShaderNodeTexBrick")
    brick.offset = 0.0
    brick.inputs["Scale"].default_value = 1.0
    brick.inputs["Brick Width"].default_value = g.get("w", 2.6)
    brick.inputs["Row Height"].default_value = g.get("h", 3.1)
    brick.inputs["Mortar Size"].default_value = g.get("gap", 0.85) / 2
    L.new(uv.outputs["UV"], brick.inputs["Vector"])
    geo = N.new("ShaderNodeNewGeometry")
    sep = N.new("ShaderNodeSeparateXYZ")
    L.new(geo.outputs["Normal"], sep.inputs["Vector"])
    upright = N.new("ShaderNodeMath")
    upright.operation = "ABSOLUTE"
    L.new(sep.outputs["Z"], upright.inputs[0])
    wall_side = N.new("ShaderNodeMath")
    wall_side.operation = "LESS_THAN"
    wall_side.inputs[1].default_value = 0.5
    L.new(upright.outputs[0], wall_side.inputs[0])
    opening = N.new("ShaderNodeMath")  # brick (not mortar) on an upright face = a window
    opening.operation = "SUBTRACT"
    opening.inputs[0].default_value = 1.0
    L.new(brick.outputs["Fac"], opening.inputs[1])
    mask = N.new("ShaderNodeMath")
    mask.operation = "MULTIPLY"
    L.new(opening.outputs[0], mask.inputs[0])
    L.new(wall_side.outputs[0], mask.inputs[1])
    win = N.new("ShaderNodeBsdfPrincipled")
    win.inputs["Base Color"].default_value = _rgb(g.get("glass", [58, 70, 84]))
    win.inputs["Roughness"].default_value = 0.08
    win.inputs["Metallic"].default_value = 0.35
    mix = N.new("ShaderNodeMixShader")
    out = N.get("Material Output")
    L.new(mask.outputs[0], mix.inputs["Fac"])
    L.new(bsdf.outputs["BSDF"], mix.inputs[1])
    L.new(win.outputs["BSDF"], mix.inputs[2])
    L.new(mix.outputs["Shader"], out.inputs["Surface"])


def material(name: str, d: dict):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nt = mat.node_tree
    N, L = nt.nodes, nt.links
    bsdf = N.get("Principled BSDF")
    base = d.get("base", [200, 200, 200])
    bsdf.inputs["Base Color"].default_value = _rgb(base)
    bsdf.inputs["Roughness"].default_value = d.get("rough", 0.6)
    bsdf.inputs["Metallic"].default_value = d.get("metal", 0.0)
    if d.get("emit"):  # lit panel (shop ceilings)
        for key in ("Emission Color", "Emission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = _rgb(base)
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = d["emit"]
        return mat
    if d.get("translucent"):  # sheer fabric: light comes through, soft
        for key in ("Transmission Weight", "Transmission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = d["translucent"]
        bsdf.inputs["Roughness"].default_value = 0.9
        return mat
    glass = d.get("glass", 0.0)
    if glass:
        for key in ("Transmission Weight", "Transmission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = glass
        bsdf.inputs["IOR"].default_value = 1.5
        return mat
    tex = d.get("texture", "none")
    if d.get("metal", 0) > 0.5 and not d.get("photo"):
        return mat
    uv = N.new("ShaderNodeTexCoord")
    colour = None   # an output socket feeding Base Color
    height = None   # an output feeding a bump
    if tex in ("stone", "brick", "pavers"):
        tw, th = d.get("tile", [0.6, 0.3])
        brick = N.new("ShaderNodeTexBrick")
        brick.offset = 0.0 if tex == "pavers" else 0.5
        brick.inputs["Scale"].default_value = 1.0
        brick.inputs["Brick Width"].default_value = tw
        brick.inputs["Row Height"].default_value = th
        brick.inputs["Mortar Size"].default_value = 0.010 if tex == "brick" else 0.004
        brick.inputs["Color1"].default_value = _rgb(base, 1.03)
        brick.inputs["Color2"].default_value = _rgb(base, 0.95)
        brick.inputs["Mortar"].default_value = _rgb(d.get("joint", [max(c - 25, 0) for c in base]))
        L.new(uv.outputs["UV"], brick.inputs["Vector"])
        colour, height = brick.outputs["Color"], brick.outputs["Fac"]
    elif tex == "checker":  # painted kerb: alternating colours
        chk = N.new("ShaderNodeTexChecker")
        chk.inputs["Scale"].default_value = 1.0 / d.get("tile", [0.5])[0]
        chk.inputs["Color1"].default_value = _rgb(base)
        chk.inputs["Color2"].default_value = _rgb(d.get("alt", [30, 30, 30]))
        L.new(uv.outputs["UV"], chk.inputs["Vector"])
        colour = chk.outputs["Color"]
    elif tex in ("render", "asphalt", "grass", "wood", "noise"):
        noise = N.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = {"render": 6.0, "asphalt": 40.0, "grass": 18.0}.get(tex, 8.0)
        noise.inputs["Detail"].default_value = 8.0
        ramp = N.new("ShaderNodeValToRGB")
        spread = {"render": (0.97, 1.02), "asphalt": (0.85, 1.12), "grass": (0.75, 1.20), "wood": (0.85, 1.12)}.get(tex, (0.95, 1.05))
        ramp.color_ramp.elements[0].color = _rgb(base, spread[0])
        ramp.color_ramp.elements[1].color = _rgb(base, spread[1])
        if tex == "wood":
            wave = N.new("ShaderNodeTexWave")
            wave.inputs["Scale"].default_value = 6.0
            wave.inputs["Distortion"].default_value = 4.0
            L.new(uv.outputs["UV"], wave.inputs["Vector"])
            L.new(wave.outputs["Fac"], ramp.inputs["Fac"])
        else:
            L.new(uv.outputs["UV"], noise.inputs["Vector"])
            L.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        colour, height = ramp.outputs["Color"], noise.outputs["Fac"]
    photo = _photo_maps(N, L, d, uv) if d.get("photo") else None
    if photo:  # real surface detail over the controlled colour
        mixf = d.get("photo_mix", 0.3)
        base_col = colour if colour is not None else _rgb(base)
        mode = "OVERLAY" if tex in ("stone", "brick") else "MIX"
        if "colour" in photo:
            colour = _mix_rgb(N, L, base_col, photo["colour"].outputs["Color"], mixf, mode)
        if "rough" in photo:
            r = N.new("ShaderNodeMapRange")
            r.inputs["To Min"].default_value = max(0.0, d.get("rough", 0.6) - 0.2)
            r.inputs["To Max"].default_value = min(1.0, d.get("rough", 0.6) + 0.2)
            L.new(photo["rough"].outputs["Color"], r.inputs["Value"])
            L.new(r.outputs["Result"], bsdf.inputs["Roughness"])
    if colour is not None:
        L.new(colour, bsdf.inputs["Base Color"])
    if d.get("windows"):
        _window_grid(N, L, nt, bsdf, uv, d["windows"])
    normal = photo.get("normal") if photo else None
    if height is not None:
        bump = N.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = {"stone": 0.25, "brick": 0.25, "pavers": 0.25,
                                                 "render": 0.06, "asphalt": 0.2, "grass": 0.35}.get(tex, 0.1)
        L.new(height, bump.inputs["Height"])
        if normal is not None:
            L.new(normal.outputs["Normal"], bump.inputs["Normal"])
        L.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    elif normal is not None:
        L.new(normal.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def uv_world(bm) -> None:
    """Box projection in metres: each face gets the two world axes it faces."""
    layer = bm.loops.layers.uv.verify()
    for f in bm.faces:
        n = f.normal
        ax, ay, az = abs(n.x), abs(n.y), abs(n.z)
        for loop in f.loops:
            co = loop.vert.co
            if az >= ax and az >= ay:
                loop[layer].uv = (co.x, co.y)
            elif ax >= ay:
                loop[layer].uv = (co.y, co.z)
            else:
                loop[layer].uv = (co.x, co.z)


# ------------------------------------------------------------------------------------ props
def _mesh_obj(name, build, mat):
    bm = bmesh.new()
    build(bm)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    for p in me.polygons:
        p.use_smooth = True
    return bpy.data.objects.new(name, me)


def _cyl(r, h, z0=0.0, seg=10):
    def build(bm):
        bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=r, radius2=r, depth=h)
        bmesh.ops.translate(bm, vec=Vector((0, 0, z0 + h / 2)), verts=bm.verts)
    return build


def _box(lx, ly, lz, x=0.0, y=0.0, z=0.0):
    def build(bm):
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector((lx, ly, lz)), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((x, y, z + lz / 2)), verts=bm.verts)
    return build


def _sphere(r, z, squash=1.0, x=0.0, y=0.0):
    def build(bm):
        bmesh.ops.create_icosphere(bm, subdivisions=2, radius=r)
        bmesh.ops.scale(bm, vec=Vector((1, 1, squash)), verts=bm.verts)
        bmesh.ops.translate(bm, vec=Vector((x, y, z)), verts=bm.verts)
    return build


def _car_body(lx, ly, lz, z, bevel, taper=1.0, dx=0.0):
    def build(bm):
        bmesh.ops.create_cube(bm, size=1.0)
        bmesh.ops.scale(bm, vec=Vector((lx, ly, lz)), verts=bm.verts)
        if taper != 1.0:  # roof narrower than the waist: sloped windscreen and rear glass
            for v in bm.verts:
                if v.co.z > 0:
                    v.co.x *= taper
                    v.co.y *= 0.92
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=3, affect="EDGES")
        bmesh.ops.translate(bm, vec=Vector((dx, 0, z + lz / 2)), verts=bm.verts)
    return build


def _palm_crown(n=13, length=2.9, width=0.42, droop=0.9):
    """Palm fronds: thin curved strips radiating from the crown and drooping."""
    def build(bm):
        for k in range(n):
            a = 2 * math.pi * k / n + (0.2 if k % 2 else 0.0)
            ca, sa = math.cos(a), math.sin(a)
            rise = 0.35 if k % 2 else 0.15
            left, right = [], []
            for i in range(7):
                t = i / 6
                r = t * length
                z = rise * t - droop * t * t
                w = width * math.sin(math.pi * min(1.0, t * 1.1)) + 0.02
                px, py = ca * r, sa * r
                left.append(bm.verts.new((px - sa * w / 2, py + ca * w / 2, z)))
                right.append(bm.verts.new((px + sa * w / 2, py - ca * w / 2, z)))
            for i in range(6):
                bm.faces.new((left[i], right[i], right[i + 1], left[i + 1]))
    return build


def props(scene_props, collection) -> dict:
    """Street props. Big trees and street lamps: Poly Haven models when downloaded (instances);
    small kerb trees, palms and cars: built here. One template per kind, copies everywhere."""
    import os

    import blender_scene as bs

    bark = material("bark", {"base": [92, 70, 52], "rough": 0.9, "texture": "render"})
    leaf = material("leaves", {"base": [70, 108, 52], "rough": 0.85, "texture": "grass"})
    leaf2 = material("leaves 2", {"base": [92, 124, 60], "rough": 0.85, "texture": "grass"})
    palm_leaf = material("palm leaves", {"base": [78, 112, 50], "rough": 0.7})
    palm_bark = material("palm bark", {"base": [122, 100, 74], "rough": 0.95, "texture": "render"})
    pole = material("lamp post", {"base": [60, 62, 66], "rough": 0.4, "metal": 1.0})
    lamp = material("lamp", {"base": [250, 244, 220], "rough": 0.3})
    glass = material("car glass", {"base": [40, 52, 64], "rough": 0.04, "glass": 0.35, "metal": 0.3})
    tyre = material("tyre", {"base": [22, 22, 22], "rough": 0.85})
    rim = material("rim", {"base": [190, 192, 196], "rough": 0.25, "metal": 1.0})
    head = material("headlight", {"base": [250, 250, 240], "rough": 0.1})
    tail = material("taillight", {"base": [170, 20, 20], "rough": 0.2})
    assets = ASSETS["dir"]
    big_tree = street_lamp = None
    if assets:
        tree_gltf = os.path.join(assets, "island_tree_01", "island_tree_01_1k.gltf")
        lamp_gltf = os.path.join(assets, "street_lamp_01", "street_lamp_01_1k.gltf")
        # (the Poly Haven olive tree was dropped: Adel prefers the round procedural trees)
        # (the Poly Haven lamp is a period lantern: our modern pole suits a Sana'a street)
    templates = {
        "tree": [_mesh_obj("trunk", _cyl(0.13, 2.8), bark),
                 _mesh_obj("crown", _sphere(1.6, 4.0, 0.85), leaf),
                 _mesh_obj("crown lump 1", _sphere(1.05, 4.3, 0.9, 0.95, 0.35), leaf2),
                 _mesh_obj("crown lump 2", _sphere(1.0, 4.2, 0.9, -0.75, 0.75), leaf),
                 _mesh_obj("crown lump 3", _sphere(0.95, 4.4, 0.9, -0.3, -0.95), leaf2),
                 _mesh_obj("crown top", _sphere(1.1, 5.1, 0.8), leaf2)],
        "palm": [_mesh_obj("palm trunk", lambda bm: (bmesh.ops.create_cone(
                     bm, cap_ends=True, segments=10, radius1=0.24, radius2=0.16, depth=6.8),
                     bmesh.ops.translate(bm, vec=Vector((0, 0, 3.4)), verts=bm.verts)), palm_bark),
                 _mesh_obj("palm crown", lambda bm: (_palm_crown()(bm),
                     bmesh.ops.translate(bm, vec=Vector((0, 0, 6.8)), verts=bm.verts)), palm_leaf)],
        "light": [_mesh_obj("pole", _cyl(0.07, 7.0), pole),
                  _mesh_obj("arm", _box(1.4, 0.08, 0.08, 0.7, 0, 6.9), pole),
                  _mesh_obj("lamp head", _box(0.6, 0.25, 0.12, 1.35, 0, 6.8), lamp)],
    }
    # traffic signal and stop sign (Step 3D.3, at the junctions Adel set in the app): they face +x, the
    # oncoming traffic. Signal head 3 lamps on a 3.6 m pole (MUTCD 4D.15: 8 ft min. to the bottom of the
    # head on a pedestal); stop sign a 0.75 m octagon at 2.1 m (MUTCD 2A.18 / 2B.05).
    housing = material("signal housing", {"base": [30, 32, 34], "rough": 0.5})
    red = material("signal red", {"base": [200, 30, 24], "rough": 0.3, "emit": 2.0})
    amber = material("signal amber", {"base": [70, 52, 10], "rough": 0.3})
    green = material("signal green", {"base": [14, 60, 30], "rough": 0.3})
    sign_red = material("stop sign", {"base": [178, 24, 28], "rough": 0.45})

    def _octagon(r, x, z):
        def build(bm):
            vs = [bm.verts.new((x, r * math.cos(math.pi / 8 + k * math.pi / 4), z + r * math.sin(math.pi / 8 + k * math.pi / 4))) for k in range(8)]
            bm.faces.new(vs)
            bmesh.ops.solidify(bm, geom=list(bm.faces), thickness=0.02)
        return build
    templates["signal"] = [_mesh_obj("signal pole", _cyl(0.08, 3.6), pole),
                           _mesh_obj("signal head", _box(0.28, 0.36, 1.0, 0.12, 0, 3.6), housing)] + [
        _mesh_obj(f"signal {n}", _sphere(0.11, 3.6 + zz, 1.0, 0.27, 0), m_)
        for n, zz, m_ in (("red", 0.82, red), ("amber", 0.5, amber), ("green", 0.18, green))]
    templates["stop"] = [_mesh_obj("sign pole", _cyl(0.035, 2.5), pole),
                         _mesh_obj("stop plate", _octagon(0.375, 0.05, 2.5), sign_red)]
    count = {}
    car_parts = {}
    for p in scene_props:
        kind, s = p["type"], p.get("size", 1.0)
        count[kind] = count.get(kind, 0) + 1
        if kind == "tree" and big_tree is not None:  # every tree the real (olive) model
            bs.place(big_tree, p["x"], p["y"], (p["x"] * 7.3 + p["y"] * 3.1) % 6.28,
                     s * (0.95 if s >= 1.0 else 0.78), collection)
            continue
        if kind == "car":
            key = tuple(p.get("colour", [180, 180, 180]))
            if key not in car_parts:
                paint = material(f"car paint {key}", {"base": list(key), "rough": 0.18, "metal": 0.55})
                parts = [_mesh_obj("car body", _car_body(4.35, 1.80, 0.62, 0.32, 0.16), paint),
                         _mesh_obj("car cabin", _car_body(2.30, 1.62, 0.56, 0.90, 0.10, 0.78, -0.15), glass),
                         _mesh_obj("car headlights", _box(0.06, 1.4, 0.12, 2.17, 0, 0.72), head),
                         _mesh_obj("car taillights", _box(0.06, 1.4, 0.12, -2.17, 0, 0.74), tail)]
                for wx in (-1.38, 1.38):
                    for wy in (-0.82, 0.82):
                        for r, w, m_ in ((0.33, 0.22, tyre), (0.21, 0.235, rim)):
                            wh = _mesh_obj("wheel", _cyl(r, w, -w / 2, 16), m_)
                            wh.rotation_euler = (math.pi / 2, 0, 0)
                            wh.location = (wx, wy, 0.33)
                            parts.append(wh)
                car_parts[key] = parts
            parts = car_parts[key]
        else:
            parts = templates[kind]
        root = bpy.data.objects.new(f"{kind} {count[kind]}", None)
        root.location = (p["x"], p["y"], p.get("z", 0.0))  # cars in drawn parking lanes stand on the road (-0.14)
        root.rotation_euler = (0, 0, p.get("angle", 0.0))
        root.scale = (s, s, s)
        collection.objects.link(root)
        for part in parts:
            o = part.copy()  # linked copy: shares the mesh
            o.parent = root
            collection.objects.link(o)
    return count
