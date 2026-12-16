"""Publish one finished GLB. This module needs only the Python standard library."""

import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory


def publish_model(root: Path, slug: str, build):
    if not re.fullmatch(r"[a-z0-9-]+", slug):
        raise ValueError("invalid corner slug")
    corner = json.loads((root / "data/corners" / f"{slug}.json").read_bytes())
    if corner["slug"] != slug:
        raise ValueError("corner slug does not match its filename")

    target = root / "public/models" / f"{slug}.glb"
    target.parent.mkdir(parents=True, exist_ok=True)
    # Keep the raw and packed files beside the destination for a single atomic rename.
    with TemporaryDirectory(dir=target.parent) as folder:
        packed = Path(folder) / target.name
        build(corner, packed)
        size = packed.stat().st_size
        if not 0 < size <= 1_500_000:
            raise ValueError(f"{slug}: invalid model size ({size} bytes)")
        packed.replace(target)
    return target, size
