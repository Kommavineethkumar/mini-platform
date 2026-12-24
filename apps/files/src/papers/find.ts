// Photos of papers to a PDF (Labs): where the paper is in a photo. Pure.
//
// Straight lines are looked for in a small copy (a Hough transform over its edges), and every four that could be a sheet are
// judged by one question: does the picture change across all four sides, all the way along? A ruled table inside a page has
// lines but the same white on both sides, so it never beats the page. A crop that is wrong loses part of somebody's contract,
// so anything unsure answers "not found" and the whole photo is used.
import { areaOf, distance, isConvex, orderCorners, type Pt, type Quad, type Raster } from "./geometry";

export interface FoundPaper { /** In shares of the photo's width and height, 0 to 1. */ quad: Quad; /** 0 to 1. */ sure: number }

/** The long side of the small copy that is searched, and of the one the corners are then measured on. */
export const FIND_SIDE = 320;
export const MEASURE_SIDE = 800;
/** Below this the answer is "not found". */
export const SURE_ENOUGH = 0.55;
const LEAST_SHARE = 0.08, LEAST_STEP = 4.5;

/** The picture a whole number of times smaller, each pixel the mean of those it stands for. */
export function smaller({ rgba, w, h }: Raster, side: number): Raster {
  const by = Math.max(1, Math.round(Math.max(w, h) / side)), nw = Math.max(1, Math.floor(w / by)), nh = Math.max(1, Math.floor(h / by));
  if (by === 1) return { rgba, w, h };
  const out = new Uint8ClampedArray(nw * nh * 4), n = by * by;
  for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < by; j++) for (let i = 0, at = ((y * by + j) * w + x * by) * 4; i < by; i++, at += 4) { r += rgba[at] ?? 0; g += rgba[at + 1] ?? 0; b += rgba[at + 2] ?? 0; }
    const at = (y * nw + x) * 4;
    out[at] = r / n; out[at + 1] = g / n; out[at + 2] = b / n; out[at + 3] = 255;
  }
  return { rgba: out, w: nw, h: nh };
}

/** The three colours as separate planes, softened so grain and fine print are no edges. */
function planes({ rgba, w, h }: Raster, passes: number): Float32Array[] {
  return [0, 1, 2].map((ch) => {
    let from = new Float32Array(w * h), to = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) from[i] = rgba[i * 4 + ch] ?? 0;
    for (let pass = 0; pass < passes; pass++) for (const step of [1, w]) {
      const last = step === 1 ? w - 1 : h - 1;
      for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
        const at = step === 1 ? x : y, mid = from[i] ?? 0;
        to[i] = ((at > 0 ? from[i - step] ?? 0 : mid) + 2 * mid + (at < last ? from[i + step] ?? 0 : mid)) / 4;
      }
      [from, to] = [to, from];
    }
    return from;
  });
}

/**
 * How the bare surface changes across a line at (`x`, `y`) whose way across is (`nx`, `ny`): the lightest of a few places going away
 * from it on each side. Beside a row of print that is the same paper both ways, so print is never taken for an edge.
 */
function across({ w, h, colour }: Pick<Edges, "w" | "h" | "colour">, x: number, y: number, nx: number, ny: number): { change: number; lighter: number } | undefined {
  const [r, g, b] = colour as [Float32Array, Float32Array, Float32Array], best = [-1, -1], light = [-1, -1];
  for (const [side, way] of [[0, 1], [1, -1]] as const) for (const d of [3, 5, 8, 11]) {
    const px = Math.round(x + nx * d * way), py = Math.round(y + ny * d * way);
    if (px < 1 || py < 1 || px >= w - 1 || py >= h - 1) break;
    const i = py * w + px, l = (r[i] ?? 0) + (g[i] ?? 0) + (b[i] ?? 0);
    if (l > (light[side] ?? 0)) { light[side] = l; best[side] = i; }
  }
  const [a = -1, z = -1] = best;
  if (a < 0 || z < 0) return undefined;
  return { change: Math.max(Math.abs((r[a] ?? 0) - (r[z] ?? 0)), Math.abs((g[a] ?? 0) - (g[z] ?? 0)), Math.abs((b[a] ?? 0) - (b[z] ?? 0))), lighter: (light[0] ?? 0) - (light[1] ?? 0) };
}

