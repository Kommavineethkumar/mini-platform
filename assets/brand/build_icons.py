#!/usr/bin/env python3
"""Render every Mini brand raster from the mark's SVGs.

    python3 assets/brand/build_icons.py            # PNGs, .ico, Linux hicolor, tray, store image, contact sheet
    python3 assets/brand/build_icons.py --linux    # only what Linux uses: hicolor, the panel icon and its contact sheet
    python3 assets/brand/build_icons.py --windows  # only the flat PNGs that are missing, then mini.ico

The SVGs beside this script are not drawn here. They come from the Mini mark's layers (assets/brand/mini/), written by
`node tools/app-icons/build.mjs --brand`, which also makes the Apple files (Mini.icon, Assets.car, mini.icns). Run that
first, then this.

Needs: Pillow, and rsvg-convert (librsvg) or Google Chrome to turn an SVG into pixels. rsvg-convert is used when it is
installed. The two draw edges a little differently, so one run uses one of them for every file.
"""
import functools, io, os, shutil, struct, subprocess, sys, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
SOURCES = dict(tiny="mini-icon-16.svg", mac="mini-icon.svg", flat="mini-icon-flat.svg", small="mini-icon-small.svg", store="mini-icon-store.svg")
TRAY_BLACK, TRAY_WHITE = "mini-tray-template.svg", "mini-tray-white.svg"
CHROME = ("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "google-chrome", "chromium", "chromium-browser")
CHROME_MIN_WINDOW = 512                      # Chrome will not open a window as small as the smallest icons

# The sizes Windows asks an icon for at 100, 125, 150, 200, 250 and 300 % display scaling: title bar and tray 16 20 24 32
# 40 48, taskbar 24 30 36 48 60 72, desktop and Start 48 60 72 96. A size that is not in the file is drawn from a
# neighbour, which blurs it. 256 covers the large views.
ICO_SIZES = (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 256)
ICO_PNG = (60, 72, 80, 96, 256)              # stored as PNG inside the .ico (Windows Vista and later); the rest as BMP
FLAT_SIZES = (16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 80, 96, 128, 256, 512, 1024)

# ---------------------------------------------------------------- rendering
@functools.lru_cache(maxsize=None)
def chrome():
    """Where Chrome is, or None. Asked only when rsvg-convert is not installed."""
    for name in CHROME:
        path = name if os.path.isfile(name) else shutil.which(name)
        if path:
            return path
    return None

def render_with_chrome(svg_path, out, size):
    """Chrome draws the SVG at `size` px in the corner of a page with no background; that corner is the image."""
    with tempfile.TemporaryDirectory() as tmp:
        page, shot = Path(tmp) / "page.html", Path(tmp) / "shot.png"
        page.write_text(f'<!doctype html><body style="margin:0"><img src="{Path(svg_path).resolve().as_uri()}" '
                        f'width="{size}" height="{size}" style="display:block">')
        side = max(size, CHROME_MIN_WINDOW)
        subprocess.run([chrome(), "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=1",
                        "--default-background-color=00000000", f"--window-size={side},{side}", f"--screenshot={shot}", page.as_uri()],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        image = Image.open(shot).convert("RGBA")
        if image.width < size or image.height < size:
            sys.exit(f"Chrome drew {image.width} x {image.height} px for a {size} px icon ({Path(svg_path).name}).")
        image.crop((0, 0, size, size)).save(out)

def render(svg_path, out, size):
    out.parent.mkdir(parents=True, exist_ok=True)
    if shutil.which("rsvg-convert"):
        subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg_path), "-o", str(out)], check=True)
    elif chrome():
        render_with_chrome(svg_path, out, size)
    else:
        sys.exit("build_icons.py needs rsvg-convert (librsvg) or Google Chrome to render the SVGs. Neither was found.")

def variant_for(size, mac=False):
    if size <= 16:
        return "tiny"
    if mac and size >= 64:
        return "mac"
    return "small" if size <= 32 else "flat"

