"""Fetch the locked drone takes by ZIP range and check the uncompressed bytes."""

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
DATA = ROOT / "data"
URL = "https://zenodo.org/records/18375218/files/Dataset_Multi-perspective%20Traffic%20Video%20Recording.zip?download=1"
CREDIT = "Staged crossing, Universidad de Murcia, CC BY 4.0. Not our corner."


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verified_clip(path, expected):
    if path.stat().st_size != expected["bytes"] or digest(path) != expected["sha256"]:
        raise ValueError("Clip size or SHA-256 differs from data.lock.json")
    return path


class RangeFile(io.RawIOBase):
    """Bounded reads for zipfile. Reject a full-body response before reading."""

    def __init__(self, member_size):
        self.budget = member_size + (64 << 20)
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
        if self.transferred + count > self.budget:
            raise OSError("ZIP range budget exceeded")
        span = f"{self.pos}-{self.pos + count - 1}"
        request = urllib.request.Request(URL, headers={"Range": f"bytes={span}"})
        with urllib.request.urlopen(request, timeout=120) as response:
            if (
                response.status != 206
                or response.headers.get("Content-Range") != f"bytes {span}/{self.size}"
            ):
                raise OSError(f"Server did not return the requested range {span}")
            data = response.read(count)
        if len(data) != count:
            raise OSError(f"Truncated ZIP range {span}")
        buffer[:count] = data
        self.transferred += count
        self.pos += count
        return count


def fetch(clip):
    path = DATA / Path(clip["member"]).name
    if path.exists():
        return verified_clip(path, clip)
    if shutil.disk_usage(DATA.parent).free < 20 * 1024**3:
        raise OSError("Less than 20 GiB free")
    DATA.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=DATA) as work:
        temp = Path(work) / path.name
        with (
            io.BufferedReader(RangeFile(clip["bytes"]), 32 << 20) as stream,
            zipfile.ZipFile(stream) as archive,
        ):
            info = archive.getinfo(clip["member"])
            if info.file_size != clip["bytes"]:
                raise ValueError("Unexpected ZIP member size")
            print(
                f"{info.filename} at {info.header_offset}, CRC {info.CRC:08x}",
                flush=True,
            )
            with archive.open(info) as source, temp.open("wb") as target:
                # The local header has now been consumed, including any extra fields.
                stream.raw.member_end = stream.tell() + info.compress_size
                shutil.copyfileobj(source, target, length=4 << 20)
        with temp.open("rb") as stream:
            if stream.read(8)[4:] != b"ftyp":
                raise ValueError("Expected MP4 header")
        verified_clip(temp, clip)
        path.hardlink_to(temp)  # Never replace an existing file.
    return path


if __name__ == "__main__":
    for clip in json.loads(LOCK.read_text()).values():
        print(fetch(clip))
