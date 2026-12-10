// Export: the browser's side of it. The PNG is painted by the canvas's own renderer (boardPicture.ts `paintBoard`,
// the code behind the picture sent to the Agent), so a new shape kind drawn on the canvas is in the PNG with nothing
// to add here. Files reach the person as a download started from a blob link, the way every Mini app hands a file
// over (Reader's "Save a copy", Capital's backup, Dashboard's export): `@mini/sdk` has no save call, and the app
// frame's sandbox allows downloads and clipboard writes. Nothing here changes the document.
import { paintBoard } from "./boardPicture";
import { exportScene, pngSize, type ExportScope } from "./exportScope";
import { exportSvg } from "./exportSvg";
import type { Doc } from "./model";
import type { Palette } from "./render";
import type { TextMeasure } from "./textLayout";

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
    const rise = (baseline: CanvasTextBaseline): number => { g.font = `${px}px ${font}`; g.textBaseline = baseline; return g.measureText("H").actualBoundingBoxAscent; };
    const cap = rise("alphabetic"), ascent = (cap - rise("top")) / px, descent = (rise("bottom") - cap) / px;
    const ok = (v: number) => Number.isFinite(v) && v > 0 && v < 2;
    return {
      width: (t, size) => { g.font = `${size}px ${font}`; return g.measureText(t).width; },
      ascent: ok(ascent) ? ascent : estimate.ascent,
      descent: ok(descent) ? descent : estimate.descent,
    };
  } catch {
    return estimate;
  }
}

export interface PngOptions {
  palette: Palette;
  /** Paint the theme's ground behind the shapes; without it the PNG is see-through where nothing is drawn. */
  background: boolean;
}

/** The shapes in scope as a PNG at 2 pixels per canvas unit: null when there is nothing to draw, a rejection when the engine cannot make one. */
export function exportPng(doc: Doc, scope: ExportScope, opts: PngOptions): Promise<Blob> | null {
  const scene = exportScene(doc, scope, canvasTextMeasure(opts.palette.font));
  if (!scene) return null;
  const { bounds } = scene, size = pngSize(bounds);
  const painted = paintBoard(scene.layout, opts.palette, { vp: { x: bounds.x, y: bounds.y, zoom: 1 }, w: bounds.w, h: bounds.h, dpr: size.scale }, opts.background ? "solid" : "none");
  if (!painted) return Promise.reject(new Error("no 2D canvas"));
  return new Promise((resolve, reject) => {
    try {
      painted.canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no PNG"))), "image/png");
    } catch (e) {
      reject(e instanceof Error ? e : new Error(String(e)));
    }
  });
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

/** Downloads the shapes in scope as a PNG file. */
export async function downloadPng(doc: Doc, scope: ExportScope, opts: PngOptions, name: string): Promise<ExportResult> {
  try {
    const png = exportPng(doc, scope, opts);
    if (!png) return "empty";
    return download(await png, name) ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

/** Downloads the shapes in scope as an SVG file. */
export function downloadSvg(doc: Doc, scope: ExportScope, opts: PngOptions, name: string): ExportResult {
  try {
    const svg = exportSvg(doc, scope, { palette: opts.palette, text: canvasTextMeasure(opts.palette.font), background: opts.background });
    if (svg === null) return "empty";
    return download(new Blob([svg], { type: "image/svg+xml;charset=utf-8" }), name) ? "ok" : "failed";
  } catch {
    return "failed";
  }
}

/**
 * Puts the shapes in scope on the clipboard as a PNG. The clipboard is handed the picture while it is still being
 * made, so the write happens inside the click that asked for it (Safari refuses one that comes later).
 */
export async function copyPng(doc: Doc, scope: ExportScope, opts: PngOptions): Promise<ExportResult> {
  try {
    if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return "failed";
    const png = exportPng(doc, scope, opts);
    if (!png) return "empty";
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    return "ok";
  } catch {
    return "failed";
  }
}
