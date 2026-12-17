"""Photoreal render setup for the 3D pipeline (runs inside Blender): Cycles path tracing, a Poly
Haven sky (HDRI) turned so its sun comes from the chosen direction, context buildings that cast no
shadow on ours, and Poly Haven models (trees, street lamps) placed as instances.
"""
import math
import os

import bpy

SUN_FROM_DEG = 12.0  # sun azimuth: degrees east of due south (south-south-east)


def hdri_world(path: str, strength: float = 1.0, sun_dir=None) -> dict:
    """World lit by the HDRI only; the sky is rotated so its sun stands at SUN_FROM_DEG, or toward sun_dir (a plan
    direction x, y toward the sun, from a view's date and time)."""
    import numpy as np

    img = bpy.data.images.load(path, check_existing=True)
    w, h = img.size
    px = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(px)
    lum = px[0::4] + px[1::4] + px[2::4]
    k = int(lum.argmax())
    u, v = ((k % w) + 0.5) / w, ((k // w) + 0.5) / h
    phi_img = (u - 0.5) * 2 * math.pi              # Blender equirect: atan2(dy, -dx)
    psi_env = math.pi - phi_img                     # plain azimuth of the sun in the image
    elevation = math.degrees((v - 0.5) * math.pi)
    a = math.radians(SUN_FROM_DEG)
    psi_target = math.atan2(-math.cos(a), math.sin(a))  # toward the sun: south, a little east
    if sun_dir is not None:
        psi_target = math.atan2(sun_dir[1], sun_dir[0])
    world = bpy.data.worlds.new("hdri sky")
    world.use_nodes = True
    nt = world.node_tree
    N, L = nt.nodes, nt.links
    coord = N.new("ShaderNodeTexCoord")
    mapping = N.new("ShaderNodeMapping")
    mapping.inputs["Rotation"].default_value = (0.0, 0.0, psi_env - psi_target)
    env = N.new("ShaderNodeTexEnvironment")
    env.image = img
    L.new(coord.outputs["Generated"], mapping.inputs["Vector"])
    L.new(mapping.outputs["Vector"], env.inputs["Vector"])
    bg = N["Background"]
    L.new(env.outputs["Color"], bg.inputs["Color"])
    bg.inputs["Strength"].default_value = strength
    bpy.context.scene.world = world
    return {"sun_elevation": round(elevation, 1), "rotation_deg": round(math.degrees(psi_env - psi_target), 1)}


def cycles(samples: int = 96) -> str:
    """Cycles on the graphics card when there is one (CUDA / OptiX), denoised."""
    scn = bpy.context.scene
    scn.render.engine = "CYCLES"
    device = "CPU"
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        for kind in ("OPTIX", "CUDA"):
            try:
                prefs.compute_device_type = kind
                prefs.get_devices()
                gpus = [d for d in prefs.devices if d.type == kind]
                if gpus:
                    for d in prefs.devices:
                        d.use = d.type == kind
                    scn.cycles.device = "GPU"
                    device = kind
                    break
            except TypeError:
                continue
    except Exception as err:
        print("GPU setup failed, CPU render:", err)
    scn.cycles.samples = samples
    scn.cycles.use_denoising = True
    scn.cycles.max_bounces = 6
    scn.cycles.transparent_max_bounces = 8
    scn.render.film_transparent = False
    return device


def no_context_shadows(prefix: str = "NEIGH") -> int:
    """Surrounding buildings stay in the picture but throw no shadow on the design."""
    n = 0
    for obj in bpy.data.objects:
        if prefix in obj.name:
            obj.visible_shadow = False
            n += 1
    return n


def import_asset(gltf_path: str, height: float):
    """Load a glTF model into its own hidden collection, scaled to `height` metres, base at 0.
    Returns the collection (to place as instances)."""
    name = os.path.splitext(os.path.basename(gltf_path))[0]
    coll = bpy.data.collections.new(f"asset {name}")
    bpy.context.scene.collection.children.link(coll)
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=gltf_path)
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        for c in list(o.users_collection):
            c.objects.unlink(o)
        coll.objects.link(o)
    bpy.context.view_layer.update()
    zs = [(o.matrix_world @ v.co).z for o in new if o.type == "MESH" for v in o.data.vertices]
    if zs:
        s = height / max(1e-6, max(zs) - min(zs))
        roots = [o for o in new if o.parent is None]
        for o in roots:
            o.scale = tuple(c * s for c in o.scale)
            o.location.z -= min(zs) * s
    bpy.context.view_layer.layer_collection.children[coll.name].exclude = True
    return coll


def place(coll, x: float, y: float, angle: float, scale: float, into) -> None:
    e = bpy.data.objects.new(f"{coll.name} @", None)
    e.instance_type = "COLLECTION"
    e.instance_collection = coll
    e.location = (x, y, 0.0)
    e.rotation_euler = (0.0, 0.0, angle)
    e.scale = (scale, scale, scale)
    into.objects.link(e)
