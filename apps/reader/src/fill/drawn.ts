// Fill in and sign: the lines and frames a page draws, from its drawing steps (pdf.js's operator list). Everything is measured as
// the page is meant to be seen, in points from its left and top. Pure. A drawing can hold a million strokes, so what is looked at
// is bounded, and past the bound the page simply has no blanks to land on.

export type Matrix = readonly [number, number, number, number, number, number];
export interface HLine { x0: number; x1: number; y: number }
export interface VLine { x: number; y0: number; y1: number }
export interface Frame { x: number; y: number; w: number; h: number; round?: boolean }
export interface Drawn { h: HLine[]; v: VLine[]; frames: Frame[];
  /** Small shapes painted in a colour: a box with one in it is part of a drawing, not a place to write. */
  ink?: Frame[] }
export interface Operators { fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }

// pdf.js's own numbers for the steps (`OPS`), the same in every 4.x build.
const OP = { save: 10, restore: 11, transform: 12, moveTo: 13, lineTo: 14, curveTo: 15, curveTo2: 16, curveTo3: 17, closePath: 18, rectangle: 19, fillGray: 57, fillRgb: 59, formBegin: 74, formEnd: 75, annotationBegin: 80, annotationEnd: 81, path: 91 };
const STROKES = new Set([20, 21, 24, 25, 26, 27]), FILLS = new Set([22, 23, 24, 25, 26, 27]), LAST = 28;
const COORDS: Record<number, number> = { [OP.moveTo]: 2, [OP.lineTo]: 2, [OP.curveTo]: 6, [OP.curveTo2]: 4, [OP.curveTo3]: 4, [OP.closePath]: 0, [OP.rectangle]: 4 };
export const MAX_STEPS = 400_000, MAX_LINES = 3000;
/** Thinner than this and a filled shape is a line. */
const THIN = 2.6;

export const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
export const inverse = ([a, b, c, d, e, f]: Matrix): Matrix => { const k = a * d - b * c || 1; return [d / k, -b / k, -c / k, a / k, (c * f - d * e) / k, (b * e - a * f) / k]; };
const isMatrix = (o: unknown): o is Matrix => Array.isArray(o) && o.length >= 6 && o.slice(0, 6).every((n) => Number.isFinite(n));

interface Sub { points: [number, number][]; curves: number; closed: boolean }

