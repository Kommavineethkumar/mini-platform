#!/usr/bin/env python3
"""Draw the DMG window background (660 x 400 pt, plus the @2x) used by scripts/package-macos.sh.

    python3 packaging/macos/make_dmg_background.py        -> dmg-background.png, dmg-background@2x.png

Mini.app sits at (180, 190) and the Applications link at (480, 190) in window points; the arrow runs between them.
"""
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent
W, H = 660, 400

def draw(scale):
    s = scale
    im = Image.new("RGB", (W * s, H * s), "#f5f5f7")
    px = im.load()
    for y in range(H * s):                       # a faint vertical gradient, like the window glass
        t = y / (H * s)
        c = tuple(int(a + (b - a) * t) for a, b in zip((250, 250, 252), (236, 236, 241)))
        for x in range(W * s):
            px[x, y] = c
    d = ImageDraw.Draw(im)
    def font(size, bold=False):
        for p in ("/System/Library/Fonts/SFNS.ttf", "/System/Library/Fonts/Helvetica.ttc",
                  "/usr/share/fonts/truetype/dejavu/DejaVuSans%s.ttf" % ("-Bold" if bold else "")):
            try:
                return ImageFont.truetype(p, size * s)
            except OSError:
                continue
        return ImageFont.load_default()
    title = "Drag Mini to Applications"
    f = font(20, True)
    tw = d.textlength(title, font=f)
    d.text(((W * s - tw) / 2, 52 * s), title, fill="#1d1d1f", font=f)
    sub = "Then open it from Launchpad or Spotlight."
    f2 = font(13)
    sw = d.textlength(sub, font=f2)
    d.text(((W * s - sw) / 2, 84 * s), sub, fill="#6e6e73", font=f2)
    # arrow between the two icons (icon centres at x = 180 and 480, y = 190; icons are 128 wide)
    y = 190 * s
    x0, x1 = 262 * s, 398 * s
    d.line([(x0, y), (x1 - 6 * s, y)], fill="#8b8d99", width=4 * s)
    d.polygon([(x1, y), (x1 - 16 * s, y - 11 * s), (x1 - 16 * s, y + 11 * s)], fill="#8b8d99")
    return im

for scale, name in ((1, "dmg-background.png"), (2, "dmg-background@2x.png")):
    draw(scale).save(OUT / name, optimize=True)
print("ok")
