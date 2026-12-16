#!/usr/bin/env python3
"""Rebuild every snapshot from its raw pull, independently of the bake scripts, and compare.

This script shares no code with the bakes. From the raw pull alone it rebuilds what each
records file should hold, then compares the two record by record:

- which crashes are in: the set of (sourceKey, date) pairs, chosen with a second distance
  method (straight-line distance between WGS84 earth-centred points, which equals the surface
  distance to well under a millimetre at 40 m) and its own date parsing;
- each record's x and y, collisionType and pedBike;
- NYC and Chicago: each record's vehicles, in order, joined from the raw vehicle pull by this
  script's own code, with each vehicle's leg (its own leg rule, worked in whole tenths of a
  degree), maneuver and onRed.

It also checks each manifest's count, window, sha256, retrieval time and missing-coordinate
count. It never uses a manifest's numbers to make its own. It refuses a raw pull with a
repeated crash key or vehicle id, or a malformed coordinate.

The heading and maneuver tables below are typed again from the table in data/README.md, so
this script checks the bakes' code, not that table: a wrong row in the README table would be
wrong in both.

Output, one line per slug:  slug count window sha256 missing=N
A mismatch or a missing input is reported on stderr and the exit code is 1. For Georgia a
mismatch message gives counts only, never a row's date, type or position.

Usage:
  python3 scripts/data/recount.py --all
  python3 scripts/data/recount.py --slug nyc-atlantic-flatbush --slug chi-halsted-roosevelt
"""

from __future__ import annotations

import argparse
import csv
import datetime as dt
import hashlib
import json
import math
import os
import struct
import sys
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

REPO = Path(__file__).resolve().parents[2]
PROJECT = REPO.parent.parent if REPO.parent.name == "wt" else REPO.parent
PRIVATE = Path(os.environ.get("SORRY_WAVE_PRIVATE_DIR", PROJECT / "research" / "data"))
RADIUS = 40.0
SLUGS = ["ga-chastain-frey", "ga-frey-skipspann", "nyc-atlantic-flatbush", "chi-halsted-roosevelt"]
UTC = dt.timezone.utc
RECORD_FIELDS = {"sourceKey", "date", "x", "y", "collisionType", "vehicles", "pedBike"}
XY_TOLERANCE = 0.006  # the bake rounds x and y to 0.01 m

# Headings in tenths of a degree, clockwise from north.
EIGHT = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"]
NYC_HEADING10 = {name.capitalize(): 450 * i for i, name in enumerate(EIGHT)}
CHI_HEADING10 = {
    abbr: 450 * i for i, abbr in enumerate(["N", "NE", "E", "SE", "S", "SW", "W", "NW"])
}

# Maneuver -> the source values that map to it. Anything else is OTHER.
NYC_MANEUVERS = {
    "STRAIGHT": ["Going Straight Ahead"],
    "LEFT": ["Making Left Turn", "Making Left Turn on Red"],
    "RIGHT": ["Making Right Turn", "Making Right Turn on Red"],
    "U_TURN": ["Making U Turn"],
    "STOPPED": ["Stopped in Traffic", "Slowing or Stopping"],
    "LANE_CHANGE": ["Changing Lanes", "Merging"],
    "BACKING": ["Backing"],
    "PARKED": ["Parked"],
}
NYC_ON_RED = {"Making Left Turn on Red", "Making Right Turn on Red"}
CHI_MANEUVERS = {
    "STRAIGHT": ["STRAIGHT AHEAD"],
    "LEFT": ["TURNING LEFT", "SLOW/STOP - LEFT TURN"],
    "RIGHT": ["TURNING RIGHT", "SLOW/STOP - RIGHT TURN"],
    "U_TURN": ["U-TURN"],
    "STOPPED": ["SLOW/STOP IN TRAFFIC", "SLOW/STOP - LOAD/UNLOAD"],
    "LANE_CHANGE": ["CHANGING LANES", "MERGING"],
    "BACKING": ["BACKING"],
    "PARKED": ["PARKED", "PARKED IN TRAFFIC LANE"],
}
CHI_ON_RED = {"TURNING ON RED"}
NYC_HURT = (
    "number_of_pedestrians_injured",
    "number_of_pedestrians_killed",
    "number_of_cyclist_injured",
    "number_of_cyclist_killed",
)
CHI_WALK_OR_CYCLE_TYPES = {"PEDESTRIAN", "PEDALCYCLIST"}
CHI_WALK_OR_CYCLE_UNITS = {"PEDESTRIAN", "BICYCLE", "NON-MOTOR VEHICLE"}


