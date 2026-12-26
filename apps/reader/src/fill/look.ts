// Fill in and sign: what a signature looks like. Drawn with a pen it is an outline; typed, or taken from a picture of one on
// paper, it is ink with nothing behind it. Pure; making the pictures is in signature.ts.

export type Path = (readonly ["M" | "L", number, number] | readonly ["Q", number, number, number, number] | readonly ["Z"])[];
export type Look =
  | { how: "drawn"; w: number; h: number; path: Path }
  /** `png`: base64 of a picture whose ink is dark and whose paper is see-through. */
  | { how: "typed" | "picture"; w: number; h: number; png: string; words?: string };

export interface Dot { x: number; y: number; /** Milliseconds, and how hard, where the device says. */ t: number; p?: number }
export type Stroke = readonly Dot[];

const MAX_DOTS = 20_000, THICK = 4.8, THINNEST = 2;
const mid = (a: Dot, b: Dot): Dot => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, t: (a.t + b.t) / 2 });

/** Where the pen went, evened out: jitter under `gap` is dropped, and each place is drawn towards its neighbours. */
export function smoothed(s: Stroke, gap = 1.2): Dot[] {
  const dots = s.slice(0, MAX_DOTS).filter((d) => Number.isFinite(d.x) && Number.isFinite(d.y));
  const out: Dot[] = [];
  for (const d of dots) { const last = out.at(-1); if (!last || Math.hypot(d.x - last.x, d.y - last.y) >= gap) out.push(d); }
  const end = dots.at(-1);
  if (end && out.length > 1 && out.at(-1) !== end) out.push(end);
  return out.map((d, i) => { const a = out[i - 1], b = out[i + 1]; return a && b ? { ...d, x: a.x * 0.25 + d.x * 0.5 + b.x * 0.25, y: a.y * 0.25 + d.y * 0.5 + b.y * 0.25 } : d; });
}

/** How thick the ink is at each dot: thin where the pen is fast, and thin at both ends. */
export function widths(dots: readonly Dot[], scale = 1): number[] {
  let w = THICK * 0.7;
  const out = dots.map((d, i) => {
    const a = dots[i - 1];
    const speed = a ? Math.hypot(d.x - a.x, d.y - a.y) / Math.max(4, d.t - a.t) : 0;
    const want = d.p && d.p !== 0.5 ? THINNEST + (THICK * 1.25 - THINNEST) * d.p : THICK - (THICK - THINNEST) * Math.min(1, speed / 1.9);
    w += (want - w) * 0.32;
    return w;
  });
  const n = out.length;
  return out.map((v, i) => v * Math.min(1, 0.42 + 0.2 * Math.min(i, n - 1 - i)) * scale);
}

/** One stroke as the outline of its ink. */
export function outline(s: Stroke, scale = 1): Path {
  const dots = smoothed(s), first = dots[0];
  if (!first) return [];
  if (dots.length < 3 && dots.every((d) => Math.hypot(d.x - first.x, d.y - first.y) < 3)) return blot(first.x, first.y, THICK * 0.62 * scale);
  return inked(dots, widths(dots, scale));
}
/** The outline of ink that went through these dots, so wide at each. Also what the pen of draw/ leaves. */
export function inked(dots: readonly Dot[], w: readonly number[]): Path {
  const first = dots[0], path: Path = [];
  if (!first) return path;
  // Where the pen turns back on itself a ribbon would cross itself and leave a hole, so it ends there and another begins.
  let from = 0;
  for (let i = 1; i < dots.length; i++) {
    const a = dots[i - 1] as Dot, d = dots[i] as Dot, b = dots[i + 1];
    const turns = !b || (d.x - a.x) * (b.x - d.x) + (d.y - a.y) * (b.y - d.y) < 0.4 * Math.hypot(d.x - a.x, d.y - a.y) * Math.hypot(b.x - d.x, b.y - d.y);
    if (!turns) continue;
    path.push(...ribbon(dots.slice(from, i + 1), w.slice(from, i + 1)), ...blot(d.x, d.y, (w[i] as number) / 2));
    from = i;
  }
  return [...path, ...blot(first.x, first.y, (w[0] as number) / 2)];
}
function ribbon(dots: readonly Dot[], w: readonly number[]): Path {
  const left: Dot[] = [], right: Dot[] = [], path: Path = [];
  dots.forEach((d, i) => {
    const a = dots[i - 1] ?? d, b = dots[i + 1] ?? d, len = Math.hypot(b.x - a.x, b.y - a.y) || 1, r = (w[i] as number) / 2;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    left.push({ ...d, x: d.x + nx * r, y: d.y + ny * r });
    right.push({ ...d, x: d.x - nx * r, y: d.y - ny * r });
  });
  const along = (side: Dot[]) => {
    for (let i = 1; i < side.length - 1; i++) { const c = side[i] as Dot, to = mid(c, side[i + 1] as Dot); path.push(["Q", c.x, c.y, to.x, to.y]); }
    const last = side.at(-1) as Dot;
    path.push(["L", last.x, last.y]);
  };
  path.push(["M", (left[0] as Dot).x, (left[0] as Dot).y]);
  along(left);
  right.reverse();
  path.push(["L", (right[0] as Dot).x, (right[0] as Dot).y]);
  along(right);
  path.push(["Z"]);
  return path;
}
/** A round dot of ink. */
export function blot(x: number, y: number, r: number): Path {
  // Drawn the same way round as a ribbon is, so that ink over ink stays ink.
  const k = r * (Math.SQRT2 - 1), d = r * Math.SQRT1_2, at = (a: number, b: number) => [x + a, y + b] as const;
  return [["M", ...at(r, 0)], ["Q", ...at(r, -k), ...at(d, -d)], ["Q", ...at(k, -r), ...at(0, -r)], ["Q", ...at(-k, -r), ...at(-d, -d)], ["Q", ...at(-r, -k), ...at(-r, 0)], ["Q", ...at(-r, k), ...at(-d, d)], ["Q", ...at(-k, r), ...at(0, r)], ["Q", ...at(k, r), ...at(d, d)], ["Q", ...at(r, k), ...at(r, 0)], ["Z"]];
}

