// A drawing turned into pixels, in plain arithmetic: no canvas and no page, so a drawing is looked at the same way in Builder, in its
// worker (where an agent in a chat asks) and in the tests. It draws only what shapes.ts lets in, which is little: filled and stroked
// shapes, two kinds of gradient, opacity, and translate, rotate and scale.
// Pure: no DOM.
import { rgbOf } from "./tones";
import type { Shape } from "./shapes";

export interface Pixels { w: number; h: number; /** Straight (not multiplied) RGBA, 0 to 255. */ data: Uint8ClampedArray }
type Matrix = readonly [number, number, number, number, number, number];
type Line = { pts: number[]; closed: boolean };
type Paint = (x: number, y: number) => readonly [number, number, number, number];

const SAMPLES = 3;
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const times = (m: Matrix, n: Matrix): Matrix => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const inverse = (m: Matrix): Matrix => {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-9;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
};
const NUMS = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi;
const nums = (s: string): number[] => (s.match(NUMS) ?? []).map(Number);

function matrixOf(text: string | undefined): Matrix {
  let m = IDENTITY;
  for (const [, name, args] of (text ?? "").matchAll(/(translate|rotate|scale)\(([^)]*)\)/gi)) {
    const [a = 0, b, c] = nums(args);
    if (name.toLowerCase() === "translate") m = times(m, [1, 0, 0, 1, a, b ?? 0]);
    else if (name.toLowerCase() === "scale") m = times(m, [a, 0, 0, b ?? a, 0, 0]);
    else {
      const r = (a * Math.PI) / 180, cos = Math.cos(r), sin = Math.sin(r), x = b ?? 0, y = c ?? 0;
      m = times(m, [cos, sin, -sin, cos, x - cos * x + sin * y, y - sin * x - cos * y]);
    }
  }
  return m;
}

// ---- outlines ------------------------------------------------------------------------------------

function curve(out: number[], x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number): void {
  const n = 12;
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push(a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3);
  }
}
/** An elliptical arc (SVG 1.1, F.6) as short lines. */
function arc(out: number[], x0: number, y0: number, rx: number, ry: number, turn: number, large: number, sweep: number, x: number, y: number): void {
  rx = Math.abs(rx); ry = Math.abs(ry);
  if (!rx || !ry || (x0 === x && y0 === y)) { out.push(x, y); return; }
  const phi = (turn * Math.PI) / 180, cos = Math.cos(phi), sin = Math.sin(phi);
  const dx = (x0 - x) / 2, dy = (y0 - y) / 2, px = cos * dx + sin * dy, py = -sin * dx + cos * dy;
  const over = (px * px) / (rx * rx) + (py * py) / (ry * ry);
  if (over > 1) { rx *= Math.sqrt(over); ry *= Math.sqrt(over); }
  const top = Math.max(0, rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px), under = rx * rx * py * py + ry * ry * px * px;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(under ? top / under : 0), cxp = (k * rx * py) / ry, cyp = (-k * ry * px) / rx;
  const cx = cos * cxp - sin * cyp + (x0 + x) / 2, cy = sin * cxp + cos * cyp + (y0 + y) / 2;
  const from = Math.atan2((py - cyp) / ry, (px - cxp) / rx);
  let by = Math.atan2((-py - cyp) / ry, (-px - cxp) / rx) - from;
  if (sweep && by < 0) by += 2 * Math.PI; else if (!sweep && by > 0) by -= 2 * Math.PI;
  const n = Math.max(2, Math.ceil(Math.abs(by) / 0.2));
  for (let i = 1; i <= n; i++) {
    const t = from + (by * i) / n, a = rx * Math.cos(t), b = ry * Math.sin(t);
    out.push(cos * a - sin * b + cx, sin * a + cos * b + cy);
  }
}

