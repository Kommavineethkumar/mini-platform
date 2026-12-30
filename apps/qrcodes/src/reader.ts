// Finds the codes in a picture. The picture never leaves the window: it is drawn on a canvas here, and what is found is only text.
import type { QRCode } from "jsqr";

/** The sides a picture is tried at: a photo of a code is often too large or too noisy as it is, a small one needs its own size.
 *  A code made of dots is found where the dots run into each other, which is when it is drawn small: the last five together read every one this app makes. */
export const SIDES = [1000, 1700, 560, 280, 200, 300, 140, 100];
const MOST = 12, EDGE = 0.06, FULL = 0.3;
type Find = (data: Uint8ClampedArray, w: number, h: number) => QRCode | null;

/** The words in a code. Most hold UTF-8; an old maker may have written Latin letters of one byte each. */
export function wordsIn(code: Pick<QRCode, "data" | "binaryData">): string {
  if (code.data || !code.binaryData.length) return code.data;
  return new TextDecoder("windows-1252").decode(new Uint8Array(code.binaryData));
}
/** Paints the frame around a picture in the lightest colour along the picture's own edge. A code that was cut out to its very edge gets the
 *  quiet margin it is found by. White would do for most, but beside white a strong pink or green paper looks dark, and the code in it is lost. */
export function edged(pixels: Uint8ClampedArray, w: number, h: number, edge: number): void {
  if (edge < 1) return;
  let light = -1, at = 0;
  const look = (x: number, y: number) => { const i = 4 * (y * w + x), l = 0.2126 * (pixels[i] ?? 0) + 0.7152 * (pixels[i + 1] ?? 0) + 0.0722 * (pixels[i + 2] ?? 0); if (l > light) { light = l; at = i; } };
  for (let x = edge; x < w - edge; x++) { look(x, edge); look(x, h - edge - 1); }
  for (let y = edge; y < h - edge; y++) { look(edge, y); look(w - edge - 1, y); }
  const paper = pixels.slice(at, at + 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { if (y >= edge && y < h - edge && x === edge) x = w - edge; pixels.set(paper, 4 * (y * w + x)); }
}
/** Lets the window draw and answer between two looks. */
const rest = () => new Promise((r) => setTimeout(r, 0));
/** Windows on the picture: all of it, then a smaller one at each place, half over the next. Codes side by side hide each other from a reader that looks at all of them at once. */
const LOOKS: readonly [part: number, times: number][] = [[1, 1], [0.6, 2], [0.42, 3], [0.3, 5]];
/** Every code in some pixels, from the top. What was found is painted over, so that the next look finds another one. */
export async function codesIn(pixels: Uint8ClampedArray, w: number, h: number, find: Find): Promise<string[]> {
  const out: { text: string; y: number; x: number }[] = [];
  let covered = 0;
  for (const [part, times] of LOOKS) {
    // Codes that fill this much of a picture leave no room for one that is worth looking for.
    if (covered > FULL * w * h) break;
    const pw = Math.ceil(w * part), ph = Math.ceil(h * part), step = (n: number, all: number, one: number) => (times > 1 ? Math.floor(((all - one) * n) / (times - 1)) : 0);
    for (let at = 0; at < times * times && out.length < MOST; at++) {
      const px = step(at % times, w, pw), py = step(Math.floor(at / times), h, ph);
      if (at) await rest();
      for (let again = 0; again < MOST; again++) {
        const piece = part === 1 ? pixels : new Uint8ClampedArray(pw * ph * 4);
        if (part !== 1) for (let y = 0; y < ph; y++) piece.set(pixels.subarray(4 * ((py + y) * w + px), 4 * ((py + y) * w + px + pw)), 4 * y * pw);
        const hit = find(piece, pw, ph);
        if (!hit) break;
        const text = wordsIn(hit), l = hit.location, all = [l.topLeftCorner, l.topRightCorner, l.bottomLeftCorner, l.bottomRightCorner], xs = all.map((p) => p.x + px), ys = all.map((p) => p.y + py);
        const [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)].map((v) => Math.round(v)) as [number, number, number, number];
        covered += (right - left) * (bottom - top);
        if (text.trim() && !out.some((o) => o.text === text)) out.push({ text, x: left, y: top });
        for (let y = Math.max(0, top - 2); y <= Math.min(h - 1, bottom + 2); y++) pixels.fill(255, 4 * (y * w + Math.max(0, left - 2)), 4 * (y * w + Math.min(w - 1, right + 2)) + 4);
      }
    }
  }
  const row = h / 12;
  return out.sort((a, b) => Math.round(a.y / row) - Math.round(b.y / row) || a.x - b.x).map((o) => o.text);
}

/** The codes in a picture file; none when there is nothing a phone would read either. */
export async function readPicture(image: HTMLImageElement): Promise<string[]> {
  const { default: find } = await import("jsqr"), wide = image.naturalWidth || 1000, high = image.naturalHeight || 1000, most = Math.max(wide, high);
  let best: string[] = [];
  // A drawing without a size of its own can be made as large as it needs to be.
  const sides = [...new Set(SIDES.map((s) => Math.min(s, Math.max(most, 400))))];
  for (const side of sides) {
    await rest(); // the window draws that it is reading
    const scale = side / most, w = Math.max(1, Math.round(wide * scale)), h = Math.max(1, Math.round(high * scale)), edge = Math.round(side * EDGE);
    const canvas = document.createElement("canvas"), pen = canvas.getContext("2d", { willReadFrequently: true });
    canvas.width = w + 2 * edge; canvas.height = h + 2 * edge;
    if (!pen) throw new Error("This window could not open the picture.");
    pen.imageSmoothingQuality = "high";
    pen.fillStyle = "white"; pen.fillRect(0, 0, canvas.width, canvas.height); pen.drawImage(image, edge, edge, w, h);
    const { data } = pen.getImageData(0, 0, canvas.width, canvas.height);
    edged(data, canvas.width, canvas.height, edge);
    const found = await codesIn(data, canvas.width, canvas.height, (d, x, y) => find(d, x, y));
    if (found.length > best.length) best = found;
    if (best.length) break;
  }
  return best;
}
