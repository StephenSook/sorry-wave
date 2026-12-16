"""Follow people and cars at 10 Hz and time their observed crossing visits."""

from collections import defaultdict
from itertools import product

import av
import numpy as np
import supervision as sv
from trackers import ByteTrackTracker

from pet import FPS, interaction, severity, wilson

MODEL = "PekingU/rtdetr_r50vd_coco_o365"
REVISION = "457857cec8ac28ddede40ecee9eed2beca321af8"
CLASSES = ("person", "car")
CROP = (464, 112, 720, 368)
ANCHORS = {"person": sv.Position.BOTTOM_CENTER, "car": sv.Position.CENTER}


def samples(frames):
    """First presentation at or after each tick. Never compress a missing tick."""
    tick = 0
    for seconds, frame in frames:
        if seconds >= (tick + 1) / FPS:
            raise ValueError(f"missing video sample at tick {tick}")
        if seconds >= tick / FPS:
            yield seconds, frame
            tick += 1


def decode(path):
    with av.open(str(path)) as container:
        stream = container.streams.video[0]
        width = min(stream.width, 1280)
        height = round(stream.height * width / stream.width)
        first = None
        count = 0
        for index, frame in enumerate(container.decode(stream)):
            if first is None:
                first = frame.pts
            seconds = float((frame.pts - first) * frame.time_base)
            yield seconds, (index, frame, width, height)
            count += 1
        if not count or count != stream.frames:
            raise ValueError(f"Decoded {count} frames, expected {stream.frames}")


def video(path):
    for seconds, (index, frame, width, height) in samples(decode(path)):
        yield (
            index,
            seconds,
            frame.to_ndarray(width=width, height=height, format="rgb24"),
        )


class Crossing:
    def __init__(self, polygon, cell_size):
        self.zones = {
            name: sv.PolygonZone(
                polygon=np.array(polygon, dtype=int), triggering_anchors=(anchor,)
            )
            for name, anchor in ANCHORS.items()
        }
        self.cell_size = cell_size

    def cells(self, detections, name="car"):
        inside = self.zones[name].trigger(detections=detections)
        centers = detections.get_anchors_coordinates(anchor=ANCHORS[name])
        return [
            (int(x // self.cell_size), int(y // self.cell_size)) if keep else None
            for keep, (x, y) in zip(inside, centers, strict=True)
        ]


class Detector:
    def __init__(self, crop=CROP):
        import torch
        from transformers import RTDetrForObjectDetection, RTDetrImageProcessor

        self.crop = crop
        self.device = "mps" if torch.backends.mps.is_available() else "cpu"
        torch.set_num_threads(min(4, torch.get_num_threads()))
        self.processor = RTDetrImageProcessor.from_pretrained(MODEL, revision=REVISION)
        self.model = (
            RTDetrForObjectDetection.from_pretrained(
                MODEL, revision=REVISION, use_safetensors=True
            )
            .eval()
            .to(self.device)
        )
        self.labels = self.model.config.label2id

    def detect(self, image):
        import torch

        left, top, right, bottom = self.crop
        crop = image[top:bottom, left:right]
        inputs = self.processor(images=crop, return_tensors="pt").to(self.device)
        with torch.inference_mode():
            result = self.processor.post_process_object_detection(
                self.model(**inputs), threshold=0.1, target_sizes=[crop.shape[:2]]
            )[0]
        boxes = sv.Detections.from_transformers({k: v.cpu() for k, v in result.items()})
        boxes.xyxy += np.array([left, top, left, top], dtype=np.float32)
        return boxes


def trace(path, detector, crossing):
    # Separate trackers keep the classes distinct, including when their boxes overlap.
    trackers = {
        name: ByteTrackTracker(
            frame_rate=FPS, track_activation_threshold=0.3, high_conf_det_threshold=0.3
        )
        for name in CLASSES
    }
    tracks = {name: defaultdict(dict) for name in CLASSES}
    observations = []
    for tick, (index, seconds, image) in enumerate(video(path)):
        detections = detector.detect(image)
        boxes = []
        for name, tracker in trackers.items():
            group = detections[detections.class_id == detector.labels[name]]
            tracked = tracker.update(group)
            for i, cell in enumerate(crossing.cells(tracked, name)):
                number = int(tracked.tracker_id[i])
                if number < 0:
                    continue
                tracks[name][number][tick] = cell
                boxes.append(
                    {
                        "class": name,
                        "id": number,
                        "box": tracked.xyxy[i].tolist(),
                        "cell": cell,
                        "score": float(tracked.confidence[i]),
                    }
                )
        observations.append({"frame": index, "seconds": seconds, "boxes": boxes})
    return tracks, observations


def summarize(tracks, source_frames, rejected=None):
    events = []
    excluded = []
    for (pid, person), (vid, car) in product(
        tracks["person"].items(), tracks["car"].items()
    ):
        if person.keys().isdisjoint(car):
            continue
        gap = interaction(person, car)
        if gap is None:
            continue
        event = {
            "person_id": pid,
            "car_id": vid,
            "cell": gap.cell,
            "pet_seconds": gap.pet,
            "label": severity(gap.pet),
        }
        for name in (
            "pedestrian_entry",
            "pedestrian_exit",
            "vehicle_entry",
            "vehicle_exit",
        ):
            tick = getattr(gap, name)
            event[name + "_tick"] = tick
            event[name + "_frame"] = source_frames[tick]
        reason = (rejected or {}).get((event["pedestrian_entry_frame"], gap.cell))
        if reason:
            excluded.append({**event, "reason": reason})
        else:
            events.append(event)
    n = len(events)
    k = sum(abs(event["pet_seconds"]) < 2 for event in events)
    return {
        "sample_count": len(source_frames),
        "track_counts": {kind: len(group) for kind, group in tracks.items()},
        "interactions": events,
        "excluded": excluded,
        "under_2s": {
            "count": k,
            "total": n,
            "share": k / n if n else None,
            "wilson_95": wilson(k, n) if n else None,
        },
    }