/** The number of values each path command takes. */
const TAKES: Readonly<Record<string, number>> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** A path's outlines. Undefined when its numbers do not add up, which a browser would draw only in part. */
export function pathLines(d: string): Line[] | undefined {
  const out: Line[] = [];
  let line: Line = { pts: [], closed: false };
  let x = 0, y = 0, sx = 0, sy = 0, cx = 0, cy = 0, last = "";
  const begin = () => { if (!line.pts.length) line.pts.push(x, y); };
  const end = () => { if (line.pts.length > 2 || line.closed) out.push(line); line = { pts: [], closed: false }; };
  for (const [, letter, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*(?:e[-+]?\d+[^A-Za-z]*)*)/g)) {
    let cmd = letter.toUpperCase();
    const rel = letter !== cmd, size = TAKES[cmd];
    if (size === undefined) return undefined;
    // An arc's two flags may be written with nothing after them ("0 01 5 5"), so they are read one character at a time.
    const v = cmd === "A" ? arcNumbers(rest) : nums(rest);
    if (!v || (size === 0 ? v.length !== 0 : v.length === 0 || v.length % size !== 0) || v.some((n) => !Number.isFinite(n))) return undefined;
    if (cmd === "Z") { if (line.pts.length) { line.closed = true; end(); } x = sx; y = sy; last = "Z"; continue; }
    for (let i = 0; i < v.length; i += size) {
      const a = v.slice(i, i + size), ox = rel ? x : 0, oy = rel ? y : 0;
      if (cmd === "M") { end(); x = ox + a[0]; y = oy + a[1]; sx = x; sy = y; line.pts.push(x, y); cmd = "L"; last = "M"; continue; }
      begin();
      if (cmd === "L" || cmd === "H" || cmd === "V") {
        if (cmd !== "V") x = ox + a[0];
        if (cmd !== "H") y = oy + a[cmd === "V" ? 0 : 1];
        line.pts.push(x, y);
      } else if (cmd === "A") { const nx = ox + a[5], ny = oy + a[6]; arc(line.pts, x, y, a[0], a[1], a[2], a[3], a[4], nx, ny); x = nx; y = ny; }
      else {
        let x1: number, y1: number, x2: number, y2: number;
        const n = a.length, nx = ox + a[n - 2], ny = oy + a[n - 1];
        if (cmd === "C") { [x1, y1, x2, y2] = [ox + a[0], oy + a[1], ox + a[2], oy + a[3]]; cx = x2; cy = y2; }
        else if (cmd === "S") { const on = last === "C" || last === "S"; [x1, y1, x2, y2] = [on ? 2 * x - cx : x, on ? 2 * y - cy : y, ox + a[0], oy + a[1]]; cx = x2; cy = y2; }
        else {
          if (cmd === "Q") { cx = ox + a[0]; cy = oy + a[1]; } else { const on = last === "Q" || last === "T"; cx = on ? 2 * x - cx : x; cy = on ? 2 * y - cy : y; }
          [x1, y1, x2, y2] = [x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y), nx + (2 / 3) * (cx - nx), ny + (2 / 3) * (cy - ny)];
        }
        curve(line.pts, x, y, x1, y1, x2, y2, nx, ny);
        x = nx; y = ny;
      }
      last = cmd;
    }
  }
  end();
  return out;
}
function arcNumbers(text: string): number[] | undefined {
  const out: number[] = [];
  let rest = text;
  while (/[^\s,]/.test(rest)) {
    const flag = out.length % 7 === 3 || out.length % 7 === 4;
    const m = (flag ? /^[\s,]*([01])/ : /^[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/i).exec(rest);
    if (!m) return undefined;
    out.push(Number(m[1]));
    rest = rest.slice(m[0].length);
  }
  return out;
}

const oval = (cx: number, cy: number, rx: number, ry: number): Line[] => {
  if (!(rx > 0) || !(ry > 0)) return [];
  const pts: number[] = [];
  for (let i = 0; i < 48; i++) { const t = (i / 48) * 2 * Math.PI; pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t)); }
  return [{ pts, closed: true }];
};
/** The outlines of one drawn shape, before its transform. */
export function linesOf(s: Shape): Line[] {
  const n = (k: string, or = 0) => (s.attrs[k] === undefined ? or : Number.parseFloat(s.attrs[k]));
  switch (s.tag) {
    case "path": return pathLines(s.attrs.d ?? "") ?? [];
    case "circle": return oval(n("cx"), n("cy"), n("r"), n("r"));
    case "ellipse": return oval(n("cx"), n("cy"), n("rx"), n("ry"));
    case "line": return [{ pts: [n("x1"), n("y1"), n("x2"), n("y2")], closed: false }];
    case "polyline": case "polygon": { const pts = nums(s.attrs.points ?? ""); return pts.length >= 4 && pts.length % 2 === 0 ? [{ pts, closed: s.tag === "polygon" }] : []; }
    case "rect": {
      const x = n("x"), y = n("y"), w = n("width"), h = n("height");
      if (!(w > 0) || !(h > 0)) return [];
      const rx = Math.min(n("rx", n("ry")), w / 2), ry = Math.min(n("ry", n("rx")), h / 2);
      if (!(rx > 0) || !(ry > 0)) return [{ pts: [x, y, x + w, y, x + w, y + h, x, y + h], closed: true }];
      const pts: number[] = [];
      for (const [cx, cy, from] of [[x + w - rx, y + ry, -90], [x + w - rx, y + h - ry, 0], [x + rx, y + h - ry, 90], [x + rx, y + ry, 180]])
        for (let i = 0; i <= 8; i++) { const t = ((from + (i / 8) * 90) * Math.PI) / 180; pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t)); }
      return [{ pts, closed: true }];
    }
    default: return [];
  }
}

