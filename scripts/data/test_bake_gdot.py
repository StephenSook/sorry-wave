#!/usr/bin/env python3
"""Tests for the Georgia bake from a GDOT Crash Data Dashboard export. Standard library only.

Every row here is made up. No Georgia record from the real export appears in this file.

Run: python3 -I scripts/data/test_bake_gdot.py
"""

from __future__ import annotations

import datetime as dt
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import bake_gdot as bg  # noqa: E402
import snapshot_lib as lib  # noqa: E402

LAT0, LON0 = lib.CORNERS["ga-chastain-frey"]["fixed_center"]
HEADER = [
    "# Serious Injuries",
    "Agency Name (Crash Level) ",
    "Date",
    "Time",
    "Manner of Collision (Crash Level) ",
    "Latitude",
    "Longitude",
]
RETRIEVED = dt.datetime(2026, 12, 16, 16, 17, tzinfo=dt.timezone.utc)


def csv_bytes(rows: list[list[str]], header: list[str] = HEADER) -> bytes:
    def cell(v: str) -> str:
        return '"' + v.replace('"', '""') + '"'

    lines = [",".join(cell(h) for h in header)] + [",".join(cell(v) for v in r) for r in rows]
    return ("\n".join(lines) + "\n").encode("utf-8")


def row(date: str, time: str, kind: str, north_m: float, agency: str = "Test PD") -> list[str]:
    lat = LAT0 + north_m / 110574.0
    return ["0", agency, date, time, kind, f"{lat:.6f}", f"{LON0:.6f}"]


class KeyTest(unittest.TestCase):
    def test_same_cells_give_the_same_key(self) -> None:
        self.assertEqual(bg.row_key(["a", "b"]), bg.row_key(["a", "b"]))
        self.assertTrue(bg.row_key(["a"]).startswith("gdd-"))
        self.assertEqual(len(bg.row_key(["a"])), 4 + 20)

    def test_cells_are_length_prefixed_not_joined(self) -> None:
        # Joined on any separator, ("ab", "c") and ("a", "bc") would collide.
        self.assertNotEqual(bg.row_key(["ab", "c"]), bg.row_key(["a", "bc"]))
        self.assertNotEqual(bg.row_key(["a,b"]), bg.row_key(["a", "b"]))


class WhenTest(unittest.TestCase):
    def test_eastern_standard_time(self) -> None:
        self.assertEqual(lib.iso_utc(bg.local_when("2024-01-05", "17:21:00")), "2024-01-05T22:21:00Z")

    def test_eastern_daylight_time(self) -> None:
        self.assertEqual(lib.iso_utc(bg.local_when("2024-07-05", "17:21:00")), "2024-07-05T21:21:00Z")

    def test_late_evening_moves_to_the_next_utc_day(self) -> None:
        self.assertEqual(lib.iso_utc(bg.local_when("2025-12-20", "21:30:00")), "2025-12-21T02:30:00Z")

    def test_blank_or_malformed_time_is_none(self) -> None:
        self.assertIsNone(bg.local_when("2024-01-05", ""))
        self.assertIsNone(bg.local_when("2024-01-05", "5pm"))

    def test_malformed_date_is_refused(self) -> None:
        with self.assertRaises(lib.BakeError):
            bg.local_when("01/05/2024", "17:21:00")


class ReadTest(unittest.TestCase):
    def test_reads_stripped_header_and_rows(self) -> None:
        header, rows = bg.read_export(csv_bytes([row("2024-01-05", "10:00:00", "Rear End", 5)]))
        self.assertIn("Manner of Collision (Crash Level)", header)
        self.assertEqual(len(rows), 1)

    def test_refuses_html(self) -> None:
        with self.assertRaises(lib.BakeError):
            bg.read_export(b"<html>blocked</html>")

    def test_refuses_a_missing_column(self) -> None:
        with self.assertRaises(lib.BakeError):
            bg.read_export(csv_bytes([["0", "x"]], header=["# Serious Injuries", "Date"]))

    def test_refuses_a_ragged_row(self) -> None:
        raw = csv_bytes([row("2024-01-05", "10:00:00", "Rear End", 5)]) + b'"1","2"\n'
        with self.assertRaises(lib.BakeError):
            bg.read_export(raw)

    def test_refuses_a_bad_coordinate(self) -> None:
        bad = row("2024-01-05", "10:00:00", "Rear End", 5)
        bad[5] = "north"
        header, rows = bg.read_export(csv_bytes([bad]))
        with self.assertRaises(lib.BakeError):
            bg.bake_corner("ga-chastain-frey", header, rows, RETRIEVED)


