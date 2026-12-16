"""Render one Sorry Wave corner as a still with Blender, from the same data files the site uses.

Run headless from the repo root (arguments after the lone "--" belong to this script):

    /Applications/Blender.app/Contents/MacOS/Blender -b -P blender/scene.py -- \
        --slug chi-halsted-roosevelt --out docs/images/render-chi-halsted-roosevelt.png \
        --size 2400x1350

What it draws, all in the corner's local metres (x east, y north, from the corner centre):
- data/lidar/<slug>.bin: every USGS 3DEP point as a small dot. Street level in greys by return
  intensity, so painted crosswalk stripes show: class 2 ground, plus points of other
  non-vegetation classes within 0.5 m of the ground height (the NYC tiles file street points
  under class 17). Vegetation (classes 3, 4, 5) in dim green by height; the rest dim blue-grey.
- data/corners/<slug>.json: each OpenStreetMap road line as a thin line on the ground, fading
  out between 40 m and 50 m from the centre.
- data/snapshots/<slug>/records.json, when the repo holds it: each crash record as a small
  accent-yellow dot at its spot, raised to the height of its date across the record window, the
  way the site's time machine does. Records share a spot by the 2D drawing's spot rule
  (src/corner/geometry.ts), so a spot's records stand in one column, with a faint thread from
  the floor to its newest record.
- A dashed circle at the 40 m radius the crash records are kept within.

It checks the lidar file against the byte count and sha256 in data/lidar/<slug>.json, and the
records against the count and sha256 in the snapshot manifest, and stops on any mismatch. It
draws nothing that is not in those files.
"""

import argparse
import hashlib
import json
import math
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector

ROOT = Path(__file__).resolve().parent.parent

ACCENT = "#FFD21F"
BACKGROUND = "#06080D"
# The site's time machine lifts the newest record to 82 m over a 40 m disc (HEIGHT in
# src/machine/glyphs.ts, branch cx-machine). The same scale is used here.
TIME_HEIGHT_M = 82.0
# The site's settled camera tilts 58 degrees from straight overhead, from the south (TILT in
# src/machine/camera.ts, branch cx-machine).
TILT_DEG = 58.0
DAY_MS = 86_400_000
# Road lines run past the 40 m circle and fade out by this distance from the centre.
ROAD_FADE_M = 50.0
# Non-vegetation points this close to the ground height are drawn as street (see street_level).
NEAR_GROUND_M = 0.5
# Line widths are set for a camera this far away and scaled with the real distance.
LINE_REF_DIST_M = 220.0

LIDAR_RECORD = np.dtype(
    [
        ("x", "<i2"),
        ("y", "<i2"),
        ("z", "<i2"),
        ("cls", "u1"),
        ("r", "u1"),
        ("g", "u1"),
        ("b", "u1"),
        ("intensity", "<u2"),
    ]
)
VEGETATION = (3, 4, 5)
GROUND = 2


# ---------------------------------------------------------------- arguments


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    p.add_argument("--slug", required=True, help="corner slug, as in data/corners/<slug>.json")
    p.add_argument("--out", required=True, help="PNG path to write")
    p.add_argument("--size", default="2400x1350", help="WIDTHxHEIGHT in pixels")
    p.add_argument("--engine", default="CYCLES", choices=["CYCLES", "EEVEE"])
    p.add_argument("--samples", type=int, default=96)
    p.add_argument("--azimuth", type=float, default=-20.0,
                   help="degrees the camera swings from due south (negative is toward the west)")
    p.add_argument("--fill", type=float, default=0.9,
                   help="share of the frame the drawing fills along its tighter side")
    p.add_argument("--lens", type=float, default=35.0, help="camera focal length in mm")
    p.add_argument("--time-height", type=float, default=TIME_HEIGHT_M,
                   help="metres the newest record rises to (the site uses 82)")
    p.add_argument("--no-crashes", action="store_true", help="draw roads and lidar only")
    a = p.parse_args(argv)
    m = re.fullmatch(r"(\d+)x(\d+)", a.size)
    if not m:
        p.error("--size must look like 2400x1350")
    a.width, a.height = int(m[1]), int(m[2])
    if not re.fullmatch(r"[a-z0-9-]+", a.slug):
        p.error("--slug may hold only a-z, 0-9 and -")
    return a


