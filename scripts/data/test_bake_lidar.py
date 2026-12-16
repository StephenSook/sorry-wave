#!/usr/bin/env python3
"""Tests for bake_lidar.py. Standard library unittest; needs the lidar venv (numpy, pyproj, laspy).

Run: python -I scripts/data/test_bake_lidar.py
"""

from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))

import numpy as np  # noqa: E402
import pyproj  # noqa: E402

import bake_lidar as bl  # noqa: E402
import snapshot_lib as lib  # noqa: E402


class PackingTest(unittest.TestCase):
    def test_round_trip(self) -> None:
        x = [0.0, 29.96, -30.0, 12.34, -0.05]
        y = [0.0, -29.94, 30.0, -7.66, 0.04]
        z = [0.0, 312.7, -3.21, 0.06, 1000.0]
        cls = [2, 6, 5, 1, 255]
        r, g, b = [0, 255, 10, 1, 2], [0, 128, 20, 3, 4], [0, 1, 30, 5, 6]
        inten = [0, 65535, 1234, 7, 42]
        data = bl.pack_records(x, y, z, cls, r, g, b, inten)
        self.assertEqual(len(data), 12 * len(x))
        rec = bl.unpack_records(data)
        self.assertEqual(len(rec), len(x))
        for name, want in (("x_dm", x), ("y_dm", y), ("z_dm", z)):
            got = rec[name].astype(float) / 10.0
            self.assertTrue(np.all(np.abs(got - np.array(want)) <= 0.05 + 1e-9), name)
        self.assertEqual(rec["cls"].tolist(), cls)
        self.assertEqual(rec["r"].tolist(), r)
        self.assertEqual(rec["g"].tolist(), g)
        self.assertEqual(rec["b"].tolist(), b)
        self.assertEqual(rec["intensity"].tolist(), inten)
        # Byte layout is fixed: little-endian int16 x at offset 0, uint16 intensity at offset 10.
        self.assertEqual(data[0:2], (0).to_bytes(2, "little", signed=True))
        self.assertEqual(data[12:14], (300).to_bytes(2, "little", signed=True))
        self.assertEqual(data[22:24], (65535).to_bytes(2, "little"))
        self.assertEqual(data[18], 6)  # class of the second point

    def test_out_of_range_refused(self) -> None:
        with self.assertRaises(lib.BakeError):
            bl.pack_records([3300.0], [0.0], [0.0], [2], [0], [0], [0], [0])
        with self.assertRaises(lib.BakeError):
            bl.pack_records([0.0], [0.0], [0.0], [256], [0], [0], [0], [0])
        with self.assertRaises(lib.BakeError):
            bl.unpack_records(b"\x00" * 13)


class ProjectionTest(unittest.TestCase):
    def test_centre_is_origin_for_every_corner(self) -> None:
        for slug in bl.SLUGS:
            c = lib.load_corner_file(slug)["center"]
            x, y = bl.local_xy_np(c["lat"], c["lon"], np.array([c["lat"]]), np.array([c["lon"]]))
            self.assertEqual((float(x[0]), float(y[0])), (0.0, 0.0), slug)

    def test_ten_metres_east_is_100_dm(self) -> None:
        geod = pyproj.Geod(ellps="WGS84")
        for slug in bl.SLUGS:
            c = lib.load_corner_file(slug)["center"]
            lon, lat, _ = geod.fwd(c["lon"], c["lat"], 90.0, 10.0)
            x, y = bl.local_xy_np(c["lat"], c["lon"], np.array([lat]), np.array([lon]))
            rec = bl.unpack_records(bl.pack_records(x, y, [0.0], [2], [0], [0], [0], [0]))
            self.assertLessEqual(abs(int(rec["x_dm"][0]) - 100), 1, slug)
            self.assertLessEqual(abs(int(rec["y_dm"][0])), 1, slug)

    def test_same_formula_as_snapshot_lib(self) -> None:
        lat0, lon0 = 40.6840665, -73.9774813
        lats = np.array([40.6841, 40.68380, 40.68431])
        lons = np.array([-73.97700, -73.97790, -73.97735])
        x, y = bl.local_xy_np(lat0, lon0, lats, lons)
        for i in range(len(lats)):
            ex, ey = lib.local_xy(lat0, lon0, float(lats[i]), float(lons[i]))
            self.assertAlmostEqual(float(x[i]), ex, places=9)
            self.assertAlmostEqual(float(y[i]), ey, places=9)

    def test_inverse_round_trip(self) -> None:
        lat0, lon0 = 41.8671665, -87.6469157
        lat, lon = bl.local_to_latlon(lat0, lon0, 30.0, -30.0)
        x, y = lib.local_xy(lat0, lon0, lat, lon)
        self.assertAlmostEqual(x, 30.0, places=6)
        self.assertAlmostEqual(y, -30.0, places=6)