const pairs = (c: Path[number]): number[] => (c.slice(1) as number[]);
/** Strokes as one signature, cut to its ink with nothing around it. Null when nothing was drawn. */
export function drawn(strokes: readonly Stroke[]): Look | null {
  const path = strokes.flatMap((s) => outline(s));
  let x0 = Number.POSITIVE_INFINITY, y0 = x0, x1 = -x0, y1 = -x0;
  for (const c of path) { const p = pairs(c); for (let i = 0; i < p.length; i += 2) { x0 = Math.min(x0, p[i] as number); x1 = Math.max(x1, p[i] as number); y0 = Math.min(y0, p[i + 1] as number); y1 = Math.max(y1, p[i + 1] as number); } }
  if (!path.length || !Number.isFinite(x0)) return null;
  const at = (v: number, from: number) => Math.round((v - from) * 100) / 100;
  return { how: "drawn", w: at(x1, x0) || 1, h: at(y1, y0) || 1, path: path.map((c) => [c[0], ...pairs(c).map((v, i) => at(v, i % 2 ? y0 : x0))] as unknown as Path[number]) };
}
/** For an SVG's `d`. */
export const svgPath = (p: Path): string => p.map((c) => c.join(" ")).join("");

/** A signature read back from storage: anything not shaped as one is nothing. */
export function readLook(o: unknown): Look | null {
  if (!o || typeof o !== "object") return null;
  const { how, w, h, path, png, words } = o as Record<string, unknown>;
  if (typeof w !== "number" || typeof h !== "number" || !(w > 0 && h > 0 && w < 1e5 && h < 1e5)) return null;
  if (how === "drawn") {
    const sizes: Record<string, number> = { M: 3, L: 3, Q: 5, Z: 1 };
    const good = Array.isArray(path) && path.length > 0 && path.length < 200_000 && path.every((c) => Array.isArray(c) && sizes[c[0] as string] === c.length && c.slice(1).every((n) => Number.isFinite(n)));
    return good ? { how, w, h, path: path as Path } : null;
  }
  if ((how === "typed" || how === "picture") && typeof png === "string" && png.length < 2_000_000 && /^[A-Za-z0-9+/]+=*$/.test(png)) return { how, w, h, png, ...(typeof words === "string" ? { words: words.slice(0, 100) } : {}) };
  return null;
}

// ---------------------------------------------------------------- a signature on paper, without the paper

export interface Pixels { width: number; height: number; data: Uint8ClampedArray }
/**
 * Keeps the ink of a photo or a scan and lets the paper go. The paper is not one colour: it is darker away from the window and in
 * folds, so each place is held against how light the paper is around it. Null when there is no ink, or it is no signature.
 */
