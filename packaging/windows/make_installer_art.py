#!/usr/bin/env python3
"""Draw the pictures of the setup program: art/panel-<scale>.bmp (Mini's flower, for the panel on the first and last
page) and art/header-<scale>.bmp (the app icon, for the top right corner of the pages between), as 24-bit BMP.

    python3 packaging/windows/make_installer_art.py

There is one picture for each Windows display scale, and mini.nsi shows the one that fits without stretching it, so the
edges stay sharp at 125, 150 and 200 %. The panel behind the flower is one flat colour (PANEL, the same value as
PANEL_COLOR in mini.nsi), so the picture needs no particular height. Needs Pillow and rsvg-convert (librsvg).
"""
import io, subprocess
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
BRAND = HERE.parent.parent / "assets" / "brand"
SCALES = (100, 125, 150, 175, 200, 300)
PANEL = "#1b1436"                            # the middle of the icon's own dark tile (mini-icon-flat.svg)
FLOWER, HEADER = 112, 40                     # pixels at 100 %

def draw(svg, px, ground):
    png = subprocess.run(["rsvg-convert", "-w", str(px), "-h", str(px), str(svg)], check=True, stdout=subprocess.PIPE).stdout
    art = Image.open(io.BytesIO(png)).convert("RGBA")
    sheet = Image.new("RGB", (px, px), ground)
    sheet.paste(art, (0, 0), art)
    return sheet

def main():
    out = HERE / "art"
    out.mkdir(exist_ok=True)
    for scale in SCALES:
        draw(BRAND / "mini" / "icon.svg", FLOWER * scale // 100, PANEL).save(out / f"panel-{scale}.bmp")
        draw(BRAND / "mini-icon-flat.svg", HEADER * scale // 100, "#ffffff").save(out / f"header-{scale}.bmp")
    print("ok")

if __name__ == "__main__":
    main()
