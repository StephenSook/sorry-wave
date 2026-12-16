#!/usr/bin/env python3
"""Derive each corner's approach legs from OpenStreetMap. Standard library only.

Usage:
  python3 scripts/data/bake_osm.py --all              # fetch from Overpass, then derive
  python3 scripts/data/bake_osm.py --all --from-raw   # derive from data/raw/osm/<slug>.json
  python3 scripts/data/bake_osm.py --slug S --raw-file F --out O   # explicit files (tests)

A leg is one approach road, with its outward bearing in degrees from north, clockwise. Each
named carriageway is cut by a 45 m circle around the centre. At each cut:
- the position bearing (centre to cut point) says where the carriageway leaves the junction;
- the azimuth (direction the road runs there, pointing away from the centre) says which way
  a vehicle on it travels.
Cuts of the same street whose position bearings lie within 25 degrees merge into one leg. The
leg's bearingDeg is the circular mean of its azimuths, because a vehicle's heading is compared
with the road's direction, not with where a carriageway happens to sit beside the median.
"""

from __future__ import annotations

import argparse
import re
import sys
import urllib.parse
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))

import snapshot_lib as lib  # noqa: E402

MIRRORS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
QUERY_RADIUS_M = 150
MERGE_DEG = 25.0
ROAD_CLASSES = {
    "motorway",
    "trunk",
    "primary",
    "secondary",
    "tertiary",
    "unclassified",
    "residential",
    "living_street",
}
ODBL_NOTICE = (
    "Derived from OpenStreetMap data. (c) OpenStreetMap contributors. "
    "Available under the Open Database License (ODbL) 1.0: "
    "https://www.openstreetmap.org/copyright. This derived file is shared under the same licence."
)


def overpass_query(lat: float, lon: float) -> str:
    return (
        "[out:json][timeout:90];"
        f'way(around:{QUERY_RADIUS_M},{lat},{lon})["highway"];'
        "out body geom;"
    )


def check_overpass(parsed: Any, what: str) -> dict[str, Any]:
    if not isinstance(parsed, dict) or not isinstance(parsed.get("elements"), list):
        lib.fail(f"{what} is not an Overpass JSON object with an elements list")
    remark = str(parsed.get("remark", ""))
    if "error" in remark.lower():
        lib.fail(f"{what} carries an Overpass error remark: {remark[:200]}")
    ways = [e for e in parsed["elements"] if isinstance(e, dict) and e.get("type") == "way"]
    if not ways:
        lib.fail(f"{what} holds no ways")
    for way in ways:
        geom = way.get("geometry")
        nodes = way.get("nodes")
        if not isinstance(geom, list) or not isinstance(nodes, list) or len(geom) != len(nodes):
            lib.fail(f"{what} has a way without matching nodes and geometry: {way.get('id')}")
    return parsed


def fetch_overpass(lat: float, lon: float) -> tuple[bytes, str]:
    data = urllib.parse.urlencode({"data": overpass_query(lat, lon)}).encode()
    failures: list[str] = []
    for mirror in MIRRORS:
        host = urllib.parse.urlsplit(mirror).hostname or mirror
        try:
            body = lib.http_fetch(mirror, pace_s=lib.OVERPASS_PACE_S, data=data, timeout=150)
            check_overpass(lib.parse_json_body(body, f"Overpass body from {host}"), host)
            return body, host
        except lib.BakeError as exc:
            print(f"  mirror {host} refused: {exc}")
            failures.append(f"{host}: {exc}")
            if len(failures) >= 2:
                break
    lib.fail(
        "Overpass failed on two mirrors ("
        + "; ".join(failures)
        + "). Enter legs by hand from OSM way geometry and note it in data/README.md."
    )
    raise AssertionError("unreachable")


def point_segment_dist(p0: tuple[float, float], p1: tuple[float, float]) -> float:
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    a = dx * dx + dy * dy
    t = 0.0 if a == 0 else max(0.0, min(1.0, -(p0[0] * dx + p0[1] * dy) / a))
    qx, qy = p0[0] + t * dx, p0[1] + t * dy
    return (qx * qx + qy * qy) ** 0.5


def polyline_local(way: dict[str, Any], lat0: float, lon0: float) -> list[tuple[float, float]]:
    return [lib.local_xy(lat0, lon0, pt["lat"], pt["lon"]) for pt in way["geometry"]]


def min_dist(points: list[tuple[float, float]]) -> float:
    if len(points) == 1:
        return (points[0][0] ** 2 + points[0][1] ** 2) ** 0.5
    return min(point_segment_dist(points[i], points[i + 1]) for i in range(len(points) - 1))


