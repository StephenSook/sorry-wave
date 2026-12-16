"""Build credited evidence from the two frames that bound the selected gap."""

import json
import tempfile
from pathlib import Path

import cv2
import numpy as np

from clip import CREDIT
from pipeline import video

INK = (16, 28, 42)
WHITE = (255, 255, 255)
GOLD = (255, 210, 50)
COLORS = {"person": (69, 237, 211), "car": (131, 192, 255)}


def moments(event):
    last = min(event["pedestrian_exit_tick"], event["vehicle_exit_tick"]) - 1
    second = max(event["pedestrian_entry_tick"], event["vehicle_entry_tick"])
    return {"raw": last, "tracked": last, "conflict": second}


def caption(image, text, origin, color=WHITE, scale=0.6):
    cv2.putText(
        image, text, origin, cv2.FONT_HERSHEY_SIMPLEX, scale, color, 2, cv2.LINE_AA
    )


def render(image, observation, kind, event, cell_size, origin=(440, 140)):
    # Enlarge the same region in both detail frames, without moving the grid.
    left_px, top_px = origin
    zoom = 4
    if kind != "raw":
        detail = image[top_px : top_px + 180, left_px : left_px + 320]
        image = cv2.resize(
            detail, None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC
        )
    height, width = image.shape[:2]
    canvas = cv2.copyMakeBorder(image, 0, 86, 0, 0, cv2.BORDER_CONSTANT, value=INK)
    title = f"Frame {observation['frame']}   /   {observation['seconds']:.2f} s"
    if kind == "conflict":
        x = (event["cell"][0] * cell_size - left_px) * zoom
        y = (event["cell"][1] * cell_size - top_px) * zoom
        cell_size *= zoom
        roi = canvas[y : y + cell_size, x : x + cell_size]
        roi[:] = roi * 0.70 + np.array(GOLD) * 0.30
        cv2.rectangle(canvas, (x, y), (x + cell_size - 1, y + cell_size - 1), GOLD, 3)
        title += f"    |    PET {event['pet_seconds']:+.1f} s    /    {event['label']}"
    if kind != "raw":
        title += "    |    4x detail"
        for item in observation["boxes"]:
            name, number = item["class"], item["id"]
            if number != event[name + "_id"]:
                continue
            color = COLORS[name]
            x1, y1, x2, y2 = (
                round((value - offset) * zoom)
                for value, offset in zip(
                    item["box"], (left_px, top_px, left_px, top_px), strict=True
                )
            )
            cv2.rectangle(canvas, (x1, y1), (x2, y2), color, 2)
            anchor_y = y2 if name == "person" else (y1 + y2) // 2
            cv2.circle(canvas, ((x1 + x2) // 2, anchor_y), 3, color, -1)
            left = min(x1, width - 138)
            top = min(height - 28, y2 + 5) if name == "person" else max(0, y1 - 29)
            cv2.rectangle(canvas, (left, top), (left + 137, top + 27), INK, -1)
            caption(canvas, f"{name} {number}", (left + 7, top + 20), color)
    caption(
        canvas, title, (20, height + 32), GOLD if kind == "conflict" else WHITE, 0.7
    )
    caption(canvas, CREDIT, (20, height + 66))
    return canvas


def write_evidence(out, path, report, observations):
    if not report["interactions"]:
        raise ValueError("CANNOT VERIFY a timed interaction. No evidence replaced.")
    event = min(report["interactions"], key=lambda row: abs(row["pet_seconds"]))
    targets = moments(event)
    report["still_frames"] = {
        name: observations[t]["frame"] for name, t in targets.items()
    }
    out.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=out) as work:
        staged = Path(work)
        for tick, (index, _, image) in enumerate(video(path)):
            for kind, target in targets.items():
                if tick != target:
                    continue
                if index != observations[tick]["frame"]:
                    raise ValueError("Evidence frame differs from tracked frame")
                rgb = render(image, observations[tick], kind, event, report["cell_px"])
                if not cv2.imwrite(str(staged / f"{kind}.png"), rgb[:, :, ::-1]):
                    raise OSError(f"Failed to save {kind}")
            if tick >= max(targets.values()):
                break
        if len(list(staged.glob("*.png"))) != len(targets):
            raise ValueError("Incomplete evidence frames")
        result = staged / "scenario1_drone.json"
        result.write_text(json.dumps(report, indent=2, allow_nan=False) + "\n")
        for item in staged.iterdir():
            item.replace(out / item.name)
