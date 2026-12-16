"""Scene geometry fixed from frame zero at 1280 by 720."""

from PIL import Image, ImageDraw, ImageFont

from clip import CREDIT


def setup(path, frame, crop, polygon):
    image = Image.fromarray(frame).resize((640, 360))
    canvas = Image.new("RGB", (640, 384), "#101c2a")
    canvas.paste(image)
    pen = ImageDraw.Draw(canvas)
    if polygon:
        pen.rectangle(tuple(p // 2 for p in crop), outline="#45edd3")
        pen.polygon([(x // 2, y // 2) for x, y in polygon], outline="#ffd232", width=2)
    pen.text((10, 365), CREDIT, font=ImageFont.load_default(size=13), fill="white")
    canvas.quantize(256).save(path, optimize=True)


# Coordinates in the full resized image, before any detection or tracking.
BASE = "scenario1_drone"
SCENES = {
    BASE: ((464, 112, 720, 368), [(558, 238), (646, 238), (640, 260), (548, 260)]),
    "scenario1_drone_with_fall": (
        (468, 110, 724, 366),
        [(562, 236), (650, 236), (644, 258), (552, 258)],
    ),
    "scenario2_drone_no_fall": (
        (0, 0, 1280, 720),
        [(332, 678), (850, 65), (1046, 132), (685, 719), (390, 719)],
    ),
    "scenario2_drone_with_fall": (
        (0, 0, 1280, 720),
        [(346, 685), (858, 72), (1055, 141), (700, 719), (398, 719)],
    ),
    "scenario3_drone_no_fall": (
        (260, 0, 980, 720),
        [(366, 390), (794, 321), (850, 365), (374, 449)],
    ),
    "scenario3_drone_with_fall": (
        (265, 0, 985, 720),
        [(371, 391), (799, 322), (855, 366), (379, 450)],
    ),
}

# Manual review keys are local to a take, even when frames and cells coincide.
REJECTED = {
    BASE: {
        (6792, (29, 12)): "Rider on a motorcycle",
        (6828, (28, 12)): "Partial box on the motorcycle and rider",
    },
}