interface Edges { w: number; h: number; colour: Float32Array[]; size: Float32Array; nx: Float32Array; ny: Float32Array; /** Pixels on an edge between two surfaces. */ on: number[]; /** How much such an edge changes, and the least that counts. */ strong: number; step: number }

function edgesOf(small: Raster): Edges {
  const { w, h } = small, colour = planes(small, 2), size = new Float32Array(w * h), nx = new Float32Array(w * h), ny = new Float32Array(w * h);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    for (const c of colour) {
      const v = (dx: number, dy: number) => c[i + dy * w + dx] ?? 0;
      const gx = (v(1, -1) + 2 * v(1, 0) + v(1, 1) - v(-1, -1) - 2 * v(-1, 0) - v(-1, 1)) / 8, gy = (v(-1, 1) + 2 * v(0, 1) + v(1, 1) - v(-1, -1) - 2 * v(0, -1) - v(1, -1)) / 8;
      const g = Math.hypot(gx, gy);
      if (g > (size[i] ?? 0)) { size[i] = g; nx[i] = gx / g; ny[i] = gy / g; }
    }
  }
  const sorted = Float32Array.from(size).sort(), least = Math.max(0.9, 0.05 * (sorted[Math.floor(sorted.length * 0.985)] ?? 0)), on: number[] = [], changes: number[] = [];
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, g = size[i] ?? 0;
    if (g < least) continue;
    const dx = Math.round(nx[i] ?? 0), dy = Math.round(ny[i] ?? 0);
    if (g < (size[i + dy * w + dx] ?? 0) || g <= (size[i - dy * w - dx] ?? 0)) continue;
    const surface = across({ w, h, colour }, x, y, nx[i] ?? 0, ny[i] ?? 0);
    if (surface && surface.change >= LEAST_STEP) { on.push(i); changes.push(surface.change); }
  }
  changes.sort((a, b) => a - b);
  // A change a person would hardly see still counts, as long as it is more than the picture's own grain.
  const strong = changes[Math.floor(changes.length * 0.8)] ?? 0;
  return { w, h, colour, size, nx, ny, on, strong, step: Math.max(LEAST_STEP, Math.min(14, strong * 0.35)) };
}

/** x cos + y sin = rho. `rim`: a side of the photo itself, where a sheet may go out of view. */
interface Line { cos: number; sin: number; rho: number; rim?: boolean }

const ANGLES = 180, LINES = 26;
function linesOf({ w, h, size, nx, ny, on, strong }: Edges): Line[] {
  const reach = Math.ceil(Math.hypot(w, h)), wide = 2 * reach + 1, votes = new Float32Array(ANGLES * wide);
  const cos = Array.from({ length: ANGLES }, (_, a) => Math.cos(a * Math.PI / ANGLES)), sin = Array.from({ length: ANGLES }, (_, a) => Math.sin(a * Math.PI / ANGLES));
  const cap = Math.max(3, strong * 0.25);
  for (const i of on) {
    const x = i % w, y = (i - x) / w, angle = Math.round((Math.atan2(ny[i] ?? 0, nx[i] ?? 0) * ANGLES) / Math.PI), vote = Math.sqrt(Math.min(1, (size[i] ?? 0) / cap));
    for (let off = -4; off <= 4; off++) {
      const a = (((angle + off) % ANGLES) + ANGLES) % ANGLES, at = a * wide + Math.round(x * (cos[a] ?? 0) + y * (sin[a] ?? 0)) + reach;
      votes[at] = (votes[at] ?? 0) + vote; votes[at + 1] = (votes[at + 1] ?? 0) + vote * 0.5; votes[at - 1] = (votes[at - 1] ?? 0) + vote * 0.5;
    }
  }
  const lines: Line[] = [], least = Math.min(w, h) * 0.08;
  while (lines.length < LINES) {
    let best = 0, at = -1;
    for (let i = 0; i < votes.length; i++) if ((votes[i] ?? 0) > best) { best = votes[i] ?? 0; at = i; }
    if (best < least) break;
    const angle = Math.floor(at / wide), rho = (at % wide) - reach;
    lines.push({ cos: cos[angle] ?? 1, sin: sin[angle] ?? 0, rho });
    // Its neighbours are the same line seen a little differently.
    for (let off = -7; off <= 7; off++) {
      const turned = angle + off, a = ((turned % ANGLES) + ANGLES) % ANGLES, r = turned === a ? rho : -rho;
      for (let d = -5; d <= 5; d++) { const i = a * wide + r + d + reach; if (i >= 0 && i < votes.length) votes[i] = 0; }
    }
  }
  return lines;
}

