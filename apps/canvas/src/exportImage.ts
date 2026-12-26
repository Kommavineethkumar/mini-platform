// Export: the browser's side of it. The PNG is painted by the canvas's own renderer (boardPicture.ts `paintBoard`,
// the code behind the picture sent to the Agent), so a new shape kind drawn on the canvas is in the PNG with nothing
// to add here. Files reach the person as a download started from a blob link, the way every Mini app hands a file
// over (Reader's "Save a copy", Capital's backup, Dashboard's export): `@mini/sdk` has no save call, and the app
// frame's sandbox allows downloads and clipboard writes. Nothing here changes the document.
import { paintBoard } from "./boardPicture";
import { exportScene, pngSize, type ExportScope } from "./exportScope";
import type { TeamLook } from "@mini/types";
import { late } from "./late";
import { openPictures, pictureOf } from "./pictures";
import { buildTree, type Doc } from "./model";
import type { Palette } from "./render";
import { slidesIn } from "./slides";
import type { TextMeasure } from "./textLayout";
import { familyOf, fontCss } from "./wordLayout";
import type { ThingsNow } from "./thingDraw";

// The writers of the two kinds of file come when one is first asked for.
const slidesPart = late(() => import("./slidesFile"));
const svgPart = late(() => import("./exportSvg"));

/** How long a download's blob URL lives: the browser reads it when the download starts, well within this. */
const REVOKE_AFTER_MS = 60_000;

/** "empty": the scope holds nothing to draw. "failed": this engine could not make or hand over the picture. */
export type ExportResult = "ok" | "empty" | "failed";

/**
 * The font's measurements as the canvas has them, for the SVG writer: widths from `measureText`, the baselines from
 * where a capital sits under each of the canvas's text baselines. A stand-in with usual proportions when this engine
 * has no 2D canvas (the text is then wrapped by an estimate).
 */
export function canvasTextMeasure(font: string): TextMeasure {
  const estimate: TextMeasure = { width: (t, px) => t.length * px * 0.55, ascent: 0.8, descent: 0.2 };
  try {
    const g = typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
    if (!g) return estimate;
    const px = 100;
    const rise = (baseline: CanvasTextBaseline, face = font): number => { g.font = `${px}px ${face}`; g.textBaseline = baseline; return g.measureText("H").actualBoundingBoxAscent; };
    const cap = rise("alphabetic"), ascent = (cap - rise("top")) / px, descent = (rise("bottom") - cap) / px;
    const ok = (v: number) => Number.isFinite(v) && v > 0 && v < 2;
    return {
      width: (t, size, face) => { g.font = face ? fontCss(size, face, font) : `${size}px ${font}`; return g.measureText(t).width; },
      ascent: ok(ascent) ? ascent : estimate.ascent,
      descent: ok(descent) ? descent : estimate.descent,
      ascentIn: (f) => { const face = familyOf(f, font), a = (rise("alphabetic", face) - rise("top", face)) / px; return ok(a) ? a : ok(ascent) ? ascent : estimate.ascent; },
    };
  } catch {
    return estimate;
  }
}

export interface PngOptions {
  palette: Palette;
  /** Paint the theme's ground behind the shapes; without it the PNG is see-through where nothing is drawn. */
  background: boolean;
  /** How the things of other apps are now, as the board shows them (thingDraw.ts). */
  things?: ThingsNow | null;
}

