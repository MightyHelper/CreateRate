from pathlib import Path
import runpy
import struct
from tempfile import TemporaryDirectory
import unittest
from zipfile import ZipFile


read_source = runpy.run_path(str(Path(__file__).resolve().parents[1] / "tools/export-recipes.py"))["read_source"]


class ExportRecipesTest(unittest.TestCase):
    def test_create_potion_texture_and_animation_are_exported_from_jar(self):
        with TemporaryDirectory() as directory:
            root = Path(directory)
            jar = root / "create.jar"
            texture = "assets/create/textures/fluid/potion_still.png"
            png = b"\x89PNG\r\n\x1a\n" + b"\x00\x00\x00\x0dIHDR" + struct.pack(">II", 16, 32)
            with ZipFile(jar, "w") as archive:
                archive.writestr(texture, png)
                archive.writestr(texture + ".mcmeta", '{"animation":{"frametime":2}}')
                archive.writestr(texture.replace("potion_still", "honey_still"), png)
            icon_dir = root / "icons"
            _, _, _, icons, animations, _, _ = read_source(jar, icon_dir)
            sprite = icon_dir / "create/fluid/potion_still.png"
            self.assertEqual(icons, dict.fromkeys(("create:potion_still", "create:fluid/potion_still"), sprite.as_posix()))
            self.assertEqual(sprite.read_bytes(), png)
            self.assertEqual(animations["create:potion_still"], {
                "textureWidth": 16,
                "textureHeight": 32,
                "frameWidth": 16,
                "frameHeight": 16,
                "frames": [{"index": 0, "time": 2}, {"index": 1, "time": 2}],
            })


if __name__ == "__main__":
    unittest.main()
