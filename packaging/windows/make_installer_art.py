#!/usr/bin/env python3
"""Draw the two bitmaps NSIS wants (24-bit BMP): welcome.bmp 164x314 and header.bmp 150x57.

    python3 packaging/windows/make_installer_art.py
"""
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ICON = HERE.parent.parent / "assets" / "brand" / "png" / "flat" / "icon_256.png"
FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"

def gradient(w, h, top, bottom):
    im = Image.new("RGB", (w, h))
    d = ImageDraw.Draw(im)
    for y in range(h):
        t = y / max(h - 1, 1)
        d.line([(0, y), (w, y)], fill=tuple(int(a + (b - a) * t) for a, b in zip(top, bottom)))
    return im

icon = Image.open(ICON).convert("RGBA")
w = gradient(164, 314, (56, 56, 65), (24, 24, 31))
w.paste(icon.resize((96, 96), Image.LANCZOS), (34, 70), icon.resize((96, 96), Image.LANCZOS))
d = ImageDraw.Draw(w)
try:
    f = ImageFont.truetype(FONT, 22)
except OSError:
    f = ImageFont.load_default()
d.text((34, 184), "Mini", fill="#f6f6f9", font=f)
w.save(HERE / "welcome.bmp")

h = Image.new("RGB", (150, 57), "#ffffff")
h.paste(icon.resize((40, 40), Image.LANCZOS), (100, 8), icon.resize((40, 40), Image.LANCZOS))
h.save(HERE / "header.bmp")
print("ok")