const meet = (a: Line, b: Line): Pt | undefined => {
  const det = a.cos * b.sin - a.sin * b.cos;
  return Math.abs(det) < 0.2 ? undefined : { x: (a.rho * b.sin - b.rho * a.sin) / det, y: (b.rho * a.cos - a.rho * b.cos) / det };
};

/** How much the picture changes across the side from `a` to `b` (the inside is on its right), and along how much of it. */
function sideOf(edges: Edges, a: Pt, b: Pt): { along: number; brighter: number } {
  const { w, h, size, nx, ny, step } = edges, long = distance(a, b), ux = (b.x - a.x) / long, uy = (b.y - a.y) / long, inx = -uy, iny = ux, n = Math.max(12, Math.min(48, Math.round(long / 3)));
  let held = 0, seen = 0, brighter = 0;
  for (let k = 0; k < n; k++) {
    const t = (0.04 + (0.92 * (k + 0.5)) / n) * long, x = a.x + ux * t, y = a.y + uy * t;
    const at = (d: number) => { const px = Math.round(x + inx * d), py = Math.round(y + iny * d); return px < 1 || py < 1 || px >= w - 1 || py >= h - 1 ? -1 : py * w + px; };
    const surface = across(edges, x, y, inx, iny);
    if (!surface) continue;
    seen++;
    if (surface.change < step) continue;
    for (let d = -2; d <= 2; d++) {
      const i = at(d);
      if (i >= 0 && (size[i] ?? 0) > step * 0.12 && Math.abs((nx[i] ?? 0) * inx + (ny[i] ?? 0) * iny) > 0.82) { held++; if (surface.lighter > 0) brighter++; break; }
    }
  }
  // A side that is out of the picture for most of its way cannot be judged.
  return seen < n * 0.4 ? { along: 0, brighter: 0 } : { along: held / seen, brighter: held ? brighter / held : 0 };
}

const cosAt = (a: Pt, b: Pt, c: Pt) => Math.abs(((a.x - b.x) * (c.x - b.x) + (a.y - b.y) * (c.y - b.y)) / ((distance(a, b) * distance(b, c)) || 1));

