"""Shared helpers for the crash snapshot bake scripts. Standard library only.

Every bake script follows the same rules:
- validate every input before the first write;
- a missing or malformed input exits non-zero and leaves existing outputs untouched;
- outputs are written to a temp file and renamed into place;
- network bodies are checked for content (parsed JSON of the expected shape), never trusted on
  status code alone.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = REPO_ROOT / "data"
CORNERS_DIR = DATA_DIR / "corners"
SNAPSHOTS_DIR = DATA_DIR / "snapshots"
RAW_DIR = DATA_DIR / "raw"

# Georgia rows stay outside the git repo.
# The checkout sits at <project>/app or <project>/wt/<lane>; the private folder is
# <project>/research. Override with SORRY_WAVE_PRIVATE_DIR when the layout differs.
_PROJECT_ROOT = REPO_ROOT.parent.parent if REPO_ROOT.parent.name == "wt" else REPO_ROOT.parent
PRIVATE_DIR = Path(os.environ.get("SORRY_WAVE_PRIVATE_DIR", _PROJECT_ROOT / "research" / "data"))
PRIVATE_BAKED_DIR = PRIVATE_DIR / "baked"
# GDOT Crash Data Dashboard export: Raw Data tab, County = Cobb, no date filter.
DEFAULT_GDOT_EXPORT = PRIVATE_DIR / "gdot-dashboard-2026-12-16" / "cobb-collisions.csv"

RADIUS_M = 40.0
LEG_RADIUS_M = 45.0
USER_AGENT = "sorry-wave-snapshot-bake/0.1 (stdlib urllib; public open data)"
GOV_PACE_S = 9.0
OVERPASS_PACE_S = 12.0

MANEUVERS = (
    "STRAIGHT",
    "LEFT",
    "RIGHT",
    "U_TURN",
    "STOPPED",
    "LANE_CHANGE",
    "BACKING",
    "PARKED",
    "OTHER",
)

# Corner table. Georgia centres are fixed: they are the exact points the research first queried
# GDOT with, and every Georgia count since uses the same points. NYC and Chicago centres
# are derived from OpenStreetMap by bake_osm.py (centroid of the nodes the two streets share);
# the seed point only scopes the Overpass query.
CORNERS: dict[str, dict[str, Any]] = {
    "ga-chastain-frey": {
        "center_name": "Chastain Rd x Frey Rd, Kennesaw, GA",
        "city": "Kennesaw, GA",
        "source": "gdot",
        "fixed_center": (34.03299, -84.57977),
        "seed": (34.03299, -84.57977),
        "streets": [
            {"name": "Chastain Road", "pattern": "^Chastain Road", "short": "chastain"},
            {"name": "Frey Road", "pattern": "^Frey Road", "short": "frey"},
            {
                "name": "Barrett Lakes Boulevard",
                "pattern": "^Barrett Lakes Boulevard",
                "short": "barrett-lakes",
            },
        ],
        "junction_pair": None,
        "spike_streets": [],
    },
    "ga-frey-skipspann": {
        "center_name": "Frey Rd x Skip Spann Connector, Kennesaw, GA",
        "city": "Kennesaw, GA",
        "source": "gdot",
        "fixed_center": (34.03646, -84.57917),
        "seed": (34.03646, -84.57917),
        "streets": [
            {"name": "Frey Road", "pattern": "^Frey Road", "short": "frey"},
            {
                "name": "Skip Spann Connector",
                "pattern": "^Skip Spann Connector",
                "short": "skip-spann",
            },
        ],
        "junction_pair": None,
        "spike_streets": [],
    },
    "nyc-atlantic-flatbush": {
        "center_name": "Atlantic Ave x Flatbush Ave, Brooklyn, NY",
        "city": "Brooklyn, NY",
        "source": "nyc",
        "fixed_center": None,
        "seed": (40.68405, -73.97746),
        "streets": [
            {"name": "Atlantic Avenue", "pattern": "^Atlantic Avenue$", "short": "atlantic"},
            {"name": "Flatbush Avenue", "pattern": "^Flatbush Avenue$", "short": "flatbush"},
        ],
        "junction_pair": ("^Atlantic Avenue$", "^Flatbush Avenue$"),
        "spike_streets": [
            {"name": "4th Avenue", "pattern": "^4th Avenue$", "short": "4-ave"},
        ],
    },
    "chi-halsted-roosevelt": {
        "center_name": "Halsted St x Roosevelt Rd, Chicago, IL",
        "city": "Chicago, IL",
        "source": "chicago",
        "fixed_center": None,
        "seed": (41.86734, -87.64693),
        "streets": [
            {"name": "South Halsted Street", "pattern": "Halsted Street$", "short": "halsted"},
            {"name": "West Roosevelt Road", "pattern": "Roosevelt Road$", "short": "roosevelt"},
        ],
        "junction_pair": ("Halsted Street$", "Roosevelt Road$"),
        "spike_streets": [],
    },
}


class BakeError(Exception):
    """Raised for any refused input. Scripts turn it into a non-zero exit before writing."""


def fail(message: str) -> None:
    raise BakeError(message)


def run_main(main: Any) -> None:
    """Run a script's main, mapping BakeError to exit code 2 with a clear message."""
    try:
        code = main(sys.argv[1:])
    except BakeError as exc:
        print(f"REFUSED: {exc}", file=sys.stderr)
        sys.exit(2)
    sys.exit(code or 0)


