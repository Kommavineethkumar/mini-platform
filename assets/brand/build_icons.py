#!/usr/bin/env python3
"""Generate every Mini brand asset from one geometric definition of the mark.

    python3 assets/brand/build_icons.py            # SVGs, PNGs, .icns, .ico, Linux hicolor, tray, store image, contact sheet

Needs: rsvg-convert (librsvg), Pillow. No fonts: the letters are drawn as strokes, so the output is the same on every machine.

The mark echoes the in-app "mi" tile (ui/shell onboarding): a rounded ink tile, a lower-case "mi" set tight and bold.
The dot of the "i" is the agent orange of the design language (--agent), the one colour Mini reserves for anything the
agent does. Tile colours follow the "mini" accent (#1c1c22). The tile carries its own background and a hairline top
highlight, so it reads the same on a light and on a dark dock, taskbar or launcher.
"""
import io, os, shutil, struct, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
INK_TOP, INK_BOT = "#383841", "#1c1c23"     # tile gradient (the "mini" accent is #1c1c22)
PAPER = "#f6f6f9"                            # letters
AGENT = "#fc9e3d"                            # --agent in dark mode; the dot of the i

# ---------------------------------------------------------------- geometry
def glyph(cx, cy, d, s, xh, dot_r, dot_gap, fill_m=PAPER, fill_dot=AGENT):
    """The letters 'mi' as strokes. d = stem spacing, s = stroke width, xh = x-height (stem length),
    dot_r = radius of the i's dot, dot_gap = distance between the i's top cap and the dot.
    The block (including the dot) is centred on (cx, cy)."""
    r = d / 2
    dot_cy_rel = -(s / 2 + dot_gap + dot_r)           # relative to T (top of stems)
    top = dot_cy_rel - dot_r                          # topmost point, relative to T
    bottom = xh + s / 2                               # lowest point, relative to T
    T = cy - (top + bottom) / 2
    B = T + xh
    left = cx - (3 * d) / 2
    x0, x1, x2, xi = left, left + d, left + 2 * d, left + 3 * d
    Ya = T + r
    m = (f"M{x0:.1f} {B:.1f}V{T:.1f}"                          # stem 1
         f"M{x0:.1f} {Ya:.1f}A{r:.1f} {r:.1f} 0 0 1 {x1:.1f} {Ya:.1f}V{B:.1f}"   # arch 1 + stem 2
         f"M{x1:.1f} {Ya:.1f}A{r:.1f} {r:.1f} 0 0 1 {x2:.1f} {Ya:.1f}V{B:.1f}")  # arch 2 + stem 3
    i = f"M{xi:.1f} {T:.1f}V{B:.1f}"
    return (f'<path d="{m}{i}" fill="none" stroke="{fill_m}" stroke-width="{s:.1f}" stroke-linecap="round" stroke-linejoin="round"/>'
            f'<circle cx="{xi:.1f}" cy="{T + dot_cy_rel:.1f}" r="{dot_r:.1f}" fill="{fill_dot}"/>')

def glyph_mono(cx, cy, d, s, xh, dot_r, dot_gap, color="#000"):
    return glyph(cx, cy, d, s, xh, dot_r, dot_gap, color, color)

# per-variant glyph parameters (1024 canvas)
G_MAIN = dict(d=150, s=86, xh=300, dot_r=55, dot_gap=34)       # macOS / large sizes
G_SMALL = dict(d=200, s=128, xh=330, dot_r=78, dot_gap=36)     # <= 32 px: heavier, bigger, fewer details