function judge(edges: Edges, q: Quad, rims: number, share: number): number {
  const sides: { along: number; brighter: number }[] = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i] as Pt, b = q[(i + 1) % 4] as Pt;
    const rim = (Math.abs(a.x - b.x) < 2 && (a.x < 2 || a.x > edges.w - 3)) || (Math.abs(a.y - b.y) < 2 && (a.y < 2 || a.y > edges.h - 3));
    if (rim) continue;
    const side = sideOf(edges, a, b);
    if (side.along < 0.45) return 0;
    sides.push(side);
  }
  if (sides.length < 2 || sides.length < 4 - rims) return 0;
  const along = sides.reduce((n, s) => n + s.along, 0) / sides.length, least = Math.min(...sides.map((s) => s.along)), light = sides.reduce((n, s) => n + s.brighter, 0) / sides.length;
  let lean = 0;
  for (let i = 0; i < 4; i++) lean = Math.max(lean, cosAt(q[(i + 3) % 4] as Pt, q[i] as Pt, q[(i + 1) % 4] as Pt));
  // Paper is lighter than what it lies on nearly always; a sheet on a white desk may be a touch darker.
  return (0.55 * along + 0.45 * least) * (0.82 + 0.18 * light) * (1 - 0.35 * Math.max(0, lean - 0.25)) * (0.8 + 0.2 * Math.min(1, share / 0.45)) * (1 - 0.09 * (4 - sides.length));
}

/** The paper in `photo`, or nothing. `photo` is best at about MEASURE_SIDE along its long side. */
export function findPaper(photo: Raster): FoundPaper | undefined {
  const small = smaller(photo, FIND_SIDE), edges = edgesOf(small), { w, h } = edges;
  if (w < 40 || h < 40 || !edges.on.length) return undefined;
  const lines: Line[] = [...linesOf(edges), { cos: 1, sin: 0, rho: 1, rim: true }, { cos: 1, sin: 0, rho: w - 2, rim: true }, { cos: 0, sin: 1, rho: 1, rim: true }, { cos: 0, sin: 1, rho: h - 2, rim: true }];
  // Two lines that could face each other: about the same way, and well apart in the middle of the picture.
  const facing: [Line, Line][] = [], far = Math.min(w, h) * 0.2, mid = { x: w / 2, y: h / 2 };
  for (const [i, a] of lines.entries()) for (const b of lines.slice(i + 1)) {
    const same = a.cos * b.cos + a.sin * b.sin;
    if (Math.abs(same) < 0.8) continue;
    const da = a.cos * mid.x + a.sin * mid.y - a.rho, db = (b.cos * mid.x + b.sin * mid.y - b.rho) * Math.sign(same);
    if (Math.abs(da - db) >= far) facing.push([a, b]);
  }
  let best: { q: Quad; sure: number } | undefined;
  for (const [i, [a, b]] of facing.entries()) for (const [c, d] of facing.slice(i + 1)) {
    if (Math.abs(a.cos * c.cos + a.sin * c.sin) > 0.72) continue;
    const rims = [a, b, c, d].filter((l) => l.rim).length;
    // Print between the photo's left and right edge looks like a sheet that is cut off on both sides: the whole photo is safer.
    if (rims > 2 || (a.rim && b.rim) || (c.rim && d.rim)) continue;
    const corners = [meet(a, c), meet(c, b), meet(b, d), meet(d, a)];
    if (corners.some((p) => !p || p.x < -w * 0.02 || p.y < -h * 0.02 || p.x > w * 1.02 || p.y > h * 1.02)) continue;
    const q = orderCorners(corners as Pt[]);
    if (!isConvex(q)) continue;
    const share = areaOf(q) / (w * h);
    if (share < LEAST_SHARE || share > 0.985) continue;
    const top = distance(q[0], q[1]), foot = distance(q[3], q[2]), left = distance(q[0], q[3]), right = distance(q[1], q[2]);
    if (Math.min(top, foot) < Math.max(top, foot) * 0.45 || Math.min(left, right) < Math.max(left, right) * 0.45) continue;
    const sure = judge(edges, q, rims, share);
    if (sure > (best?.sure ?? 0)) best = { q, sure };
  }
  if (!best || best.sure < SURE_ENOUGH) return undefined;
  const near = best.q.map((p) => ({ x: ((p.x + 0.5) / w) * photo.w, y: ((p.y + 0.5) / h) * photo.h })) as unknown as Quad;
  const reach = Math.max(3, (photo.w / w) * 2), exact = measure(photo, measure(photo, near, reach * 1.6), reach);
  const quad = exact.map((p) => ({ x: Math.min(1, Math.max(0, p.x / photo.w)), y: Math.min(1, Math.max(0, p.y / photo.h)) })) as unknown as Quad;
  return isConvex(quad) ? { quad, sure: Math.min(1, best.sure) } : undefined;
}