def crossings(points: list[tuple[float, float]], r: float) -> list[float]:
    return [pos for pos, _ in cuts(points, r)]


def _cut(at: tuple[float, float], direction: tuple[float, float]) -> tuple[float, float]:
    """(position bearing of `at` seen from the centre, outward azimuth of `direction`)."""
    pos = lib.bearing_deg(at[0], at[1])
    azimuth = lib.bearing_deg(direction[0], direction[1])
    if lib.ang_diff(azimuth, pos) > 90.0:
        azimuth = (azimuth + 180.0) % 360.0
    return pos, azimuth


def _interior_crossings(
    p0: tuple[float, float], p1: tuple[float, float], r: float
) -> list[float]:
    """Segment parameters t, strictly between 0 and 1, where the segment crosses the circle.

    A tangent touch is not a crossing. A crossing exactly at either end of the segment is left
    to the vertex rule in `cuts`, so a vertex shared by two segments is counted once.
    """
    dx, dy = p1[0] - p0[0], p1[1] - p0[1]
    a = dx * dx + dy * dy
    if a == 0:
        return []
    b = 2 * (p0[0] * dx + p0[1] * dy)
    f0 = p0[0] ** 2 + p0[1] ** 2 - r * r  # < 0 inside, 0 on, > 0 outside
    f1 = p1[0] ** 2 + p1[1] ** 2 - r * r
    if f0 < 0 < f1 or f1 < 0 < f0:
        # Exactly one crossing: the root that leaves (start inside) or enters (start outside).
        root = max(b * b - 4 * a * f0, 0.0) ** 0.5
        t = (-b + root) / (2 * a) if f0 < 0 else (-b - root) / (2 * a)
        return [min(max(t, 0.0), 1.0)]
    if f0 == 0 and f1 == 0:
        return []
    if f0 == 0 or f1 == 0:
        # One root is the end on the circle; the other, if strictly inside, is a crossing.
        other = -b / a if f0 == 0 else f0 / a
        return [other] if 0.0 < other < 1.0 else []
    if f0 > 0 and f1 > 0:
        disc = b * b - 4 * a * f0
        if disc <= 0:
            return []  # misses the circle, or only touches it
        root = disc**0.5
        ts = [(-b - root) / (2 * a), (-b + root) / (2 * a)]
        return ts if all(0.0 < t < 1.0 for t in ts) else []
    return []  # both ends inside


def cuts(points: list[tuple[float, float]], r: float) -> list[tuple[float, float]]:
    """Each place the polyline crosses the circle, once: (position bearing seen from the
    centre, outward azimuth of the road there). Azimuth is what a vehicle heading compares
    with.

    A crossing between vertices uses its segment's direction. A vertex exactly on the circle
    is a crossing only when the road is inside on one side of it and outside on the other; its
    direction is the segment that lies outside the circle. A first or last vertex exactly on
    the circle is a crossing only when its one segment runs outside. A vertex that only
    touches the circle, and a segment tangent to it, are not crossings.
    """

    def outside(vertex: tuple[float, float], toward: tuple[float, float]) -> bool:
        # Leaving a point on the circle toward `toward`: outside unless it heads inward.
        dx, dy = toward[0] - vertex[0], toward[1] - vertex[1]
        return vertex[0] * dx + vertex[1] * dy >= 0

    out: list[tuple[float, float]] = []
    n = len(points)
    for k in range(n):
        v = points[k]
        if v[0] ** 2 + v[1] ** 2 == r * r:
            before = outside(v, points[k - 1]) if k > 0 else None
            after = outside(v, points[k + 1]) if k < n - 1 else None
            out_side = [s for s in (before, after) if s is not None]
            crossing = (before is not None and after is not None and before != after) or (
                len(out_side) == 1 and out_side[0]
            )
            if crossing:
                neighbour = points[k + 1] if after else points[k - 1]
                out.append(_cut(v, (neighbour[0] - v[0], neighbour[1] - v[1])))
        if k < n - 1:
            p0, p1 = v, points[k + 1]
            direction = (p1[0] - p0[0], p1[1] - p0[1])
            for t in _interior_crossings(p0, p1, r):
                hit = (p0[0] + t * direction[0], p0[1] + t * direction[1])
                out.append(_cut(hit, direction))
    return out


def cluster(bearings: list[float], tol: float) -> list[list[float]]:
    """Single-linkage clustering of bearings on the circle."""
    if not bearings:
        return []
    ordered = sorted(b % 360.0 for b in bearings)
    groups: list[list[float]] = [[ordered[0]]]
    for b in ordered[1:]:
        if lib.ang_diff(b, groups[-1][-1]) <= tol:
            groups[-1].append(b)
        else:
            groups.append([b])
    if len(groups) > 1 and lib.ang_diff(groups[0][0], groups[-1][-1]) <= tol:
        groups[0] = groups[-1] + groups[0]
        groups.pop()
    return groups


