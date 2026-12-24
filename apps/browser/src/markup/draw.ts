// Mark up a page (Labs, `labsMarkup`): the picture that leaves, drawn on a canvas. Covers are burned in first, square and solid, into whole
// output pixels (model.ts `coverPixels`), then the marks: what is under a cover is not in the file in any form.
import { covers, badgePlaces, arrowShape, coverPixels, numbered, BADGE, BADGE_TEXT, HALO, LINE, type Doc, type Rect } from "./model";
import type { Picture } from "./out";

/** The colours marks are drawn in, read once from the editor's own stylesheet so the sent picture looks like the one on screen. */
export interface Inks { mark: string; halo: string; cover: string; font: string }

/** The most pixels one picture is drawn with: past this, engines give back an empty canvas. */
const MOST_PIXELS = 60_000_000;
const roundRect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  const k = Math.min(r, w / 2, h / 2);
  c.beginPath(); c.moveTo(x + k, y); c.arcTo(x + w, y, x + w, y + h, k); c.arcTo(x + w, y + h, x, y + h, k); c.arcTo(x, y + h, x, y, k); c.arcTo(x, y, x + w, y, k); c.closePath();
};

/** Draw `part` (page pixels) of the picture `img`, which shows `shot`, at `scale` output pixels per page pixel. `area`: the whole kept part, for the numbers; `numbers`: draw them. */
export function flatten(img: CanvasImageSource & { naturalWidth: number }, shot: Rect, area: Rect, part: Rect, doc: Doc, scale: number, inks: Inks, numbers = true): HTMLCanvasElement | null {
  const s = Math.min(scale, Math.sqrt(MOST_PIXELS / Math.max(1, part.w * part.h)), 30_000 / part.h);
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(part.w * s)); cv.height = Math.max(1, Math.round(part.h * s));
  const c = cv.getContext("2d");
  if (!c) return null;
  const dense = img.naturalWidth / shot.w;
  c.imageSmoothingQuality = "high";
  c.fillStyle = inks.halo; c.fillRect(0, 0, cv.width, cv.height);
  c.drawImage(img, (part.x - shot.x) * dense, (part.y - shot.y) * dense, part.w * dense, part.h * dense, 0, 0, cv.width, cv.height);
  c.fillStyle = inks.cover;
  const hidden = covers(doc).flatMap((cover) => coverPixels(cover.rect, part, s) ?? []);
  for (const r of hidden) c.fillRect(r.x, r.y, r.w, r.h);
  // A fine light edge on the cover itself, so it is seen on a dark page too.
  c.strokeStyle = inks.halo; c.globalAlpha = .35; c.lineWidth = 1;
  for (const r of hidden) c.strokeRect(r.x + .5, r.y + .5, r.w - 1, r.h - 1);
  c.globalAlpha = 1;

  // Marks keep their size on a picture at the page's own size, and do not shrink away on a smaller one.
  const px = Math.max(1, s), u = px / s, list = numbered(doc, area), places = badgePlaces(list, area, u);
  const X = (x: number) => (x - part.x) * s, Y = (y: number) => (y - part.y) * s;
  c.lineCap = "round"; c.lineJoin = "round";
  for (const pass of ["halo", "mark"] as const) {
    c.strokeStyle = c.fillStyle = inks[pass];
    const line = (LINE + (pass === "halo" ? HALO * 2 : 0)) * px;
    for (const { mark } of list) {
      c.lineWidth = line;
      if (mark.kind === "box") { roundRect(c, X(mark.rect.x), Y(mark.rect.y), mark.rect.w * s, mark.rect.h * s, 4 * px); c.stroke(); continue; }
      const a = arrowShape(mark.from, mark.to, u);
      c.beginPath(); c.moveTo(X(mark.from.x), Y(mark.from.y)); c.lineTo(X(a.end.x), Y(a.end.y)); c.stroke();
      c.beginPath(); a.head.forEach((p, i) => { if (i) c.lineTo(X(p.x), Y(p.y)); else c.moveTo(X(p.x), Y(p.y)); }); c.closePath();
      if (pass === "halo") { c.lineWidth = HALO * 2 * px; c.stroke(); }
      c.fill();
    }
  }
  if (!numbers) return cv;
  c.textAlign = "center"; c.textBaseline = "middle"; c.font = `700 ${BADGE_TEXT * px}px ${inks.font}`;
  for (const { n, mark } of list) {
    const p = places.get(mark.id);
    if (!p) continue;
    c.beginPath(); c.arc(X(p.x), Y(p.y), (BADGE + HALO) * px, 0, Math.PI * 2); c.fillStyle = inks.halo; c.fill();
    c.beginPath(); c.arc(X(p.x), Y(p.y), BADGE * px, 0, Math.PI * 2); c.fillStyle = inks.mark; c.fill();
    c.fillStyle = inks.halo; c.fillText(String(n), X(p.x), Y(p.y) + .5 * px);
  }
  return cv;
}

const encode = (cv: HTMLCanvasElement, type: Picture["mediaType"], quality?: number): Promise<string> => new Promise((ok) => {
  cv.toBlob((b) => {
    if (!b) { ok(""); return; }
    const r = new FileReader();
    r.onload = () => { const s = String(r.result), i = s.indexOf(","); ok(s.startsWith(`data:${type}`) ? s.slice(i + 1) : ""); };
    r.onerror = () => ok("");
    r.readAsDataURL(b);
  }, type, quality);
});

/** How a picture is made to fit: PNG keeps text sharp; when that is too large JPEG; then a smaller drawing. In the order tried. */
export const STEPS: readonly { shrink: number; quality: number | null }[] = [
  { shrink: 1, quality: null }, { shrink: 1, quality: .92 }, { shrink: 1, quality: .84 }, { shrink: 1, quality: .74 },
  { shrink: .8, quality: .8 }, { shrink: .64, quality: .8 }, { shrink: .5, quality: .75 }, { shrink: .36, quality: .7 }, { shrink: .25, quality: .6 },
];
/** A PNG of a very large picture takes seconds and will not fit: start with JPEG. */
const PNG_PIXELS = 7_000_000;

export interface Fitted { picture: Picture; shrunk: boolean }
/** Encode what `draw(shrink)` gives so its base64 is at most `most` characters. Null when it cannot be drawn or never fits. */
export async function fitted(draw: (shrink: number) => HTMLCanvasElement | null, most: number, enc: typeof encode = encode): Promise<Fitted | null> {
  let cv: HTMLCanvasElement | null = null, at = 0;
  for (const step of STEPS) {
    if (step.shrink !== at) { cv = draw(step.shrink); at = step.shrink; }
    if (!cv) return null;
    if (step.quality === null && cv.width * cv.height > PNG_PIXELS) continue;
    const type = step.quality === null ? "image/png" as const : "image/jpeg" as const;
    const data = await enc(cv, type, step.quality ?? undefined);
    if (data && data.length <= most) return { picture: { mediaType: type, data }, shrunk: step.shrink < 1 };
  }
  return null;
}
/** The clipboard takes PNG only. */
export async function pngOf(cv: HTMLCanvasElement | null): Promise<Picture | null> {
  const data = cv ? await encode(cv, "image/png") : "";
  return data ? { mediaType: "image/png", data } : null;
}
