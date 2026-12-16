import hashlib
import json

import pytest

from clip import verified_clip


def test_modified_clip_is_refused(tmp_path):
    path = tmp_path / "input.mp4"
    lock = tmp_path / "data.lock.json"
    lock.write_text(
        json.dumps({"sha256": hashlib.sha256(b"good").hexdigest(), "bytes": 4})
    )
    path.write_bytes(b"good")
    assert verified_clip(path, lock) == path
    path.write_bytes(b"evil")
    with pytest.raises(ValueError, match="SHA-256"):
        verified_clip(path, lock)


def test_range_fails_closed_on_full_body(monkeypatch):
    from clip import RangeFile

    class FullBody:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, count):
            pytest.fail("Must not read a full archive response")

    monkeypatch.setattr("urllib.request.urlopen", lambda *args, **kwargs: FullBody())
    with pytest.raises(OSError, match="range"):
        RangeFile().readinto(bytearray(10))


def test_member_reads_stop_at_member_end(monkeypatch):
    from clip import RangeFile

    stream = RangeFile()
    stream.seek(123)
    stream.member_end = 126

    class Partial:
        status = 206
        headers = {"Content-Range": f"bytes 123-125/{stream.size}"}

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def read(self, count):
            return b"abc"[:count]

    monkeypatch.setattr("urllib.request.urlopen", lambda *args, **kwargs: Partial())
    assert stream.read(10) == b"abc"