class BoxTest(unittest.TestCase):
    def test_points_outside_the_box_are_dropped(self) -> None:
        x = np.array([0.0, 30.0, -30.0, 30.01, -30.5, 10.0, 0.0, 29.99])
        y = np.array([0.0, 30.0, -30.0, 0.0, 0.0, 45.0, -30.01, -29.99])
        keep = bl.in_box(x, y)
        self.assertEqual(keep.tolist(), [True, True, True, False, False, False, False, True])

    def test_decimation_is_deterministic_and_capped(self) -> None:
        g = np.linspace(-29.9, 29.9, 600)
        x, y = np.meshgrid(g, g)
        x, y = x.ravel(), y.ravel()
        z = np.zeros_like(x)
        first = bl.decimate(x, y, z, limit=50_000)
        second = bl.decimate(x, y, z, limit=50_000)
        self.assertEqual(first.tolist(), second.tolist())
        self.assertLessEqual(len(first), 50_000)
        self.assertTrue(np.all(np.diff(first) > 0))
        small = bl.decimate(x[:10], y[:10], z[:10], limit=50_000)
        self.assertEqual(small.tolist(), list(range(10)))


class LazCheckTest(unittest.TestCase):
    def test_non_laz_body_refused(self) -> None:
        for body in (b"", b"LAS", b"<html><body>Access Denied</body></html>", b'{"a": 1}'):
            with self.assertRaises(lib.BakeError):
                bl.check_laz(body, "test body")
        self.assertEqual(bl.check_laz(b"LASF" + b"\x00" * 8, "ok"), b"LASF" + b"\x00" * 8)

    def test_fetch_laz_refuses_html_served_with_200(self) -> None:
        class Reply:
            def __init__(self, body: bytes, url: str = bl.BUCKET + "/X/ept-data/0-0-0-0.laz") -> None:
                self.body = body
                self.url = url

            def geturl(self) -> str:
                return self.url

            def __enter__(self) -> "Reply":
                return self

            def __exit__(self, *exc: object) -> None:
                return None

            def read(self) -> bytes:
                return self.body

        html = Reply(b"<!DOCTYPE html><title>challenge</title>")
        with mock.patch.object(bl.urllib.request, "urlopen", return_value=html):
            with self.assertRaises(lib.BakeError):
                bl.fetch_laz("https://example.invalid/0-0-0-0.laz", "node 0-0-0-0")

        # A body that is valid LAZ is still refused when a redirect left the allowed hosts.
        moved = Reply(b"LASF" + b"\x00" * 8, "https://attacker.invalid/x.laz")
        with mock.patch.object(bl.urllib.request, "urlopen", return_value=moved):
            with self.assertRaises(lib.BakeError):
                bl.fetch_laz(bl.BUCKET + "/X/ept-data/0-0-0-0.laz", "node 0-0-0-0")


class ResourceNameTest(unittest.TestCase):
    def test_only_plain_names_become_url_paths(self) -> None:
        self.assertEqual(bl.safe_resource("GA_Statewide_B2_2018"), "GA_Statewide_B2_2018")
        for bad in ("../x", "a/b", "a?b", "a#b", "a%2Fb", "", None, 7, "a" * 129):
            with self.assertRaises(lib.BakeError):
                bl.safe_resource(bad)


class ManifestFormatTest(unittest.TestCase):
    def test_short_lists_inline_and_objects_open(self) -> None:
        text = bl.manifest_bytes({"a": [1, 2], "b": {"c": "d"}, "e": []}).decode()
        self.assertEqual(text, '{\n  "a": [1, 2],\n  "b": {\n    "c": "d"\n  },\n  "e": []\n}\n')


if __name__ == "__main__":
    unittest.main(verbosity=2)
