"""Run with python3 -B -m unittest discover -s blender."""

import tempfile
import unittest
from pathlib import Path

from model_output import publish_ar, publish_model


class ModelOutputTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_missing_corner_writes_nothing(self):
        with self.assertRaises(FileNotFoundError):
            publish_model(self.root, "missing", lambda *_: self.fail("started export"))
        self.assertEqual(list(self.root.iterdir()), [])

    def test_ar_pair_is_published_only_after_both_files_pass(self):
        corner = self.root / "data/corners/example.json"
        corner.parent.mkdir(parents=True)
        corner.write_text('{"slug":"example"}')
        models = self.root / "public/models"
        models.mkdir(parents=True)
        glb, usdz = models / "example-ar.glb", models / "example.usdz"
        glb.write_bytes(b"original")

        def oversize(corner, plain, archive):
            plain.write_bytes(b"new")
            archive.write_bytes(bytes(3_000_001))

        with self.assertRaises(ValueError):
            publish_ar(self.root, "example", oversize)
        self.assertEqual(list(models.iterdir()), [glb])
        self.assertEqual(glb.read_bytes(), b"original")

        def fail(corner, plain, archive):
            plain.write_bytes(b"new")
            archive.write_bytes(b"partial")
            raise RuntimeError("validation failed")

        usdz.write_bytes(b"original")
        with self.assertRaisesRegex(RuntimeError, "validation failed"):
            publish_ar(self.root, "example", fail)
        self.assertEqual(glb.read_bytes(), b"original")
        self.assertEqual(usdz.read_bytes(), b"original")

    def test_second_rename_failure_restores_glb(self):
        corner = self.root / "data/corners/example.json"
        corner.parent.mkdir(parents=True)
        corner.write_text('{"slug":"example"}')
        models = self.root / "public/models"
        (models / "example.usdz").mkdir(parents=True)
        glb = models / "example-ar.glb"
        glb.write_bytes(b"original")

        def build(corner, plain, archive):
            plain.write_bytes(b"new")
            archive.write_bytes(b"new")

        with self.assertRaises(IsADirectoryError):
            publish_ar(self.root, "example", build)
        self.assertEqual(glb.read_bytes(), b"original")

    def test_failed_export_preserves_model_and_render(self):
        corner = self.root / "data/corners/example.json"
        corner.parent.mkdir(parents=True)
        corner.write_text('{"slug":"example"}')
        model = self.root / "public/models/example.glb"
        render = self.root / "docs/images/render-example.png"
        for file in (model, render):
            file.parent.mkdir(parents=True)
            file.write_bytes(b"original")

        def fail(corner, target):
            target.write_bytes(b"partial")
            raise RuntimeError("validation failed")

        with self.assertRaisesRegex(RuntimeError, "validation failed"):
            publish_model(self.root, "example", fail)
        self.assertEqual(model.read_bytes(), b"original")
        self.assertEqual(render.read_bytes(), b"original")
        self.assertEqual(list(model.parent.iterdir()), [model])


if __name__ == "__main__":
    unittest.main()
