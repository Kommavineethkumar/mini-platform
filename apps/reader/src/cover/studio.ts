// Cover details in a PDF: draws pages with pdf.js and opens the finished copy again. All of it on this device.
import { openPdf, type PdfDocument } from "../pdf";
import type { Rect } from "./glyphs";
import type { Studio } from "./make";
import { blank, fewColours, solid } from "./pack";
import type { PageWords, Word } from "./page";
import { readWords } from "./read";

/** Points to an inch that print stays sharp at, and the most a page may come to. */
const DPI = 200, MOST = 14e6;
type Sheet = { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; scale: number; w: number; h: number };

async function draw(doc: PdfDocument, n: number, dpi: number): Promise<Sheet> {
  const page = await doc.getPage(n), whole = page.getViewport({ scale: 1 }), scale = Math.min(dpi / 72, Math.sqrt(MOST / (whole.width * whole.height || 1)));
  const viewport = page.getViewport({ scale }), canvas = document.createElement("canvas"), ctx = canvas.getContext("2d", { willReadFrequently: true });
  canvas.width = Math.max(1, Math.round(viewport.width)); canvas.height = Math.max(1, Math.round(viewport.height));
  if (!ctx) throw new Error("no canvas");
  ctx.fillStyle = "white"; // style-ok: the paper of the saved copy
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport }).promise;
  try { page.cleanup(); } catch { /* still shown in the window */ }
  return { canvas, ctx, scale, w: whole.width, h: whole.height };
}
const done = (s: Sheet) => { s.canvas.width = s.canvas.height = 0; };
const pointsOf = (s: Sheet) => s.ctx.getImageData(0, 0, s.canvas.width, s.canvas.height).data;
const unseenOn = (p: PageWords, rgba: Uint8ClampedArray, s: Sheet): Set<Word> => new Set(p.words.filter((w) => blank(rgba, s.canvas.width, s.canvas.height, w, s.scale)));

export const studioFor = (doc: PdfDocument): Studio => ({
  async picture(p, covers) {
    const s = await draw(doc, p.page, DPI);
    try {
      const unseen = unseenOn(p, pointsOf(s), s);
      s.ctx.setTransform(1, 0, 0, 1, 0, 0); s.ctx.globalAlpha = 1; s.ctx.globalCompositeOperation = "source-over";
      s.ctx.fillStyle = "black"; // style-ok: the bars of the saved copy, black in every theme
      for (const r of covers) { const x = Math.floor(r.x * s.scale), y = Math.floor(r.y * s.scale); s.ctx.fillRect(x, y, Math.ceil((r.x + r.w) * s.scale) - x, Math.ceil((r.y + r.h) * s.scale) - y); }
      const size = { w: s.canvas.width, h: s.canvas.height }, few = fewColours(pointsOf(s));
      if (few) return { picture: { ...size, bytes: few.points, jpeg: false, colours: few.colours }, w: s.w, h: s.h, unseen };
      const blob = await new Promise<Blob | null>((ok) => s.canvas.toBlob(ok, "image/jpeg", 0.88));
      if (blob?.type !== "image/jpeg") throw new Error("no picture");
      return { picture: { ...size, bytes: new Uint8Array(await blob.arrayBuffer()), jpeg: true }, w: s.w, h: s.h, unseen };
    } finally { done(s); }
  },
  async unseen(p) {
    if (!p.words.length) return new Set();
    const s = await draw(doc, p.page, 110);
    try { return unseenOn(p, pointsOf(s), s); } finally { done(s); }
  },
  async reopen(copy, covers: ReadonlyMap<number, Rect[]>) {
    const again = await openPdf(copy);
    return {
      pages: again.numPages, words: (n) => readWords(again, n), close: () => void again.destroy().catch(() => {}),
      async flat(n) { const s = await draw(again, n, 110); try { const rgba = pointsOf(s); return (covers.get(n) ?? []).every((r) => solid(rgba, s.canvas.width, s.canvas.height, r, s.scale)); } finally { done(s); } },
    };
  },
});