# ---------------------------------------------------------------- data


def load_json(path: Path):
    with path.open("rb") as f:
        return json.load(f)


def load_lidar(slug: str):
    meta = load_json(ROOT / "data" / "lidar" / f"{slug}.json")
    raw = (ROOT / "data" / "lidar" / f"{slug}.bin").read_bytes()
    if len(raw) != meta["bin_bytes"] or len(raw) % LIDAR_RECORD.itemsize:
        sys.exit(f"{slug}.bin is {len(raw)} bytes, its json says {meta['bin_bytes']}")
    if hashlib.sha256(raw).hexdigest() != meta["bin_sha256"]:
        sys.exit(f"{slug}.bin does not match the sha256 in its json")
    pts = np.frombuffer(raw, dtype=LIDAR_RECORD)
    if len(pts) != meta["points_written"]:
        sys.exit(f"{slug}.bin holds {len(pts)} points, its json says {meta['points_written']}")
    return pts, meta


def load_records(slug: str):
    """The committed crash records and their manifest, or (None, manifest) when not in the repo."""
    folder = ROOT / "data" / "snapshots" / slug
    manifest = load_json(folder / "manifest.json")
    path = folder / "records.json"
    if not manifest.get("records_in_repo") or not path.exists():
        return None, manifest
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != manifest["sha256"]:
        sys.exit(f"{slug} records.json does not match the sha256 in its manifest")
    records = json.loads(raw)
    if len(records) != manifest["row_count"]:
        sys.exit(f"{slug} records.json has {len(records)} rows, the manifest says "
                 f"{manifest['row_count']}")
    return records, manifest


# The local calendar day of a crash, by the rule in convex/localDate.ts (US rules since 2007).
STANDARD_OFFSET_H = {"America/New_York": -5, "America/Chicago": -6}


def zone_of_city(city: str) -> str:
    if re.search(r", (NY|GA)$", city):
        return "America/New_York"
    if re.search(r", IL$", city):
        return "America/Chicago"
    raise ValueError(f"no time zone for {city}")


def nth_sunday(year: int, month: int, n: int) -> int:
    first_weekday = (datetime(year, month, 1).weekday() + 1) % 7  # 0 = Sunday, as getUTCDay
    return 1 + ((7 - first_weekday) % 7) + (n - 1) * 7


def utc_ms(dt: datetime) -> int:
    return int(dt.replace(tzinfo=timezone.utc).timestamp() * 1000)


def local_day_ms(ms: int, zone: str) -> int:
    """UTC midnight of the calendar day at `ms` in `zone`, as the site places a record."""
    standard = STANDARD_OFFSET_H[zone]
    year = datetime.fromtimestamp(ms / 1000, tz=timezone.utc).year
    starts = utc_ms(datetime(year, 3, nth_sunday(year, 3, 2))) + (2 - standard) * 3_600_000
    ends = utc_ms(datetime(year, 11, nth_sunday(year, 11, 1))) + (2 - (standard + 1)) * 3_600_000
    offset = standard + (1 if starts <= ms < ends else 0)
    local = datetime.fromtimestamp((ms + offset * 3_600_000) / 1000, tz=timezone.utc)
    return utc_ms(datetime(local.year, local.month, local.day))