/** The corners once more, on the larger copy: each side is the line through the places where the picture changes most. */
export function measure(photo: Raster, q: Quad, reach: number): Quad {
  const { rgba, w, h } = photo;
  const light = (x: number, y: number, ch: number) => rgba[(Math.min(h - 1, Math.max(0, Math.round(y))) * w + Math.min(w - 1, Math.max(0, Math.round(x)))) * 4 + ch] ?? 0;
  const sides = [0, 1, 2, 3].map((i): Line => {
    const a = q[i] as Pt, b = q[(i + 1) % 4] as Pt, long = distance(a, b) || 1, ux = (b.x - a.x) / long, uy = (b.y - a.y) / long, nx = -uy, ny = ux;
    const old: Line = { cos: nx, sin: ny, rho: a.x * nx + a.y * ny };
    // Along the photo's own rim there is nothing to measure.
    if ([a, b].every((p) => p.x < w * 0.012) || [a, b].every((p) => p.x > w * 0.988) || [a, b].every((p) => p.y < h * 0.012) || [a, b].every((p) => p.y > h * 0.988)) return old;
    let found: { t: number; d: number }[] = [];
    for (let k = 0; k < 64; k++) {
      const t = (0.03 + (0.94 * (k + 0.5)) / 64) * long, x = a.x + ux * t, y = a.y + uy * t;
      let best = 0, at = 0;
      for (let d = -reach; d <= reach; d += 0.5) {
        let change = 0;
        for (let ch = 0; ch < 3; ch++) {
          let diff = 0;
          // Three along the side and three across it, so a grain of dust does not pull the line.
          for (let s = -2; s <= 2; s += 2) for (let r = 1; r <= 3; r++) diff += light(x + ux * s + nx * (d + r), y + uy * s + ny * (d + r), ch) - light(x + ux * s + nx * (d - r), y + uy * s + ny * (d - r), ch);
          change = Math.max(change, Math.abs(diff) / 9);
        }
        if (change > best) { best = change; at = d; }
      }
      if (best > 5) found.push({ t: t - long / 2, d: at });
    }
    let slope = 0, base = 0;
    for (let round = 0; round < 5 && found.length >= 12; round++) {
      const n = found.length, st = found.reduce((s, p) => s + p.t, 0) / n, sd = found.reduce((s, p) => s + p.d, 0) / n;
      const tt = found.reduce((s, p) => s + (p.t - st) ** 2, 0) || 1;
      slope = found.reduce((s, p) => s + (p.t - st) * (p.d - sd), 0) / tt; base = sd - slope * st;
      const off = found.map((p) => Math.abs(p.d - base - slope * p.t)), limit = Math.max(1, 2.2 * ([...off].sort((x, y) => x - y)[off.length >> 1] ?? 0));
      const kept = found.filter((_, j) => (off[j] ?? 0) <= limit);
      if (kept.length === n) break;
      found = kept;
    }
    if (found.length < 12) return old;
    const mx = (a.x + b.x) / 2 + nx * base, my = (a.y + b.y) / 2 + ny * base, turn = Math.hypot(1, slope), cx = (nx - ux * slope) / turn, cy = (ny - uy * slope) / turn;
    return { cos: cx, sin: cy, rho: mx * cx + my * cy };
  });
  const corners = [0, 1, 2, 3].map((i) => meet(sides[(i + 3) % 4] as Line, sides[i] as Line)), far = 3 * reach;
  return q.map((p, i) => { const c = corners[i]; return c && distance(c, p) <= far ? c : p; }) as unknown as Quad;
}