// ---- filling -------------------------------------------------------------------------------------

/** Marks every sample inside `lines` (already in samples), by the winding rule or the even-odd one. Gives the rows it touched. */
function fill(mask: Uint8Array, w: number, h: number, lines: readonly Line[], evenodd: boolean): void {
  let top = Infinity, bottom = -Infinity;
  for (const { pts } of lines) for (let i = 1; i < pts.length; i += 2) { top = Math.min(top, pts[i]); bottom = Math.max(bottom, pts[i]); }
  for (let row = Math.max(0, Math.floor(top)); row <= Math.min(h - 1, Math.ceil(bottom)); row++) {
    const y = row + 0.5, hits: [number, number][] = [];
    for (const { pts } of lines) {
      const n = pts.length;
      for (let i = 0; i < n; i += 2) {
        const x0 = pts[i], y0 = pts[i + 1], j = (i + 2) % n, x1 = pts[j], y1 = pts[j + 1];
        if (y0 <= y !== y1 <= y) hits.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
      }
    }
    hits.sort((a, b) => a[0] - b[0]);
    let inside = 0;
    for (let i = 0; i + 1 < hits.length; i++) {
      inside += evenodd ? 1 : hits[i][1];
      if (evenodd ? inside % 2 === 0 : inside === 0) continue;
      const from = Math.max(0, Math.ceil(hits[i][0] - 0.5)), to = Math.min(w - 1, Math.ceil(hits[i + 1][0] - 0.5) - 1);
      if (to >= from) mask.fill(1, row * w + from, row * w + to + 1);
    }
  }
}
/** Marks every sample within `r` of `lines`: a stroke with round ends and corners. */
function stroke(mask: Uint8Array, w: number, h: number, lines: readonly Line[], r: number): void {
  for (const { pts, closed } of lines) {
    const n = pts.length;
    for (let i = 0; i < (closed ? n : n - 2); i += 2) {
      const x0 = pts[i], y0 = pts[i + 1], j = (i + 2) % n, dx = pts[j] - x0, dy = pts[j + 1] - y0, len = dx * dx + dy * dy;
      const top = Math.max(0, Math.floor(Math.min(y0, y0 + dy) - r)), bottom = Math.min(h - 1, Math.ceil(Math.max(y0, y0 + dy) + r));
      const left = Math.max(0, Math.floor(Math.min(x0, x0 + dx) - r)), right = Math.min(w - 1, Math.ceil(Math.max(x0, x0 + dx) + r));
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        const px = x + 0.5 - x0, py = y + 0.5 - y0, t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0, ex = px - t * dx, ey = py - t * dy;
        if (ex * ex + ey * ey <= r * r) mask[y * w + x] = 1;
      }
    }
  }
}