def tile_svg(kind):
    """kind: mac (margins + shadow), flat (full-bleed rounded), small (flat, heavy glyph), store (square, opaque)."""
    defs = (f'<linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="{INK_TOP}"/><stop offset="1" stop-color="{INK_BOT}"/></linearGradient>'
            '<linearGradient id="h" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".30"/><stop offset=".5" stop-color="#fff" stop-opacity=".04"/><stop offset="1" stop-color="#fff" stop-opacity=".13"/></linearGradient>')
    if kind == "mac":
        x, y, w, rx = 100, 100, 824, 185
        shadow = ('<filter id="sh" x="-20%" y="-20%" width="140%" height="150%"><feGaussianBlur stdDeviation="14"/></filter>'
                  f'<rect x="{x}" y="{y + 12}" width="{w}" height="{w}" rx="{rx}" fill="#000" opacity=".38" filter="url(#sh)"/>')
        gp = G_MAIN
    elif kind == "flat":
        x, y, w, rx = 0, 0, 1024, 230
        shadow, gp = "", {k: v * 1.18 for k, v in G_MAIN.items()}
    elif kind == "small":
        x, y, w, rx = 0, 0, 1024, 210
        shadow, gp = "", G_SMALL
    elif kind == "store":
        x, y, w, rx = 0, 0, 1024, 0
        shadow, gp = "", {k: v * 1.18 for k, v in G_MAIN.items()}
    else:
        raise ValueError(kind)
    hair = (f'<rect x="{x + 3}" y="{y + 3}" width="{w - 6}" height="{w - 6}" rx="{max(rx - 3, 0)}" fill="none" stroke="url(#h)" stroke-width="6"/>'
            if kind != "store" else "")
    body = (f'<rect x="{x}" y="{y}" width="{w}" height="{w}" rx="{rx}" fill="url(#g)"/>' + hair +
            glyph(x + w / 2, y + w / 2, **gp))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">'
            f'<title>Mini</title><defs>{defs}</defs>{shadow}{body}</svg>\n')

def tiny_svg():
    """16 px: drawn on the pixel grid (2 px stems, 1 px counters) so nothing is anti-aliased into mush."""
    r = lambda x, y, w, h, c=PAPER: f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{c}"/>'
    m = r(2, 6, 8, 1) + "".join(r(x, 7, 2, 5) for x in (2, 5, 8))     # top bar + three stems
    m += r(2, 6, 2, 1) + r(5, 6, 2, 1) + r(8, 6, 2, 1)
    i = r(12, 6, 2, 6) + r(12, 3, 2, 2, AGENT)
    return ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges"><title>Mini</title>'
            '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="%s"/><stop offset="1" stop-color="%s"/></linearGradient></defs>'
            '<rect width="16" height="16" rx="3.5" fill="url(#g)" shape-rendering="geometricPrecision"/>' % (INK_TOP, INK_BOT) + m + i + '</svg>\n')

def mono_svg(color="#000", pad=0.0):
    # tray / menu bar: the mark alone on a transparent canvas; bold, with a solid dot
    p = dict(d=205, s=140, xh=330, dot_r=84, dot_gap=36)
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><title>Mini</title>'
            + glyph_mono(512, 512, color=color, **p) + '</svg>\n')

# ---------------------------------------------------------------- rendering
def render(svg_path, out, size):
    out.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", str(size), "-h", str(size), str(svg_path), "-o", str(out)], check=True)

def variant_for(size, mac=False):
    if size <= 16:
        return "tiny"
    if mac and size >= 64:
        return "mac"
    return "small" if size <= 32 else "flat"

