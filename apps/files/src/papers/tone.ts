// Photos of papers to a PDF (Labs): the light in the photo evened out. What the bare paper looks like is worked out for every
// part of the page (it is darker where a hand or the phone threw a shadow), and each pixel is divided by it. Pure.
import type { Raster } from "./geometry";

export type Look = "clean" | "colour" | "photo";

/** What bare paper looks like across the page, and how dark its ink is. */
export interface Light { cols: number; rows: number; /** Red, green and blue per cell. */ paper: Float32Array; ink: number; white: number }

const CELLS = 44;

/** Each cell the greatest (or the least) of those around it. */
function reach(from: Float32Array, cols: number, rows: number, by: number, greatest: boolean): Float32Array {
  let now = from;
  for (const down of [false, true]) {
    const next = new Float32Array(now.length);
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      let best = now[y * cols + x] ?? 0;
      for (let d = -by; d <= by; d++) {
        const nx = down ? x : x + d, ny = down ? y + d : y;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        const v = now[ny * cols + nx] ?? 0;
        if (greatest ? v > best : v < best) best = v;
      }
      next[y * cols + x] = best;
    }
    now = next;
  }
  return now;
}
function soften(from: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(from.length);
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    let sum = 0, n = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const share = dx && dy ? 1 : dx || dy ? 2 : 4;
      sum += (from[ny * cols + nx] ?? 0) * share; n += share;
    }
    out[y * cols + x] = sum / n;
  }
  return out;
}
const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;
const at = (sorted: ArrayLike<number>, share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0;

/**
 * Of the dark parts (2), print stays print (1) and shadow is let go (0): print stops from one cell to the next but one, and a
 * shadow fades out over several.
 */
function shadowsOut(print: Uint8Array, light: Float32Array, cols: number, rows: number): void {
  for (let first = 0; first < print.length; first++) {
    if (print[first] !== 2) continue;
    const part = [first], falls: number[] = [];
    print[first] = 3;
    for (const c of part) {
      const x = c % cols, y = (c - x) / cols;
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = x + dx, ny = y + dy, next = ny * cols + nx;
        if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
        if (print[next] === 2) { print[next] = 3; part.push(next); }
        else if (!print[next]) {
          const fx = nx + dx, fy = ny + dy, far = fx < 0 || fy < 0 || fx >= cols || fy >= rows ? next : fy * cols + fx;
          falls.push((light[c] ?? 0) / (light[far] || 1));
        }
      }
    }
    falls.sort((a, b) => a - b);
    const ink = (falls[falls.length >> 1] ?? 0) < 0.6;
    for (const c of part) print[c] = ink ? 1 : 0;
  }
}

