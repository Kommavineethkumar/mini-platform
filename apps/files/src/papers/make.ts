// Photos of papers to a PDF (Labs): from a photo's pixels to a page's, the same way for the small picture on screen and for
// the page in the PDF. Pure: pixels in, pixels out.
import { findPaper } from "./find";
import { flatSize, flattenRows, inset, isWhole, scaleQuad, trueRatio, turnQuad, warpTo, type Quad, type Raster } from "./geometry";
import { snapRatio } from "./pdf";
import type { Setup } from "./plan";
import { cleanEdges, lightOf, looksPrinted, toneRows, type Look } from "./tone";

/** An unsure find has to hold print as well; a plank of a table is a long light shape too. */
const SURE_ALONE = 0.85;

export interface Read { /** The paper's corners, where there is one. */ quad?: Quad; /** It is something written or printed, so it is made clean. */ paper: boolean }

/** What a small copy of a photo holds. */
export function readPhoto(photo: Raster): Read {
  const found = findPaper(photo);
  if (found) {
    const flat = flatPage(photo, found.quad, { turn: 0, look: "photo" }, 120_000);
    const paper = !!flat && looksPrinted(flat, found.sure >= SURE_ALONE ? 0.0006 : undefined);
    if (paper || found.sure >= SURE_ALONE) return { quad: found.quad, paper };
  }
  return { paper: looksPrinted(photo) };
}

/** The corners as pixels of the photo, in the order the turned page has them, and the size the page comes to. */
export function shapeOf(w: number, h: number, quad: Quad, turn: Setup["turn"], most?: number): { corners: Quad; w: number; h: number } {
  const whole = isWhole(quad), corners = turnQuad(scaleQuad(whole ? quad : inset(quad, 0.003), w, h), turn);
  const ratio = whole ? (turn % 180 ? h / w : w / h) : snapRatio(trueRatio(turnQuad(scaleQuad(quad, w, h), turn), w, h));
  return { corners, ...flatSize(corners, ratio, most) };
}

/** Everything at once, for a small page. Null when the corners make no page. */
export function flatPage(photo: Raster, quad: Quad, { turn, look }: Omit<Setup, "quad">, most: number): Raster | null {
  const { corners, w, h } = shapeOf(photo.w, photo.h, quad, turn, most), warp = warpTo(corners);
  if (!warp) return null;
  const page: Raster = { rgba: new Uint8ClampedArray(w * h * 4), w, h };
  flattenRows(photo, warp, page, 0, h);
  tone(page, look, !isWhole(quad));
  return page;
}
function tone(page: Raster, look: Look, cut: boolean): void {
  if (look === "photo") return;
  toneRows(page, lightOf(page), look, 0, page.h);
  if (cut) cleanEdges(page);
}

/** The same in steps of rows, for a full page: `rest` is awaited between them so the view goes on drawing, and may throw to stop. */
export async function flatPageInSteps(photo: Raster, setup: Setup, rest: () => Promise<void>): Promise<Raster | null> {
  const { corners, w, h } = shapeOf(photo.w, photo.h, setup.quad, setup.turn), warp = warpTo(corners);
  if (!warp) return null;
  const page: Raster = { rgba: new Uint8ClampedArray(w * h * 4), w, h }, rows = Math.max(8, Math.floor(160_000 / w));
  for (let y = 0; y < h; y += rows) { flattenRows(photo, warp, page, y, Math.min(h, y + rows)); await rest(); }
  if (setup.look === "photo") return page;
  const light = lightOf(page);
  for (let y = 0; y < h; y += rows) { await rest(); toneRows(page, light, setup.look, y, Math.min(h, y + rows)); }
  if (!isWhole(setup.quad)) cleanEdges(page);
  return page;
}

/** How large the photo has to be drawn for a sharp page: a little more than the page takes, never more than it has. */
export function drawScale(w: number, h: number, setup: Setup): number {
  const { corners, w: pw, h: ph } = shapeOf(w, h, setup.quad, setup.turn), [a, b, c, d] = corners;
  const across = Math.max(Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(d.x - c.x, d.y - c.y)), down = Math.max(Math.hypot(a.x - d.x, a.y - d.y), Math.hypot(b.x - c.x, b.y - c.y));
  return Math.min(1, 1.25 * Math.max(pw / across, ph / down));
}
