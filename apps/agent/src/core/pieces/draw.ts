// A chart as shapes: plain data that the chat draws as vnodes and an exported page as text, so both are the same drawing. Real pixels in,
// real pixels out, so words stay the size they are. Pure.
import { type Chart, type ChartType, inTime, MOST_SERIES, MOST_SHARES, sameUnit, type Series, type Unit } from "./chart";

/** What a shape is, and so how it is coloured: `s0` to `s5` are the series, always the same one for the same series. */
export type Role = "grid" | "base" | "ink" | "soft" | "paper" | "only" | "rest" | `s${number}`;
export interface Shape { tag: "path" | "line" | "text" | "circle"; role: Role; at: Record<string, string | number>; text?: string; /** A line rather than a filled shape. */ line?: boolean; wash?: boolean; /** The point it belongs to. */ i?: number }
/** Where a point is told about, and where its words stand. */
export interface Spot { i: number; x: number; y: number; w: number; h: number; tipX: number; tipY: number }
export interface Drawing { width: number; height: number; shapes: Shape[]; spots: Spot[]; /** Bars that lie down, a wheel, or points along the bottom: which arrow goes on. */ way: "across" | "down" | "round"; /** Where each line is at each point, for the dots under the pointer. */ dots?: { i: number; role: Role; x: number; y: number }[]; plot: { x: number; y: number; w: number; h: number } }
export interface Slice { name: string; value: number; part: number; role: Role }