def parse_utc(text: str) -> int:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z", text):
        raise ValueError(f"not a UTC time to the second: {text!r}")
    return utc_ms(datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ"))


def day_ms(text: str) -> int:
    return utc_ms(datetime.strptime(text, "%Y-%m-%d"))


def spot_merge_m() -> float:
    """The 2D drawing's spot merge distance on a phone, read from src/corner/geometry.ts."""
    source = (ROOT / "src" / "corner" / "geometry.ts").read_text()

    def const(name):
        m = re.search(rf"const {name} = ([0-9.]+);", source)
        if not m:
            sys.exit(f"cannot find {name} in src/corner/geometry.ts")
        return float(m[1])

    px = const("PHONE_DRAWING_PX")
    return (2 * const("MARK_RADIUS_PX") + const("MARK_LINE_PX")) / (px / (2 * const("VIEW_HALF_M")))


def spots(points, merge_m):
    """groupSpots in src/corner/geometry.ts: exact positions busiest first, each joining the
    first spot already within merge_m metres. Returns (anchor x, anchor y, member indices)."""
    exact = {}
    for i, (x, y) in enumerate(points):
        exact.setdefault((x, y), []).append(i)
    busiest = sorted(exact.items(), key=lambda kv: (-len(kv[1]), kv[0][0], kv[0][1]))
    out = []
    for (x, y), members in busiest:
        home = next((s for s in out if math.hypot(s[0] - x, s[1] - y) < merge_m), None)
        if home:
            home[2].extend(members)
        else:
            out.append((x, y, list(members)))
    return out


# ---------------------------------------------------------------- colour


def srgb_to_linear(c):
    c = np.asarray(c, dtype=np.float64)
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def hex_linear(h: str):
    h = h.lstrip("#")
    return tuple(srgb_to_linear([int(h[i : i + 2], 16) / 255 for i in (0, 2, 4)]).tolist())


def street_level(pts):
    """Class 2 ground, plus any point of another non-vegetation class within NEAR_GROUND_M of
    the ground height: the NYC tiles put street-level points in class 17 as well as roofs."""
    cls = pts["cls"]
    near = np.abs(pts["z"] / 10.0) <= NEAR_GROUND_M
    return (cls == GROUND) | (near & ~np.isin(cls, VEGETATION))


def lidar_colours(pts):
    """Per point sRGB colour: street level grey by return intensity (so paint shows), vegetation
    green by height, everything else dim blue-grey by height."""
    n = len(pts)
    rgb = np.zeros((n, 3))
    z = pts["z"] / 10.0
    cls = pts["cls"]
    ground = street_level(pts)
    if ground.any():
        # The grey scale is set by the class 2 points alone, then applied to every street point.
        base = cls == GROUND if (cls == GROUND).any() else ground
        lo, hi = np.percentile(pts["intensity"][base], [2, 98])
        v = np.clip((pts["intensity"][ground] - lo) / max(hi - lo, 1), 0, 1) ** 1.25
        grey = 0.11 + 0.55 * v
        rgb[ground] = np.stack([grey * 0.97, grey, grey * 1.04], axis=1)
    veg = np.isin(cls, VEGETATION)
    if veg.any():
        h = np.clip(z[veg] / max(np.percentile(z[veg], 98), 1.0), 0, 1)
        k = 0.45 + 0.55 * h
        rgb[veg] = np.stack([0.10 * k, 0.33 * k, 0.17 * k], axis=1)
    rest = ~(ground | veg)
    if rest.any():
        h = np.clip(z[rest] / max(np.percentile(z[rest], 98), 1.0), 0, 1)
        k = 0.55 + 0.45 * h
        rgb[rest] = np.stack([0.15 * k, 0.17 * k, 0.23 * k], axis=1)
    return rgb


# ---------------------------------------------------------------- scene pieces


def emission_material(name, colour=None, strength=1.0, attribute=None, fade=None):
    """A flat, unlit colour. `fade=(r0, r1)` fades it out between r0 and r1 metres from the
    corner's vertical axis, so road lines run out into the dark instead of stopping."""
    mat = bpy.data.materials.new(name)
    if hasattr(mat, "use_nodes"):
        mat.use_nodes = True
    nodes, links = mat.node_tree.nodes, mat.node_tree.links
    nodes.clear()
    out = nodes.new("ShaderNodeOutputMaterial")
    em = nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = strength
    if attribute:
        attr = nodes.new("ShaderNodeAttribute")
        attr.attribute_name = attribute
        links.new(attr.outputs["Color"], em.inputs["Color"])
    else:
        em.inputs["Color"].default_value = (*colour, 1.0)
    if fade is None:
        links.new(em.outputs["Emission"], out.inputs["Surface"])
        return mat
    geo = nodes.new("ShaderNodeNewGeometry")
    split = nodes.new("ShaderNodeSeparateXYZ")
    flat = nodes.new("ShaderNodeCombineXYZ")
    length = nodes.new("ShaderNodeVectorMath")
    length.operation = "LENGTH"
    ramp = nodes.new("ShaderNodeMapRange")
    ramp.clamp = True
    ramp.inputs["From Min"].default_value, ramp.inputs["From Max"].default_value = fade
    ramp.inputs["To Min"].default_value, ramp.inputs["To Max"].default_value = 0.0, 1.0
    clear = nodes.new("ShaderNodeBsdfTransparent")
    mix = nodes.new("ShaderNodeMixShader")
    links.new(geo.outputs["Position"], split.inputs["Vector"])
    links.new(split.outputs["X"], flat.inputs["X"])
    links.new(split.outputs["Y"], flat.inputs["Y"])
    links.new(flat.outputs["Vector"], length.inputs[0])
    links.new(length.outputs["Value"], ramp.inputs["Value"])
    links.new(ramp.outputs["Result"], mix.inputs["Fac"])
    links.new(em.outputs["Emission"], mix.inputs[1])
    links.new(clear.outputs["BSDF"], mix.inputs[2])
    links.new(mix.outputs["Shader"], out.inputs["Surface"])
    return mat


def point_cloud(name, xyz, radius, material, colours_linear=None):
    """Vertices turned into a point cloud by geometry nodes, so the renderer draws spheres."""
    me = bpy.data.meshes.new(name)
    me.vertices.add(len(xyz))
    me.vertices.foreach_set("co", np.asarray(xyz, dtype=np.float32).ravel())
    if colours_linear is not None:
        rgba = np.concatenate([colours_linear, np.ones((len(xyz), 1))], axis=1)
        attr = me.attributes.new("col", "FLOAT_COLOR", "POINT")
        attr.data.foreach_set("color", rgba.astype(np.float32).ravel())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ng = bpy.data.node_groups.new(f"{name} points", "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    gin, gout = ng.nodes.new("NodeGroupInput"), ng.nodes.new("NodeGroupOutput")
    to_points = ng.nodes.new("GeometryNodeMeshToPoints")
    to_points.inputs["Radius"].default_value = radius
    set_mat = ng.nodes.new("GeometryNodeSetMaterial")
    set_mat.inputs["Material"].default_value = material
    ng.links.new(gin.outputs[0], to_points.inputs["Mesh"])
    ng.links.new(to_points.outputs["Points"], set_mat.inputs["Geometry"])
    ng.links.new(set_mat.outputs["Geometry"], gout.inputs[0])
    ob.modifiers.new("points", "NODES").node_group = ng
    return ob


def polyline_curve(name, lines, z, thickness, material):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = thickness
    cu.bevel_resolution = 2
    for line in lines:
        sp = cu.splines.new("POLY")
        sp.points.add(len(line) - 1)
        for p, (x, y) in zip(sp.points, line):
            p.co = (x, y, z, 1.0)
    cu.materials.append(material)
    ob = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def clip_to_disc(points, radius):
    """Split a polyline into the pieces that lie inside a disc around the centre."""
    pieces, cur = [], []
    for (x0, y0), (x1, y1) in zip(points, points[1:]):
        dx, dy = x1 - x0, y1 - y0
        a = dx * dx + dy * dy
        b = 2 * (x0 * dx + y0 * dy)
        c = x0 * x0 + y0 * y0 - radius * radius
        disc = b * b - 4 * a * c
        if a == 0 or disc <= 0:
            continue
        t0 = max(0.0, (-b - math.sqrt(disc)) / (2 * a))
        t1 = min(1.0, (-b + math.sqrt(disc)) / (2 * a))
        if t0 >= t1:
            if cur:
                pieces.append(cur)
                cur = []
            continue
        start = (x0 + t0 * dx, y0 + t0 * dy)
        end = (x0 + t1 * dx, y0 + t1 * dy)
        if not cur or t0 > 0:
            if cur:
                pieces.append(cur)
            cur = [start]
        cur.append(end)
        if t1 < 1:
            pieces.append(cur)
            cur = []
    if cur:
        pieces.append(cur)
    return [p for p in pieces if len(p) >= 2]


def dashed_circle(radius, dashes, duty):
    out = []
    for i in range(dashes):
        a0 = 2 * math.pi * i / dashes
        a1 = a0 + 2 * math.pi * duty / dashes
        out.append([(radius * math.cos(a0 + (a1 - a0) * k / 6),
                     radius * math.sin(a0 + (a1 - a0) * k / 6)) for k in range(7)])
    return out


# ---------------------------------------------------------------- camera and render


def place_camera(scene, frame_points, target, azimuth_deg, fill, lens):
    """A camera tilted TILT_DEG from overhead, swung azimuth_deg from south, framed so the
    projected drawing fills `fill` of the frame along its tighter side, centred by lens shift."""
    cam_data = bpy.data.cameras.new("camera")
    cam_data.lens = lens
    cam_data.sensor_fit = "HORIZONTAL"
    cam_data.clip_start = 1.0
    cam_data.clip_end = 5000.0
    cam = bpy.data.objects.new("camera", cam_data)
    scene.collection.objects.link(cam)
    scene.camera = cam
    polar = math.radians(TILT_DEG)
    az = math.radians(azimuth_deg)
    direction = Vector((math.sin(az) * math.sin(polar), -math.cos(az) * math.sin(polar),
                        math.cos(polar)))
    target = Vector(target)
    dist = 300.0
    for _ in range(40):
        cam.location = target + direction * dist
        cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()
        uv = [world_to_camera_view(scene, cam, Vector(p)) for p in frame_points]
        xs, ys = [p.x for p in uv], [p.y for p in uv]
        w, h = max(xs) - min(xs), max(ys) - min(ys)
        cx, cy = (max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2
        aspect = scene.render.resolution_x / scene.render.resolution_y
        cam_data.shift_x += (cx - 0.5)
        cam_data.shift_y += (cy - 0.5) / aspect
        scale = max(w / fill, h / fill)
        if abs(scale - 1) < 1e-4 and abs(cx - 0.5) < 1e-4 and abs(cy - 0.5) < 1e-4:
            break
        dist *= scale ** 0.9
    print(f"camera {dist:.1f} m from the target, lens {lens} mm, fills {max(w, h):.3f}")
    return dist


def setup_render(scene, args):
    scene.render.resolution_x, scene.render.resolution_y = args.width, args.height
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.image_settings.color_depth = "8"
    scene.render.image_settings.compression = 100
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0
    scene.render.film_transparent = False
    world = bpy.data.worlds.new("background")
    scene.world = world
    if hasattr(world, "use_nodes"):
        world.use_nodes = True
    bg = world.node_tree.nodes.get("Background") or world.node_tree.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (*hex_linear(BACKGROUND), 1.0)
    bg.inputs["Strength"].default_value = 1.0
    if not any(l.to_node.type == "OUTPUT_WORLD" for l in world.node_tree.links):
        out = world.node_tree.nodes.new("ShaderNodeOutputWorld")
        world.node_tree.links.new(bg.outputs["Background"], out.inputs["Surface"])
    used = args.engine
    if args.engine == "CYCLES":
        scene.render.engine = "CYCLES"
        prefs = bpy.context.preferences.addons["cycles"].preferences
        try:
            prefs.compute_device_type = "METAL"
            prefs.get_devices()
            gpus = [d for d in prefs.devices if d.type == "METAL"]
            for d in prefs.devices:
                d.use = d.type == "METAL"
            if gpus:
                scene.cycles.device = "GPU"
            else:
                print("no Metal GPU listed, Cycles runs on the CPU")
                used = "CYCLES (CPU)"
        except Exception as e:  # noqa: BLE001
            print(f"Metal setup failed ({e}), Cycles runs on the CPU")
            used = "CYCLES (CPU)"
        if used == "CYCLES":
            used = "CYCLES (Metal GPU)"
        scene.cycles.samples = args.samples
        scene.cycles.use_denoising = True
        scene.cycles.max_bounces = 1
        scene.cycles.seed = 7
    else:
        scene.render.engine = "BLENDER_EEVEE"
        scene.eevee.taa_render_samples = args.samples
    return used


def setup_glow(scene):
    """A soft bloom on the bright marks only, in the compositor."""
    tree = bpy.data.node_groups.new("glow", "CompositorNodeTree")
    tree.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    layers = tree.nodes.new("CompositorNodeRLayers")
    glare = tree.nodes.new("CompositorNodeGlare")
    out = tree.nodes.new("NodeGroupOutput")
    settings = {"Type": "Bloom", "Quality": "High", "Threshold": 0.45, "Strength": 0.55,
                "Size": 0.55, "Saturation": 1.0}
    for key, value in settings.items():
        if key in glare.inputs:
            try:
                glare.inputs[key].default_value = value
            except (TypeError, ValueError) as e:
                print(f"glare {key} not set: {e}")
    tree.links.new(layers.outputs["Image"], glare.inputs["Image"])
    tree.links.new(glare.outputs["Image"], out.inputs[0])
    scene.compositing_node_group = tree
    scene.render.use_compositing = True


# ---------------------------------------------------------------- main


def crash_layout(corner, records, manifest, time_height):
    """Place marks in local metres for both the still and the table-top model."""
    zone = zone_of_city(corner["city"])
    start = day_ms(manifest["window_start"])
    end = day_ms(manifest["window_end"]) + DAY_MS
    rows = []
    for r in records:
        try:
            rows.append((float(r["x"]), float(r["y"]), local_day_ms(parse_utc(r["date"]), zone)))
        except (KeyError, TypeError, ValueError) as e:
            print(f"record {r.get('sourceKey')} not drawn: {e}")
    merge = spot_merge_m()
    groups = spots([(x, y) for x, y, _ in rows], merge)
    marks, stems = [], []
    for sx, sy, members in groups:
        zs = [time_height * min(1.0, max(0.0, (rows[i][2] - start) / (end - start)))
              for i in members]
        marks += [(sx, sy, z) for z in zs]
        stems.append((sx, sy, max(zs)))
    return marks, stems, groups, merge


def main():
    args = parse_args()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    engine = setup_render(scene, args)
    setup_glow(scene)

    corner = load_json(ROOT / "data" / "corners" / f"{args.slug}.json")
    pts, lidar_meta = load_lidar(args.slug)
    records, manifest = (None, None) if args.no_crashes else load_records(args.slug)
    radius = float(corner["radius_m"])
    half_box = float(lidar_meta["box_m"]) / 2

    # Lidar: dot size from each cloud's own point spacing, so ground dots touch (the paint shows
    # as a surface) and sparse boxes stay readable.
    xyz = np.stack([pts["x"], pts["y"], pts["z"]], axis=1) / 10.0
    colours = srgb_to_linear(lidar_colours(pts))
    lidar_mat = emission_material("lidar", attribute="col")
    area = float(lidar_meta["box_m"]) ** 2
    street = street_level(pts)
    for name, keep in (("street", street), ("above street", ~street)):
        if keep.any():
            spacing = math.sqrt(area / int(keep.sum()))
            point_cloud(name, xyz[keep], min(0.55 * spacing, 0.24), lidar_mat, colours[keep])

    road_mat = emission_material("roads", hex_linear("#6E7382"), 1.0, fade=(radius, ROAD_FADE_M))
    roads = [piece for road in corner["roads"] for piece in clip_to_disc(road["points"], ROAD_FADE_M)]
    lines = [polyline_curve("roads", roads, 0.35, 0.09, road_mat)]

    ring_mat = emission_material("ring", hex_linear("#C9CCD4"), 1.0)
    lines.append(polyline_curve("ring", dashed_circle(radius, 96, 0.55), 0.35, 0.13, ring_mat))

    top = float(np.percentile(xyz[:, 2], 99.5))
    drawn = 0
    marks = np.zeros((0, 3))
    if records:
        marks, stems, groups, merge = crash_layout(corner, records, manifest, args.time_height)
        marks = np.array(marks)
        drawn = len(marks)
        point_cloud("crashes", marks, 0.42,
                    emission_material("crashes", hex_linear(ACCENT), 1.0))
        # A faint thread from the floor to each spot's newest record ties the column to its spot.
        stem_mat = emission_material("stems", tuple(c * 0.22 for c in hex_linear(ACCENT)), 1.0)
        cu = bpy.data.curves.new("stems", "CURVE")
        cu.dimensions = "3D"
        cu.bevel_depth = 0.06
        for sx, sy, ztop in stems:
            sp = cu.splines.new("POLY")
            sp.points.add(1)
            sp.points[0].co = (sx, sy, 0.0, 1.0)
            sp.points[1].co = (sx, sy, ztop, 1.0)
        cu.materials.append(stem_mat)
        lines.append(bpy.data.objects.new("stems", cu))
        bpy.context.scene.collection.objects.link(lines[-1])
        top = max(top, float(marks[:, 2].max()))
        biggest = max(len(m) for _, _, m in groups)
        print(f"{args.slug}: {len(records)} records, {drawn} drawn, {len(groups)} spots "
              f"(merge {merge:.3f} m), biggest spot {biggest}, axis {manifest['window_start']} "
              f"to {manifest['window_end']}")
    else:
        print(f"{args.slug}: no crash records in the repo, roads and lidar only")

    # Frame the floor out to where the road lines are faint, the lidar box with its tallest
    # points, and every crash mark.
    edge = ROAD_FADE_M - 3  # the road lines are faint by here
    frame = [(edge * math.cos(t), edge * math.sin(t), 0.0)
             for t in np.linspace(0, 2 * math.pi, 72, endpoint=False)]
    frame += [(sx * half_box, sy * half_box, z) for sx in (-1, 1) for sy in (-1, 1)
              for z in (float(xyz[:, 2].min()), float(np.percentile(xyz[:, 2], 99.5)))]
    frame += [tuple(m) for m in np.unique(marks, axis=0)]
    dist = place_camera(scene, frame, (0.0, 0.0, top * 0.4), args.azimuth, args.fill, args.lens)
    # Line widths above are for a camera LINE_REF_DIST_M away; keep them as thin on screen
    # when a flat corner (no crash columns) brings the camera closer.
    for ob in lines:
        ob.data.bevel_depth *= dist / LINE_REF_DIST_M

    out = Path(args.out)
    if not out.is_absolute():
        out = ROOT / out
    out.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out)
    t0 = time.time()
    bpy.ops.render.render(write_still=True)
    print(f"RENDERED {out} engine={engine} seconds={time.time() - t0:.1f} "
          f"lidar_points={len(pts)} crash_marks={drawn}")


if __name__ == "__main__":
    main()