# ---------------------------------------------------------------------------------------------
# Geometry


def local_xy(lat0: float, lon0: float, lat: float, lon: float) -> tuple[float, float]:
    """Plan formula for local metres around a corner centre (drawing coordinates)."""
    x = (lon - lon0) * math.cos(math.radians(lat0)) * 111320.0
    y = (lat - lat0) * 110540.0
    return x, y


def geodesic_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """WGS84 ellipsoid distance (Vincenty inverse). Used for the 40 m radius filter.

    The plan's local-metre formula under-measures north-south distance by about 0.35 to 0.45
    percent at these latitudes, so it is used only for drawing coordinates, not for deciding
    which crashes fall within 40 m.
    """
    a = 6378137.0
    f = 1 / 298.257223563
    b = (1 - f) * a
    big_l = math.radians(lon2 - lon1)
    u1 = math.atan((1 - f) * math.tan(math.radians(lat1)))
    u2 = math.atan((1 - f) * math.tan(math.radians(lat2)))
    su1, cu1, su2, cu2 = math.sin(u1), math.cos(u1), math.sin(u2), math.cos(u2)
    lam = big_l
    for _ in range(200):
        sl, cl = math.sin(lam), math.cos(lam)
        ss = math.sqrt((cu2 * sl) ** 2 + (cu1 * su2 - su1 * cu2 * cl) ** 2)
        if ss == 0:
            return 0.0
        cs = su1 * su2 + cu1 * cu2 * cl
        sig = math.atan2(ss, cs)
        sa = cu1 * cu2 * sl / ss
        c2a = 1 - sa * sa
        c2sm = cs - 2 * su1 * su2 / c2a if c2a else 0.0
        c = f / 16 * c2a * (4 + f * (4 - 3 * c2a))
        prev = lam
        lam = big_l + (1 - c) * f * sa * (sig + c * ss * (c2sm + c * cs * (-1 + 2 * c2sm * c2sm)))
        if abs(lam - prev) < 1e-12:
            break
    else:
        fail(f"geodesic did not converge for ({lat1},{lon1}) to ({lat2},{lon2})")
    u_sq = c2a * (a * a - b * b) / (b * b)
    big_a = 1 + u_sq / 16384 * (4096 + u_sq * (-768 + u_sq * (320 - 175 * u_sq)))
    big_b = u_sq / 1024 * (256 + u_sq * (-128 + u_sq * (74 - 47 * u_sq)))
    ds = (
        big_b
        * ss
        * (
            c2sm
            + big_b
            / 4
            * (
                cs * (-1 + 2 * c2sm * c2sm)
                - big_b / 6 * c2sm * (-3 + 4 * ss * ss) * (-3 + 4 * c2sm * c2sm)
            )
        )
    )
    return b * big_a * (sig - ds)


def bearing_deg(x: float, y: float) -> float:
    """Compass bearing (degrees from north, clockwise) of a local-metre vector."""
    return math.degrees(math.atan2(x, y)) % 360.0


def ang_diff(a: float, b: float) -> float:
    """Unsigned float difference of two angles. Leg placement does not use it: see place_leg."""
    d = abs(a - b) % 360.0
    return 360.0 - d if d > 180.0 else d


# Leg placement compares angles in integer tenths of a degree. The geometry kernel
# (kernel/src/legs.rs) uses the same contract, and kernel/fixtures/boundaries.json holds both to
# the same answers. Float comparisons cannot: in doubles 16.4 - 1.4 is 14.999999999999998, so a
# margin of exactly 15 degrees would be refused.
TENTHS_PER_TURN = 3600
HALF_TURN_TENTHS = 1800
MAX_OFF_TENTHS = 450
MIN_MARGIN_TENTHS = 150


