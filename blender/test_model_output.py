"""Run with python3 -B -m unittest discover -s blender."""

import tempfile
import unittest
from pathlib import Path

from model_output import publish_model


class ModelOutputTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)

    def test_missing_corner_writes_nothing(self):
        with self.assertRaises(FileNotFoundError):
            publish_model(self.root, "missing", lambda *_: self.fail("started export"))
        self.assertEqual(list(self.root.iterdir()), [])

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