def windows_only():
    """Add the flat PNGs that are missing and write mini.ico again. Every PNG that is already there keeps its bytes."""
    for n in FLAT_SIZES:
        out = HERE / "png" / "flat" / f"icon_{n}.png"
        if not out.is_file():
            render(HERE / SOURCES[variant_for(n)], out, n)
    write_ico(HERE / "mini.ico", [(n, HERE / "png" / "flat" / f"icon_{n}.png") for n in ICO_SIZES])

def main():
    os.chdir(HERE)
    if sys.argv[1:] == ["--windows"]:
        return windows_only()
    svg = {k: HERE / n for k, n in SOURCES.items()}
    missing = [p.name for p in [*svg.values(), HERE / TRAY_BLACK, HERE / TRAY_WHITE] if not p.is_file()]
    if missing:
        sys.exit(f"Missing {', '.join(missing)}. Run `node tools/app-icons/build.mjs --brand` first.")

    linux_icons()
    if "--linux" in sys.argv[1:]:
        print("ok")
        return

    png = HERE / "png"
    shutil.rmtree(png, ignore_errors=True)
    for n in (16, 32, 64, 128, 256, 512, 1024):
        render(svg[variant_for(n, mac=True)], png / "mac" / f"icon_{n}.png", n)
    for n in FLAT_SIZES:
        render(svg[variant_for(n)], png / "flat" / f"icon_{n}.png", n)

    # ---- Windows .ico (BMP for small sizes, PNG for the rest), from the optimised small/flat renders
    write_ico(HERE / "mini.ico", [(n, png / "flat" / f"icon_{n}.png") for n in ICO_SIZES])

    # ---- store image: square, opaque, no alpha (Mac App Store and Microsoft Store both want this)
    st = HERE / "store"
    st.mkdir(exist_ok=True)
    render(svg["store"], st / "mini-store-1024.png", 1024)
    Image.open(st / "mini-store-1024.png").convert("RGB").save(st / "mini-store-1024.png", optimize=True)
    render(svg["store"], st / "mini-store-300.png", 300)
    Image.open(st / "mini-store-300.png").convert("RGB").save(st / "mini-store-300.png", optimize=True)

    # ---- tray / menu bar
    tr = HERE / "tray"
    shutil.rmtree(tr, ignore_errors=True)
    # macOS template images: black on transparent; 18 pt at 1x and 2x, the name ending in "Template" makes AppKit tint it
    render(HERE / TRAY_BLACK, tr / "mini-trayTemplate.png", 18)
    render(HERE / TRAY_BLACK, tr / "mini-trayTemplate@2x.png", 36)
    for n in (16, 22, 24, 32, 48):
        render(HERE / TRAY_BLACK, tr / f"mini-tray-black-{n}.png", n)
        render(HERE / TRAY_WHITE, tr / f"mini-tray-white-{n}.png", n)

    # ---- raw RGBA for the window icon (crates/mini-desktop embeds it; no PNG decoder needed at run time)
    raw = Image.open(png / "flat" / "icon_128.png").convert("RGBA")
    (HERE / "mini-window-128.rgba").write_bytes(raw.tobytes())

    # raw RGBA of the macOS menu-bar template (36 x 36 = 18 pt at 2x) for background Mini (crates/mini-desktop/src/tray.rs)
    (HERE / "mini-tray-template-36.rgba").write_bytes(Image.open(tr / "mini-trayTemplate@2x.png").convert("RGBA").tobytes())

    # the Dock icon left behind while Unfold's flower is out of it (crates/mini-desktop/src/icon.rs)
    dock_ghost(png / "mac" / "icon_512.png", HERE / "mini-dock-ghost-512.png")

    contact_sheet(svg)
    print("ok")

LINUX_PIXEL_SIZES = (16, 22, 24, 32, 48)     # each has its own drawing; larger sizes come from the scalable one
LINUX_TRAY_SIDE = 44                         # the 22 px panel icon at 2x, so a panel halves it without a blur