def to_tenths(deg: float) -> int | None:
    """An angle as integer tenths of a degree in [0, 3600), or None when it is not finite.

    Normalise into [0, 360), then t = floor(x * 10 + 0.5), and 3600 becomes 0. floor(+0.5)
    rounds an exact half up; round() rounds it to even and would disagree with the kernel.
    Inputs carry at most one decimal place (corner bearings are baked to 0.1 and headings come
    from compass words), so this rounding never moves a real input.
    """
    if not math.isfinite(deg):
        return None
    t = math.floor((deg % 360.0) * 10.0 + 0.5)
    return 0 if t == TENTHS_PER_TURN else t


def ang_diff_tenths(a: int, b: int) -> int:
    """Unsigned difference of two angles in tenths, in [0, 1800]."""
    d = a - b
    if d > HALF_TURN_TENTHS:
        d -= TENTHS_PER_TURN
    elif d <= -HALF_TURN_TENTHS:
        d += TENTHS_PER_TURN
    return abs(d)


def circular_mean(values: list[float]) -> float:
    sx = sum(math.sin(math.radians(v)) for v in values)
    cy = sum(math.cos(math.radians(v)) for v in values)
    return math.degrees(math.atan2(sx, cy)) % 360.0


def compass8(bearing: float) -> str:
    names = ["n", "ne", "e", "se", "s", "sw", "w", "nw"]
    return names[int(((bearing % 360) + 22.5) // 45) % 8]


def place_leg(heading: float | None, legs: list[dict[str, Any]]) -> str | None:
    """Approach leg = leg whose outward bearing is nearest heading + 180.

    Unplaced (None) when the heading is missing or not finite, when the best leg is more than
    45.0 degrees off, or when it beats the runner-up by less than 15.0 degrees. All of it is
    worked in integer tenths (to_tenths), the same as the geometry kernel's leg_for_heading.
    """
    if heading is None or not legs:
        return None
    h = to_tenths(heading)
    if h is None:
        return None
    target = (h + HALF_TURN_TENTHS) % TENTHS_PER_TURN
    ranked = []
    for leg in legs:
        b = to_tenths(leg["bearingDeg"])
        if b is None:
            raise ValueError(f"leg {leg['legId']} has a bearing that is not finite")
        ranked.append((ang_diff_tenths(target, b), leg["legId"]))
    ranked.sort()
    best_diff, best_id = ranked[0]
    runner_diff = ranked[1][0] if len(ranked) > 1 else TENTHS_PER_TURN
    if best_diff > MAX_OFF_TENTHS or runner_diff - best_diff < MIN_MARGIN_TENTHS:
        return None
    return best_id


# ---------------------------------------------------------------------------------------------
# Time


def iso_utc(moment: dt.datetime) -> str:
    return moment.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_iso_utc(text: str) -> dt.datetime:
    if not isinstance(text, str) or not text.endswith("Z"):
        fail(f"expected an ISO UTC time ending in Z, got {text!r}")
    return dt.datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=dt.timezone.utc)


def now_utc() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc).replace(microsecond=0)


# ---------------------------------------------------------------------------------------------
# Files


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    return sha256_bytes(path.read_bytes())


def records_bytes(records: list[dict[str, Any]]) -> bytes:
    """Canonical records file: one record per line, sorted keys, compact separators."""
    if not records:
        return b"[]\n"
    lines = [
        json.dumps(r, sort_keys=True, separators=(",", ":"), ensure_ascii=False) for r in records
    ]
    return ("[\n" + ",\n".join(lines) + "\n]\n").encode("utf-8")


def pretty_bytes(obj: Any) -> bytes:
    return (json.dumps(obj, indent=2, ensure_ascii=False) + "\n").encode("utf-8")


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.tmp-{os.getpid()}")
    try:
        with open(tmp, "wb") as fh:
            fh.write(data)
            fh.flush()
            os.fsync(fh.fileno())
        os.replace(tmp, path)
    finally:
        if tmp.exists():
            tmp.unlink()


def write_all_atomic(outputs: list[tuple[Path, bytes]]) -> None:
    """Write several files. Every payload is built before this is called, so a refused input
    never reaches it. Manifests go last so a pinned sha256 never points at a missing file."""
    for path, data in outputs:
        write_atomic(path, data)


def read_json_file(path: Path, what: str) -> Any:
    if not path.is_file():
        fail(f"{what} not found: {path}")
    raw = path.read_bytes()
    return parse_json_body(raw, what)