function gradient(g: Shape, colour: (tone: string) => string, back: Matrix, box: readonly [number, number, number, number]): Paint {
  const stops = g.children.filter((s) => s.tag === "stop").map((s) => {
    const at = Number.parseFloat(s.attrs.offset ?? "0") / (s.attrs.offset?.endsWith("%") ? 100 : 1), tone = s.attrs["stop-color"] ?? "none";
    return { at, rgb: tone === "none" ? ([0, 0, 0] as const) : rgbOf(colour(tone)), a: tone === "none" ? 0 : Number(s.attrs["stop-opacity"] ?? 1) };
  }).sort((a, b) => a.at - b.at);
  if (!stops.length) return () => [0, 0, 0, 0];
  const own = g.attrs.gradientUnits === "userSpaceOnUse", [bx, by, bw, bh] = box;
  const n = (k: string, or: number) => { const v = g.attrs[k]; return v === undefined ? or : v.endsWith("%") ? Number.parseFloat(v) / 100 : Number(v); };
  const at = (t: number): readonly [number, number, number, number] => {
    let hi = stops.findIndex((s) => s.at >= t);
    if (hi < 0) hi = stops.length - 1;
    const b = stops[hi], a = stops[Math.max(0, hi - 1)], k = b.at === a.at ? 1 : Math.max(0, Math.min(1, (t - a.at) / (b.at - a.at)));
    return [0, 1, 2, 3].map((i) => (i < 3 ? a.rgb[i] + (b.rgb[i] - a.rgb[i]) * k : a.a + (b.a - a.a) * k)) as unknown as [number, number, number, number];
  };
  const place = (px: number, py: number): [number, number] => {
    const x = back[0] * px + back[2] * py + back[4], y = back[1] * px + back[3] * py + back[5];
    return own ? [x, y] : [(x - bx) / (bw || 1), (y - by) / (bh || 1)];
  };
  if (g.tag === "radialGradient") {
    const cx = n("cx", 0.5), cy = n("cy", 0.5), r = n("r", 0.5) || 1e-6;
    return (px, py) => { const [x, y] = place(px, py); return at(Math.hypot(x - cx, y - cy) / r); };
  }
  const x1 = n("x1", 0), y1 = n("y1", 0), dx = n("x2", own ? 0 : 1) - x1, dy = n("y2", 0) - y1, len = dx * dx + dy * dy || 1e-6;
  return (px, py) => { const [x, y] = place(px, py); return at(((x - x1) * dx + (y - y1) * dy) / len); };
}

/**
 * Draws `shapes`, whose canvas is `view` wide and high, into a new picture `w` pixels wide. Without `ground` it stays transparent.
 * `colour` gives each tone as `#rrggbb`.
 */