def is_road(way: dict[str, Any]) -> bool:
    return way.get("tags", {}).get("highway") in ROAD_CLASSES


def name_of(way: dict[str, Any]) -> str:
    return str(way.get("tags", {}).get("name", ""))


def junction_center(ways: list[dict[str, Any]], pat_a: str, pat_b: str) -> tuple[float, float, int]:
    def node_coords(match: str) -> dict[int, tuple[float, float]]:
        coords: dict[int, tuple[float, float]] = {}
        for way in ways:
            if is_road(way) and re.search(match, name_of(way)):
                for nid, pt in zip(way["nodes"], way["geometry"]):
                    coords[nid] = (pt["lat"], pt["lon"])
        return coords

    a, b = node_coords(pat_a), node_coords(pat_b)
    shared = sorted(set(a) & set(b))
    if not shared:
        lib.fail(f"no OSM node is shared by ways matching {pat_a!r} and {pat_b!r}")
    lat = sum(a[n][0] for n in shared) / len(shared)
    lon = sum(a[n][1] for n in shared) / len(shared)
    return round(lat, 7), round(lon, 7), len(shared)


def derive(
    slug: str, parsed: dict[str, Any], capture: dict[str, Any], raw_sha: str
) -> dict[str, Any]:
    conf = lib.CORNERS[slug]
    ways = [e for e in parsed["elements"] if e.get("type") == "way"]
    if conf["fixed_center"] is not None:
        lat0, lon0 = conf["fixed_center"]
        how = "fixed: the point the research used for its GDOT server queries"
    else:
        pat_a, pat_b = conf["junction_pair"]
        lat0, lon0, n_shared = junction_center(ways, pat_a, pat_b)
        how = f"OSM: centroid of the {n_shared} node(s) shared by the two streets' road ways"

    legs: list[dict[str, Any]] = []
    roads: list[dict[str, Any]] = []
    for street in conf["streets"]:
        street_cuts: list[tuple[float, float, int]] = []
        for way in ways:
            if not is_road(way) or not re.search(street["pattern"], name_of(way)):
                continue
            pts = polyline_local(way, lat0, lon0)
            if min_dist(pts) > lib.LEG_RADIUS_M:
                continue
            roads.append(
                {
                    "osmWayId": way["id"],
                    "name": name_of(way),
                    "highway": way["tags"].get("highway"),
                    "oneway": way["tags"].get("oneway", "no"),
                    "points": [[round(x, 1), round(y, 1)] for x, y in pts],
                }
            )
            for pos, azimuth in cuts(pts, lib.LEG_RADIUS_M):
                street_cuts.append((pos, azimuth, way["id"]))
        if not street_cuts:
            lib.fail(f"{slug}: no carriageway of {street['name']} crosses the 45 m circle")
        for group in cluster([pos for pos, _, _ in street_cuts], MERGE_DEG):
            members = [c for c in street_cuts if any(abs(c[0] - g) < 1e-9 for g in group)]
            position = lib.circular_mean([c[0] for c in members])
            legs.append(
                {
                    "legId": f"{street['short']}-{lib.compass8(position)}",
                    "name": street["name"],
                    "bearingDeg": round(lib.circular_mean([c[1] for c in members]), 1),
                    "carriagewayBearings": sorted(round(c[0], 1) for c in members),
                    "carriagewayAzimuths": sorted(round(c[1], 1) for c in members),
                    "osmWayIds": sorted({c[2] for c in members}),
                }
            )
    ids = [leg["legId"] for leg in legs]
    if len(set(ids)) != len(ids):
        lib.fail(f"{slug}: two legs share an id {ids}; the merge rule needs review")
    legs.sort(key=lambda leg: leg["bearingDeg"])

    spikes = []
    for street in conf["spike_streets"]:
        nearest = None
        spike_cuts: dict[str, list[float]] = {"40": [], "45": []}
        way_ids = []
        for way in ways:
            if not is_road(way) or not re.search(street["pattern"], name_of(way)):
                continue
            pts = polyline_local(way, lat0, lon0)
            d = min_dist(pts)
            nearest = d if nearest is None else min(nearest, d)
            way_ids.append(way["id"])
            spike_cuts["40"].extend(round(b, 1) for b in crossings(pts, 40.0))
            spike_cuts["45"].extend(round(b, 1) for b in crossings(pts, 45.0))
        spikes.append(
            {
                "name": street["name"],
                "short": street["short"],
                "osmWayIds": sorted(way_ids),
                "nearestM": None if nearest is None else round(nearest, 1),
                "entersRadius40": nearest is not None and nearest <= 40.0,
                "bearingsAt40": sorted(spike_cuts["40"]),
                "bearingsAt45": sorted(spike_cuts["45"]),
            }
        )

    osm_base = parsed.get("osm3s", {}).get("timestamp_osm_base")
    return {
        "slug": slug,
        "center_name": conf["center_name"],
        "city": conf["city"],
        "source": conf["source"],
        "center": {"lat": lat0, "lon": lon0, "how": how},
        "radius_m": int(lib.RADIUS_M),
        "leg_radius_m": int(lib.LEG_RADIUS_M),
        "legs": legs,
        "spikes": spikes,
        "roads": sorted(roads, key=lambda r: r["osmWayId"]),
        "geometry_source": {
            "kind": capture.get("kind", "OpenStreetMap via Overpass API"),
            "fetched_from": capture.get("fetched_from"),
            "fetched_at": capture.get("fetched_at"),
            "osm_base": osm_base,
            "query": overpass_query(*conf["seed"]),
            "raw_file": f"data/raw/osm/{slug}.json",
            "raw_sha256": raw_sha,
        },
        "licence": ODBL_NOTICE,
    }