const FS = 11.5;
/** Good enough for places: the page measures nothing, so an exported chart is drawn as the one in the chat. */
export const wide = (s: string, size = FS): number => { let w = 0; for (const ch of s) w += /[iljt.,:;'|! ]/.test(ch) ? 0.3 : /[A-ZmwMW@%]/.test(ch) ? 0.74 : ch.charCodeAt(0) > 0x2e80 ? 1 : 0.56; return w * size; };
const cut = (s: string, room: number, size = FS): string => { if (wide(s, size) <= room) return s; let out = s; while (out.length > 1 && wide(`${out}…`, size) > room) out = out.slice(0, -1); return `${out.trimEnd()}…`; };
const r1 = (n: number): number => Math.round(n * 10) / 10;

/** Every digit that counts: 1234.5 with "$" is "$1,234.50" where the column has cents. */
export function inFull(n: number | null | undefined, unit: Unit, decimals = 0): string {
  if (n == null) return "no number";
  return `${n < 0 ? "-" : ""}${unit.before}${Math.abs(Number(n.toPrecision(12))).toLocaleString("en-US", { minimumFractionDigits: unit.before.trim() && decimals === 2 ? 2 : 0, maximumFractionDigits: 6 })}${unit.after}`;
}
/** For the marks of a scale and at the end of a bar: 1,200,000 is "1.2M". `like`: the largest of its neighbours, so that one scale is written one way. */
export function inShort(n: number, unit: Unit, like = 0): string {
  const size = Math.abs(n), top = Math.max(size, like), by = top >= 1e9 ? 1e9 : top >= 1e6 ? 1e6 : top >= 1e4 ? 1e3 : 1, cents = unit.before.trim() && size < 1e4 && !Number.isInteger(size) ? 2 : 0;
  if (!size) return `${unit.before.trimEnd()}0${/^\s*[%°]/.test(unit.after) ? unit.after.trim() : ""}`;
  const said = by === 1 ? Number(size.toPrecision(6)).toLocaleString("en-US", { minimumFractionDigits: cents, maximumFractionDigits: cents || 4 }) : `${Number((size / by).toPrecision(4)).toLocaleString("en-US")}${by === 1e9 ? "B" : by === 1e6 ? "M" : "k"}`;
  return `${n < 0 ? "-" : ""}${unit.before.trimEnd()}${said}${/^\s*[%°]/.test(unit.after) ? unit.after.trim() : ""}`;
}

/** Round steps that hold every number, and zero where the length of a bar has to be true. */
export function scaleOf(values: readonly number[], zero: boolean, wanted = 4): number[] {
  let lo = values.length ? Math.min(...values) : 0, hi = values.length ? Math.max(...values) : 1;
  if (zero || (lo > 0 && lo < (hi - lo) * 2)) lo = Math.min(0, lo);
  if (zero || (hi < 0 && -hi < (hi - lo) * 2)) hi = Math.max(0, hi);
  if (lo === hi) { const by = Math.abs(lo) || 1; if (zero || lo === 0) hi += by; else { lo -= by; hi += by; } }
  const raw = (hi - lo) / wanted, power = 10 ** Math.floor(Math.log10(raw)), step = ([1, 2, 2.5, 5, 10].find((s) => s * power >= raw * 0.999) ?? 10) * power;
  const from = Math.floor(lo / step + 1e-9), to = Math.ceil(hi / step - 1e-9);
  return Array.from({ length: Math.min(40, to - from + 1) }, (_, i) => Number(((from + i) * step).toPrecision(12)));
}

/** The series there is a colour for, and which of them are drawn: those not put away that share the first one's unit. */
export const drawable = (c: Pick<Chart, "series">): readonly Series[] => c.series.slice(0, MOST_SERIES);
export function shownSeries(c: Pick<Chart, "series">, hidden: ReadonlySet<number>): number[] {
  const all = drawable(c), on = all.flatMap((_, k) => (hidden.has(k) ? [] : [k])), lead = all[on[0] ?? 0];
  return (on.length ? on : [0]).filter((k) => { const s = all[k]; return s && lead && sameUnit(s.unit, lead.unit); });
}
/** The parts of the whole, the largest first; the small ones together as one. */
export function slicesOf(c: Pick<Chart, "labels" | "series">, k = 0): Slice[] {
  const values = c.series[k]?.values ?? [], all = c.labels.flatMap((name, i) => { const value = values[i] ?? 0; return value > 0 ? [{ name, value }] : []; }).sort((a, b) => b.value - a.value);
  const sum = all.reduce((n, s) => n + s.value, 0) || 1, few = all.length <= MOST_SHARES ? all : all.slice(0, MOST_SHARES - 1), rest = all.slice(few.length);
  return [...few.map((s, i): Slice => ({ ...s, part: s.value / sum, role: `s${i}` })), ...(rest.length ? [{ name: `${rest.length} others`, value: rest.reduce((n, s) => n + s.value, 0), part: rest.reduce((n, s) => n + s.value, 0) / sum, role: "rest" as const }] : [])];
}
export const percent = (part: number): string => (part > 0 && part < 0.01 ? "under 1%" : `${Number((part * 100).toFixed(part < 0.1 ? 1 : 0))}%`);

/** A bar with its far end rounded and its foot square on the line it grows from. */
function bar(x: number, y: number, w: number, h: number, end: "up" | "down" | "right" | "left" | "none"): string {
  const r = end === "none" ? 0 : Math.min(4, w / 2, h / 2), [a, b, c, d] = [r1(x), r1(y), r1(x + w), r1(y + h)], q = r1(r);
  if (!q) return `M${a} ${b}H${c}V${d}H${a}Z`;
  if (end === "up") return `M${a} ${d}V${r1(b + q)}Q${a} ${b} ${r1(a + q)} ${b}H${r1(c - q)}Q${c} ${b} ${c} ${r1(b + q)}V${d}Z`;
  if (end === "down") return `M${a} ${b}V${r1(d - q)}Q${a} ${d} ${r1(a + q)} ${d}H${r1(c - q)}Q${c} ${d} ${c} ${r1(d - q)}V${b}Z`;
  if (end === "right") return `M${a} ${b}H${r1(c - q)}Q${c} ${b} ${c} ${r1(b + q)}V${r1(d - q)}Q${c} ${d} ${r1(c - q)} ${d}H${a}Z`;
  return `M${c} ${b}H${r1(a + q)}Q${a} ${b} ${a} ${r1(b + q)}V${r1(d - q)}Q${a} ${d} ${r1(a + q)} ${d}H${c}Z`;
}
const text = (role: Role, x: number, y: number, words: string, anchor: "start" | "middle" | "end" = "start", more: Record<string, string | number> = {}): Shape => ({ tag: "text", role, at: { x: r1(x), y: r1(y), "text-anchor": anchor, "font-size": FS, ...more }, text: words });

const TOP = 14, FOOT = 26, ROW = 30;
export interface Size { width: number; height: number; /** As tall as the rows need, up to a full page. */ grow?: boolean }

export function drawChart(c: Chart, type: ChartType, size: Size, hidden: ReadonlySet<number> = new Set()): Drawing {
  const on = shownSeries(c, hidden), all = drawable(c), width = Math.max(200, Math.round(size.width));
  const role = (k: number): Role => (all.length === 1 ? "only" : `s${k}`);
  if (type === "shares") return wheel(c, on[0] ?? 0, width, size.height);
  const n = c.labels.length, unit = all[on[0] ?? 0]?.unit ?? { before: "", after: "" };
  const value = (k: number, i: number): number | null => all[k]?.values[i] ?? null;
  const stacked = type === "stacked" || (type === "area" && on.length > 1);
  const sums = c.labels.map((_, i) => on.reduce((t, k) => t + (value(k, i) ?? 0), 0));
  const flat = stacked ? sums : on.flatMap((k) => c.labels.flatMap((_, i) => { const v = value(k, i); return v === null ? [] : [v]; }));
  const bars = type === "bars" || type === "stacked", longest = Math.max(0, ...c.labels.map((l) => wide(l)));
  const ticks = scaleOf(flat, bars || type === "area", size.height > 320 ? 6 : 4), lo = ticks[0] ?? 0, hi = ticks.at(-1) ?? 1;
  const shapes: Shape[] = [], spots: Spot[] = [], dots: NonNullable<Drawing["dots"]> = [];

  // Names that would not stand under their bars: the bars lie down, the names go beside them, and the scale is on top, where a long chart begins.
  if (bars && !inTime(c.labels) && n <= 60 && (longest > (width - 60) / n - 10 || n > 16)) {
    const each = stacked ? 1 : on.length, row = Math.max(ROW, each * 13 + 12), one = each === 1, top0 = one ? 4 : 28, height = top0 + n * row + 8;
    const left = Math.min(width * 0.36, longest) + 12, ends = one ? Math.max(...sums.map((v) => wide(inShort(v, unit)))) + 10 : 8;
    const w = width - left - ends, x = (v: number) => left + ((v - lo) / (hi - lo)) * w, zero = x(0);
    if (!one) for (const t of ticks) shapes.push({ tag: "line", role: "grid", line: true, at: { x1: r1(x(t)), x2: r1(x(t)), y1: top0 - 8, y2: top0 + n * row } }, text("soft", x(t), top0 - 14, inShort(t, unit, hi), "middle"));
    c.labels.forEach((label, i) => {
      const y = top0 + i * row;
      shapes.push({ ...text("ink", left - 10, y + row / 2 + 4, cut(label, left - 12), "end"), i });
      let plus = 0;
      on.forEach((k, j) => {
        const v = value(k, i);
        if (v === null) return;
        const h = one ? Math.min(18, row - 10) : 11, top = y + (row - (one ? h : each * 13 - 2)) / 2 + (stacked ? 0 : j * 13);
        const from = stacked ? x(plus) : Math.min(zero, x(v)), to = stacked ? x(plus + v) : Math.max(zero, x(v)), last = stacked && !on.slice(j + 1).some((m) => value(m, i));
        if (stacked) plus += v;
        if (v) shapes.push({ tag: "path", role: role(k), i, at: { d: bar(from, top, Math.max(1, to - from - (stacked && !last ? 2 : 0)), h, stacked ? (last ? "right" : "none") : v < 0 ? "left" : "right") } });
      });
      if (one) { const v = stacked ? sums[i] ?? 0 : value(on[0] ?? 0, i); if (v !== null) shapes.push({ ...text("soft", Math.max(zero, x(v)) + 6, y + row / 2 + 4, inShort(v, unit)), i }); }
      spots.push({ i, x: 0, y, w: width, h: row, tipX: x(Math.max(0, stacked ? sums[i] ?? 0 : Math.max(0, ...on.map((k) => value(k, i) ?? 0)))), tipY: y });
    });
    shapes.push({ tag: "line", role: "base", line: true, at: { x1: r1(zero), x2: r1(zero), y1: one ? top0 : top0 - 8, y2: top0 + n * row } });
    return { width, height, shapes, spots, way: "down", plot: { x: left, y: top0, w, h: n * row } };
  }

  const height = Math.max(150, size.height), ys = ticks.map((t, i) => `${inShort(t, unit, hi)}${i === ticks.length - 1 && !/^\s*[%°]/.test(unit.after) && unit.after.length < 8 ? unit.after : ""}`), left = Math.max(...ys.map((s) => wide(s))) + 16;
  // Lines are named at their ends when those stand well apart and there is room; the row of names over the chart is always there.
  const h = height - TOP - FOOT, y = (v: number) => TOP + h - ((v - lo) / (hi - lo)) * h;
  const lines = type === "lines" && on.length > 1 && on.length <= 4 && width > 420;
  const ends = lines ? on.flatMap((k) => { let i = n - 1; while (i >= 0 && value(k, i) === null) i--; return i < 0 ? [] : [{ k, y: y(value(k, i) ?? 0) }]; }).sort((a, b) => a.y - b.y) : [];
  const apart = ends.length > 1 && ends.every((e, i) => i === 0 || e.y - (ends[i - 1]?.y ?? 0) >= 13);
  const nameW = apart ? Math.min(110, Math.max(...ends.map((e) => wide(all[e.k]?.name ?? "")))) + 12 : 0, w = width - left - nameW - 6, band = w / Math.max(1, n);
  const mid = (i: number) => (bars ? left + band * (i + 0.5) : n < 2 ? left + w / 2 : left + 6 + (i / (n - 1)) * (w - 12));
  ticks.forEach((t, i) => { shapes.push({ tag: "line", role: t === 0 ? "base" : "grid", line: true, at: { x1: r1(left), x2: r1(left + w), y1: r1(y(t)), y2: r1(y(t)) } }, text("soft", left - 8, y(t) + 4, ys[i] ?? "", "end")); });
  // As many names as fit, always with the first, and evenly apart.
  const step = Math.max(1, Math.ceil((Math.min(longest, 96) + 14) / (n < 2 ? w : bars ? band : w / (n - 1))));
  c.labels.forEach((label, i) => {
    if (i % step) return;
    const said = cut(label, Math.max(step * band - 6, 30)), half = wide(said) / 2, x = Math.min(Math.max(mid(i), left - 4 + half), width - half - 1);
    shapes.push({ ...text("soft", x, height - 8, said, "middle"), i });
  });
  if (bars) {
    const each = stacked ? 1 : on.length, room = Math.min(band * 0.72, each * 38), one = Math.max(1, (room - (each - 1) * 2) / each);
    const says = each === 1 && n <= 14 && Math.max(...sums.map((v) => wide(inShort(v, unit)))) < band - 2;
    c.labels.forEach((_, i) => {
      let plus = 0;
      on.forEach((k, j) => {
        const v = value(k, i);
        if (v === null) return;
        const x = mid(i) - room / 2 + (stacked ? 0 : j * (one + 2)), last = stacked && !on.slice(j + 1).some((m) => value(m, i)), from = y(stacked ? plus : 0), to = y(stacked ? plus + v : v);
        if (stacked) plus += v;
        const top = Math.min(from, to), tall = Math.max(1, Math.abs(from - to));
        if (v) shapes.push({ tag: "path", role: role(k), i, at: { d: bar(x, top + (stacked && !last ? 2 : 0), stacked ? room : one, Math.max(1, tall - (stacked && !last ? 2 : 0)), stacked ? (last ? "up" : "none") : v < 0 ? "down" : "up") } });
        if (says && (!stacked || last)) shapes.push({ ...text("ink", mid(i), v < 0 ? to + 14 : to - 5, inShort(stacked ? plus : v, unit), "middle"), i });
      });
    });
  } else {
    const floor = on.length ? y(Math.max(lo, Math.min(0, hi))) : 0, below = c.labels.map(() => 0);
    for (const k of on) {
      const at = c.labels.map((_, i) => { const v = value(k, i); if (v === null && !stacked) return null; const from = below[i] ?? 0, to = stacked ? from + (v ?? 0) : v ?? 0; if (stacked) below[i] = to; return { x: mid(i), y: y(to), from: stacked ? y(from) : floor }; });
      at.forEach((p, i) => { if (p && value(k, i) !== null) dots.push({ i, role: role(k), x: r1(p.x), y: r1(p.y) }); });
      // A missing number leaves a gap: a line across it would say something nobody measured.
      const runs: { x: number; y: number; from: number }[][] = [[]];
      for (const p of at) if (p) runs.at(-1)?.push(p); else if (runs.at(-1)?.length) runs.push([]);
      for (const run of runs) {
        if (!run.length) continue;
        const d = run.map((p, i) => `${i ? "L" : "M"}${r1(p.x)} ${r1(p.y)}`).join("");
        if (type === "area" && run.length > 1) shapes.push({ tag: "path", role: role(k), wash: true, at: { d: `${d}${[...run].reverse().map((p) => `L${r1(p.x)} ${r1(p.from)}`).join("")}Z` } });
        if (run.length > 1) shapes.push({ tag: "path", role: role(k), line: true, at: { d } });
        const last = run.at(-1);
        if (n <= 14 || run.length === 1) for (const p of run) shapes.push({ tag: "circle", role: role(k), at: { cx: r1(p.x), cy: r1(p.y), r: 3.5 } });
        else if (last && run === runs.at(-1)) shapes.push({ tag: "circle", role: role(k), at: { cx: r1(last.x), cy: r1(last.y), r: 4 } });
      }
    }
    if (apart) for (const e of ends) shapes.push(text("ink", left + w + 6, e.y + 4, cut(all[e.k]?.name ?? "", nameW - 10)));
    const only = on.length === 1 ? on[0] ?? 0 : -1, last = only >= 0 ? value(only, n - 1) : null;
    if (last !== null && n > 1) shapes.push(text("ink", mid(n - 1) + 2, y(last) - 9, inShort(last, unit), "end", { "font-weight": 600 }));
  }
  c.labels.forEach((_, i) => {
    const a = bars ? left + band * i : i ? (mid(i - 1) + mid(i)) / 2 : left, b = bars ? a + band : i < n - 1 ? (mid(i) + mid(i + 1)) / 2 : left + w;
    const highest = stacked ? sums[i] ?? 0 : Math.max(...on.map((k) => value(k, i) ?? lo));
    spots.push({ i, x: a, y: TOP, w: b - a, h, tipX: mid(i), tipY: y(Math.max(lo, highest)) });
  });
  return { width, height, shapes, spots, way: "across", ...(dots.length ? { dots } : {}), plot: { x: left, y: TOP, w, h } };
}

/** The parts as a ring, with the whole in the middle and every part named beside it. */
function wheel(c: Chart, k: number, width: number, tall: number): Drawing {
  const s = c.series[k], unit = s?.unit ?? { before: "", after: "" }, slices = slicesOf(c, k), sum = slices.reduce((n, x) => n + x.value, 0);
  const under = width < 400, row = 26, size = Math.min(under ? width - 24 : width * 0.42, under ? 200 : Math.max(170, tall - 24)), r = size / 2, thick = Math.max(20, r * 0.36);
  const height = under ? size + 28 + slices.length * row : Math.max(size + 24, slices.length * row + 24), cx = under ? width / 2 : r + 14, cy = under ? r + 10 : height / 2;
  const shapes: Shape[] = [], spots: Spot[] = [];
  let from = -Math.PI / 2;
  const at = (a: number, d: number) => `${r1(cx + Math.cos(a) * d)} ${r1(cy + Math.sin(a) * d)}`;
  const listX = under ? 16 : cx + r + 36, listY = under ? size + 34 : (height - slices.length * row) / 2 + row / 2 + 4, end = Math.min(width - 6, listX + 380);
  slices.forEach((x, i) => {
    // The gap between two parts is two pixels, whatever their size; one part alone is a whole ring.
    const to = from + x.part * Math.PI * 2, whole = x.part > 0.9995, gap = whole || slices.length < 2 ? 0 : Math.min(1 / r, (to - from) / 4), a = from + gap, b = whole ? to - 0.0001 : to - gap, far = b - a > Math.PI ? 1 : 0, inner = r - thick, m = (from + to) / 2;
    shapes.push({ tag: "path", role: x.role, i, at: { d: `M${at(a, r)}A${r1(r)} ${r1(r)} 0 ${far} 1 ${at(b, r)}L${at(b, inner)}A${r1(inner)} ${r1(inner)} 0 ${far} 0 ${at(a, inner)}Z` } });
    const y = listY + i * row, share = percent(x.part), said = inShort(x.value, unit), room = end - listX - 18 - wide(share) - 12;
    shapes.push({ tag: "circle", role: x.role, i, at: { cx: r1(listX), cy: r1(y - 4), r: 4.5 } }, { ...text("ink", listX + 12, y, cut(x.name, room * 0.68, 12.5), "start", { "font-size": 12.5 }), i }, { ...text("ink", end, y, share, "end", { "font-size": 12.5, "font-weight": 600 }), i });
    const nameW = wide(cut(x.name, room * 0.68, 12.5), 12.5), left = room - nameW - 8;
    if (wide(said) < left) shapes.push({ ...text("soft", end - wide("100%", 12.5) - 14, y, said, "end"), i });
    spots.push({ i, x: listX - 10, y: y - row / 2 - 4, w: end - listX + 14, h: row, tipX: cx + Math.cos(m) * (r - thick / 2), tipY: cy + Math.sin(m) * (r - thick / 2) });
    from = to;
  });
  if (r - thick > 34) shapes.push(text("ink", cx, cy + 2, cut(inShort(sum, unit), (r - thick) * 1.7, 19), "middle", { "font-size": 19, "font-weight": 600 }), text("soft", cx, cy + 19, cut(s?.name && c.series.length > 1 ? s.name : "in all", (r - thick) * 1.6), "middle"));
  return { width, height, shapes, spots, way: "round", plot: { x: cx - r, y: cy - r, w: size, h: size } };
}

// ---------------------------------------------------------------- in words, and as a picture

/** The whole chart in a sentence or two, for someone who hears it. */
export function chartWords(c: Chart, type: ChartType): string {
  const n = c.labels.length, first = c.labels[0] ?? "", last = c.labels.at(-1) ?? "";
  const kind = type === "shares" ? "Ring chart" : type === "lines" ? "Line chart" : type === "area" ? "Area chart" : type === "stacked" ? "Stacked bar chart" : "Bar chart";
  if (type === "shares") return `${kind}${c.title ? `, ${c.title}` : ""}. ${slicesOf(c).map((s) => `${s.name} ${percent(s.part)}`).join(", ")}.`;
  const each = shownSeries(c, new Set()).map((k) => {
    const s = c.series[k];
    if (!s) return "";
    const seen = s.values.flatMap((v, i) => (v === null ? [] : [{ v, i }])), top = seen.reduce((a, b) => (b.v > a.v ? b : a), seen[0] ?? { v: 0, i: 0 }), low = seen.reduce((a, b) => (b.v < a.v ? b : a), seen[0] ?? { v: 0, i: 0 });
    return `${s.name}: highest ${inFull(top.v, s.unit, s.decimals)} at ${c.labels[top.i]}, lowest ${inFull(low.v, s.unit, s.decimals)} at ${c.labels[low.i]}.`;
  });
  return `${kind}${c.title ? `, ${c.title}` : ""}. ${n} ${n === 1 ? "point" : "points"}${n > 1 ? `, from ${first} to ${last}` : ""}. ${each.join(" ")}`;
}
/** One point in words: "Feb: 2025 39 mm, 2026 44 mm". */
export function pointWords(c: Chart, type: ChartType, i: number, hidden: ReadonlySet<number> = new Set()): { label: string; rows: { name: string; said: string; role: Role }[] } {
  const on = shownSeries(c, hidden), all = drawable(c);
  if (type === "shares") {
    const k = on[0] ?? 0, s = slicesOf(c, k)[i], own = all[k];
    return s && own ? { label: s.name, rows: [{ name: percent(s.part), said: inFull(s.value, own.unit, own.decimals), role: s.role }] } : { label: "", rows: [] };
  }
  const rows = on.flatMap((k) => { const s = all[k]; return s ? [{ name: all.length > 1 ? s.name : "", said: inFull(s.values[i], s.unit, s.decimals), role: (all.length === 1 ? "only" : `s${k}`) as Role }] : []; });
  const lead = all[on[0] ?? 0];
  if (type === "stacked" && on.length > 1 && lead) rows.push({ name: "Together", said: inFull(on.reduce((n, k) => n + (all[k]?.values[i] ?? 0), 0), lead.unit, lead.decimals), role: "soft" });
  return { label: c.labels[i] ?? "", rows };
}

export interface Paints { paper: string; ink: string; soft: string; grid: string; accent: string; rest: string; series: readonly string[]; font: string }
export const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17"] as const; // style-ok: a page and a picture have no tokens; the same as in ui/pieces/pieces.css
export const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23"] as const; // style-ok: as above
export const paintOf = (role: Role, p: Paints): string => role === "grid" ? p.grid : role === "base" || role === "soft" ? p.soft : role === "ink" ? p.ink : role === "paper" ? p.paper : role === "only" ? p.accent : role === "rest" ? p.rest : p.series[Number(role.slice(1))] ?? p.accent;
const xml = (s: string): string => s.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`).replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd]/g, "");
/** The chart on its own as SVG text, with every colour written in it. With `heading`, its title, the names of its series and where it is from are part of it. */
export function chartSvg(c: Chart, type: ChartType, size: Size, p: Paints, o: { hidden?: ReadonlySet<number>; heading?: boolean; edge?: number; words?: string } = {}): { svg: string; width: number; height: number } {
  const d = drawChart(c, type, size, o.hidden), all = drawable(c), on = shownSeries(c, o.hidden ?? new Set()), edge = o.edge ?? 0;
  const color = (role: Role): string => paintOf(role, p);
  const one = (s: Shape): string => {
    const at = Object.entries(s.at).map(([k, v]) => `${k}="${xml(String(v))}"`).join(" "), ink = color(s.role);
    if (s.tag === "text") return `<text ${at} fill="${ink}">${xml(s.text ?? "")}</text>`;
    if (s.line) return `<${s.tag} ${at} fill="none" stroke="${ink}" stroke-width="${s.role === "grid" ? 1 : s.role === "base" ? 1 : 2}" ${s.role === "base" ? 'stroke-opacity=".6" ' : ""}stroke-linejoin="round" stroke-linecap="round"/>`;
    return `<${s.tag} ${at} fill="${ink}"${s.wash ? ' fill-opacity=".18"' : ""}${s.tag === "circle" ? ` stroke="${p.paper}" stroke-width="2"` : ""}/>`;
  };
  let top = 0;
  const head: string[] = [];
  if (o.heading) {
    if (c.title) { head.push(`<text x="0" y="16" font-size="15" font-weight="600" fill="${p.ink}">${xml(cut(c.title, d.width, 15))}</text>`); top += 28; }
    if (all.length > 1 && type !== "shares") {
      let x = 5;
      for (const k of on) { const name = cut(all[k]?.name ?? "", 160, 12); if (x > 5 && x + wide(name, 12) > d.width) { x = 5; top += 20; } head.push(`<circle cx="${r1(x)}" cy="${top + 8}" r="4.5" fill="${color(`s${k}`)}"/><text x="${r1(x + 10)}" y="${top + 12}" font-size="12" fill="${p.soft}">${xml(name)}</text>`); x += wide(name, 12) + 30; }
      top += 26;
    }
  }
  const foot = o.heading && c.note ? 22 : 0, width = d.width + edge * 2, height = Math.round(d.height + top + foot + edge * 2);
  const note = foot ? `<text x="0" y="${r1(top + d.height + 15)}" font-size="11" fill="${p.soft}">${xml(cut(c.note, d.width, 11))}</text>` : "";
  return { width, height, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${-edge} ${-edge} ${width} ${height}" role="img" aria-label="${xml(o.words ?? chartWords(c, type))}" font-family="${xml(p.font)}">${edge ? `<rect x="${-edge}" y="${-edge}" width="${width}" height="${height}" fill="${p.paper}"/>` : ""}${head.join("")}<g transform="translate(0 ${top})">${d.shapes.map(one).join("")}</g>${note}</svg>` };
}