def linux_icons():
    """The hicolor theme folder, and the coloured panel icon crates/mini-desktop embeds."""
    linux = HERE / "linux"
    missing = [n for n in [*(f"mini-{n}.svg" for n in LINUX_PIXEL_SIZES), "mini-scalable.svg", "mini-symbolic.svg", "mini-tray.svg"] if not (linux / n).is_file()]
    if missing:
        sys.exit(f"Missing linux/{', linux/'.join(missing)}. Run `node tools/app-icons/build.mjs --brand` first.")

    hi = linux / "hicolor"
    shutil.rmtree(hi, ignore_errors=True)
    for n in (*LINUX_PIXEL_SIZES, 64, 128, 256, 512):
        render(linux / f"mini-{n if n in LINUX_PIXEL_SIZES else 'scalable'}.svg", hi / f"{n}x{n}" / "apps" / "mini.png", n)
    (hi / "scalable" / "apps").mkdir(parents=True, exist_ok=True)
    shutil.copy(linux / "mini-scalable.svg", hi / "scalable" / "apps" / "mini.svg")
    (hi / "symbolic" / "apps").mkdir(parents=True, exist_ok=True)
    shutil.copy(linux / "mini-symbolic.svg", hi / "symbolic" / "apps" / "mini-symbolic.svg")   # panels recolour it

    render(linux / "mini-tray.svg", linux / "mini-tray.png", LINUX_TRAY_SIDE)
    tray = Image.open(linux / "mini-tray.png").convert("RGBA")
    (linux / "mini-tray-44.rgba").write_bytes(tray.tobytes())
    linux_sheet(hi, tray, linux / "contact-sheet.png")

def linux_sheet(hi, tray, out):
    """Every size at 1x and the small ones enlarged, on a light and a dark panel."""
    sheet = Image.new("RGB", (1500, 900), "#fafafa")
    sheet.paste("#1e1e1e", (0, 450, 1500, 900))
    icons = [Image.open(hi / f"{n}x{n}" / "apps" / "mini.png").convert("RGBA") for n in LINUX_PIXEL_SIZES]
    icons.append(tray.resize((22, 22), Image.BOX))
    for y in (0, 450):
        x = 10
        for im in icons:
            big = im.resize((im.width * 8, im.height * 8), Image.NEAREST)
            sheet.paste(im, (x, y + 10), im)
            sheet.paste(big, (x, y + 60), big)
            x += big.width + 20
    sheet.save(out, optimize=True)

