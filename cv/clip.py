"""Fetch only Scenario 1's no-fall drone view and check the uncompressed bytes."""

import hashlib
import io
import json
import shutil
import tempfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LOCK = ROOT / "data.lock.json"
MEMBER = "Dataset_Multi-perspective Traffic Video Recording/Scenario 1/Drone/Drone_1_no_fall.MP4"
CLIP = ROOT / "data" / Path(MEMBER).name
URL = "https://zenodo.org/records/18375218/files/Dataset_Multi-perspective%20Traffic%20Video%20Recording.zip?download=1"
SIZE = 867_730_380
CREDIT = "Staged crossing, Universidad de Murcia, CC BY 4.0. Not our corner."


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified_clip(path=CLIP, lock=LOCK):
    expected = json.loads(lock.read_text())
    if path.stat().st_size != expected["bytes"] or digest(path) != expected["sha256"]:
        raise ValueError("Clip size or SHA-256 differs from data.lock.json")
    return path


class RangeFile(io.RawIOBase):
    """Bounded reads for zipfile. Reject a full-body response before reading."""

    def __init__(self):
        self.pos = 0
        self.size = 10_072_213_813
        self.member_end = self.size
        self.transferred = 0

    def readable(self):
        return True

    def seekable(self):
        return True

    def tell(self):
        return self.pos

    def seek(self, offset, whence=0):
        self.pos = (0, self.pos, self.size)[whence] + offset
        return self.pos

    def readinto(self, buffer):
        count = min(len(buffer), self.member_end - self.pos, 32 << 20)
        if count <= 0:
            return 0
        if self.transferred + count > SIZE + (64 << 20):
            raise IOError("ZIP range budget exceeded")
        span = f"{self.pos}-{self.pos + count - 1}"
        request = urllib.request.Request(URL, headers={"Range": f"bytes={span}"})
        with urllib.request.urlopen(request, timeout=120) as response:
            if (
                response.status != 206
                or response.headers.get("Content-Range") != f"bytes {span}/{self.size}"
            ):
                raise IOError(f"Server did not return the requested range {span}")
            data = response.read(count)
        if len(data) != count:
            raise IOError(f"Truncated ZIP range {span}")
        buffer[:count] = data
        self.transferred += count
        self.pos += count
        return count


def fetch():
    CLIP.parent.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CLIP.parent) as work:
        temp = Path(work) / CLIP.name
        with (
            io.BufferedReader(RangeFile(), 32 << 20) as stream,
            zipfile.ZipFile(stream) as archive,
        ):
            info = archive.getinfo(MEMBER)
            if info.file_size != SIZE:
                raise ValueError("Unexpected ZIP member size")
            print(f"{MEMBER} at {info.header_offset}, CRC {info.CRC:08x}", flush=True)
            with archive.open(info) as source, temp.open("wb") as target:
                # The local header has now been consumed, including any extra fields.
                stream.raw.member_end = stream.tell() + info.compress_size
                shutil.copyfileobj(source, target, length=4 << 20)
        with temp.open("rb") as stream:
            if stream.read(8)[4:] != b"ftyp":
                raise ValueError("Expected MP4 header")
        verified_clip(temp)
        temp.replace(CLIP)


if __name__ == "__main__":
    if not CLIP.exists():
        fetch()
    print(verified_clip())