def ecef(lat: float, lon: float) -> tuple[float, float, float]:
    a = 6378137.0
    e2 = 6.69437999014e-3
    p, lam = math.radians(lat), math.radians(lon)
    n = a / math.sqrt(1 - e2 * math.sin(p) ** 2)
    return (
        n * math.cos(p) * math.cos(lam),
        n * math.cos(p) * math.sin(lam),
        n * (1 - e2) * math.sin(p),
    )


def dist(c: tuple[float, float, float], lat: float, lon: float) -> float:
    q = ecef(lat, lon)
    return math.sqrt(sum((c[i] - q[i]) ** 2 for i in range(3)))


def load(path: Path) -> Any:
    with open(path, "rb") as fh:
        raw = fh.read()
    if raw.lstrip()[:1] in (b"", b"<"):
        raise ValueError(f"{path} is empty or HTML")
    return json.loads(raw)


def utc_text(moment: dt.datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def parse_utc(text: str) -> dt.datetime:
    return dt.datetime.strptime(text, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC)


def position(lat_raw: object, lon_raw: object, what: str) -> tuple[float, float] | None:
    """None when both values are absent; raises ValueError for anything malformed.

    The error names the field but never the value, so a Georgia row's position never reaches
    the terminal.
    """

    def absent(v: object) -> bool:
        return v is None or (isinstance(v, str) and v.strip() == "")

    if absent(lat_raw) and absent(lon_raw):
        return None
    out: list[float] = []
    for name, value, limit in (("latitude", lat_raw, 90.0), ("longitude", lon_raw, 180.0)):
        if isinstance(value, bool) or not isinstance(value, (str, int, float)):
            raise ValueError(f"{what}: {name} is not a number")
        try:
            number = float(value)
        except ValueError:
            raise ValueError(f"{what}: {name} is not a number") from None
        if not math.isfinite(number) or abs(number) > limit:
            raise ValueError(f"{what}: {name} is not finite or out of range")
        out.append(number)
    return out[0], out[1]


def plan_xy(center: dict[str, float], lat: float, lon: float) -> tuple[float, float]:
    """Drawing coordinates in local metres, the plan formula in data/README.md."""
    k = math.cos(math.radians(center["lat"])) * 111320.0
    return (lon - center["lon"]) * k, (lat - center["lat"]) * 110540.0


def legs_in_tenths(corner: dict[str, Any]) -> list[tuple[int, str]]:
    out = []
    for leg in corner["legs"]:
        tenths = round(leg["bearingDeg"] * 10)
        if abs(tenths - leg["bearingDeg"] * 10) > 1e-6:
            raise ValueError(f"leg {leg['legId']} bearing is not in whole tenths of a degree")
        out.append((tenths % 3600, leg["legId"]))
    return out


def approach_leg(heading10: int | None, legs10: list[tuple[int, str]]) -> str | None:
    """The leg the vehicle came in on: the leg pointing nearest the way it came from.

    That direction is the heading turned half a circle. No leg when the nearest is more than
    45 degrees off it, or when the next leg is less than 15 degrees further off.
    """
    if heading10 is None or not legs10:
        return None
    came_from = (heading10 + 1800) % 3600
    gaps = []
    for bearing, leg_id in legs10:
        gap = abs(came_from - bearing) % 3600
        gaps.append((min(gap, 3600 - gap), leg_id))
    gaps.sort()
    nearest, leg_id = gaps[0]
    next_gap = gaps[1][0] if len(gaps) > 1 else 3600
    if nearest > 450 or next_gap - nearest < 150:
        return None
    return leg_id


def lookup(table: dict[str, list[str]], value: str) -> str:
    for maneuver, sources in table.items():
        if value in sources:
            return maneuver
    return "OTHER"


def ga_cutoff(export: Path) -> dt.datetime:
    """The time the export was downloaded, from the capture record saved beside it.

    Never the file's modified time: a copy or a touch moves that.
    """
    with open(export, "rb") as fh:
        file_sha = hashlib.sha256(fh.read()).hexdigest()
    record = load(export.with_name(export.stem + ".capture.json"))
    if not isinstance(record, dict) or record.get("file_sha256") != file_sha:
        raise ValueError("the export capture record does not match the export file's sha256")
    return parse_utc(record["retrieved_at"])


def ga_key(cells: list[str]) -> str:
    """The key the bake gives a GDOT export row, typed again from data/README.md: "gdd-" and
    the first 20 hex digits of SHA-256 over each cell's UTF-8 bytes, each preceded by its
    length as 4 big-endian bytes, in file column order."""
    digest = hashlib.sha256()
    for cell in cells:
        raw = cell.encode("utf-8")
        digest.update(struct.pack(">I", len(raw)) + raw)
    return "gdd-" + digest.hexdigest()[:20]


def ga_expected(
    export: Path, corner: dict[str, Any]
) -> tuple[dict[str, dict[str, Any]], dt.datetime, int]:
    cutoff = ga_cutoff(export)
    georgia = ZoneInfo("America/New_York")
    with open(export, encoding="utf-8-sig", newline="") as fh:
        table = list(csv.reader(fh))
    if not table:
        raise ValueError("the export is empty")
    col = {name.strip(): i for i, name in enumerate(table[0])}
    center = ecef(corner["center"]["lat"], corner["center"]["lon"])
    expected: dict[str, dict[str, Any]] = {}
    inside: set[str] = set()
    missing = 0
    for i, cells in enumerate(table[1:]):
        if len(cells) != len(table[0]):
            raise ValueError(f"export row {i} has the wrong number of cells")
        where = position(cells[col["Latitude"]], cells[col["Longitude"]], f"export row {i}")
        if where is None:
            missing += 1
            continue
        if dist(center, *where) > RADIUS:
            continue
        key = ga_key(cells)
        if key in inside:
            raise ValueError(f"export row {i}: two rows inside the radius are exact copies")
        inside.add(key)
        clock = cells[col["Time"]].strip()
        if len(clock) != 8 or clock[2] != ":" or clock[5] != ":":
            continue
        local = dt.datetime.fromisoformat(f"{cells[col['Date']]}T{clock}").replace(tzinfo=georgia)
        if local > cutoff:
            continue
        x, y = plan_xy(corner["center"], *where)
        kind = cells[col["Manner of Collision (Crash Level)"]].strip()
        expected[key] = {
            "date": utc_text(local),
            "x": x,
            "y": y,
            "collisionType": kind if kind else None,
            "pedBike": None,
            "vehicles": [],
        }
    return expected, cutoff, missing


def socrata_expected(
    slug: str, corner: dict[str, Any], raw_dir: Path
) -> tuple[dict[str, dict[str, Any]], dt.datetime, int]:
    nyc = slug.startswith("nyc-")
    key, veh_id = ("collision_id", "unique_id") if nyc else ("crash_record_id", "crash_unit_id")
    tz = ZoneInfo("America/New_York" if nyc else "America/Chicago")
    raw = raw_dir / slug
    rows = load(raw / "crashes.json")
    vehicle_rows = load(raw / "vehicles.json")
    cutoff = parse_utc(load(raw / "capture.json")["retrieved_at"])
    center = ecef(corner["center"]["lat"], corner["center"]["lon"])
    legs10 = legs_in_tenths(corner)

    units: dict[str, list[dict[str, Any]]] = {}
    seen_ids: set[str] = set()
    for v in vehicle_rows:
        vid = v.get(veh_id)
        if not isinstance(vid, str) or not vid.strip() or not isinstance(v.get(key), str):
            raise ValueError(f"a vehicle row lacks a text {veh_id} or {key}")
        if vid in seen_ids:
            raise ValueError(f"vehicle {veh_id} {vid} appears twice")
        seen_ids.add(vid)
        units.setdefault(v[key], []).append(v)

    expected: dict[str, dict[str, Any]] = {}
    seen: set[str] = set()
    missing = 0
    for r in rows:
        crash = r.get(key)
        if not isinstance(crash, str):
            raise ValueError(f"a crash row lacks a text {key}")
        if crash in seen:
            raise ValueError(f"crash {key} {crash} appears twice")
        seen.add(crash)
        where = position(r.get("latitude"), r.get("longitude"), f"crash {crash}")
        if where is None:
            missing += 1
            continue
        if nyc:
            hh, mm = r["crash_time"].strip().split(":")[:2]
            local = dt.datetime.fromisoformat(r["crash_date"][:10]).replace(
                hour=int(hh), minute=int(mm), tzinfo=tz
            )
        else:
            local = dt.datetime.fromisoformat(r["crash_date"][:19]).replace(tzinfo=tz)
        if local > cutoff or dist(center, *where) > RADIUS:
            continue
        mine = units.get(crash, [])
        vehicles = []
        for u in mine:
            if nyc:
                heading10 = NYC_HEADING10.get(str(u.get("travel_direction", "")))
                said = str(u.get("pre_crash", ""))
                maneuver, on_red = lookup(NYC_MANEUVERS, said), said in NYC_ON_RED
            else:
                if str(u.get("unit_type", "")).upper() == "PEDESTRIAN":
                    continue  # a person on foot is not a vehicle
                heading10 = CHI_HEADING10.get(str(u.get("travel_direction", "")).upper())
                said = str(u.get("maneuver", "")).upper()
                maneuver, on_red = lookup(CHI_MANEUVERS, said), said in CHI_ON_RED
            vehicle: dict[str, Any] = {
                "leg": approach_leg(heading10, legs10),
                "maneuver": maneuver,
            }
            if on_red:
                vehicle["onRed"] = True
            vehicles.append(vehicle)
        if nyc:
            ped_bike = sum(int(r.get(k) or 0) for k in NYC_HURT) > 0
            collision_type = None
        else:
            first = r.get("first_crash_type")
            ped_bike = first in CHI_WALK_OR_CYCLE_TYPES or any(
                str(u.get("unit_type", "")).upper() in CHI_WALK_OR_CYCLE_UNITS for u in mine
            )
            collision_type = first if isinstance(first, str) else None
        x, y = plan_xy(corner["center"], *where)
        expected[crash] = {
            "date": utc_text(local),
            "x": x,
            "y": y,
            "collisionType": collision_type,
            "pedBike": ped_bike,
            "vehicles": vehicles,
        }
    return expected, cutoff, missing


def compare_records(
    expected: dict[str, dict[str, Any]], records: Any, private: bool
) -> list[str]:
    """Record-by-record differences. For private (Georgia) data, counts only."""
    if not isinstance(records, list) or not all(
        isinstance(r, dict) and set(r) == RECORD_FIELDS for r in records
    ):
        return ["the records file is not a list of records with exactly the record fields"]
    problems: list[str] = []
    keys = [r["sourceKey"] for r in records]
    if len(set(keys)) != len(keys):
        problems.append(f"{len(keys) - len(set(keys))} sourceKeys appear more than once")
    order = [(r["date"], r["sourceKey"]) for r in records]
    if order != sorted(order):
        problems.append("records are not sorted by date, then sourceKey")

    want = {(k, e["date"]) for k, e in expected.items()}
    got = {(r["sourceKey"], r["date"]) for r in records}
    absent, extra = sorted(want - got), sorted(got - want)
    if absent or extra:
        line = (
            f"{len(absent)} expected (sourceKey, date) pairs are not in the records and "
            f"{len(extra)} records were not expected"
        )
        if not private:
            line += f" (first missing {absent[:1]}, first extra {extra[:1]})"
        problems.append(line)

    differ: dict[str, list[str]] = {}
    for r in records:
        e = expected.get(r["sourceKey"])
        if e is None or e["date"] != r["date"]:
            continue
        checks = {
            "x and y": all(
                isinstance(r[k], (int, float)) and abs(r[k] - e[k]) <= XY_TOLERANCE
                for k in ("x", "y")
            ),
            "collisionType": r["collisionType"] == e["collisionType"],
            "pedBike": r["pedBike"] is e["pedBike"],
            "vehicles (count, order, leg, maneuver, onRed)": r["vehicles"] == e["vehicles"],
        }
        for name, ok in checks.items():
            if not ok:
                differ.setdefault(name, []).append(r["sourceKey"])
    for name, bad in differ.items():
        line = f"{len(bad)} records differ from the raw pull in {name}"
        if not private:
            line += f" (first {bad[0]})"
        problems.append(line)
    return problems


def recount(slug: str, args: argparse.Namespace) -> tuple[str, list[str]]:
    corner = load(REPO / "data" / "corners" / f"{slug}.json")
    private = slug.startswith("ga-")
    if private:
        expected, cutoff, missing = ga_expected(args.export, corner)
        records_path = args.private_dir / slug / "records.json"
    else:
        expected, cutoff, missing = socrata_expected(slug, corner, args.raw_dir)
        records_path = args.snapshots_dir / slug / "records.json"
    dates = sorted(e["date"] for e in expected.values())
    window = f"{dates[0][:10]}..{dates[-1][:10]}" if dates else "none"
    with open(records_path, "rb") as fh:
        payload = fh.read()
    sha = hashlib.sha256(payload).hexdigest()
    manifest = load(args.snapshots_dir / slug / "manifest.json")

    problems: list[str] = []
    if utc_text(cutoff) != manifest["retrieved_at"]:
        problems.append(
            f"raw capture says retrieved {utc_text(cutoff)} but manifest says "
            f"{manifest['retrieved_at']}"
        )
    if len(dates) != manifest["row_count"]:
        problems.append(f"recount {len(dates)} but manifest row_count {manifest['row_count']}")
    if dates and window != f"{manifest['window_start']}..{manifest['window_end']}":
        problems.append(
            "the recounted window differs from the manifest"
            if private
            else f"window {window} but manifest says {manifest['window_start']}.."
        )
    if sha != manifest["sha256"]:
        problems.append("records file sha256 differs from the manifest")
    if missing != manifest.get("missing_coords_count"):
        problems.append(
            f"recount found {missing} rows with no coordinates but manifest says "
            f"{manifest.get('missing_coords_count')}"
        )
    problems += compare_records(expected, json.loads(payload), private)
    return f"{slug} {len(dates)} {window} {sha} missing={missing}", problems


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument(
        "--export", type=Path, default=PRIVATE / "gdot-dashboard-2026-12-16" / "cobb-collisions.csv"
    )
    ap.add_argument("--private-dir", type=Path, default=PRIVATE / "baked")
    ap.add_argument("--raw-dir", type=Path, default=REPO / "data" / "raw")
    ap.add_argument("--snapshots-dir", type=Path, default=REPO / "data" / "snapshots")
    args = ap.parse_args()
    slugs = SLUGS if args.all else args.slug
    if not slugs or any(s not in SLUGS for s in slugs):
        print(f"name --all or one of {SLUGS}", file=sys.stderr)
        return 2
    bad = False
    for slug in slugs:
        try:
            line, problems = recount(slug, args)
        except (OSError, ValueError, KeyError, TypeError) as exc:
            print(f"{slug}: cannot recount: {exc.__class__.__name__}: {exc}", file=sys.stderr)
            bad = True
            continue
        print(line)
        for p in problems:
            print(f"{slug}: MISMATCH {p}", file=sys.stderr)
            bad = True
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