def dock_ghost(src, out):
    """The macOS icon with its flower gone out of it, as Unfold's flower is while it flies: the tile keeps an empty,
    slightly lighter socket in the flower's shape, with a faint glass rim."""
    im = Image.open(src).convert("RGBA")
    w, h = im.size
    px = im.load()
    core = w * 0.533 * 18 / 64                           # the flower's centre, which holds the eyes
    def inside(x, y):
        r, g, b, a = px[x, y]
        return a == 255 and (r - b > 60 or ((x + 0.5 - w / 2) ** 2 + (y + 0.5 - h / 2) ** 2) ** 0.5 < core)
    mask = [[inside(x, y) for x in range(w)] for y in range(h)]
    def edge(x, y):
        return any(not mask[j][i] for j in range(max(0, y - 2), min(h, y + 3)) for i in range(max(0, x - 2), min(w, x + 3)))
    for y in range(h):
        dark = [px[x, y] for x in range(w) if not mask[y][x] and px[x, y][3] == 255]
        if not dark:
            continue
        tile = tuple(sorted(c[i] for c in dark)[len(dark) // 2] for i in range(3))
        for x in range(w):
            if not mask[y][x]:
                continue
            lift, rim = (0.07, 0.32) if edge(x, y) else (0.07, 0.0)
            base = [t + (255 - t) * lift for t in tile]
            px[x, y] = tuple(round(c + (255 - c) * rim) for c in base) + (255,)
    im.save(out, optimize=True)

def write_ico(path, entries):
    """entries: [(size, png_path)]. The sizes in ICO_PNG are stored as PNG; the others as 32-bit BMP (DIB) with an AND mask."""
    blobs = []
    for n, p in entries:
        im = Image.open(p).convert("RGBA")
        if n in ICO_PNG:
            b = io.BytesIO(); im.save(b, "PNG", optimize=True); blobs.append((n, b.getvalue())); continue
        px = im.load()
        header = struct.pack("<IiiHHIIiiII", 40, n, n * 2, 1, 32, 0, 0, 0, 0, 0, 0)
        rows = bytearray()
        for y in range(n - 1, -1, -1):
            for x in range(n):
                r, g, b_, a = px[x, y]
                rows += bytes((b_, g, r, a))
        stride = ((n + 31) // 32) * 4
        mask = bytes(stride * n)  # alpha channel carries the transparency
        blobs.append((n, header + bytes(rows) + mask))
    out = bytearray(struct.pack("<HHH", 0, 1, len(blobs)))
    offset = 6 + 16 * len(blobs)
    for n, data in blobs:
        out += struct.pack("<BBBBHHII", 0 if n >= 256 else n, 0 if n >= 256 else n, 0, 0, 1, 32, len(data), offset)
        offset += len(data)
    for _, data in blobs:
        out += data
    path.write_bytes(bytes(out))

def contact_sheet(svg):
    """Light and dark backgrounds, every size, 1x and enlarged, so the 16 px result can be judged by eye."""
    png = HERE / "png"
    W, H = 1500, 1020
    sheet = Image.new("RGB", (W, H), "#ffffff")
    d = ImageDraw.Draw(sheet)
    try:
        f = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", 15)
        fb = ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf", 17)
    except OSError:
        f = fb = ImageFont.load_default()
    bgs = [("light", "#f2f2f5", "#1d1d1f"), ("dark", "#1c1c1e", "#f2f2f5")]
    colw = W // 2
    for ci, (name, bg, fg) in enumerate(bgs):
        d.rectangle([ci * colw, 0, (ci + 1) * colw, H], fill=bg)
        d.text((ci * colw + 24, 16), f"{name} background", fill=fg, font=fb)
        # row 1: macOS style, large
        x = ci * colw + 24
        d.text((x, 48), "macOS (margins + shadow)  256 / 128 / 64", fill=fg, font=f)
        xx = x
        for n in (256, 128, 64):
            im = Image.open(png / "mac" / f"icon_{n}.png").convert("RGBA")
            sheet.paste(im, (xx, 76), im); xx += n + 24
        # row 2: flat sizes
        y = 76 + 256 + 24
        d.text((x, y), "Windows (flat)  256 / 128 / 64 / 48", fill=fg, font=f)
        xx = x; y += 28
        for n in (256, 128, 64, 48):
            im = Image.open(png / "flat" / f"icon_{n}.png").convert("RGBA")
            sheet.paste(im, (xx, y), im); xx += n + 20
        # row 3: small sizes at 1x
        y += 256 + 24
        d.text((x, y), "actual size: 16 / 20 / 24 / 32 / 40", fill=fg, font=f)
        xx = x; y += 28
        for n in (16, 20, 24, 32, 40):
            im = Image.open(png / "flat" / f"icon_{n}.png").convert("RGBA")
            sheet.paste(im, (xx, y), im); xx += n + 18
        # the same smalls enlarged 4x (nearest) to inspect the pixels
        xx = x + 230
        for n in (16, 32):
            im = Image.open(png / "flat" / f"icon_{n}.png").convert("RGBA").resize((n * 4, n * 4), Image.NEAREST)
            sheet.paste(im, (xx, y - 4), im); xx += n * 4 + 18
        # tray
        y += 4 * 32 + 10
        d.text((x, y), "tray / menu bar (template: black, tinted by the OS)", fill=fg, font=f)
        xx = x; y += 28
        for n, col in ((16, None), (22, None), (32, None), (48, None)):
            t = Image.open(HERE / "tray" / f"mini-tray-{'black' if name == 'light' else 'white'}-{n}.png").convert("RGBA")
            sheet.paste(t, (xx, y), t); xx += n + 20
    sheet.save(HERE / "contact-sheet.png", optimize=True)

if __name__ == "__main__":
    main()