def parse_json_body(raw: bytes, what: str) -> Any:
    head = raw.lstrip()[:1]
    if not head:
        fail(f"{what} is empty")
    if head == b"<":
        fail(f"{what} is HTML, not JSON")
    try:
        return json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        fail(f"{what} is not valid JSON ({exc.__class__.__name__}: {exc})")


def load_corner_file(slug: str) -> dict[str, Any]:
    corner = read_json_file(CORNERS_DIR / f"{slug}.json", f"corner file for {slug}")
    if not isinstance(corner, dict):
        fail(f"corner file for {slug} is not an object")
    center = corner.get("center")
    if not (
        isinstance(center, dict)
        and isinstance(center.get("lat"), (int, float))
        and isinstance(center.get("lon"), (int, float))
    ):
        fail(f"corner file for {slug} has no numeric center")
    legs = corner.get("legs")
    if not isinstance(legs, list) or not legs:
        fail(f"corner file for {slug} has no legs")
    for leg in legs:
        if not (
            isinstance(leg, dict)
            and isinstance(leg.get("legId"), str)
            and isinstance(leg.get("bearingDeg"), (int, float))
        ):
            fail(f"corner file for {slug} has a malformed leg: {leg!r}")
    return corner


# ---------------------------------------------------------------------------------------------
# Network (content-checked, paced)

_last_request: dict[str, float] = {}


def _pace(host: str, seconds: float) -> None:
    last = _last_request.get(host)
    if last is not None:
        wait = seconds - (time.monotonic() - last)
        if wait > 0:
            time.sleep(wait)
    _last_request[host] = time.monotonic()


def http_fetch(
    url: str,
    *,
    pace_s: float,
    data: bytes | None = None,
    timeout: float = 120.0,
) -> bytes:
    host = urllib.parse.urlsplit(url).hostname or url
    _pace(host, pace_s)
    req = urllib.request.Request(url, data=data, headers={"User-Agent": USER_AGENT})
    started = time.monotonic()
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            body = resp.read()
            status = resp.status
            ctype = resp.headers.get("Content-Type", "")
    except urllib.error.HTTPError as exc:
        fail(f"HTTP {exc.code} from {host}")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        fail(f"network error from {host}: {exc.__class__.__name__}: {exc}")
    finally:
        _last_request[host] = time.monotonic()
    took = time.monotonic() - started
    print(f"  fetched {host} status {status} {len(body)} bytes {took:.1f}s ({ctype})")
    return body


def soda_get(base: str, params: dict[str, str]) -> list[dict[str, Any]]:
    """One SODA request. The body must parse to a JSON list of objects."""
    url = base + "?" + urllib.parse.urlencode(params)
    body = http_fetch(url, pace_s=GOV_PACE_S)
    parsed = parse_json_body(body, f"SODA body from {base}")
    if isinstance(parsed, dict) and parsed.get("error"):
        fail(f"SODA error from {base}: {str(parsed.get('message', parsed))[:300]}")
    if not isinstance(parsed, list) or not all(isinstance(r, dict) for r in parsed):
        fail(f"SODA body from {base} is not a JSON list of objects")
    return parsed


def soda_get_all(base: str, params: dict[str, str], page: int = 5000) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    offset = 0
    while True:
        batch = soda_get(base, {**params, "$limit": str(page), "$offset": str(offset)})
        rows.extend(batch)
        if len(batch) < page:
            return rows
        offset += page


def soda_metadata(view_url: str) -> dict[str, Any]:
    body = http_fetch(view_url, pace_s=GOV_PACE_S)
    parsed = parse_json_body(body, f"metadata from {view_url}")
    if not isinstance(parsed, dict) or not isinstance(parsed.get("columns"), list):
        fail(f"metadata from {view_url} has no column list")
    return parsed


def require_columns(meta: dict[str, Any], needed: list[str], dataset: str) -> None:
    have = {c.get("fieldName") for c in meta["columns"] if isinstance(c, dict)}
    missing = [n for n in needed if n not in have]
    if missing:
        fail(f"dataset {dataset} is missing columns {missing}")


def quote_soql(value: str) -> str:
    if not isinstance(value, str) or "'" in value:
        fail(f"refusing to quote key {value!r}")
    return "'" + value + "'"


def chunks(items: list[str], size: int) -> list[list[str]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


# ---------------------------------------------------------------------------------------------
# Summaries


def placed_share(records: list[dict[str, Any]]) -> tuple[int, int]:
    total = 0
    placed = 0
    for rec in records:
        for veh in rec["vehicles"]:
            total += 1
            if veh["leg"] is not None:
                placed += 1
    return placed, total


def pct(part: int, whole: int) -> str:
    return f"{(100.0 * part / whole):.1f}%" if whole else "n/a"