/** Measure the light on a flat page. Only every few pixels are looked at, so a full page costs no more than a small one. */
export function lightOf({ rgba, w, h }: Raster): Light {
  const cols = Math.max(4, Math.min(CELLS, w >> 3)), rows = Math.max(4, Math.min(CELLS * 3, Math.round((cols * h) / w))), n = cols * rows;
  const planes = [new Float32Array(n), new Float32Array(n), new Float32Array(n)] as const, light = new Float32Array(n);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    const x0 = Math.floor((cx * w) / cols), x1 = Math.max(x0 + 1, Math.floor(((cx + 1) * w) / cols)), y0 = Math.floor((cy * h) / rows), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / rows));
    const sx = Math.max(1, (x1 - x0) >> 3), sy = Math.max(1, (y1 - y0) >> 3), seen: [number, number][] = [];
    for (let y = y0; y < y1; y += sy) for (let x = x0; x < x1; x += sx) { const i = (y * w + x) * 4; seen.push([lum(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0), i]); }
    seen.sort((a, b) => a[0] - b[0]);
    // The lighter part of a cell is the paper between the letters; the very lightest is grain.
    const from = Math.floor(seen.length * 0.6), to = Math.max(from + 1, Math.ceil(seen.length * 0.92));
    let r = 0, g = 0, b = 0;
    for (const [, i] of seen.slice(from, to)) { r += rgba[i] ?? 0; g += rgba[i + 1] ?? 0; b += rgba[i + 2] ?? 0; }
    const c = cy * cols + cx, k = to - from;
    planes[0][c] = r / k; planes[1][c] = g / k; planes[2][c] = b / k; light[c] = lum(r / k, g / k, b / k);
  }
  // A cell far darker than the paper around it, or of another colour, is print (a letterhead, a picture), not shadow: it takes the light of its neighbours.
  const by = Math.max(2, Math.round(cols * 0.11)), around = reach(reach(light, cols, rows, by, true), cols, rows, by, false);
  const best = at(Float32Array.from(light).sort(), 0.9), tint = [0, 1, 2].map((ch) => at(Float32Array.from(planes[ch as 0], (v, i) => v / (light[i] || 1)).sort(), 0.5));
  const print = new Uint8Array(n);
  for (let c = 0; c < n; c++) {
    const here = light[c] ?? 0, off = Math.max(...[0, 1, 2].map((ch) => Math.abs((planes[ch as 0][c] ?? 0) / (here || 1) - (tint[ch] ?? 1))));
    if (off > 0.2 || here < best * 0.12) print[c] = 1; else if (here < (around[c] ?? 0) * 0.66) print[c] = 2;
  }
  shadowsOut(print, light, cols, rows);
  const known = print.reduce((sum, p) => sum + (p ? 0 : 1), 0) > n * 0.15;
  const paper = new Float32Array(n * 3);
  for (const [ch, plane] of planes.entries()) {
    let now: Float32Array = Float32Array.from(plane);
    if (known) {
      // From the edge of each printed part inwards.
      const left = Uint8Array.from(print);
      for (let round = 0; round < cols + rows && left.includes(1); round++) {
        const was = Uint8Array.from(left);
        for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
          const c = y * cols + x;
          if (!was[c]) continue;
          let sum = 0, k = 0;
          for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) { const nx = x + dx, ny = y + dy; if (nx >= 0 && ny >= 0 && nx < cols && ny < rows && !was[ny * cols + nx]) { sum += now[ny * cols + nx] ?? 0; k++; } }
          if (k) { now[c] = sum / k; left[c] = 0; }
        }
      }
    }
    now = soften(now, cols, rows);
    for (let c = 0; c < n; c++) paper[c * 3 + ch] = Math.max(8, now[c] ?? 0);
  }
  const found: Light = { cols, rows, paper, ink: 0.3, white: 0.9 };
  // Seen once more through what was found: the edge of a shadow falls off faster than the cells can say at first.
  for (let round = 0; round < 2; round++) {
    const left = new Float32Array(n).fill(1), row = new Float32Array(w * 3);
    for (let cy = 0; cy < rows; cy++) {
      const y0 = Math.floor((cy * h) / rows), y1 = Math.max(y0 + 1, Math.floor(((cy + 1) * h) / rows)), sy = Math.max(1, (y1 - y0) >> 3), seen: number[][] = Array.from({ length: cols }, () => []);
      for (let y = y0; y < y1; y += sy) {
        paperRow(found, w, h, y, row);
        const sx = Math.max(1, Math.floor(w / cols) >> 3);
        for (let x = 0; x < w; x += sx) { const i = (y * w + x) * 4; seen[Math.min(cols - 1, Math.floor((x * cols) / w))]?.push(lum(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0) / lum(row[x * 3] || 1, row[x * 3 + 1] || 1, row[x * 3 + 2] || 1)); }
      }
      for (let cx = 0; cx < cols; cx++) { const c = cy * cols + cx; if (!print[c]) left[c] = Math.min(1.15, Math.max(0.6, at(Float32Array.from(seen[cx] ?? []).sort(), 0.84) || 1)); }
    }
    // One cell alone that reads darker than both its neighbours is close print, not shadow.
    const even = reach(reach(left, cols, rows, 1, true), cols, rows, 1, false);
    for (let c = 0; c < n; c++) for (let ch = 0; ch < 3; ch++) paper[c * 3 + ch] = Math.max(8, (paper[c * 3 + ch] ?? 0) * (even[c] ?? 1));
  }
  // How dark the ink is, once evened: a faint till receipt is made as readable as a laser print.
  const values: number[] = [], step = Math.max(1, Math.floor(Math.sqrt((w * h) / 24_000))), row = new Float32Array(w * 3);
  for (let y = step >> 1; y < h; y += step) { paperRow(found, w, h, y, row); for (let x = step >> 1; x < w; x += step) { const i = (y * w + x) * 4; values.push(lum(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0) / lum(row[x * 3] ?? 1, row[x * 3 + 1] ?? 1, row[x * 3 + 2] ?? 1)); } }
  const sorted = Float32Array.from(values).sort();
  found.ink = Math.min(0.55, Math.max(0.08, at(sorted, 0.015)));
  // White starts under the paper's own grain, which is judged by the darker half of the bare paper.
  const mid = at(sorted, 0.6), grain = Math.max(0, mid - at(sorted, 0.35));
  found.white = Math.min(0.93, Math.max(0.8, mid - 0.035 - 2.2 * grain));
  return found;
}