export function rasterise(shapes: readonly Shape[], view: readonly [number, number], w: number, colour: (tone: string) => string, ground?: string): Pixels {
  const h = Math.max(1, Math.round((w * view[1]) / view[0])), k = (w / view[0]) * SAMPLES, sw = w * SAMPLES, sh = h * SAMPLES;
  const rgb = new Float32Array(w * h * 3), alpha = new Float32Array(w * h);
  if (ground) { const g = rgbOf(ground); for (let i = 0; i < w * h; i++) { rgb[i * 3] = g[0]; rgb[i * 3 + 1] = g[1]; rgb[i * 3 + 2] = g[2]; alpha[i] = 1; } }
  const defs = new Map<string, Shape>();
  const mask = new Uint8Array(sw * sh);
  const find = (all: readonly Shape[]) => { for (const s of all) { if (s.attrs.id) defs.set(s.attrs.id, s); find(s.children); } };
  find(shapes);

  /** Lays what the mask holds, inside `[left, top, right, bottom]` in samples: only there is there anything to look at or to clear. */
  const lay = (paint: Paint, a: number, [left, top, right, bottom]: readonly [number, number, number, number]) => {
    const near = (n: number, most: number) => Math.max(0, Math.min(most, Math.floor(n / SAMPLES)));
    const fromX = near(left - 1, w - 1), toX = near(right + 1, w - 1), fromY = near(top - 1, h - 1), toY = near(bottom + 1, h - 1);
    for (let y = fromY; y <= toY; y++) for (let x = fromX; x <= toX; x++) {
      let hit = 0;
      for (let v = 0; v < SAMPLES; v++) { const row = (y * SAMPLES + v) * sw + x * SAMPLES; for (let u = 0; u < SAMPLES; u++) hit += mask[row + u]; }
      if (!hit) continue;
      const c = paint((x + 0.5) * SAMPLES, (y + 0.5) * SAMPLES), over = (hit / (SAMPLES * SAMPLES)) * a * c[3], i = y * w + x, out = over + alpha[i] * (1 - over);
      if (out <= 0) continue;
      for (let j = 0; j < 3; j++) rgb[i * 3 + j] = (c[j] * over + rgb[i * 3 + j] * alpha[i] * (1 - over)) / out;
      alpha[i] = out;
    }
    mask.fill(0, fromY * SAMPLES * sw, (toY + 1) * SAMPLES * sw);
  };
  type Drawn = { fill: string; stroke: string; width: number; fillA: number; strokeA: number; a: number; m: Matrix; rule: string };
  const walk = (s: Shape, up: Drawn) => {
    if (s.tag === "defs" || s.tag.endsWith("Gradient")) return;
    const v = s.attrs, now: Drawn = {
      fill: v.fill ?? up.fill, stroke: v.stroke ?? up.stroke, width: v["stroke-width"] === undefined ? up.width : Number(v["stroke-width"]), rule: v["fill-rule"] ?? up.rule,
      fillA: v["fill-opacity"] === undefined ? up.fillA : Number(v["fill-opacity"]), strokeA: v["stroke-opacity"] === undefined ? up.strokeA : Number(v["stroke-opacity"]),
      a: up.a * Number(v.opacity ?? 1), m: v.transform ? times(up.m, matrixOf(v.transform)) : up.m,
    };
    if (s.tag === "g") { for (const c of s.children) walk(c, now); return; }
    const own = linesOf(s);
    if (!own.length) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    const lines = own.map(({ pts, closed }) => {
      const to: number[] = [];
      for (let i = 0; i < pts.length; i += 2) {
        const x = pts[i], y = pts[i + 1];
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        const px = now.m[0] * x + now.m[2] * y + now.m[4], py = now.m[1] * x + now.m[3] * y + now.m[5];
        left = Math.min(left, px); right = Math.max(right, px); top = Math.min(top, py); bottom = Math.max(bottom, py);
        to.push(px, py);
      }
      return { pts: to, closed };
    });
    const paintOf = (tone: string): Paint | null => {
      if (tone === "none") return null;
      const g = /^url\(#(.+)\)$/.exec(tone);
      if (g) { const def = defs.get(g[1]); return def ? gradient(def, colour, inverse(now.m), [x0, y0, x1 - x0, y1 - y0]) : null; }
      const c = rgbOf(colour(tone));
      return () => [c[0], c[1], c[2], 1];
    };
    const body = s.tag === "line" ? null : paintOf(now.fill);
    if (body) { fill(mask, sw, sh, lines, now.rule === "evenodd"); lay(body, now.a * now.fillA, [left, top, right, bottom]); }
    const edge = now.width > 0 ? paintOf(now.stroke) : null;
    if (edge) {
      const half = (now.width * Math.sqrt(Math.abs(now.m[0] * now.m[3] - now.m[1] * now.m[2]))) / 2;
      stroke(mask, sw, sh, lines, half);
      lay(edge, now.a * now.strokeA, [left - half, top - half, right + half, bottom + half]);
    }
  };
  const start: Drawn = { fill: "black", stroke: "none", width: 1, fillA: 1, strokeA: 1, a: 1, m: [k, 0, 0, k, 0, 0], rule: "nonzero" }; // style-ok: what SVG paints when nothing is said, not Builder's look
  for (const s of shapes) walk(s, start);

  const data = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) { for (let j = 0; j < 3; j++) data[i * 4 + j] = rgb[i * 3 + j]; data[i * 4 + 3] = alpha[i] * 255; }
  return { w, h, data };
}

/** Puts `from` on `onto` at (x, y). Both are taken as opaque. */
export function place(onto: Pixels, from: Pixels, x: number, y: number): void {
  for (let row = 0; row < from.h && y + row < onto.h; row++) onto.data.set(from.data.subarray(row * from.w * 4, (row + 1) * from.w * 4), ((y + row) * onto.w + x) * 4);
}
export function blank(w: number, h: number, ground: string): Pixels {
  const data = new Uint8ClampedArray(w * h * 4), c = rgbOf(ground);
  for (let i = 0; i < data.length; i += 4) { data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255; }
  return { w, h, data };
}
