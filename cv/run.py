"""Measure all locked drone takes with the original crossing method."""

import json
import tempfile
from pathlib import Path
from time import perf_counter

from PIL import Image

from clip import DATA, LOCK, ROOT, verified_clip
from evidence import moments, render
from pipeline import FPS, MODEL, REVISION, Crossing, Detector, summarize, trace, video
from takes import BASE, REJECTED, SCENES, setup

FROZEN = "f4a4b24f7343775016551802e3692e100431ca0b"
CELL = 20
OUT = ROOT / "out"


def dump(path, value):
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n")


def measure(name, clip, out):
    start = perf_counter()
    path = verified_clip(DATA / Path(clip["member"]).name, clip)
    crop, polygon = SCENES[name]
    index, _, frame = next(video(path))
    if index != 0 or frame.shape[:2] != (720, 1280):
        raise ValueError("Unexpected setup frame")
    setup(out / f"{name}-setup.png", frame, crop, polygon)
    report = {
        "clip": clip,
        "frozen_commit": FROZEN,
        "model": MODEL,
        "revision": REVISION,
        "sample_hz": FPS,
        "crop_xyxy": crop,
        "crossing_xy": polygon,
        "cell_px": CELL,
        "metres_per_pixel": "NOT VERIFIED",
    }
    if not polygon:
        report["status"] = "no marked crossing in view"
        return report, []

    detector = Detector(crop)
    tracks, observations = trace(path, detector, Crossing(polygon, CELL))
    with (DATA / f"{name}.jsonl").open("w") as stream:
        for row in observations:
            stream.write(json.dumps(row, allow_nan=False) + "\n")
    report["device"] = detector.device
    frames = [row["frame"] for row in observations]
    report.update(summarize(tracks, frames, REJECTED.get(name)))
    report["wall_seconds"] = round(perf_counter() - start, 2)
    return report, observations


def conflict(target, path, report, observations):
    event = min(report["interactions"], key=lambda row: abs(row["pet_seconds"]))
    tick = moments(event)["conflict"]
    observation = observations[tick]
    size = report["cell_px"]
    x, y = event["cell"]
    origin = (min(960, max(0, x * size - 150)), min(540, max(0, y * size - 80)))
    for t, (index, _, image) in enumerate(video(path)):
        if t == tick:
            if index != observation["frame"]:
                raise ValueError("Evidence frame differs from tracked frame")
            rgb = render(image, observation, "conflict", event, size, origin)
            Image.fromarray(rgb).save(target, quality=85)
            if target.stat().st_size >= 300_000:
                raise ValueError("Conflict frame exceeds size limit")
            return {"conflict": index}
    raise ValueError("Missing conflict frame")


def summary_row(name, report):
    if "status" in report:
        return {"take": name, "status": report["status"]}
    events = report["interactions"]
    return {
        "take": name,
        "pairs": len(events),
        "excluded": len(report["excluded"]),
        "shortest_abs_pet_s": min(
            (abs(e["pet_seconds"]) for e in events), default=None
        ),
        "near_misses": sum(e["label"] == "near miss" for e in events),
        "critical": sum(e["label"] == "critical" for e in events),
        "wilson_95": report["under_2s"]["wilson_95"],
        "wall_seconds": report["wall_seconds"],
    }


def publish(name, report, observations, out):
    report["still_frames"] = {}
    if name == BASE:
        original = json.loads((OUT / f"{BASE}.json").read_text())
        # The original report at faef567 recorded the time only in README.md.
        original.setdefault("wall_seconds", 332.85)
        original.setdefault("frozen_commit", FROZEN)
        rerun = json.loads(json.dumps(report))
        for field in ("wall_seconds", "still_frames"):
            rerun[field] = original[field]
        if rerun != original:
            dump(DATA / f"{BASE}-rerun.json", report)
            raise ValueError("Baseline differs. See data/scenario1_drone-rerun.json")
        print(f"Baseline reproduced in {report['wall_seconds']} s", flush=True)
        report = original
    elif report.get("under_2s", {}).get("count"):
        path = DATA / Path(report["clip"]["member"]).name
        report["still_frames"] = conflict(
            out / f"{name}-conflict.webp", path, report, observations
        )
    dump(out / f"{name}.json", report)
    return summary_row(name, report)


def main():
    clips = json.loads(LOCK.read_text())
    if clips.keys() != SCENES.keys():
        raise ValueError("Scene and clip lists differ")
    with tempfile.TemporaryDirectory(dir=OUT) as work:
        out = Path(work)
        rows = []
        for name, clip in clips.items():
            report, observations = measure(name, clip, out)
            row = publish(name, report, observations, out)
            rows.append(row)
            print(row, flush=True)
        dump(out / "summary.json", rows)
        for path in out.iterdir():
            path.replace(OUT / path.name)


if __name__ == "__main__":
    main()