def main():
    os.chdir(HERE)
    svg = {k: HERE / n for k, n in dict(tiny="mini-icon-16.svg", mac="mini-icon.svg", flat="mini-icon-flat.svg", small="mini-icon-small.svg", store="mini-icon-store.svg").items()}
    for k, p in svg.items():
        if k != "tiny":
            p.write_text(tile_svg(k))
    (HERE / "mini-icon-16.svg").write_text(tiny_svg())
    (HERE / "mini-tray-template.svg").write_text(mono_svg())
    (HERE / "mini-tray-white.svg").write_text(mono_svg("#fff"))

    # symbolic icon for GNOME/KDE panels: a 16x16 viewBox, single colour (recoloured by the theme)
    sym = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="16" height="16"><title>Mini</title>'
           + glyph_mono(512, 512, color="#2e3436", d=205, s=140, xh=330, dot_r=84, dot_gap=36) + '</svg>\n')

    png = HERE / "png"
    shutil.rmtree(png, ignore_errors=True)
    for n in (16, 32, 64, 128, 256, 512, 1024):
        render(svg[variant_for(n, mac=True)], png / "mac" / f"icon_{n}.png", n)
    flat_sizes = (16, 20, 24, 32, 40, 48, 64, 96, 128, 256, 512, 1024)
    for n in flat_sizes:
        render(svg[variant_for(n)], png / "flat" / f"icon_{n}.png", n)

    # ---- macOS .icns (PNG payloads; iconutil is not needed)
    types = {"icp4": 16, "icp5": 32, "icp6": 64, "ic07": 128, "ic08": 256, "ic09": 512, "ic10": 1024,
             "ic11": 32, "ic12": 64, "ic13": 256, "ic14": 512}
    chunks = []
    for t, n in types.items():
        data = (png / "mac" / f"icon_{n}.png").read_bytes()
        chunks.append(t.encode() + struct.pack(">I", 8 + len(data)) + data)
    blob = b"".join(chunks)
    (HERE / "mini.icns").write_bytes(b"icns" + struct.pack(">I", 8 + len(blob)) + blob)

    # ---- Windows .ico (BMP for small sizes, PNG for 256, as Windows expects), from the optimised small/flat renders
    ico_sizes = (16, 20, 24, 32, 40, 48, 64, 256)
    imgs = [Image.open(png / "flat" / f"icon_{n}.png").convert("RGBA") for n in ico_sizes]
    imgs[-1].save(HERE / "mini.ico", format="ICO", sizes=[(n, n) for n in ico_sizes], append_images=imgs[:-1])
    # PIL writes the sizes it is given by resizing the first image; write the directory ourselves so each size keeps its own render.
    write_ico(HERE / "mini.ico", [(n, png / "flat" / f"icon_{n}.png") for n in ico_sizes])

    # ---- Linux hicolor
    hi = HERE / "linux" / "hicolor"
    shutil.rmtree(hi, ignore_errors=True)
    for n in (16, 22, 24, 32, 48, 64, 128, 256, 512):
        render(svg[variant_for(n)], hi / f"{n}x{n}" / "apps" / "mini.png", n)
    (hi / "scalable" / "apps").mkdir(parents=True, exist_ok=True)
    shutil.copy(svg["flat"], hi / "scalable" / "apps" / "mini.svg")
    (hi / "symbolic" / "apps").mkdir(parents=True, exist_ok=True)
    (hi / "symbolic" / "apps" / "mini-symbolic.svg").write_text(sym)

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
    render(HERE / "mini-tray-template.svg", tr / "mini-trayTemplate.png", 18)
    render(HERE / "mini-tray-template.svg", tr / "mini-trayTemplate@2x.png", 36)
    for n in (16, 22, 24, 32, 48):
        render(HERE / "mini-tray-template.svg", tr / f"mini-tray-black-{n}.png", n)
        render(HERE / "mini-tray-white.svg", tr / f"mini-tray-white-{n}.png", n)

    # ---- raw RGBA for the window icon (crates/mini-desktop embeds it; no PNG decoder needed at run time)
    raw = Image.open(png / "flat" / "icon_128.png").convert("RGBA")
    (HERE / "mini-window-128.rgba").write_bytes(raw.tobytes())

    # raw RGBA of the macOS menu-bar template (36 x 36 = 18 pt at 2x) for background Mini (crates/mini-desktop/src/tray.rs)
    (HERE / "mini-tray-template-36.rgba").write_bytes(Image.open(tr / "mini-trayTemplate@2x.png").convert("RGBA").tobytes())

    contact_sheet(svg)
    print("ok")

def write_ico(path, entries):
    """entries: [(size, png_path)]. 256 is stored as PNG; smaller sizes as 32-bit BMP (DIB) with an AND mask."""
    blobs = []
    for n, p in entries:
        im = Image.open(p).convert("RGBA")
        if n >= 256:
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
        d.text((x, y), "Windows / Linux (flat)  256 / 128 / 64 / 48", fill=fg, font=f)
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