/** The paper's colour along row `y` of the page, mixed from the cells. */
function paperRow({ cols, rows, paper }: Light, w: number, h: number, y: number, out: Float32Array): void {
  // Past the middle of the outermost cells the light goes on falling as it did, so a shadow is as well measured at the very edge.
  const cy = ((y + 0.5) * rows) / h - 0.5, y0 = Math.min(rows - 2, Math.max(0, Math.floor(cy))), y1 = y0 + 1, fy = cy - y0;
  for (let x = 0; x < w; x++) {
    const cx = ((x + 0.5) * cols) / w - 0.5, x0 = Math.min(cols - 2, Math.max(0, Math.floor(cx))), x1 = x0 + 1, fx = cx - x0;
    const a = (y0 * cols + x0) * 3, b = (y0 * cols + x1) * 3, c = (y1 * cols + x0) * 3, d = (y1 * cols + x1) * 3;
    for (let ch = 0; ch < 3; ch++) out[x * 3 + ch] = Math.max(6, ((paper[a + ch] ?? 0) * (1 - fx) + (paper[b + ch] ?? 0) * fx) * (1 - fy) + ((paper[c + ch] ?? 0) * (1 - fx) + (paper[d + ch] ?? 0) * fx) * fy);
  }
}

/** Rows `from` to `to` in the look asked for, in place. "photo" leaves every pixel as it is. */
export function toneRows({ rgba, w, h }: Raster, light: Light, look: Look, from: number, to: number): void {
  if (look === "photo") return;
  const row = new Float32Array(w * 3), clean = look === "clean", black = light.ink * (clean ? 0.88 : 0.35), span = light.white - black;
  for (let y = from; y < to; y++) {
    paperRow(light, w, h, y, row);
    for (let x = 0, i = y * w * 4; x < w; x++, i += 4) {
      const r = (rgba[i] ?? 0) / (row[x * 3] || 1), g = (rgba[i + 1] ?? 0) / (row[x * 3 + 1] || 1), b = (rgba[i + 2] ?? 0) / (row[x * 3 + 2] || 1), l = lum(r, g, b);
      let t = (l - black) / span;
      t = t <= 0 ? 0 : t >= 1 ? 1 : t;
      if (clean) { const v = 255 * t * (1.22 - 0.22 * t); rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; continue; }
      // Colours keep their distance from grey; what is nearly grey on the paper becomes grey, so white is white.
      const k = 255 * t, keep = 255 * Math.min(1.15, t / (l || 1));
      for (let ch = 0; ch < 3; ch++) { const off = (ch === 0 ? r : ch === 1 ? g : b) - l, hue = Math.sign(off) * Math.max(0, Math.abs(off) - 0.025); rgba[i + ch] = k + hue * Math.max(keep, 200); }
    }
  }
}

/** What is left of the table along the edges, made white: only where the dark stops within a hair of the edge, so a printed band stays. */
export function cleanEdges({ rgba, w, h }: Raster): void {
  const dark = (i: number) => lum(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0) < 205, white = (i: number) => { rgba[i] = rgba[i + 1] = rgba[i + 2] = 255; };
  const deep = Math.max(2, Math.round(Math.min(w, h) * 0.012));
  const side = (long: number, pixel: (along: number, inwards: number) => number) => {
    for (let a = 0; a < long; a++) {
      let d = 0;
      while (d <= deep && dark(pixel(a, d))) d++;
      if (d && d <= deep) for (let k = 0; k < Math.min(deep, d + 2); k++) white(pixel(a, k));
    }
  };
  side(w, (a, d) => (d * w + a) * 4); side(w, (a, d) => ((h - 1 - d) * w + a) * 4);
  side(h, (a, d) => (a * w + d) * 4); side(h, (a, d) => (a * w + w - 1 - d) * 4);
}

/** Whether a picture (or the page found in it) looks like something written or printed: mostly one plain light ground, with some ink on it. */
export function looksPrinted(page: Raster, leastInk = 0.004): boolean {
  const light = lightOf(page), { cols, rows, paper } = light, cells = cols * rows, bright: number[] = [];
  let plain = 0;
  for (let c = 0; c < cells; c++) {
    const [r = 0, g = 0, b = 0] = [paper[c * 3], paper[c * 3 + 1], paper[c * 3 + 2]], most = Math.max(r, g, b);
    if ((most - Math.min(r, g, b)) / (most || 1) < 0.3) plain++;
    bright.push(lum(r, g, b));
  }
  bright.sort((a, b) => a - b);
  if (plain < cells * 0.85 || at(bright, 0.5) < 55 || at(bright, 0.9) > 3.2 * Math.max(1, at(bright, 0.1))) return false;
  const { rgba, w, h } = page, row = new Float32Array(w * 3), step = Math.max(1, Math.floor(Math.sqrt((w * h) / 30_000)));
  let ground = 0, ink = 0, n = 0;
  for (let y = 0; y < h; y += step) {
    paperRow(light, w, h, y, row);
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4, v = lum(rgba[i] ?? 0, rgba[i + 1] ?? 0, rgba[i + 2] ?? 0) / lum(row[x * 3] ?? 1, row[x * 3 + 1] ?? 1, row[x * 3 + 2] ?? 1);
      n++; if (v > 0.86) ground++; else if (v < 0.72) ink++;
    }
  }
  return ground / n > 0.62 && ink / n > leastInk && ink / n < 0.3;
}
