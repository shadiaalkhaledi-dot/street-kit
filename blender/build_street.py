"""Blender side (runs inside Blender, no window needed):

    blender --background --factory-startup --python blender/build_street.py -- scene.json out_folder [--fast]

Builds the scene from scene.json (tools/make_scene.py): one mesh per material in collections Site (streets, curbs,
paint, plot, parks), Context (the buildings round the site), Building (your massing, or your Forma GLB), street props
(trees, cars, street lights, signals), the ground (level, or the real terrain), sun and physical sky for the place and
time, and the cameras. Saves out_folder/scene.blend, renders each camera to out_folder/view-<id>.png, exports
out_folder/scene.fbx and scene.glb. --fast: small, quick previews.
"""
import json
import os
import sys

import bmesh
import bpy
from mathutils import Vector

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import blender_materials as bm_lib  # noqa: E402
import blender_scene as bs  # noqa: E402
import blender_views as bv  # noqa: E402

COLL = {"site": "Site", "context": "Context", "building": "Building"}


def add_piece(bm, piece):
    """Fill the outline (holes kept) at z0 and push it up by h."""
    z0, h = piece["z0"], piece["h"]
    edges = []
    for ring in [piece["outer"]] + piece["holes"]:
        verts = [bm.verts.new((x, y, z0)) for x, y in ring]
        edges += [bm.edges.new((verts[i], verts[(i + 1) % len(verts)])) for i in range(len(verts))]
    filled = bmesh.ops.triangle_fill(bm, use_beauty=True, use_dissolve=True, edges=edges)
    faces = [f for f in filled["geom"] if isinstance(f, bmesh.types.BMFace)]
    if not faces:
        return
    ext = bmesh.ops.extrude_face_region(bm, geom=faces)
    bmesh.ops.translate(bm, vec=Vector((0, 0, h)), verts=[v for v in ext["geom"] if isinstance(v, bmesh.types.BMVert)])


def build(scene):
    mats = {k: bm_lib.material(k, v) for k, v in scene["materials"].items()}
    colls = {}
    for name in ("Site", "Context", "Building"):
        colls[name] = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(colls[name])
    meshes = {}
    for piece in scene["pieces"]:
        where = COLL.get(piece["group"], "Site")
        bm = meshes.setdefault((where, piece["material"]), bmesh.new())
        try:
            add_piece(bm, piece)
        except Exception as err:  # one bad outline must not stop the model
            print("skipped a piece:", err)
    for (where, name), bm in meshes.items():
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm_lib.uv_world(bm)
        me = bpy.data.meshes.new(f"{where}-{name}")
        bm.to_mesh(me)
        bm.free()
        obj = bpy.data.objects.new(f"{where}-{name}", me)
        obj.data.materials.append(mats[name])
        colls[where].objects.link(obj)
    return colls


def ground(scene):
    """The ground under everything: the real terrain (heights round the site), or a level plane."""
    obj = bpy.data.objects.new("ground", bpy.data.meshes.new("ground"))
    bm = bmesh.new()
    t = scene.get("terrain")
    if t:
        n, st, H = t["n"], t["step"], t["h"]
        vs = [[bm.verts.new((t["x0"] + i * st, t["y0"] + j * st, H[j][i] - 0.32)) for i in range(n)] for j in range(n)]
        for j in range(n - 1):
            for i in range(n - 1):
                bm.faces.new((vs[j][i], vs[j][i + 1], vs[j + 1][i + 1], vs[j + 1][i]))
    else:
        bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=900)
        bmesh.ops.translate(bm, vec=Vector((0, 0, -0.32)), verts=bm.verts)
    bm_lib.uv_world(bm)
    bm.to_mesh(obj.data)
    bm.free()
    for p in obj.data.polygons:
        p.use_smooth = True
    obj.data.materials.append(bm_lib.material("ground", {"base": [150, 138, 116], "rough": 0.95, "texture": "render"}))
    bpy.context.scene.collection.objects.link(obj)


def my_model(path, look, colls):
    """Your own building from Forma (or anything else) as GLB / glTF / OBJ / FBX, set on the plot's centre, metres."""
    if not path or not os.path.exists(path):
        if path:
            print("model not found:", path)
        return
    before = set(bpy.data.objects)
    ext = os.path.splitext(path)[1].lower()
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".obj":
        bpy.ops.wm.obj_import(filepath=path, up_axis="Z", forward_axis="Y")
    elif ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        colls["Building"].objects.link(o)
        if o.parent is None:
            o.location.x += look[0]
            o.location.y += look[1]
    print(f"your model: {len(new)} objects from {os.path.basename(path)}")


def render_settings(fast):
    scn = bpy.context.scene
    print("render device:", bs.cycles(16 if fast else 64))   # Cycles: works with or without a graphics card
    transforms = [v.identifier for v in scn.view_settings.bl_rna.properties["view_transform"].enum_items]
    for vt in ("AgX", "Filmic"):
        if vt in transforms:
            scn.view_settings.view_transform = vt
            break


def main():
    argv = sys.argv[sys.argv.index("--") + 1:]
    scene_path, out = argv[0], argv[1]
    fast = "--fast" in argv
    os.makedirs(out, exist_ok=True)
    scene = json.load(open(scene_path, encoding="utf-8"))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    colls = build(scene)
    ground(scene)
    my_model(scene.get("my_model"), scene.get("look", [0, 0, 0]), colls)
    if scene.get("props"):
        street = bpy.data.collections.new("Street props")
        bpy.context.scene.collection.children.link(street)
        print("props:", bm_lib.props(scene["props"], street))
    render_settings(fast)
    cams = scene.get("cameras") or []
    if fast:
        for v in cams:
            v["size"], v["samples"] = [960, 600], 16
    for v in cams:
        bv.camera(v)
    if cams:
        bpy.context.scene.camera = bv.camera(cams[0])
        bv.light(cams[0], None)
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(out, "scene.blend"))
    if "--no-render" not in argv:
        bv.render_all(cams, lambda vid: os.path.join(out, f"view-{vid}.png"))
        if cams:
            bpy.context.scene.camera = bv.camera(cams[0])
            bv.light(cams[0], None)
        bpy.ops.wm.save_mainfile()
    bpy.ops.export_scene.fbx(filepath=os.path.join(out, "scene.fbx"), object_types={"MESH"}, apply_unit_scale=True)
    try:
        bpy.ops.export_scene.gltf(filepath=os.path.join(out, "scene.glb"), export_format="GLB")
    except Exception as err:
        print("GLB export skipped:", err)
    print(f"BLENDER OK: {len(scene['pieces'])} pieces, {len(cams)} views -> {out}")


if __name__ == "__main__":
    main()
