"""Shared driver for the two arrow-city bakes (NYC and Chicago). Standard library only.

A bake has two halves:
1. pull: fetch the crash rows inside a 60 m server-side circle (full history), then the vehicle
   rows for every crash within 40 m, and save both raw pulls under data/raw/<slug>/;
2. build: turn the raw pull into records.json and manifest.json. The build half needs no
   network, so `--from-raw` re-runs it and must reproduce the same sha256.
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable
from zoneinfo import ZoneInfo

import snapshot_lib as lib

SERVER_RADIUS_M = 60
SINCE_2021 = "2021-01-01"


@dataclass(frozen=True)
class Crash:
    key: str
    when: dt.datetime
    # Both None when the source row has no position at all (counted, never placed).
    lat: float | None
    lon: float | None
    collision_type: str | None
    ped_bike: bool


def _blank(value: Any) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


def _coordinate(value: Any, limit: float, name: str, what: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (str, int, float)):
        lib.fail(f"{what} has a {name} that is not a number: {value!r}")
    try:
        number = float(value)
    except ValueError:
        lib.fail(f"{what} has a {name} that is not a number: {value!r}")
    if not math.isfinite(number) or abs(number) > limit:
        lib.fail(f"{what} has a {name} out of range: {value!r}")
    return number


def read_lat_lon(row: dict[str, Any], what: str) -> tuple[float, float] | tuple[None, None]:
    """The crash's latitude and longitude.

    (None, None) when both are absent, null or blank: a genuinely missing position, which the
    bake counts in the manifest. Anything else that is not a finite number in range (text such
    as "unknown", NaN, a latitude past 90, one coordinate without the other) stops the bake.
    """
    lat_raw, lon_raw = row.get("latitude"), row.get("longitude")
    if _blank(lat_raw) and _blank(lon_raw):
        return None, None
    return (
        _coordinate(lat_raw, 90.0, "latitude", what),
        _coordinate(lon_raw, 180.0, "longitude", what),
    )


@dataclass(frozen=True)
class Unit:
    heading: float | None
    maneuver: str
    on_red: bool


@dataclass(frozen=True)
class Adapter:
    slug: str
    source: str
    dataset_ids: tuple[str, str]
    crash_base: str
    veh_base: str
    crash_meta: str
    veh_meta: str
    key: str
    # The vehicle table's own row identity (NYC unique_id, Chicago crash_unit_id). Every vehicle
    # row must carry one and no two rows may share it, so a repeated row cannot count twice.
    veh_id: str
    crash_select: tuple[str, ...]
    veh_select: tuple[str, ...]
    veh_order: str
    id_chunk: int
    tz: str
    parse_crash: Callable[[dict[str, Any], ZoneInfo], Crash]
    parse_unit: Callable[[dict[str, Any]], Unit | None]
    # pedBike for one crash from its crash row and its vehicle rows. Each source has its own
    # definition (data/README.md), so the rule lives in the adapter, not in this driver.
    ped_bike: Callable[[Crash, list[dict[str, Any]]], bool]
    unmapped: Callable[[list[dict[str, Any]]], dict[str, int]]


def raw_paths(slug: str, raw_dir: Path) -> dict[str, Path]:
    base = raw_dir / slug
    return {
        "crashes": base / "crashes.json",
        "vehicles": base / "vehicles.json",
        "capture": base / "capture.json",
    }


def crash_params(ad: Adapter, lat: float, lon: float) -> dict[str, str]:
    return {
        "$select": ",".join(ad.crash_select),
        "$where": f"within_circle(location, {lat}, {lon}, {SERVER_RADIUS_M})",
        "$order": ad.key,
    }


def pull(ad: Adapter, corner: dict[str, Any], tz: ZoneInfo) -> dict[str, bytes]:
    lat0, lon0 = corner["center"]["lat"], corner["center"]["lon"]
    retrieved = lib.now_utc()
    print("  reading dataset metadata")
    crash_meta = lib.soda_metadata(ad.crash_meta)
    lib.require_columns(crash_meta, list(ad.crash_select), ad.dataset_ids[0])
    veh_meta = lib.soda_metadata(ad.veh_meta)
    lib.require_columns(veh_meta, list(ad.veh_select), ad.dataset_ids[1])

    params = crash_params(ad, lat0, lon0)
    print(f"  pulling crashes within {SERVER_RADIUS_M} m (server circle), full history")
    crashes = lib.soda_get_all(ad.crash_base, params)
    if not crashes:
        lib.fail(f"{ad.slug}: the crash pull returned no rows")
    keys = []
    for row in crashes:
        crash = ad.parse_crash(row, tz)
        if crash.lat is None or crash.lon is None:
            continue
        if lib.geodesic_m(lat0, lon0, crash.lat, crash.lon) <= lib.RADIUS_M:
            keys.append(crash.key)
    keys = sorted(set(keys))
    print(f"  {len(crashes)} crash rows; {len(keys)} within 40 m; pulling their vehicle rows")
    vehicles: list[dict[str, Any]] = []
    for part in lib.chunks(keys, ad.id_chunk):
        where = f"{ad.key} in (" + ",".join(lib.quote_soql(k) for k in part) + ")"
        vehicles.extend(
            lib.soda_get_all(
                ad.veh_base,
                {"$select": ",".join(ad.veh_select), "$where": where, "$order": ad.veh_order},
            )
        )
    capture = {
        "slug": ad.slug,
        "retrieved_at": lib.iso_utc(retrieved),
        "center": {"lat": lat0, "lon": lon0},
        "crash_query": {"url": ad.crash_base, "params": params},
        "vehicle_query": {
            "url": ad.veh_base,
            "select": ",".join(ad.veh_select),
            "where": f"{ad.key} in (<keys of crashes within 40 m>), {ad.id_chunk} keys a request",
            "order": ad.veh_order,
        },
        "rows_updated_at": {
            ad.dataset_ids[0]: crash_meta.get("rowsUpdatedAt"),
            ad.dataset_ids[1]: veh_meta.get("rowsUpdatedAt"),
        },
        "attribution": {
            ad.dataset_ids[0]: crash_meta.get("attribution"),
            ad.dataset_ids[1]: veh_meta.get("attribution"),
        },
        "licence": {
            ad.dataset_ids[0]: crash_meta.get("license"),
            ad.dataset_ids[1]: veh_meta.get("license"),
        },
    }
    return {
        "crashes": lib.records_bytes(crashes),
        "vehicles": lib.records_bytes(vehicles),
        "capture": lib.pretty_bytes(capture),
    }


def load_raw(ad: Adapter, payloads: dict[str, bytes]) -> tuple[list, list, dict]:
    crashes = lib.parse_json_body(payloads["crashes"], f"{ad.slug} raw crashes")
    vehicles = lib.parse_json_body(payloads["vehicles"], f"{ad.slug} raw vehicles")
    capture = lib.parse_json_body(payloads["capture"], f"{ad.slug} raw capture")
    for name, rows in (("crashes", crashes), ("vehicles", vehicles)):
        if not isinstance(rows, list) or not all(isinstance(r, dict) for r in rows):
            lib.fail(f"{ad.slug} raw {name} is not a JSON list of objects")
    if not crashes:
        lib.fail(f"{ad.slug} raw crashes is empty")
    if not isinstance(capture, dict) or "retrieved_at" not in capture:
        lib.fail(f"{ad.slug} raw capture lacks retrieved_at")
    lib.parse_iso_utc(capture["retrieved_at"])
    for row in crashes:
        if not isinstance(row.get(ad.key), str):
            lib.fail(f"{ad.slug} raw crash row lacks a text {ad.key}")
    veh_ids: set[str] = set()
    for row in vehicles:
        if not isinstance(row.get(ad.key), str):
            lib.fail(f"{ad.slug} raw vehicle row lacks a text {ad.key}")
        vid = row.get(ad.veh_id)
        if not isinstance(vid, str) or not vid.strip():
            lib.fail(f"{ad.slug} raw vehicle row lacks a text {ad.veh_id}")
        if vid in veh_ids:
            lib.fail(f"{ad.slug}: vehicle {ad.veh_id} {vid} appears twice in the raw pull")
        veh_ids.add(vid)
    return crashes, vehicles, capture


def build(
    ad: Adapter, corner: dict[str, Any], crashes: list, vehicles: list, capture: dict, tz: ZoneInfo
) -> tuple[list[dict[str, Any]], int, dict[str, Any]]:
    lat0, lon0 = corner["center"]["lat"], corner["center"]["lon"]
    if capture.get("center") != {"lat": lat0, "lon": lon0}:
        lib.fail(f"{ad.slug}: the raw pull was taken at a different centre than the corner file")
    retrieved = lib.parse_iso_utc(capture["retrieved_at"])
    legs = corner["legs"]
    units_by_key: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for row in vehicles:
        units_by_key[row[ad.key]].append(row)

    records: list[dict[str, Any]] = []
    flagged = 0
    within60 = 0
    missing = 0
    seen: set[str] = set()
    for row in crashes:
        crash = ad.parse_crash(row, tz)
        if crash.key in seen:
            lib.fail(f"{ad.slug}: crash key {crash.key} appears twice in the raw pull")
        seen.add(crash.key)
        if crash.lat is None or crash.lon is None:
            missing += 1
            continue
        dist = lib.geodesic_m(lat0, lon0, crash.lat, crash.lon)
        if dist <= 60.0 and crash.when <= retrieved:
            within60 += 1
        if dist > lib.RADIUS_M:
            continue
        if crash.when > retrieved:
            flagged += 1
            continue
        x, y = lib.local_xy(lat0, lon0, crash.lat, crash.lon)
        units = units_by_key.get(crash.key, [])
        ped_bike = ad.ped_bike(crash, units)
        vehs = []
        for unit_row in units:
            unit = ad.parse_unit(unit_row)
            if unit is None:
                continue
            veh: dict[str, Any] = {
                "leg": lib.place_leg(unit.heading, legs),
                "maneuver": unit.maneuver,
            }
            if unit.on_red:
                veh["onRed"] = True
            vehs.append(veh)
        records.append(
            {
                "sourceKey": crash.key,
                "date": lib.iso_utc(crash.when),
                "x": round(x, 2),
                "y": round(y, 2),
                "collisionType": crash.collision_type,
                "vehicles": vehs,
                "pedBike": ped_bike,
            }
        )
    records.sort(key=lambda r: (r["date"], r["sourceKey"]))
    stats = {"within60": within60, "missing_coords": missing, "unmapped": ad.unmapped(vehicles)}
    return records, flagged, stats


def window_summary(records: list[dict[str, Any]], since: str | None) -> str:
    sel = [r for r in records if since is None or r["date"][:10] >= since]
    placed, total = lib.placed_share(sel)
    peds = sum(1 for r in sel if r["pedBike"])
    first = sel[0]["date"][:10] if sel else "-"
    last = sel[-1]["date"][:10] if sel else "-"
    label = "all-time" if since is None else f"since {since}"
    return (
        f"{label:>16}: {len(sel)} crashes ({first} to {last}), {total} vehicle rows, "
        f"{placed} placed on a leg ({lib.pct(placed, total)}), {peds} with a walker or cyclist"
    )


def manifest_for(
    ad: Adapter,
    corner: dict[str, Any],
    records: list,
    flagged: int,
    missing: int,
    capture: dict,
    sha: str,
) -> dict[str, Any]:
    if not records:
        lib.fail(f"{ad.slug}: no records within 40 m; refusing to write an empty snapshot")
    params = capture["crash_query"]["params"]
    vq = capture["vehicle_query"]
    query = (
        f"crashes: {capture['crash_query']['url']}?$select={params['$select']}"
        f"&$where={params['$where']}&$order={params['$order']} (paged 5000; full history); "
        f"vehicles: {vq['url']}?$select={vq['select']}&$where={vq['where']}"
        f"&$order={vq['order']}. "
        "Then kept locally: WGS84 geodesic distance to the centre at most 40 m, and a crash time "
        "no later than the retrieval time."
    )
    return {
        "source": ad.source,
        "dataset_ids": list(ad.dataset_ids),
        "query": query,
        "center_name": corner["center_name"],
        "radius_m": int(lib.RADIUS_M),
        "window_start": records[0]["date"][:10],
        "window_end": records[-1]["date"][:10],
        "retrieved_at": capture["retrieved_at"],
        "row_count": len(records),
        "flagged_count": flagged,
        "missing_coords_count": missing,
        "sha256": sha,
        "records_in_repo": True,
    }


def main(ad: Adapter, argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=f"Bake the {ad.slug} snapshot")
    ap.add_argument("--from-raw", action="store_true", help="rebuild from data/raw, no network")
    ap.add_argument("--raw-dir", type=Path, default=lib.RAW_DIR)
    ap.add_argument("--out-dir", type=Path, default=lib.SNAPSHOTS_DIR)
    args = ap.parse_args(argv)

    tz = ZoneInfo(ad.tz)
    corner = lib.load_corner_file(ad.slug)
    paths = raw_paths(ad.slug, args.raw_dir)
    if args.from_raw:
        payloads = {}
        for name, path in paths.items():
            if not path.is_file():
                lib.fail(f"raw file missing: {path}")
            payloads[name] = path.read_bytes()
        fresh = False
    else:
        print(f"{ad.slug}: pulling from {ad.crash_base}")
        payloads = pull(ad, corner, tz)
        fresh = True

    crashes, vehicles, capture = load_raw(ad, payloads)
    records, flagged, stats = build(ad, corner, crashes, vehicles, capture, tz)
    payload = lib.records_bytes(records)
    sha = lib.sha256_bytes(payload)
    missing = stats["missing_coords"]
    manifest = manifest_for(ad, corner, records, flagged, missing, capture, sha)

    print(f"{ad.slug}: {len(records)} records within 40 m, flagged {flagged}, sha256 {sha}")
    print(f"  crash rows with no coordinates (counted, not placed): {missing}")
    print(window_summary(records, None))
    print(window_summary(records, SINCE_2021))
    print(f"  sensitivity (not shipped): {stats['within60']} crashes within 60 m")
    if stats["unmapped"]:
        print(f"  maneuver values mapped to OTHER: {stats['unmapped']}")

    outputs: list[tuple[Path, bytes]] = []
    if fresh:
        outputs += [(paths[name], payloads[name]) for name in ("crashes", "vehicles", "capture")]
    out = args.out_dir / ad.slug
    outputs += [(out / "records.json", payload), (out / "manifest.json", lib.pretty_bytes(manifest))]
    lib.write_all_atomic(outputs)
    for path, _ in outputs:
        print(f"wrote {path}")
    return 0