export function inkOf({ width, height, data }: Pixels): Pixels | null {
  const n = width * height, light = new Float32Array(n);
  if (n < 100 || data.length < n * 4) return null;
  for (let i = 0; i < n; i++) { const a = (data[i * 4 + 3] as number) / 255; light[i] = (0.3 * (data[i * 4] as number) + 0.59 * (data[i * 4 + 1] as number) + 0.11 * (data[i * 4 + 2] as number)) * a + 255 * (1 - a); }
  // The paper: the light end of each tile, evened out between tiles.
  const tile = Math.max(12, Math.round(Math.max(width, height) / 18)), tx = Math.ceil(width / tile), ty = Math.ceil(height / tile), paper = new Float32Array(tx * ty);
  for (let j = 0; j < ty; j++) for (let i = 0; i < tx; i++) {
    const v: number[] = [];
    for (let y = j * tile; y < Math.min(height, (j + 1) * tile); y += 2) for (let x = i * tile; x < Math.min(width, (i + 1) * tile); x += 2) v.push(light[y * width + x] as number);
    paper[j * tx + i] = v.sort((a, b) => a - b)[Math.floor(v.length * 0.82)] ?? 255;
  }
  const paperAt = (x: number, y: number) => {
    const u = Math.min(tx - 1, Math.max(0, x / tile - 0.5)), w = Math.min(ty - 1, Math.max(0, y / tile - 0.5)), i = Math.floor(u), j = Math.floor(w), a = u - i, b = w - j;
    const at = (p: number, q: number) => paper[Math.min(ty - 1, q) * tx + Math.min(tx - 1, p)] as number;
    return (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
  };
  const dark = new Float32Array(n);
  let deepest = 0;
  const seen = new Uint32Array(256);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, p = Math.max(40, paperAt(x, y)), d = Math.max(0, 1 - (light[i] as number) / p);
    const step = Math.min(255, Math.floor(d * 255));
    dark[i] = d; seen[step] = (seen[step] ?? 0) + 1;
  }
  // The darkest hundredth of a hundredth sets what full ink is, so a pale pencil line still comes out dark.
  for (let i = 255, left = Math.max(12, n * 0.0015); i >= 0 && left > 0; i--) { left -= seen[i] as number; deepest = i / 255; }
  if (deepest < 0.16) return null;
  const lo = Math.max(0.1, deepest * 0.3), hi = deepest * 0.72, alpha = new Uint8ClampedArray(n);
  let inked = 0;
  for (let i = 0; i < n; i++) { const a = Math.min(1, Math.max(0, ((dark[i] as number) - lo) / (hi - lo))); alpha[i] = a * 255; if (a > 0.5) inked++; }
  if (inked < 20 || inked > n * 0.45) return null;
  // Specks of dust, and the photo's dark edge, are not ink: only what hangs together and stands off the border counts.
  const box = strokesBox(alpha, width, height);
  if (!box) return null;
  const { x0, y0, x1, y1 } = box, w = x1 - x0 + 1, h = y1 - y0 + 1, out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const a = box.keep[(y + y0) * width + x + x0] ? alpha[(y + y0) * width + x + x0] as number : 0; out[(y * w + x) * 4 + 3] = a; }
  return { width: w, height: h, data: out };
}
function strokesBox(alpha: Uint8ClampedArray, width: number, height: number): { x0: number; y0: number; x1: number; y1: number; keep: Uint8Array } | null {
  const n = width * height, mark = new Int32Array(n), keep = new Uint8Array(n), stack: number[] = [], parts: { size: number; edge: boolean; x0: number; y0: number; x1: number; y1: number }[] = [];
  for (let s = 0; s < n; s++) {
    if (mark[s] || (alpha[s] as number) < 40) continue;
    const id = parts.length + 1, part = { size: 0, edge: false, x0: width, y0: height, x1: 0, y1: 0 };
    stack.push(s); mark[s] = id;
    while (stack.length) {
      const i = stack.pop() as number, x = i % width, y = (i - x) / width;
      part.size++;
      part.x0 = Math.min(part.x0, x); part.x1 = Math.max(part.x1, x); part.y0 = Math.min(part.y0, y); part.y1 = Math.max(part.y1, y);
      if (x < 2 || y < 2 || x > width - 3 || y > height - 3) part.edge = true;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const p = x + dx, q = y + dy, k = q * width + p;
        if (p >= 0 && q >= 0 && p < width && q < height && !mark[k] && (alpha[k] as number) >= 40) { mark[k] = id; stack.push(k); }
      }
    }
    parts.push(part);
  }
  const free = parts.filter((p) => !p.edge), pool = free.length ? free : parts, most = Math.max(0, ...pool.map((p) => p.size));
  const good = new Set(parts.flatMap((p, i) => (pool.includes(p) && p.size >= Math.max(8, most * 0.012) ? [i + 1] : [])));
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (const id of good) { const p = parts[id - 1] as typeof parts[number]; x0 = Math.min(x0, p.x0); y0 = Math.min(y0, p.y0); x1 = Math.max(x1, p.x1); y1 = Math.max(y1, p.y1); }
  if (x1 < x0) return null;
  for (let i = 0; i < n; i++) if (good.has(mark[i] as number)) keep[i] = 1;
  return { x0, y0, x1, y1, keep };
}