class BakeCornerTest(unittest.TestCase):
    def bake(self, rows: list[list[str]]):
        header, parsed = bg.read_export(csv_bytes(rows))
        return bg.bake_corner("ga-chastain-frey", header, parsed, RETRIEVED)

    def test_keeps_rows_within_40_m_and_drops_the_rest(self) -> None:
        records, flagged = self.bake(
            [
                row("2024-01-05", "10:00:00", "Rear End", 10),
                row("2024-01-06", "11:00:00", "Angle Crash", 39.5),
                row("2024-01-07", "12:00:00", "Head On", 41),
            ]
        )
        self.assertEqual([r["collisionType"] for r in records], ["Rear End", "Angle Crash"])
        self.assertEqual(flagged, 0)

    def test_record_has_exactly_the_record_fields_and_no_vehicles(self) -> None:
        records, _ = self.bake([row("2024-01-05", "10:00:00", "Rear End", 10)])
        self.assertEqual(
            set(records[0]), {"sourceKey", "date", "x", "y", "collisionType", "vehicles", "pedBike"}
        )
        self.assertEqual(records[0]["vehicles"], [])
        self.assertIsNone(records[0]["pedBike"])
        self.assertEqual(records[0]["date"], "2024-01-05T15:00:00Z")
        self.assertAlmostEqual(records[0]["y"], 10 * 110540.0 / 110574.0, places=1)

    def test_stores_the_source_text_stripped_and_unchanged(self) -> None:
        records, _ = self.bake([row("2024-01-05", "10:00:00", "  Sideswipe-Same Direction ", 5)])
        self.assertEqual(records[0]["collisionType"], "Sideswipe-Same Direction")

    def test_a_blank_type_is_none(self) -> None:
        records, _ = self.bake([row("2024-01-05", "10:00:00", "", 5)])
        self.assertIsNone(records[0]["collisionType"])

    def test_flags_rows_dated_after_retrieval_or_without_a_time(self) -> None:
        records, flagged = self.bake(
            [
                row("2027-01-01", "10:00:00", "Rear End", 5),
                row("2024-01-05", "", "Rear End", 6),
                row("2024-01-05", "10:00:00", "Rear End", 7),
            ]
        )
        self.assertEqual(len(records), 1)
        self.assertEqual(flagged, 2)

    def test_sorted_by_date_then_key(self) -> None:
        records, _ = self.bake(
            [row("2025-03-01", "10:00:00", "Rear End", 5), row("2024-03-01", "10:00:00", "Rear End", 6)]
        )
        self.assertEqual([r["date"][:4] for r in records], ["2024", "2025"])

    def test_refuses_an_exact_duplicate_inside_the_radius(self) -> None:
        same = row("2024-01-05", "10:00:00", "Rear End", 5)
        with self.assertRaises(lib.BakeError):
            self.bake([same, list(same)])

    def test_ignores_an_exact_duplicate_outside_the_radius(self) -> None:
        far = row("2024-01-05", "10:00:00", "Rear End", 500)
        records, _ = self.bake([far, list(far), row("2024-01-06", "10:00:00", "Angle Crash", 5)])
        self.assertEqual(len(records), 1)


class FlagsTest(unittest.TestCase):
    def test_lists_duplicates_missing_times_and_late_rows_file_wide(self) -> None:
        dup = row("2024-01-05", "10:00:00", "Rear End", 900)
        header, rows = bg.read_export(
            csv_bytes(
                [
                    dup,
                    list(dup),
                    row("2024-01-05", "", "Rear End", 900),
                    row("2027-02-01", "10:00:00", "Head On", 900),
                ]
            )
        )
        flags = bg.file_flags(header, rows, RETRIEVED)
        self.assertEqual(
            sorted(f["reason"] for f in flags),
            ["dated after the export was retrieved", "exact copy of another row", "no time of day"],
        )


class MainTest(unittest.TestCase):
    def test_refuses_to_write_records_inside_the_repo(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            export = Path(tmp) / "cobb.csv"
            export.write_bytes(csv_bytes([row("2024-01-05", "10:00:00", "Rear End", 5)]))
            with self.assertRaises(lib.BakeError):
                bg.main(
                    [
                        "--export", str(export),
                        "--private-dir", str(lib.REPO_ROOT / "tmp-private"),
                        "--manifest-dir", str(Path(tmp) / "m"),
                        "--retrieved-at", "2026-12-16T16:17:00Z",
                    ]
                )

    def test_writes_private_records_manifest_and_capture(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            export = Path(tmp) / "cobb.csv"
            export.write_bytes(
                csv_bytes(
                    [
                        row("2024-01-05", "10:00:00", "Rear End", 5),
                        row("2024-02-05", "10:00:00", "Angle Crash", 6),
                    ]
                )
            )
            private, manifests = Path(tmp) / "p", Path(tmp) / "m"
            code = bg.main(
                [
                    "--export", str(export), "--slug", "ga-chastain-frey",
                    "--private-dir", str(private), "--manifest-dir", str(manifests),
                    "--retrieved-at", "2026-12-16T16:17:00Z",
                ]
            )
            self.assertEqual(code, 0)
            manifest = lib.read_json_file(manifests / "ga-chastain-frey" / "manifest.json", "m")
            self.assertEqual(manifest["row_count"], 2)
            self.assertFalse(manifest["records_in_repo"])
            self.assertEqual(manifest["retrieved_at"], "2026-12-16T16:17:00Z")
            self.assertIn("Crash Data Dashboard", manifest["source"])
            records = (private / "ga-chastain-frey" / "records.json").read_bytes()
            self.assertEqual(lib.sha256_bytes(records), manifest["sha256"])
            capture = lib.read_json_file(Path(tmp) / "cobb.capture.json", "capture")
            self.assertEqual(capture["file_sha256"], lib.sha256_bytes(export.read_bytes()))

    def test_a_second_bake_reads_the_saved_time_and_refuses_a_different_one(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            export = Path(tmp) / "cobb.csv"
            export.write_bytes(csv_bytes([row("2024-01-05", "10:00:00", "Rear End", 5)]))
            args = [
                "--export", str(export), "--slug", "ga-chastain-frey",
                "--private-dir", str(Path(tmp) / "p"), "--manifest-dir", str(Path(tmp) / "m"),
            ]
            self.assertEqual(bg.main(args + ["--retrieved-at", "2026-12-16T16:17:00Z"]), 0)
            self.assertEqual(bg.main(args), 0)
            with self.assertRaises(lib.BakeError):
                bg.main(args + ["--retrieved-at", "2026-12-15T09:00:00Z"])


if __name__ == "__main__":
    unittest.main()
