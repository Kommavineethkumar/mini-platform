// Drawn paths as plain numbers: moves, lines and curves. One form for the board, an SVG file, a slide and a hit test, so a shape or a
// sticker looks the same in all of them. Pure: no canvas of its own. Arcs are turned into curves as they are read.
import type { Pt } from "./transform";

export type Seg = readonly ["M" | "L", number, number] | readonly ["C", number, number, number, number, number, number] | readonly ["Z"];

/** Half a circle's worth of curve: how far a quarter's handles stand from its ends, as a share of its radius. */
const ROUND = 0.5522847498;

/** An ellipse's arc as curves, by the way SVG gives one (implementation note F.6 of its specification). */
function arc(x0: number, y0: number, rx: number, ry: number, turn: number, large: boolean, sweep: boolean, x: number, y: number): Seg[] {
  if ((x0 === x && y0 === y)) return [];
  if (!rx || !ry) return [["L", x, y]];
  const f = (turn * Math.PI) / 180, cos = Math.cos(f), sin = Math.sin(f), dx = (x0 - x) / 2, dy = (y0 - y) / 2;
  const x1 = cos * dx + sin * dy, y1 = -sin * dx + cos * dy;
  let a = Math.abs(rx), b = Math.abs(ry);
  const grow = (x1 / a) ** 2 + (y1 / b) ** 2;
  if (grow > 1) { a *= Math.sqrt(grow); b *= Math.sqrt(grow); }
  const under = (a * y1) ** 2 + (b * x1) ** 2, k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((a * b) ** 2 - under) / under));
  const cx1 = (k * a * y1) / b, cy1 = (-k * b * x1) / a, cx = cos * cx1 - sin * cy1 + (x0 + x) / 2, cy = sin * cx1 + cos * cy1 + (y0 + y) / 2;
  const from = Math.atan2((y1 - cy1) / b, (x1 - cx1) / a);
  let by = Math.atan2((-y1 - cy1) / b, (-x1 - cx1) / a) - from;
  if (sweep && by < 0) by += Math.PI * 2;
  if (!sweep && by > 0) by -= Math.PI * 2;
  const n = Math.max(1, Math.ceil(Math.abs(by) / (Math.PI / 2) - 1e-9)), step = by / n, h = (4 / 3) * Math.tan(step / 4);
  const at = (u: number, v: number): [number, number] => [cx + cos * a * u - sin * b * v, cy + sin * a * u + cos * b * v];
  return Array.from({ length: n }, (_, i): Seg => {
    const s = from + i * step, e = s + step, cs = Math.cos(s), ss = Math.sin(s), ce = Math.cos(e), se = Math.sin(e);
    return ["C", ...at(cs - h * ss, ss + h * cs), ...at(ce + h * se, se - h * ce), ...(i === n - 1 ? [x, y] as const : at(ce, se))];
  });
}

const TAKES: Readonly<Record<string, number>> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
/** The segments of an SVG path's `d`. What does not read ends it there. */
export function segsOf(d: string): Seg[] {
  const out: Seg[] = [], number = /[\s,]*([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)/iy, flag = /[\s,]*([01])/y, word = /[\s,]*([a-z])/iy;
  let i = 0, x = 0, y = 0, sx = 0, sy = 0, cmd = "", last = "", px = 0, py = 0;
  const take = (re: RegExp): string | null => { re.lastIndex = i; const m = re.exec(d); if (!m?.[1]) return null; i = re.lastIndex; return m[1]; };
  for (;;) {
    const next = take(word);
    if (next) cmd = next; else if (!cmd || cmd.toLowerCase() === "z") return out;
    const c = cmd.toLowerCase(), rel = c === cmd, need = TAKES[c];
    if (need === undefined) return out;
    const v: number[] = [];
    for (let k = 0; k < need; k++) { const t = take(c === "a" && (k === 3 || k === 4) ? flag : number); if (t === null) return out; v.push(Number(t)); }
    const [a = 0, b = 0, e = 0, f = 0, g = 0, h = 0, j = 0] = v, ox = rel ? x : 0, oy = rel ? y : 0;
    const to = (nx: number, ny: number) => { x = nx; y = ny; };
    if (c === "m") { to(ox + a, oy + b); sx = x; sy = y; out.push(["M", x, y]); cmd = rel ? "l" : "L"; }
    else if (c === "l") { to(ox + a, oy + b); out.push(["L", x, y]); }
    else if (c === "h") { to(ox + a, y); out.push(["L", x, y]); }
    else if (c === "v") { to(x, oy + a); out.push(["L", x, y]); }
    else if (c === "c") { px = ox + e; py = oy + f; out.push(["C", ox + a, oy + b, px, py, ox + g, oy + h]); to(ox + g, oy + h); }
    else if (c === "s") { const fx = /[cs]/.test(last) ? 2 * x - px : x, fy = /[cs]/.test(last) ? 2 * y - py : y; px = ox + a; py = oy + b; out.push(["C", fx, fy, px, py, ox + e, oy + f]); to(ox + e, oy + f); }
    else if (c === "q" || c === "t") {
      const qx = c === "q" ? ox + a : /[qt]/.test(last) ? 2 * x - px : x, qy = c === "q" ? oy + b : /[qt]/.test(last) ? 2 * y - py : y, nx = ox + (c === "q" ? e : a), ny = oy + (c === "q" ? f : b);
      out.push(["C", x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), nx + (2 / 3) * (qx - nx), ny + (2 / 3) * (qy - ny), nx, ny]);
      px = qx; py = qy; to(nx, ny);
    } else if (c === "a") { out.push(...arc(x, y, a, b, e, f === 1, g === 1, ox + h, oy + j)); to(ox + h, oy + j); }
    else { out.push(["Z"]); to(sx, sy); }
    last = c;
    if (i >= d.length) return out;
  }
}