/** The shapes in scope as a PNG at 2 pixels per canvas unit: null when there is nothing to draw, a rejection when the engine cannot make one. */
export function exportPng(doc: Doc, scope: ExportScope, opts: PngOptions, ready = false): Promise<Blob> | null {
  const scene = exportScene(doc, scope, canvasTextMeasure(opts.palette.font));
  if (!scene) return null;
  // Pictures are opened first: one still on its way would be a patch of its colour.
  if (!ready && [...doc.values()].some(pictureOf)) return openPictures(doc).then(() => exportPng(doc, scope, opts, true) ?? Promise.reject(new Error("nothing to draw")));
  const { bounds } = scene, size = pngSize(bounds);
  const painted = paintBoard(scene.layout, opts.palette, { vp: { x: bounds.x, y: bounds.y, zoom: 1 }, w: bounds.w, h: bounds.h, dpr: size.scale }, opts.background ? "solid" : "none", opts.things ?? null);
  if (!painted) return Promise.reject(new Error("no 2D canvas"));
  return new Promise((resolve, reject) => {
    try {
      painted.canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no PNG"))), "image/png");
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
}

/** The longest side of a preview, in pixels: sharp on a dense screen, and quick to paint. */
const PREVIEW_SIDE = 640;
/**
 * A small picture of the scope as a `data:` address, for showing what an export will be. `slide`: the frame alone to its edges, as a
 * slide has it. Null when there is nothing to draw or this engine cannot draw it.
 */
export function previewPng(doc: Doc, scope: ExportScope, palette: Palette, slide = false, things: ThingsNow | null = null): string | null {
  try {
    const scene = exportScene(doc, scope, canvasTextMeasure(palette.font)), b = (slide && scope.kind === "frame" ? scene?.layout.bounds(scope.id) : null) ?? scene?.bounds;
    if (!scene || !b) return null;
    const painted = paintBoard(scene.layout, palette, { vp: { x: b.x, y: b.y, zoom: 1 }, w: b.w, h: b.h, dpr: Math.min(pngSize(b).scale, PREVIEW_SIDE / Math.max(b.w, b.h, 1)) }, undefined, things);
    const url = painted?.canvas.toDataURL("image/png");
    return url?.startsWith("data:image/png") ? url : null;
  } catch {
    return null;
  }
}

/** The size of that PNG in words, "1840 × 1400 px": null when there is nothing to draw. */
export function pngSizeWords(doc: Doc, scope: ExportScope, font: string): string | null {
  const scene = exportScene(doc, scope, canvasTextMeasure(font));
  if (!scene) return null;
  const { w, h } = pngSize(scene.bounds);
  return `${w} × ${h} px`;
}

/** Starts a download of `blob` under `name`. False when the browser refuses. */
export function download(blob: Blob, name: string): boolean {
  let url = "";
  try {
    url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), REVOKE_AFTER_MS);
    return true;
  } catch {
    if (url) URL.revokeObjectURL(url);
    return false;
  }
}

/**
 * The frames in scope as slides: a PowerPoint file whose shapes and text can be edited, with the look of the team whose workspace
 * this is. The board is read before anything is waited for, so the slides are the board as it was pressed. Null: no frame to show.
 */
export async function slidesFile(doc: Doc, scope: ExportScope, palette: Palette, title: string, team?: TeamLook | null): Promise<Blob | null> {
  const pal = plainPalette(palette), was = new Map(doc), ids = slidesIn(was, buildTree(was), scope);
  const { deckFile, slideDeck } = await slidesPart.load();
  const deck = slideDeck(was, ids, title, { palette: pal, text: canvasTextMeasure(pal.font) });
  return deck && deckFile(deck, team);
}

/** Downloads the frames in scope as slides (`slidesFile`). */
export async function downloadSlides(doc: Doc, scope: ExportScope, palette: Palette, title: string, name: string, team?: TeamLook | null, canDownload = () => true): Promise<ExportResult> {
  try {
    const file = await slidesFile(doc, scope, palette, title, team);
    if (!file) return "empty";
    return canDownload() && download(file, name) ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

/** Downloads the shapes in scope as a PNG file. */
export async function downloadPng(doc: Doc, scope: ExportScope, opts: PngOptions, name: string, canDownload = () => true): Promise<ExportResult> {
  try {
    const png = exportPng(doc, scope, opts);
    if (!png) return "empty";
    const blob = await png;
    return canDownload() && download(blob, name) ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

const hex2 = (v: number): string => Math.round(v).toString(16).padStart(2, "0");

/**
 * The palette with every colour written as `#rrggbb` or `#rrggbbaa`. The theme's tokens are CSS as the browser keeps
 * it (`oklch(from AccentColor …)`, `color-mix(…)`): the canvas paints that, but a drawing tool or an older viewer
 * opening the file cannot read it. So the engine is asked what each colour paints, one pixel at a time. A colour it
 * cannot tell (no 2D canvas, or text it does not take as a colour) is left as it was written.
 */
export function plainPalette(pal: Palette): Palette {
  let g: CanvasRenderingContext2D | null = null;
  try {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    g = c.getContext("2d", { willReadFrequently: true });
  } catch { /* no canvas here: the colours stay as written */ }
  if (!g) return pal;
  const ctx = g, seen = new Map<string, string>();
  // style-ok: a marker to tell whether the engine took a value as a colour, never drawn.
  const UNSET = "#010203";
  const plain = (color: string): string => {
    if (color === "transparent" || color === "none" || /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)) return color;
    const known = seen.get(color);
    if (known !== undefined) return known;
    let out = color;
    try {
      ctx.fillStyle = UNSET;
      ctx.fillStyle = color;
      // A value the engine does not take as a colour leaves the style where it was.
      if (ctx.fillStyle !== UNSET) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillRect(0, 0, 1, 1);
        const d = ctx.getImageData(0, 0, 1, 1).data, r = d[0], gr = d[1], b = d[2], a = d[3];
        if (r !== undefined && gr !== undefined && b !== undefined && a !== undefined) {
          out = a === 0 ? "transparent" : `#${hex2(r)}${hex2(gr)}${hex2(b)}${a < 255 ? hex2(a) : ""}`;
        }
      }
    } catch { /* left as written */ }
    seen.set(color, out);
    return out;
  };
  const fills = {} as Palette["fills"];
  for (const k of Object.keys(pal.fills) as (keyof Palette["fills"])[]) fills[k] = { fill: plain(pal.fills[k].fill), stroke: plain(pal.fills[k].stroke) };
  const inks = pal.inks && Object.fromEntries(Object.entries(pal.inks).map(([k, c]) => [k, c && plain(c)])) as NonNullable<Palette["inks"]>;
  return { ...pal, ...(inks ? { inks } : {}), ground: plain(pal.ground), ink: plain(pal.ink), muted: plain(pal.muted), accent: plain(pal.accent), sel: plain(pal.sel), fills, peers: pal.peers.map(plain), ...(pal.danger ? { danger: plain(pal.danger) } : {}), ...(pal.hair ? { hair: plain(pal.hair) } : {}), ...(pal.shadow ? { shadow: plain(pal.shadow) } : {}) };
}

/** Downloads the shapes in scope as an SVG file: at once, but for the first one, whose writer has to come first. */
export function downloadSvg(doc: Doc, scope: ExportScope, opts: PngOptions, name: string, canDownload = () => true): ExportResult | Promise<ExportResult> {
  const write = (from: Doc, { exportSvg }: typeof import("./exportSvg")): ExportResult => {
    try {
      const svg = exportSvg(from, scope, { palette: plainPalette(opts.palette), text: canvasTextMeasure(opts.palette.font), background: opts.background, things: opts.things ?? null });
      if (svg === null) return "empty";
      return canDownload() && download(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), name) ? "ok" : "failed";
    } catch {
      return "failed";
    }
  };
  if (svgPart.now) return write(doc, svgPart.now);
  const was = new Map(doc);
  return svgPart.load().then((part) => write(was, part), () => "failed" as const);
}

/**
 * Puts the shapes in scope on the clipboard as a PNG. The clipboard is handed the picture while it is still being
 * made, so the write happens inside the click that asked for it (Safari refuses one that comes later).
 */
export async function copyPng(doc: Doc, scope: ExportScope, opts: PngOptions, canCopy = () => true): Promise<ExportResult> {
  try {
    if (!canCopy() || typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return "failed";
    const png = exportPng(doc, scope, opts);
    if (!png) return "empty";
    // Preserve click-time activation but do not supply old PNG bytes after the board view changes.
    const image = png.then(blob => {
      if (!canCopy()) throw new Error("Canvas copy no longer belongs to this board.");
      return blob;
    });
    // A browser may reject the write before consuming the PNG promise.
    void image.catch(() => {});
    await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
    return "ok";
  } catch {
    return "failed";
  }
}
