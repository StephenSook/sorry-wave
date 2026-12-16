"""Export one table-top corner. Run with Blender in background mode, then -- --slug SLUG."""

import argparse
import math
import subprocess
import sys
from pathlib import Path

import bpy
import numpy as np

sys.dont_write_bytecode = True
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import scene
from model_output import publish_ar, publish_model

SCALE = 1 / 200
TEXTURE_SIZE = 512


def material(name, colour=None, image=None, *, ar=False):
    """Use a shared PBR surface for USD and plain GLB. Packed GLB stays unlit."""
    mat = bpy.data.materials.new(name)
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    shader = nodes.new("ShaderNodeBsdfPrincipled" if ar else "ShaderNodeBackground")
    base = shader.inputs["Base Color" if ar else "Color"]
    links.new(shader.outputs[0], nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
    if image is not None:
        tex = nodes.new("ShaderNodeTexImage")
        tex.image = image
        links.new(tex.outputs["Color"], base)
    else:
        base.default_value = (*scene.hex_linear(colour), 1.0)
    return mat


def ground(pts, box, ar):
    """Bake street returns into a square image, with north at the top."""
    street = pts[scene.street_level(pts)]
    if not len(street):
        raise ValueError("no street-level lidar")
    n = TEXTURE_SIZE
    # Splat each sample over a small disc. Average overlapping samples and leave gaps dark.
    px = n / box
    x, y = [(street[k] / 10.0 * px + n / 2).astype(int) for k in ("x", "y")]
    grey = scene.lidar_colours(street)[:, 1]
    radius = max(1, round(0.6 * n / math.sqrt(len(street))))
    total = np.zeros((n, n))
    count = np.zeros((n, n))
    for dy in range(-radius, radius + 1):
        for dx in range(-radius, radius + 1):
            if dx * dx + dy * dy > radius * radius:
                continue
            u, v = x + dx, y + dy
            keep = (0 <= u) & (u < n) & (0 <= v) & (v < n)
            np.add.at(total, (v[keep], u[keep]), grey[keep])
            np.add.at(count, (v[keep], u[keep]), 1)
    rgba = np.ones((n, n, 4), dtype=np.float32)
    rgba[:, :, :3] = np.where(count > 0, total / np.maximum(count, 1), 0.05)[:, :, None]
    image = bpy.data.images.new("Intensity", width=n, height=n, alpha=False)
    image.pixels.foreach_set(rgba.ravel())
    image.pack()

    bpy.ops.mesh.primitive_plane_add(size=box * SCALE)
    plane = bpy.context.object
    plane.name = "Ground"
    plane.data.materials.append(material("Lidar", image=image, ar=ar))


def roads(corner, ar):
    """Flat centre-line ribbons slightly above the plane to keep the surfaces separate."""
    vertices, faces = [], []
    for road in corner["roads"]:
        for line in scene.clip_to_disc(road["points"], scene.ROAD_FADE_M):
            for (x, y), (u, v) in zip(line, line[1:]):
                length = math.hypot(u - x, v - y)
                dx, dy = 0.18 * (y - v) / length, 0.18 * (u - x) / length
                faces.append(tuple(range(len(vertices), len(vertices) + 4)))
                vertices.extend([(x - dx, y - dy, 0.08), (u - dx, v - dy, 0.08),
                                 (u + dx, v + dy, 0.08), (x + dx, y + dy, 0.08)])
    if not faces:
        raise ValueError("no roads in the corner")
    mesh = bpy.data.meshes.new("Roads")
    mesh.from_pydata(np.asarray(vertices) * SCALE, [], faces)
    mesh.materials.append(material("Roads", "#858B96", ar=ar))
    bpy.context.collection.objects.link(bpy.data.objects.new("Roads", mesh))


def crashes(corner, ar):
    if corner["source"] not in ("nyc", "chicago"):
        return 0
    records, manifest = scene.load_records(corner["slug"])
    if not records:
        raise ValueError("missing crash records")
    marks, _, _, _ = scene.crash_layout(corner, records, manifest, scene.TIME_HEIGHT_M)
    if len(marks) != len(records):
        raise ValueError("incomplete crash layout")

    # Linked mesh data lets gltfpack combine these nodes into a single instanced draw.
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2, radius=0.42 * SCALE)
    first = bpy.context.object
    first.data.materials.append(material("Crashes", scene.ACCENT, ar=ar))
    if ar:
        # Repeat the sphere geometry at the measured positions in a single mesh.
        sphere = first.data
        vertices = np.array([v.co[:] for v in sphere.vertices])
        faces = np.array([p.vertices[:] for p in sphere.polygons])
        points = vertices + np.asarray(marks)[:, None, :] * SCALE
        indices = faces + np.arange(len(marks))[:, None, None] * len(vertices)
        sphere.clear_geometry()
        sphere.from_pydata(points.reshape(-1, 3), [], indices.reshape(-1, 3).tolist(),
                           shade_flat=False)
        first.name = "Crashes"
        return len(marks)
    for i, xyz in enumerate(marks):
        marker = first if i == 0 else bpy.data.objects.new("Crash", first.data)
        if i:
            bpy.context.collection.objects.link(marker)
        marker.location = tuple(a * SCALE for a in xyz)
    return len(marks)


def prepare(corner, ar):
    pts, meta = scene.load_lidar(corner["slug"])
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ground(pts, meta["box_m"], ar)
    roads(corner, ar)
    return crashes(corner, ar)


def build(corner, packed):
    count = prepare(corner, ar=False)
    raw = packed.with_name("raw-input.glb")
    result = bpy.ops.export_scene.gltf(filepath=str(raw), export_format="GLB", export_yup=True,
                                       export_animations=False, export_normals=False)
    if "FINISHED" not in result:
        raise RuntimeError("Blender export failed")
    subprocess.run(["npx", "-y", "gltfpack@1.3.0", "-cc", "-ce", "ext", "-vp", "16",
                    "-vt", "16", "-mi", "-km", "-i", str(raw), "-o", str(packed)], check=True)
    subprocess.run(["npx", "-y", "--package=gltf-validator@2.0.0-dev.3.10",
                    "--package=meshoptimizer@1.3.0", "node",
                    str(HERE / "validate.cjs"), str(packed), str(count)], check=True)


def build_ar(corner, plain, archive):
    count = prepare(corner, ar=True)
    result = bpy.ops.export_scene.gltf(filepath=str(plain), export_format="GLB",
                                       export_yup=True, export_animations=False)
    if "FINISHED" not in result:
        raise RuntimeError("plain GLB export failed")
    subprocess.run(["npx", "-y", "--package=gltf-validator@2.0.0-dev.3.10", "node",
                    str(HERE / "validate.cjs"), str(plain), str(count), "--plain"], check=True)
    result = bpy.ops.wm.usd_export(filepath=str(archive), convert_orientation=True,
                                   export_global_up_selection="Y", use_instancing=False,
                                   convert_scene_units="METERS", triangulate_meshes=True)
    if "FINISHED" not in result:
        raise RuntimeError("USDZ export failed")
    subprocess.run(["usdchecker", str(archive)], check=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--slug", required=True)
    parser.add_argument("--ar", action="store_true", help="Export a plain GLB and USDZ pair")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    try:
        if args.ar:
            paths = publish_ar(scene.ROOT, args.slug, build_ar)
        else:
            paths = [publish_model(scene.ROOT, args.slug, build)[0]]
    except Exception as exc:
        # Blender can otherwise return success after a Python exception.
        sys.exit(f"Export failed: {exc}")
    for path in paths:
        print(f"EXPORTED {path} ({path.stat().st_size} bytes)")