export function drawnOn(ops: Operators, base: Matrix, page: { width: number; height: number }): Drawn {
  const h: HLine[] = [], v: VLine[] = [], frames: Frame[] = [], ink: Frame[] = [], stack: { m: Matrix; light: boolean }[] = [];
  let m = base, light = false, subs: Sub[] = [], work = 0, inAnnotation = 0;
  const at = (x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const seg = ([ax, ay]: [number, number], [bx, by]: [number, number]) => {
    if (h.length + v.length > 40_000) return;
    if (Math.abs(ay - by) <= 0.6 && Math.abs(ax - bx) > 0.2) h.push({ x0: Math.min(ax, bx), x1: Math.max(ax, bx), y: (ay + by) / 2 });
    else if (Math.abs(ax - bx) <= 0.6 && Math.abs(ay - by) > 0.2) v.push({ x: (ax + bx) / 2, y0: Math.min(ay, by), y1: Math.max(ay, by) });
  };
  const paint = (stroke: boolean, fill: boolean) => {
    for (const s of subs) {
      const xs = s.points.map((p) => p[0]), ys = s.points.map((p) => p[1]);
      const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, tall = Math.max(...ys) - y;
      if (![x, y, w, tall].every(Number.isFinite)) continue;
      if (s.curves) {
        // A rounded frame or a circle is as good as the box around it; any other curve is a picture.
        const frame = s.closed && w >= 5 && tall >= 5 && w < page.width * 0.98 && tall < 260 && (s.curves === 4 || s.curves === 8 || s.curves === 2);
        if (frame && (stroke || light)) frames.push({ x, y, w, h: tall, ...(s.curves === s.points.length - 1 || s.curves * 3 >= s.points.length - 2 ? { round: true } : {}) });
        continue;
      }
      if (fill && !light && w > THIN && tall > THIN && w <= 60 && tall <= 60 && ink.length < MAX_LINES) ink.push({ x, y, w, h: tall });
      if (fill && !stroke) {
        if (tall <= THIN && w > 2) seg([x, y + tall / 2], [x + w, y + tall / 2]);
        else if (w <= THIN && tall > 2) seg([x + w / 2, y], [x + w / 2, y + tall]);
        else if (light && s.points.length <= 6 && w >= 6 && tall >= 6 && tall <= 220 && w < page.width * 0.98) frames.push({ x, y, w, h: tall });
        continue;
      }
      if (!stroke) continue;
      for (let i = 1; i < s.points.length; i++) seg(s.points[i - 1] as [number, number], s.points[i] as [number, number]);
      if (s.closed && s.points.length > 2) seg(s.points.at(-1) as [number, number], s.points[0] as [number, number]);
    }
  };
  const step = (op: number, c: readonly number[]) => {
    const last = subs.at(-1);
    const p = (i: number) => at(c[i] as number, c[i + 1] as number);
    if (op === OP.rectangle) {
      const [x, y, w, t] = c as [number, number, number, number];
      subs.push({ points: [at(x, y), at(x + w, y), at(x + w, y + t), at(x, y + t)], curves: 0, closed: true });
    } else if (op === OP.moveTo) subs.push({ points: [p(0)], curves: 0, closed: false });
    else if (!last) return;
    else if (op === OP.lineTo) last.points.push(p(0));
    else if (op === OP.closePath) last.closed = true;
    else { last.points.push(p(c.length - 2)); last.curves++; }
  };

  for (let i = 0; i < ops.fnArray.length && work < MAX_STEPS; i++, work++) {
    const fn = ops.fnArray[i] as number, args = ops.argsArray[i];
    const list = Array.isArray(args) ? args as unknown[] : args && typeof args === "object" && "length" in args ? Array.from(args as ArrayLike<unknown>) : [];
    if (fn === OP.annotationBegin) inAnnotation++;
    else if (fn === OP.annotationEnd) inAnnotation = Math.max(0, inAnnotation - 1);
    if (inAnnotation) continue;
    if (fn === OP.save || fn === OP.formBegin) {
      if (stack.length < 500) stack.push({ m, light });
      if (fn === OP.formBegin && isMatrix(list[0])) m = times(m, list[0]);
    } else if (fn === OP.restore || fn === OP.formEnd) { const s = stack.pop(); if (s) ({ m, light } = s); }
    else if (fn === OP.transform) { if (isMatrix(list)) m = times(m, list); }
    else if (fn === OP.fillRgb) {
      const rgb = typeof list[0] === "string" ? [1, 3, 5].map((k) => parseInt((list[0] as string).slice(k, k + 2), 16)) : list.map(Number);
      light = 0.3 * (rgb[0] ?? 0) + 0.59 * (rgb[1] ?? 0) + 0.11 * (rgb[2] ?? 0) > 190;
    } else if (fn === OP.fillGray) light = Number(list[0]) > 0.75;
    else if (fn === OP.path) {
      const [steps, coords] = list as [ArrayLike<number>?, ArrayLike<number>?];
      if (!steps || !coords) continue;
      for (let k = 0, c = 0; k < steps.length && work < MAX_STEPS; k++, work++) {
        const n = COORDS[steps[k] as number] ?? 0;
        const part = Array.from({ length: n }, (_, j) => Number(coords[c + j]));
        c += n;
        if (part.every(Number.isFinite)) step(steps[k] as number, part);
      }
    } else if (STROKES.has(fn) || FILLS.has(fn) || fn === LAST) {
      if (fn !== LAST) paint(STROKES.has(fn), FILLS.has(fn));
      subs = [];
    }
  }
  const inside = (f: Frame) => f.x > -4 && f.y > -4 && f.x + f.w < page.width + 4 && f.y + f.h < page.height + 4;
  return { ...mergeLines(h, v), frames: frames.filter(inside).slice(0, MAX_LINES), ...(ink.length ? { ink } : {}) };
}

/** Dashes, doubled strokes and lines drawn a piece at a time, as the one line they look like. */
export function mergeLines(h: readonly HLine[], v: readonly VLine[]): { h: HLine[]; v: VLine[] } {
  const join = <T,>(all: readonly T[], across: (t: T) => number, from: (t: T) => number, to: (t: T) => number, make: (a: number, b: number, c: number) => T): T[] => {
    const rows = new Map<number, T[]>();
    const sorted = [...all].sort((a, b) => across(a) - across(b));
    let key = Number.NEGATIVE_INFINITY;
    for (const s of sorted) { if (across(s) - key > 0.9) key = across(s); const row = rows.get(key); if (row) row.push(s); else rows.set(key, [s]); }
    const out: T[] = [];
    for (const [at, row] of rows) {
      let a = Number.NaN, b = Number.NaN;
      for (const s of row.sort((p, q) => from(p) - from(q))) {
        const gap = Math.min(to(s) - from(s), b - a) < 5 ? 5 : 1.6;
        if (from(s) - b <= gap) b = Math.max(b, to(s));
        else { if (!Number.isNaN(a)) out.push(make(at, a, b)); a = from(s); b = to(s); }
      }
      out.push(make(at, a, b));
    }
    return out;
  };
  const lines = join(h, (s) => s.y, (s) => s.x0, (s) => s.x1, (y, x0, x1): HLine => ({ y, x0, x1 })).filter((s) => s.x1 - s.x0 >= 4);
  const posts = join(v, (s) => s.x, (s) => s.y0, (s) => s.y1, (x, y0, y1): VLine => ({ x, y0, y1 })).filter((s) => s.y1 - s.y0 >= 2.5);
  return lines.length > MAX_LINES || posts.length > MAX_LINES ? { h: [], v: [] } : { h: lines, v: posts };
}