/** A rectangle with rounded corners. */
export function roundRect(x: number, y: number, w: number, h: number, r = 0): Seg[] {
  const q = Math.max(0, Math.min(r, w / 2, h / 2)), k = q * (1 - ROUND), x1 = x + w, y1 = y + h;
  if (!q) return [["M", x, y], ["L", x1, y], ["L", x1, y1], ["L", x, y1], ["Z"]];
  return [
    ["M", x + q, y], ["L", x1 - q, y], ["C", x1 - k, y, x1, y + k, x1, y + q], ["L", x1, y1 - q], ["C", x1, y1 - k, x1 - k, y1, x1 - q, y1],
    ["L", x + q, y1], ["C", x + k, y1, x, y1 - k, x, y1 - q], ["L", x, y + q], ["C", x, y + k, x + k, y, x + q, y], ["Z"],
  ];
}
export const oval = (cx: number, cy: number, rx: number, ry = rx): Seg[] => {
  const a = rx * ROUND, b = ry * ROUND;
  return [["M", cx + rx, cy], ["C", cx + rx, cy + b, cx + a, cy + ry, cx, cy + ry], ["C", cx - a, cy + ry, cx - rx, cy + b, cx - rx, cy], ["C", cx - rx, cy - b, cx - a, cy - ry, cx, cy - ry], ["C", cx + a, cy - ry, cx + rx, cy - b, cx + rx, cy], ["Z"]];
};

/** The segments of a small drawing's markup, as the kit writes its icons: paths, circles, ellipses, rectangles and lines. */
export function segsOfMarkup(markup: string): Seg[] {
  return [...markup.matchAll(/<(path|circle|ellipse|rect|line|polyline|polygon)\b([^>]*)>/g)].flatMap(([, tag, rest = ""]): Seg[] => {
    const at = Object.fromEntries([...rest.matchAll(/([a-z0-9]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) as Record<string, string | undefined>, n = (k: string) => Number(at[k] ?? 0) || 0;
    if (tag === "path") return segsOf(at.d ?? "");
    if (tag === "circle") return oval(n("cx"), n("cy"), n("r"));
    if (tag === "ellipse") return oval(n("cx"), n("cy"), n("rx"), n("ry"));
    if (tag === "rect") return roundRect(n("x"), n("y"), n("width"), n("height"), n("rx") || n("ry"));
    if (tag === "line") return [["M", n("x1"), n("y1")], ["L", n("x2"), n("y2")]];
    return segsOf(`M${at.points ?? ""}${tag === "polygon" ? "z" : ""}`);
  });
}

/** The same path, made `kx` by `ky` times as large from the origin and then moved. */
export const placed = (segs: readonly Seg[], x: number, y: number, kx = 1, ky = kx): Seg[] => segs.map((s): Seg =>
  s[0] === "Z" ? s : s[0] === "C" ? ["C", x + s[1] * kx, y + s[2] * ky, x + s[3] * kx, y + s[4] * ky, x + s[5] * kx, y + s[6] * ky] : [s[0], x + s[1] * kx, y + s[2] * ky]);

/** Adds the path to the canvas's own, moved by (`x`, `y`). */
export function traceSegs(g: CanvasRenderingContext2D, segs: readonly Seg[], x = 0, y = 0): void {
  for (const s of segs) {
    if (s[0] === "M") g.moveTo(x + s[1], y + s[2]);
    else if (s[0] === "L") g.lineTo(x + s[1], y + s[2]);
    else if (s[0] === "C") g.bezierCurveTo(x + s[1], y + s[2], x + s[3], y + s[4], x + s[5], y + s[6]);
    else g.closePath();
  }
}

const short = (v: number): string => { const r = Math.round(v * 100) / 100; return r === 0 ? "0" : String(r); };
/** The path as an SVG `d`. */
export const segsText = (segs: readonly Seg[], x = 0, y = 0): string =>
  segs.map((s) => s[0] + s.slice(1).map((v, i) => short((v as number) + (i % 2 ? y : x))).join(" ")).join("");

/** The path's first closed line as points close enough together to follow its curves. */
export function outlinePoints(segs: readonly Seg[], steps = 10): Pt[] {
  const out: Pt[] = [];
  let x = 0, y = 0;
  for (const s of segs) {
    if (s[0] === "Z" || (s[0] === "M" && out.length)) break;
    if (s[0] === "C") {
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t, a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
        out.push({ x: a * x + b * s[1] + c * s[3] + d * s[5], y: a * y + b * s[2] + c * s[4] + d * s[6] });
      }
      x = s[5]; y = s[6];
    } else if (s[0] !== "M" || !out.length) { x = s[1]; y = s[2]; out.push({ x, y }); }
  }
  return out;
}

/** Whether a point is inside a closed line, or within `slop` of it. */
export function onOutline(pts: readonly Pt[], x: number, y: number, slop = 0): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i] as Pt, b = pts[j] as Pt;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    if (slop > 0) {
      const dx = b.x - a.x, dy = b.y - a.y, t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - a.x - t * dx, y - a.y - t * dy) <= slop) return true;
    }
  }
  return inside;
}
