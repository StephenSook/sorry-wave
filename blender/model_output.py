"""Publish validated table-top models. Only the Python standard library is needed."""

import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory


def load_corner(root: Path, slug: str):
    if not re.fullmatch(r"[a-z0-9-]+", slug):
        raise ValueError("invalid corner slug")
    corner = json.loads((root / "data/corners" / f"{slug}.json").read_bytes())
    if corner["slug"] != slug:
        raise ValueError("corner slug does not match its filename")
    return corner


def publish_model(root: Path, slug: str, build):
    corner = load_corner(root, slug)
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


def publish_ar(root: Path, slug: str, build):
    corner = load_corner(root, slug)
    models = root / "public/models"
    models.mkdir(parents=True, exist_ok=True)
    glb, usdz = models / f"{slug}-ar.glb", models / f"{slug}.usdz"
    with TemporaryDirectory(dir=models) as folder:
        plain, archive = Path(folder) / glb.name, Path(folder) / usdz.name
        build(corner, plain, archive)
        for file in (plain, archive):
            size = file.stat().st_size
            if not 0 < size <= 3_000_000:
                raise ValueError(f"{file.name}: invalid model size ({size} bytes)")

        # Both validated. Keep the old GLB available if the second rename fails.
        backup = Path(folder) / "previous.glb"
        if glb.exists():
            backup.hardlink_to(glb)
        plain.replace(glb)
        try:
            archive.replace(usdz)
        except OSError:
            if backup.exists():
                backup.replace(glb)
            else:
                glb.unlink()
            raise
    return glb, usdz
