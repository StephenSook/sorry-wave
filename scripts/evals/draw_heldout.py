"""Draw held-out set B2 from the same public Vision Zero files as set B.

Run with CPython 3.14 from the repo root:

    python3.14 -I scripts/evals/draw_heldout.py <dc_vision_zero_safety.json> \
        <boston_vision_zero_concerns_current.json>

It checks each raw file against the hash pinned in data/evals/setB/manifest.json, then
redraws set B with its own rule and seed and stops unless every id and text matches the
committed set B. Only then does it draw B2: the same rule, from the rows set B did not
take, starting at seed 210. It writes data/evals/setB2/draw.jsonl (id, source, text) and
prints counts and the seed, never a comment.
"""

import hashlib
import json
import random
import re
import sys
from pathlib import Path

SETB = Path("data/evals/setB")
OUT = Path("data/evals/setB2/draw.jsonl")
# Same screen as set B: no long dashes, @ signs or phone numbers in a drawn comment.
PHONE = re.compile(r"\d{3}[ .-]\d{3}[ .-]\d{4}")


def clean(text: str) -> bool:
    return "\u2014" not in text and "\u2013" not in text and "@" not in text and not PHONE.search(text)


def pools(raw: dict[str, list[dict]], manifest: dict) -> dict[str, list[tuple[str, str]]]:
    """Per city: (id, exact comment) for every row with a nonblank comment, by numeric id."""
    out = {}
    for source in ("dc", "bos"):
        spec = manifest["sources"][source]
        rows = [
            (int(row[spec["id"]]), row[spec["comment"]])
            for row in raw[source]
            if isinstance(row.get(spec["comment"]), str) and row[spec["comment"]].strip()
        ]
        rows.sort()
        if len(rows) != spec["eligible"]:
            sys.exit(f"{source}: {len(rows)} rows with a comment, manifest says {spec['eligible']}")
        out[source] = [(f"{source}:{n}", text) for n, text in rows]
    return out


def draw(pool: dict[str, list[tuple[str, str]]], seed: int, sizes: dict[str, int]):
    rng = random.Random(seed)
    picked = []
    for source in ("dc", "bos"):
        for id_, text in rng.sample(pool[source], sizes[source]):
            picked.append({"id": id_, "source": source, "text": text})
    return picked


def main(dc_path: str, bos_path: str) -> None:
    if sys.version_info[:2] != (3, 14):
        sys.exit(f"needs CPython 3.14 for random.sample, got {sys.version.split()[0]}")
    manifest = json.loads((SETB / "manifest.json").read_text())
    raw = {}
    for source, path in (("dc", dc_path), ("bos", bos_path)):
        data = Path(path).read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if digest != manifest["sources"][source]["rawSha256"]:
            sys.exit(f"{source}: raw sha256 {digest} does not match the set B manifest")
        raw[source] = json.loads(data)
    pool = pools(raw, manifest)
    sizes = {s: manifest["sources"][s]["sampleSize"] for s in ("dc", "bos")}

    # Prove the method: set B's own seed must give set B, id for id and text for text.
    setb = [json.loads(line) for line in (SETB / "items.jsonl").read_text().splitlines()]
    again = draw(pool, manifest["seed"], sizes)
    if [(r["id"], r["text"]) for r in again] != [(r["id"], r["text"]) for r in setb]:
        sys.exit("redrawing set B with its seed did not give the committed set B")
    print(f"set B redrawn exactly: {len(again)} comments with seed {manifest['seed']}")

    taken = {r["id"] for r in setb}
    rest = {s: [row for row in pool[s] if row[0] not in taken] for s in pool}
    for seed in range(210, 10_000):
        b2 = draw(rest, seed, sizes)
        if all(clean(r["text"]) for r in b2):
            break
    else:
        sys.exit("no clean seed below 10000")
    assert not taken & {r["id"] for r in b2}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) + "\n" for r in b2)
    )
    data = OUT.read_bytes()
    print(
        f"set B2 drawn: seed {seed}, {sum(r['source'] == 'dc' for r in b2)} dc and "
        f"{sum(r['source'] == 'bos' for r in b2)} bos comments, none in set B, "
        f"pool left {len(rest['dc'])} dc and {len(rest['bos'])} bos, "
        f"draw.jsonl sha256 {hashlib.sha256(data).hexdigest()}"
    )


if __name__ == "__main__":
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    main(sys.argv[1], sys.argv[2])
