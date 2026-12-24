#!/usr/bin/env python3
"""Draw the pictures of the Microsoft Store package into store-assets/, one file for each display scale.

    python3 packaging/windows/make_store_assets.py

The file names are the ones Windows looks for (Name.scale-150.png, Name.targetsize-24_altform-unplated.png); MakePri
lists them in resources.pri when make-store-msix.ps1 packs the app. The "unplated" files are what the taskbar and the
Start menu show without a coloured square behind them, on a dark and on a light taskbar. Needs Pillow and rsvg-convert.
"""
import importlib.util, io, shutil, subprocess
from pathlib import Path
from PIL import Image

HERE = Path(__file__).resolve().parent
BRAND = HERE.parent.parent / "assets" / "brand"
SCALES = (100, 125, 150, 200, 400)
TARGETS = (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256)
# name: (width, height, side of the icon) at 100 %. A tile keeps free space around the icon; the others are filled by it.
TILES = {"Square44x44Logo": (44, 44, 44), "StoreLogo": (50, 50, 50), "Square150x150Logo": (150, 150, 96), "Wide310x150Logo": (310, 150, 96)}

spec = importlib.util.spec_from_file_location("build_icons", BRAND / "build_icons.py")
icons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(icons)

def px(size, scale):
    return (size * scale + 50) // 100

def icon(side):
    svg = BRAND / icons.SOURCES[icons.variant_for(side)]
    png = subprocess.run(["rsvg-convert", "-w", str(side), "-h", str(side), str(svg)], check=True, stdout=subprocess.PIPE).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")

def main():
    out = HERE / "store-assets"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir()
    for name, (w, h, side) in TILES.items():
        for scale in SCALES:
            art = icon(px(side, scale))
            tile = Image.new("RGBA", (px(w, scale), px(h, scale)), (0, 0, 0, 0))
            tile.paste(art, ((tile.width - art.width) // 2, (tile.height - art.height) // 2))
            tile.save(out / f"{name}.scale-{scale}.png", optimize=True)
    for n in TARGETS:
        art = icon(n)
        for form in ("", "_altform-unplated", "_altform-lightunplated"):
            art.save(out / f"Square44x44Logo.targetsize-{n}{form}.png", optimize=True)
    print("ok")

if __name__ == "__main__":
    main()
