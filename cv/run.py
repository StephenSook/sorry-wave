"""Run the locked clip with a fixed grid on the crossing north of the roundabout."""

import json
from time import perf_counter

from clip import LOCK, ROOT, verified_clip
from evidence import write_evidence
from pipeline import CROP, FPS, MODEL, REVISION, Crossing, Detector, summarize, trace

POLYGON = [(558, 238), (646, 238), (640, 260), (548, 260)]
CELL = 20
# Visual review of this locked clip only. The two person boxes followed a
# motorcycle and rider. Keep the original detections and gaps in the report.
REJECTED = {
    (6792, (29, 12)): "Rider on a motorcycle",
    (6828, (28, 12)): "Partial box on the motorcycle and rider",
}


def main():
    start = perf_counter()
    path = verified_clip()
    detector = Detector()
    tracks, observations = trace(path, detector, Crossing(POLYGON, CELL))
    with (path.parent / "observations.jsonl").open("w") as stream:
        for row in observations:
            stream.write(json.dumps(row, allow_nan=False) + "\n")
    report = {
        "clip": json.loads(LOCK.read_text()),
        "model": MODEL,
        "revision": REVISION,
        "device": detector.device,
        "sample_hz": FPS,
        "crop_xyxy": CROP,
        "crossing_xy": POLYGON,
        "cell_px": CELL,
        "metres_per_pixel": "NOT VERIFIED",
        **summarize(tracks, [row["frame"] for row in observations], REJECTED),
    }
    print(json.dumps(report), flush=True)
    write_evidence(ROOT / "out", path, report, observations)
    print(f"Elapsed {perf_counter() - start:.2f} s")


if __name__ == "__main__":
    main()
