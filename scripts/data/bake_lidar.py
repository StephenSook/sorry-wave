#!/usr/bin/env python3
"""Bake USGS 3DEP lidar points in a 60 m box around each corner into data/lidar/.

Source: the public USGS Entwine Point Tiles (EPT) on AWS, bucket usgs-lidar-public. USGS 3DEP
data is public domain. Needs laspy, lazrs, pyproj and numpy at the versions pinned in
scripts/data/requirements-lidar.txt. Install them in a venv OUTSIDE the repo and run it with -I.

Usage:
  python -I scripts/data/bake_lidar.py --all
  python -I scripts/data/bake_lidar.py --slug nyc-atlantic-flatbush
  python -I scripts/data/bake_lidar.py --all --out-dir /tmp/lidar   # write somewhere else

Steps, per corner:
1. Pick the resource. Every resource in the USGS boundary list whose footprint contains the
   corner centre is a candidate. The newest is the one whose name carries the latest year; a
   name with no year ranks below any name with one. All candidates go in the manifest.
2. Read ept.json (SRS, cube bounds, span). Turn the box into the EPT SRS with pyproj.
3. Walk the EPT hierarchy (ept-hierarchy/<key>.json) and keep only the octree nodes whose cube
   meets the box. Download those LAZ nodes, at most 4 at a time with paced starts. A body must
   start with the LAS magic bytes "LASF" and hold exactly the point count the hierarchy lists.
   Nothing fetched is ever written to disk.
4. Read each node with laspy, turn its points to WGS84, then to the app's local metres
   (snapshot_lib.local_xy, the same plan formula the corner files use: x east, y north).
   Keep points with |x| <= 30 and |y| <= 30. Drop classes 7 and 18 (low and high noise).
5. z is relative to the median height of the ground (class 2) points in the box.
6. Over 120,000 points: keep the first point of each 0.25 m voxel, then take an even stride.
7. Write data/lidar/<slug>.bin and data/lidar/<slug>.json (manifest last).

.bin record, little-endian, 12 bytes:
  int16 x_dm, int16 y_dm, int16 z_dm, uint8 class, uint8 r, uint8 g, uint8 b, uint16 intensity
x, y and z are in decimetres. r, g, b are 0 when the resource has no colour. Intensity is the
raw LAS value.

Every input is checked before the first write. A refused input exits non-zero and leaves the
old outputs as they were.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import datetime as dt
import io
import json
import math
import re
import shlex
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import snapshot_lib as lib  # noqa: E402

try:
    import laspy  # noqa: E402
    import numpy as np  # noqa: E402
    import pyproj  # noqa: E402
except ImportError as exc:  # pragma: no cover - environment problem, not data
    print(
        f"REFUSED: {exc.name} is not installed. Use a venv outside the repo with "
        "scripts/data/requirements-lidar.txt.",
        file=sys.stderr,
    )
    sys.exit(2)

SLUGS = ("ga-chastain-frey", "ga-frey-skipspann", "nyc-atlantic-flatbush", "chi-halsted-roosevelt")
LIDAR_DIR = lib.DATA_DIR / "lidar"

BUCKET = "https://s3-us-west-2.amazonaws.com/usgs-lidar-public"
RESOURCES_URL = (
    "https://raw.githubusercontent.com/hobu/usgs-lidar/master/boundaries/resources.geojson"
)
ALLOWED_PREFIXES = (BUCKET + "/", "https://raw.githubusercontent.com/hobu/usgs-lidar/")
USER_AGENT = "sorry-wave-lidar-bake/0.1 (urllib; public USGS 3DEP data)"
LICENCE = "USGS 3DEP, public domain"

BOX_M = 60.0
HALF_M = BOX_M / 2.0
SEARCH_MARGIN_M = 2.0  # extra metres around the box when choosing nodes; points are cut exactly
NOISE_CLASSES = (7, 18)
GROUND_CLASS = 2
MAX_POINTS = 120_000
VOXEL_M = 0.25
CELL_M = 5.0  # coverage check: share of 5 m cells in the box that hold a point
MAX_PARALLEL = 4
PACE_S = 0.25  # least time between two request starts
TRIES = 3
GPS_WEEK_S = 604_800
GPS_EPOCH = dt.datetime(1980, 1, 6, tzinfo=dt.timezone.utc)

RECORD_DTYPE = np.dtype(
    [
        ("x_dm", "<i2"),
        ("y_dm", "<i2"),
        ("z_dm", "<i2"),
        ("cls", "u1"),
        ("r", "u1"),
        ("g", "u1"),
        ("b", "u1"),
        ("intensity", "<u2"),
    ]
)
RECORD_BYTES = 12
assert RECORD_DTYPE.itemsize == RECORD_BYTES
RECORD_LAYOUT = (
    "little-endian, 12 bytes per point: int16 x_dm, int16 y_dm, int16 z_dm, uint8 class, "
    "uint8 r, uint8 g, uint8 b, uint16 intensity"
)
KEY_RE = re.compile(r"^(\d+)-(\d+)-(\d+)-(\d+)$")
YEAR_RE = re.compile(r"(?<!\d)(19[89]\d|20[0-4]\d)(?!\d)")


# ---------------------------------------------------------------------------------------------
# Records


def pack_records(
    x_m: Any, y_m: Any, z_m: Any, cls: Any, r: Any, g: Any, b: Any, intensity: Any
) -> bytes:
    """Pack points into 12-byte records. x, y, z in metres are rounded to whole decimetres."""
    n = len(x_m)
    cols = {"y": y_m, "z": z_m, "class": cls, "r": r, "g": g, "b": b, "intensity": intensity}
    for name, col in cols.items():
        if len(col) != n:
            lib.fail(f"pack_records: {name} has {len(col)} values, x has {n}")
    rec = np.zeros(n, dtype=RECORD_DTYPE)
    for name, col in (("x_dm", x_m), ("y_dm", y_m), ("z_dm", z_m)):
        dm = np.rint(np.asarray(col, dtype=np.float64) * 10.0)
        if n and not np.all(np.isfinite(dm)):
            lib.fail(f"pack_records: {name} has a value that is not finite")
        if n and (dm.min() < -32768 or dm.max() > 32767):
            lib.fail(f"pack_records: {name} runs {dm.min():.0f} to {dm.max():.0f}, past int16")
        rec[name] = dm.astype(np.int16)
    for name, col, top in (
        ("cls", cls, 255),
        ("r", r, 255),
        ("g", g, 255),
        ("b", b, 255),
        ("intensity", intensity, 65535),
    ):
        arr = np.asarray(col, dtype=np.int64)
        if n and (arr.min() < 0 or arr.max() > top):
            lib.fail(f"pack_records: {name} runs {arr.min()} to {arr.max()}, past 0..{top}")
        rec[name] = arr
    return rec.tobytes()


def unpack_records(data: bytes) -> Any:
    if len(data) % RECORD_BYTES:
        lib.fail(f"a .bin of {len(data)} bytes is not a whole number of {RECORD_BYTES}-byte records")
    return np.frombuffer(data, dtype=RECORD_DTYPE)


# ---------------------------------------------------------------------------------------------
# Geometry


def local_xy_np(lat0: float, lon0: float, lat: Any, lon: Any) -> tuple[Any, Any]:
    """snapshot_lib.local_xy for numpy arrays: the same plan formula, term for term."""
    x = (np.asarray(lon, dtype=np.float64) - lon0) * math.cos(math.radians(lat0)) * 111320.0
    y = (np.asarray(lat, dtype=np.float64) - lat0) * 110540.0
    return x, y


def local_to_latlon(lat0: float, lon0: float, x: float, y: float) -> tuple[float, float]:
    """Inverse of the plan formula: local metres to (lat, lon)."""
    return lat0 + y / 110540.0, lon0 + x / (math.cos(math.radians(lat0)) * 111320.0)


def in_box(x: Any, y: Any, half: float = HALF_M) -> Any:
    """True where a point is inside the square box, edges included."""
    x = np.asarray(x)
    y = np.asarray(y)
    return (np.abs(x) <= half) & (np.abs(y) <= half)


def box_in_srs(
    lat0: float, lon0: float, to_srs: Any, half: float
) -> tuple[float, float, float, float]:
    """Bounding rectangle, in the EPT SRS, of the local box of the given half side."""
    steps = np.linspace(-half, half, 13)
    xs = np.concatenate([steps, steps, np.full(13, -half), np.full(13, half)])
    ys = np.concatenate([np.full(13, -half), np.full(13, half), steps, steps])
    lats, lons = zip(*(local_to_latlon(lat0, lon0, x, y) for x, y in zip(xs, ys)))
    ex, ey = to_srs.transform(np.array(lons), np.array(lats))
    if not (np.all(np.isfinite(ex)) and np.all(np.isfinite(ey))):
        lib.fail("the box did not transform into the EPT SRS")
    return float(np.min(ex)), float(np.min(ey)), float(np.max(ex)), float(np.max(ey))


def point_in_ring(x: float, y: float, ring: list[list[float]]) -> bool:
    inside = False
    n = len(ring)
    for i in range(n):
        x1, y1 = ring[i][0], ring[i][1]
        x2, y2 = ring[(i + 1) % n][0], ring[(i + 1) % n][1]
        if (y1 > y) != (y2 > y):
            if x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
                inside = not inside
    return inside


def footprint_contains(geometry: dict[str, Any], lon: float, lat: float) -> bool:
    kind = geometry.get("type")
    if kind == "Polygon":
        polygons = [geometry["coordinates"]]
    elif kind == "MultiPolygon":
        polygons = geometry["coordinates"]
    else:
        return False
    for poly in polygons:
        if point_in_ring(lon, lat, poly[0]) and not any(
            point_in_ring(lon, lat, hole) for hole in poly[1:]
        ):
            return True
    return False


def node_rect(key: str, cube: list[float]) -> tuple[float, float, float, float]:
    m = KEY_RE.match(key)
    if not m:
        lib.fail(f"hierarchy key {key!r} is not D-X-Y-Z")
    d, kx, ky = int(m.group(1)), int(m.group(2)), int(m.group(3))
    w = (cube[3] - cube[0]) / (2**d)
    h = (cube[4] - cube[1]) / (2**d)
    return cube[0] + kx * w, cube[1] + ky * h, cube[0] + (kx + 1) * w, cube[1] + (ky + 1) * h


def rects_meet(a: tuple[float, ...], b: tuple[float, ...]) -> bool:
    return a[0] <= b[2] and b[0] <= a[2] and a[1] <= b[3] and b[1] <= a[3]


def key_order(key: str) -> tuple[int, ...]:
    m = KEY_RE.match(key)
    if not m:
        lib.fail(f"hierarchy key {key!r} is not D-X-Y-Z")
    return tuple(int(v) for v in m.groups())


# ---------------------------------------------------------------------------------------------
# Selection


def decimate(x: Any, y: Any, z: Any, limit: int = MAX_POINTS, voxel: float = VOXEL_M) -> Any:
    """Indices to keep, in input order. Under the limit: all. Over it: the first point of each
    voxel, then an even stride down to the limit. Deterministic for a given input order."""
    n = len(x)
    if n <= limit:
        return np.arange(n)
    cells = np.stack(
        [
            np.floor(np.asarray(x) / voxel),
            np.floor(np.asarray(y) / voxel),
            np.floor(np.asarray(z) / voxel),
        ],
        axis=1,
    ).astype(np.int64)
    _, first = np.unique(cells, axis=0, return_index=True)
    keep = np.sort(first)
    if len(keep) > limit:
        keep = keep[(np.arange(limit, dtype=np.int64) * len(keep)) // limit]
    return keep


def to_8bit(channel: Any) -> tuple[Any, str]:
    arr = np.asarray(channel, dtype=np.int64)
    if arr.size and arr.max() > 255:
        return (arr >> 8).astype(np.uint8), "16-bit LAS values shifted right by 8"
    return arr.astype(np.uint8), "values already 0-255, kept as stored"


def gps_dates(gps: Any) -> dict[str, Any]:
    """Read point GpsTime as adjusted standard GPS time, when the values allow it."""
    if gps is None or len(gps) == 0:
        return {"status": "NOT VERIFIED", "note": "no GpsTime on the points in the box"}
    lo, hi = float(np.min(gps)), float(np.max(gps))
    if lo < GPS_WEEK_S:
        return {
            "status": "NOT VERIFIED",
            "note": "GpsTime values fit GPS week seconds, which carry no date",
        }
    first = GPS_EPOCH + dt.timedelta(seconds=lo + 1e9)
    last = GPS_EPOCH + dt.timedelta(seconds=hi + 1e9)
    return {
        "status": "INFERRED",
        "first_day_utc": first.strftime("%Y-%m-%d"),
        "last_day_utc": last.strftime("%Y-%m-%d"),
        "note": (
            "GpsTime of the points in the box read as adjusted standard GPS time (GPS seconds "
            "minus 1e9), to the day; leap seconds ignored. The EPT LAZ headers leave the "
            "global-encoding GPS time flag at 0, so the files do not state the time standard. "
            "Values above 604800 cannot be GPS week seconds."
        ),
    }


# ---------------------------------------------------------------------------------------------
# Network: paced, content-checked, never written to disk

_pace_lock = threading.Lock()
_last_start = [0.0]


def _pace() -> None:
    with _pace_lock:
        wait = PACE_S - (time.monotonic() - _last_start[0])
        if wait > 0:
            time.sleep(wait)
        _last_start[0] = time.monotonic()


def fetch(url: str, what: str, timeout: float = 120.0) -> bytes:
    last = ""
    for attempt in range(1, TRIES + 1):
        _pace()
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                # A redirect may only land on the two hosts this script reads.
                final = resp.geturl()
                if not final.startswith(ALLOWED_PREFIXES):
                    lib.fail(f"{what}: redirected off the allowed hosts to {final}")
                return resp.read()
        except urllib.error.HTTPError as exc:
            if exc.code < 500:
                lib.fail(f"{what}: HTTP {exc.code} from {url}")
            last = f"HTTP {exc.code}"
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            last = f"{exc.__class__.__name__}: {exc}"
        if attempt < TRIES:
            time.sleep(2.0 * attempt)
    lib.fail(f"{what}: {TRIES} tries failed, last {last} ({url})")
    raise AssertionError("unreachable")


RESOURCE_NAME = re.compile(r"^[A-Za-z0-9_-]{1,128}$")


def safe_resource(name: object) -> str:
    """The resource list is third-party data: its names become URL paths, so only plain
    names (letters, digits, underscore, hyphen) are accepted, never '/', '..', '?', '#' or '%'."""
    if not isinstance(name, str) or not RESOURCE_NAME.match(name):
        lib.fail(f"resource name {name!r} is not a plain EPT resource name")
    return name


def check_laz(body: bytes, what: str) -> bytes:
    """Refuse any body that is not LAS/LAZ (magic bytes LASF)."""
    if len(body) < 4 or body[:4] != b"LASF":
        head = body[:16]
        lib.fail(f"{what} is not LAZ: {len(body)} bytes starting {head!r}")
    return body


def fetch_json(url: str, what: str) -> Any:
    return lib.parse_json_body(fetch(url, what), what)


def fetch_laz(url: str, what: str) -> bytes:
    return check_laz(fetch(url, what), what)


def date_u() -> str:
    out = subprocess.run(
        ["date", "-u", "+%Y-%m-%dT%H:%M:%SZ"], capture_output=True, text=True, check=False
    )
    text = out.stdout.strip()
    if out.returncode != 0 or not re.match(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$", text):
        lib.fail(f"date -u failed: {out.returncode} {text!r} {out.stderr.strip()!r}")
    return text


# ---------------------------------------------------------------------------------------------
# EPT


def name_years(name: str) -> list[int]:
    return sorted({int(y) for y in YEAR_RE.findall(name)})


def pick_resource(features: list[Any], lat: float, lon: float) -> tuple[Any, list[Any]]:
    candidates = []
    for ft in features:
        geom = ft.get("geometry") if isinstance(ft, dict) else None
        props = ft.get("properties") if isinstance(ft, dict) else None
        if not isinstance(geom, dict) or not isinstance(props, dict):
            continue
        name = props.get("name")
        if not isinstance(name, str) or not footprint_contains(geom, lon, lat):
            continue
        years = name_years(name)
        candidates.append(
            {
                "name": name,
                "name_years": years,
                "points": props.get("count"),
                "url": props.get("url"),
                "_geometry": geom,
            }
        )
    if not candidates:
        return None, []
    candidates.sort(key=lambda c: (max(c["name_years"], default=0), c["name"]), reverse=True)
    return candidates[0], candidates


def check_ept(ept: Any, url: str) -> None:
    if not isinstance(ept, dict):
        lib.fail(f"{url} is not a JSON object")
    bounds = ept.get("bounds")
    if not (
        isinstance(bounds, list)
        and len(bounds) == 6
        and all(isinstance(v, (int, float)) for v in bounds)
    ):
        lib.fail(f"{url} has no six-number bounds")
    srs = ept.get("srs")
    if not (isinstance(srs, dict) and srs.get("authority") and srs.get("horizontal")):
        lib.fail(f"{url} has no srs authority and horizontal code")
    if ept.get("dataType") != "laszip":
        lib.fail(f"{url} dataType is {ept.get('dataType')!r}, not laszip")
    if ept.get("hierarchyType") != "json":
        lib.fail(f"{url} hierarchyType is {ept.get('hierarchyType')!r}, not json")
    if not isinstance(ept.get("schema"), list):
        lib.fail(f"{url} has no schema list")


def walk_hierarchy(base: str, cube: list[float], rect: tuple[float, ...]) -> tuple[dict, int]:
    """Every node with points whose cube meets rect: {key: count}, and hierarchy files read."""
    nodes: dict[str, int] = {}
    pending = ["0-0-0-0"]
    seen_files = set()
    while pending:
        key = pending.pop()
        if key in seen_files:
            lib.fail(f"hierarchy file {key} is listed twice")
        seen_files.add(key)
        table = fetch_json(f"{base}/ept-hierarchy/{key}.json", f"hierarchy {key}")
        if not isinstance(table, dict) or not table:
            lib.fail(f"hierarchy {key} is not a non-empty JSON object")
        for k, count in table.items():
            if not isinstance(count, int) or isinstance(count, bool) or count < -1:
                lib.fail(f"hierarchy {key}: node {k} has count {count!r}")
            if not rects_meet(node_rect(k, cube), rect):
                continue
            if count == -1:
                if k != key:
                    pending.append(k)
                continue
            if count > 0:
                if k in nodes and nodes[k] != count:
                    lib.fail(f"node {k} listed with two counts ({nodes[k]} and {count})")
                nodes[k] = count
    return nodes, len(seen_files)


def source_tiles(base: str, rect: tuple[float, ...]) -> dict[str, Any]:
    body = fetch(f"{base}/ept-sources/list.json", "source list")
    listing = lib.parse_json_body(body, "source list")
    if not isinstance(listing, list):
        lib.fail("ept-sources/list.json is not a JSON list")
    if not listing:
        return {"status": "the resource's ept-sources/list.json is empty", "files": []}
    hits = []
    for entry in listing:
        b = entry.get("bounds") if isinstance(entry, dict) else None
        path = entry.get("path") if isinstance(entry, dict) else None
        if not (isinstance(b, list) and len(b) == 6 and isinstance(path, str)):
            continue
        if rects_meet((b[0], b[1], b[3], b[4]), rect):
            hits.append(path.rsplit("/", 1)[-1])
    return {
        "status": f"{len(hits)} of {len(listing)} source files meet the box",
        "files": sorted(hits),
    }


# ---------------------------------------------------------------------------------------------
# Bake one corner


def read_node(body: bytes, key: str, expected: int) -> Any:
    try:
        las = laspy.read(io.BytesIO(body))
    except Exception as exc:  # laspy raises several types for a corrupt file
        lib.fail(f"node {key} did not parse as LAZ ({exc.__class__.__name__}: {exc})")
    if las.header.point_count != expected:
        lib.fail(f"node {key} holds {las.header.point_count} points, hierarchy says {expected}")
    return las


def bake_corner(slug: str, features: list[Any], command: str) -> tuple[bytes | None, dict]:
    corner = lib.load_corner_file(slug)
    lat0 = float(corner["center"]["lat"])
    lon0 = float(corner["center"]["lon"])
    print(f"{slug}: centre {lat0}, {lon0}")
    picked, candidates = pick_resource(features, lat0, lon0)
    manifest: dict[str, Any] = {
        "slug": slug,
        "center": {"lat": lat0, "lon": lon0},
        "box_m": BOX_M,
        "projection": (
            "local metres around the centre, x east and y north: x = dLon * cos(lat0) * 111320, "
            "y = dLat * 110540 (snapshot_lib.local_xy, as the corner files use)"
        ),
        "resource_candidates": [
            {"name": c["name"], "name_years": c["name_years"], "points": c["points"]}
            for c in candidates
        ],
        "resource_rule": (
            "candidates are resources whose footprint in the USGS boundary list contains the "
            "centre; the newest is the one whose name carries the latest year"
        ),
        "resources_list_url": RESOURCES_URL,
    }
    if picked is None:
        manifest.update(
            {
                "coverage": "NO COVERAGE",
                "coverage_note": "no resource footprint contains the corner centre",
                "licence": LICENCE,
                "command": command,
                "read_at": date_u(),
            }
        )
        return None, manifest

    resource = safe_resource(picked["name"])
    base = f"{BUCKET}/{resource}"
    ept_url = f"{base}/ept.json"
    ept = fetch_json(ept_url, f"ept.json of {resource}")
    check_ept(ept, ept_url)
    srs_code = f"{ept['srs']['authority']}:{ept['srs']['horizontal']}"
    crs = pyproj.CRS.from_user_input(srs_code)
    to_srs = pyproj.Transformer.from_crs("EPSG:4326", crs, always_xy=True)
    to_wgs = pyproj.Transformer.from_crs(crs, "EPSG:4326", always_xy=True)
    rect = box_in_srs(lat0, lon0, to_srs, HALF_M + SEARCH_MARGIN_M)
    corners_inside = all(
        footprint_contains(picked["_geometry"], lon, lat)
        for lat, lon in (
            local_to_latlon(lat0, lon0, sx * HALF_M, sy * HALF_M)
            for sx in (-1, 1)
            for sy in (-1, 1)
        )
    )
    cube = [float(v) for v in ept["bounds"]]
    nodes, hierarchy_files = walk_hierarchy(base, cube, rect)
    keys = sorted(nodes, key=key_order)
    print(f"  {resource}: {len(keys)} nodes meet the box ({hierarchy_files} hierarchy files)")
    if not keys:
        lib.fail(f"{slug}: no EPT node of {resource} meets the box")

    def get(key: str) -> tuple[str, bytes]:
        return key, fetch_laz(f"{base}/ept-data/{key}.laz", f"node {key} of {resource}")

    bodies: dict[str, bytes] = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_PARALLEL) as pool:
        for key, body in pool.map(get, keys):
            bodies[key] = body
    read_at = date_u()
    print(f"  fetched {sum(len(b) for b in bodies.values())} bytes of LAZ, read_at {read_at}")

    parts: dict[str, list[Any]] = {
        k: [] for k in ("x", "y", "z", "cls", "r", "g", "b", "i", "gps", "withheld")
    }
    node_rows = []
    has_rgb_dims = None
    for key in keys:
        las = read_node(bodies[key], key, nodes[key])
        dims = set(las.point_format.dimension_names)
        node_rgb = {"red", "green", "blue"} <= dims
        if has_rgb_dims is None:
            has_rgb_dims = node_rgb
        elif has_rgb_dims != node_rgb:
            lib.fail(f"{slug}: some nodes have RGB and some do not")
        node_rows.append({"key": key, "points": nodes[key], "sha256": lib.sha256_bytes(bodies[key])})
        ex = np.asarray(las.x, dtype=np.float64)
        ey = np.asarray(las.y, dtype=np.float64)
        near = (ex >= rect[0]) & (ex <= rect[2]) & (ey >= rect[1]) & (ey <= rect[3])
        if not near.any():
            continue
        lon, lat = to_wgs.transform(ex[near], ey[near])
        x, y = local_xy_np(lat0, lon0, lat, lon)
        inside = in_box(x, y)
        if not inside.any():
            continue
        sel = np.flatnonzero(near)[inside]
        parts["x"].append(x[inside])
        parts["y"].append(y[inside])
        parts["z"].append(np.asarray(las.z, dtype=np.float64)[sel])
        parts["cls"].append(np.asarray(las.classification, dtype=np.int64)[sel])
        parts["i"].append(np.asarray(las.intensity, dtype=np.int64)[sel])
        parts["gps"].append(np.asarray(las.gps_time, dtype=np.float64)[sel])
        parts["withheld"].append(np.asarray(las.withheld, dtype=bool)[sel])
        if node_rgb:
            parts["r"].append(np.asarray(las.red, dtype=np.int64)[sel])
            parts["g"].append(np.asarray(las.green, dtype=np.int64)[sel])
            parts["b"].append(np.asarray(las.blue, dtype=np.int64)[sel])
    bodies.clear()

    def cat(name: str, dtype: Any) -> Any:
        return np.concatenate(parts[name]) if parts[name] else np.zeros(0, dtype=dtype)

    x, y, z = cat("x", float), cat("y", float), cat("z", float)
    cls, inten, gps = cat("cls", np.int64), cat("i", np.int64), cat("gps", float)
    withheld = cat("withheld", bool)
    raw_count = len(x)
    classes_in_box = histogram(cls)
    keep = ~np.isin(cls, NOISE_CLASSES)
    dropped_noise = int(raw_count - keep.sum())
    x, y, z, cls, inten, withheld = x[keep], y[keep], z[keep], cls[keep], inten[keep], withheld[keep]
    if has_rgb_dims:
        r, g, b = cat("r", np.int64)[keep], cat("g", np.int64)[keep], cat("b", np.int64)[keep]

    manifest.update(
        {
            "resource": resource,
            "ept_url": ept_url,
            "srs": srs_code,
            "ept_span": ept.get("span"),
            "box_inside_footprint": corners_inside,
            "search_rect_srs": [round(v, 2) for v in rect],
            "acquisition": "NOT VERIFIED",
            "acquisition_evidence": {
                "ept_json": "ept.json states no acquisition date",
                "resource_name_years": picked["name_years"],
                "gps_time": gps_dates(gps),
            },
            "source_tiles": source_tiles(base, rect),
        }
    )

    if len(x) == 0:
        manifest.update(
            {
                "coverage": "NO COVERAGE",
                "coverage_note": "no point other than noise lies inside the 60 m box",
                "points_in_box_raw": raw_count,
                "classes_in_box_raw": classes_in_box,
                "points_written": 0,
                "nodes": node_rows,
                "licence": LICENCE,
                "command": command,
                "read_at": read_at,
            }
        )
        return None, manifest

    ground = cls == GROUND_CLASS
    if not ground.any():
        lib.fail(f"{slug}: no ground (class 2) point in the box, so z has no reference")
    ground_z = float(np.median(z[ground]))
    zr = z - ground_z

    if has_rgb_dims:
        r8, rgb_scale = to_8bit(r)
        g8, _ = to_8bit(g)
        b8, _ = to_8bit(b)
        any_colour = bool(r8.any() or g8.any() or b8.any())
        rgb_note = (
            f"RGB from the LAZ points ({rgb_scale})"
            if any_colour
            else "the schema has RGB but every value in the box is 0"
        )
    else:
        r8 = g8 = b8 = np.zeros(len(x), dtype=np.uint8)
        any_colour = False
        rgb_note = "the resource schema has no RGB; r, g, b written as 0"

    idx = decimate(x, y, zr)
    if len(idx) < len(x):
        decimation = (
            f"{len(x)} points over {MAX_POINTS}: kept the first point of each {VOXEL_M} m voxel "
            f"(x, y, z), then an even stride down to {len(idx)}"
        )
    else:
        decimation = f"none ({len(x)} points, limit {MAX_POINTS})"
    data = pack_records(
        x[idx], y[idx], zr[idx], cls[idx], r8[idx], g8[idx], b8[idx], inten[idx]
    )
    written = unpack_records(data)

    cells = int(BOX_M / CELL_M)
    cx = np.clip(np.floor((x + HALF_M) / CELL_M), 0, cells - 1).astype(np.int64)
    cy = np.clip(np.floor((y + HALF_M) / CELL_M), 0, cells - 1).astype(np.int64)
    filled = len(np.unique(cx * cells + cy))

    manifest.update(
        {
            "coverage": "COVERED" if filled == cells * cells else "PARTIAL",
            "coverage_cells": f"{filled} of {cells * cells} cells of {CELL_M:g} m hold a point",
            "points_in_box_raw": raw_count,
            "classes_in_box_raw": classes_in_box,
            "noise_dropped": {"classes": list(NOISE_CLASSES), "points": dropped_noise},
            "withheld_flag_kept": int(withheld.sum()),
            "points_after_noise": int(len(x)),
            "points_written": int(len(written)),
            "decimation": decimation,
            "has_rgb": any_colour,
            "rgb_note": rgb_note,
            "ground_z": round(ground_z, 2),
            "ground_points": int(ground.sum()),
            "z_note": (
                "z_dm is height above ground_z, the median z of the class 2 points in the box. "
                "ground_z is in metres as stored in the EPT; its vertical datum is NOT VERIFIED "
                "(ept.json names no vertical system)"
            ),
            "classes": histogram(written["cls"]),
            "record_layout": RECORD_LAYOUT,
            "bin_bytes": len(data),
            "bin_sha256": lib.sha256_bytes(data),
            "nodes": node_rows,
            "read_at": read_at,
            "licence": LICENCE,
            "command": command,
        }
    )
    return data, manifest


def histogram(cls: Any) -> dict[str, int]:
    values, counts = np.unique(np.asarray(cls, dtype=np.int64), return_counts=True)
    return {str(int(v)): int(c) for v, c in zip(values, counts)}


# ---------------------------------------------------------------------------------------------
# Output


def _dump(value: Any, indent: int, prefix: int) -> str:
    """JSON in the layout Prettier keeps (print width 100): objects open, short lists inline."""
    pad = "  " * indent
    if isinstance(value, dict):
        if not value:
            return "{}"
        lines = []
        for k, v in value.items():
            head = json.dumps(k, ensure_ascii=False) + ": "
            lines.append(pad + "  " + head + _dump(v, indent + 1, len(pad) + 2 + len(head)))
        return "{\n" + ",\n".join(lines) + "\n" + pad + "}"
    if isinstance(value, list):
        if not value:
            return "[]"
        if all(not isinstance(v, (dict, list)) for v in value):
            flat = "[" + ", ".join(json.dumps(v, ensure_ascii=False) for v in value) + "]"
            if prefix + len(flat) + 1 <= 100:
                return flat
        items = [pad + "  " + _dump(v, indent + 1, len(pad) + 2) for v in value]
        return "[\n" + ",\n".join(items) + "\n" + pad + "]"
    if isinstance(value, float) and not math.isfinite(value):
        lib.fail("manifest value is not a finite number")
    return json.dumps(value, ensure_ascii=False)


def manifest_bytes(manifest: dict[str, Any]) -> bytes:
    return (_dump(manifest, 0, 0) + "\n").encode("utf-8")


def command_text(argv: list[str]) -> str:
    script = Path(__file__).resolve().relative_to(lib.REPO_ROOT).as_posix()
    flags = ["-I"] if sys.flags.isolated else []
    return shlex.join(["python", *flags, script, *argv])


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--slug", action="append", default=[], choices=SLUGS)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--out-dir", type=Path, default=LIDAR_DIR)
    args = ap.parse_args(argv)
    slugs = list(SLUGS) if args.all else args.slug
    if not slugs:
        ap.error("give --all or at least one --slug")
    command = command_text(argv)

    features = fetch_json(RESOURCES_URL, "USGS lidar resource list")
    if not (isinstance(features, dict) and isinstance(features.get("features"), list)):
        lib.fail("the resource list is not a GeoJSON FeatureCollection")
    features = features["features"]
    if len(features) < 100:
        lib.fail(f"the resource list has only {len(features)} features")

    outputs: list[tuple[Path, bytes]] = []
    manifests: list[tuple[Path, bytes]] = []
    for slug in slugs:
        data, manifest = bake_corner(slug, features, command)
        if data is not None:
            outputs.append((args.out_dir / f"{slug}.bin", data))
        manifests.append((args.out_dir / f"{slug}.json", manifest_bytes(manifest)))
        print(
            f"  {slug}: {manifest.get('coverage')}, written {manifest.get('points_written', 0)}, "
            f"bytes {len(data) if data else 0}"
        )
    lib.write_all_atomic(outputs + manifests)
    for path, data in outputs + manifests:
        print(f"wrote {path} ({len(data)} bytes)")
    return 0


if __name__ == "__main__":
    lib.run_main(main)
