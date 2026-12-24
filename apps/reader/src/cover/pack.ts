// Cover details in a PDF: points of a page as a small picture. A page of print keeps to a few hundred colours and is packed
// without loss, sharper and smaller than a JPEG; a page with photos is not, and goes as one. Pure.

/** The page through a table of at most 255 colours, or null when it has too many for that. */
export function fewColours(rgba: Uint8ClampedArray): { points: Uint8Array; colours: Uint8Array } | null {
  const n = rgba.length / 4, count = new Uint32Array(1 << 15), r = new Float64Array(1 << 15), g = new Float64Array(1 << 15), b = new Float64Array(1 << 15), bin = (i: number) => (((rgba[i] as number) >> 3) << 10) | (((rgba[i + 1] as number) >> 3) << 5) | ((rgba[i + 2] as number) >> 3);
  for (let i = 0; i < rgba.length; i += 4) { const k = bin(i); count[k] = (count[k] as number) + 1; r[k] = (r[k] as number) + (rgba[i] as number); g[k] = (g[k] as number) + (rgba[i + 1] as number); b[k] = (b[k] as number) + (rgba[i + 2] as number); }
  const some: number[] = [];
  for (let k = 0; k < count.length; k++) if (count[k]) some.push(k);
  some.sort((x, y) => (count[y] as number) - (count[x] as number));
  const top = some.slice(0, 255), rest = some.slice(255);
  if (rest.reduce((sum, k) => sum + (count[k] as number), 0) > n * 0.004) return null;
  const colours = new Uint8Array(top.length * 3), to = new Uint8Array(1 << 15);
  top.forEach((k, i) => { to[k] = i; const c = count[k] as number; colours.set([Math.round((r[k] as number) / c), Math.round((g[k] as number) / c), Math.round((b[k] as number) / c)], i * 3); });
  for (const k of rest) {
    let best = 0, far = Infinity;
    const x = (k >> 10) * 8 + 4, y = ((k >> 5) & 31) * 8 + 4, z = (k & 31) * 8 + 4;
    for (let i = 0; i < top.length; i++) { const d = ((colours[i * 3] as number) - x) ** 2 + ((colours[i * 3 + 1] as number) - y) ** 2 + ((colours[i * 3 + 2] as number) - z) ** 2; if (d < far) { far = d; best = i; } }
    to[k] = best;
  }
  const points = new Uint8Array(n);
  for (let i = 0; i < n; i++) points[i] = to[bin(i * 4)] as number;
  return { points, colours };
}

/** Whether anything at all can be seen in a part of the page. */
export function blank(rgba: Uint8ClampedArray, w: number, h: number, box: { x: number; y: number; w: number; h: number }, scale: number, least = 12): boolean {
  const x0 = Math.max(0, Math.floor(box.x * scale)), x1 = Math.min(w, Math.ceil((box.x + box.w) * scale)), y0 = Math.max(0, Math.floor((box.y + box.h * 0.12) * scale)), y1 = Math.min(h, Math.ceil((box.y + box.h * 0.92) * scale));
  // Off the page.
  if (x1 - x0 < 1 || y1 - y0 < 1) return true;
  const low = [255, 255, 255], high = [0, 0, 0];
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = (y * w + x) * 4;
    for (let c = 0; c < 3; c++) { const v = rgba[i + c] as number; if (v < (low[c] as number)) low[c] = v; if (v > (high[c] as number)) high[c] = v; }
    if (Math.max((high[0] as number) - (low[0] as number), (high[1] as number) - (low[1] as number), (high[2] as number) - (low[2] as number)) >= least) return false;
  }
  return true;
}
/** Whether a covered part is one flat dark colour all over, but for its very edge. */
export function solid(rgba: Uint8ClampedArray, w: number, h: number, box: { x: number; y: number; w: number; h: number }, scale: number): boolean {
  const x0 = Math.max(0, Math.ceil(box.x * scale) + 2), x1 = Math.min(w, Math.floor((box.x + box.w) * scale) - 2), y0 = Math.max(0, Math.ceil(box.y * scale) + 2), y1 = Math.min(h, Math.floor((box.y + box.h) * scale) - 2);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * w + x) * 4; if ((rgba[i] as number) > 60 || (rgba[i + 1] as number) > 60 || (rgba[i + 2] as number) > 60) return false; }
  return true;
}