def main(argv: list[str]) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--slug", action="append", default=[])
    ap.add_argument("--all", action="store_true")
    ap.add_argument("--from-raw", action="store_true", help="derive from data/raw/osm, no network")
    ap.add_argument("--raw-file", type=Path, help="explicit raw Overpass file (one slug)")
    ap.add_argument("--out", type=Path, help="explicit output corner file (one slug)")
    args = ap.parse_args(argv)

    slugs = list(lib.CORNERS) if args.all else args.slug
    if not slugs:
        lib.fail("name at least one --slug, or --all")
    for slug in slugs:
        if slug not in lib.CORNERS:
            lib.fail(f"unknown slug {slug!r}")
    if (args.raw_file or args.out) and len(slugs) != 1:
        lib.fail("--raw-file and --out take exactly one --slug")

    outputs: list[tuple[Path, bytes]] = []
    for slug in slugs:
        print(f"{slug}:")
        raw_path = args.raw_file or (lib.RAW_DIR / "osm" / f"{slug}.json")
        capture_path = raw_path.with_name(raw_path.stem + ".capture.json")
        if args.from_raw or args.raw_file:
            raw = raw_path.read_bytes() if raw_path.is_file() else b""
            if not raw:
                lib.fail(f"raw Overpass file missing or empty: {raw_path}")
            parsed = check_overpass(lib.parse_json_body(raw, f"raw Overpass file {raw_path}"), slug)
            capture = {}
            if capture_path.is_file():
                capture = lib.read_json_file(capture_path, f"capture note {capture_path}")
                if not isinstance(capture, dict):
                    lib.fail(f"capture note {capture_path} is not an object")
        else:
            raw, host = fetch_overpass(*lib.CORNERS[slug]["seed"])
            parsed = check_overpass(lib.parse_json_body(raw, f"Overpass body for {slug}"), slug)
            capture = {
                "kind": "OpenStreetMap via Overpass API",
                "fetched_from": host,
                "fetched_at": lib.iso_utc(lib.now_utc()),
                "query": overpass_query(*lib.CORNERS[slug]["seed"]),
            }
            # The body passed its content check, so it is cached at once: a later refusal in
            # the leg rules must not throw away a good pull from a flaky service.
            lib.write_all_atomic([(raw_path, raw), (capture_path, lib.pretty_bytes(capture))])
            print(f"wrote {raw_path} and {capture_path.name}")
        corner = derive(slug, parsed, capture, lib.sha256_bytes(raw))
        for leg in corner["legs"]:
            print(
                f"  leg {leg['legId']:<22} {leg['bearingDeg']:6.1f}  "
                f"cut positions {leg['carriagewayBearings']} azimuths {leg['carriagewayAzimuths']}"
            )
        for spike in corner["spikes"]:
            print(
                f"  spike {spike['name']}: nearest {spike['nearestM']} m, "
                f"enters 40 m: {spike['entersRadius40']}, bearings at 40 m {spike['bearingsAt40']}"
            )
        outputs.append((args.out or (lib.CORNERS_DIR / f"{slug}.json"), lib.pretty_bytes(corner)))
    lib.write_all_atomic(outputs)
    for path, _ in outputs:
        print(f"wrote {path}")
    return 0


if __name__ == "__main__":
    lib.run_main(main)
