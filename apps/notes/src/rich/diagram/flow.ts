// Flow charts and state charts, in the way Mermaid writes them: read into steps, groups and lines, placed by layout.ts, and
// drawn. A line that can't be read is never skipped: the chart is not drawn then, and the sentence says which line it was. Pure.
import { CannotDraw, el, type El } from "../el";
import { layout, type Box, type Wire } from "./layout";
import { FONT, LINE, head, headRoom, linesOf, path, plainOf, pt, rect, sheet, wide, widest, words, type Drawing, type Head } from "./shapes";

type Shape = "box" | "round" | "pill" | "frame" | "drum" | "circle" | "ring" | "diamond" | "hex" | "lean" | "back" | "wide" | "narrow" | "flag" | "start" | "end";
interface Step { id: string; label: string; shape: Shape; group: string }
interface Group { id: string; title: string; in: string }
interface Line { from: string; to: string; label: string; start: Head; end: Head; look: "plain" | "dotted" | "thick" | "hidden" }
type Way = "TB" | "BT" | "LR" | "RL";
export interface Chart { kind: string; way: Way; steps: Map<string, Step>; groups: Map<string, Group>; lines: Line[]; styled: boolean }

export const MOST_STEPS = 150;
const MOST_LINES = 300;
const short = (s: string): string => (s.length > 60 ? `${s.slice(0, 57)}…` : s);
/** A row of the source and its number in it, counted from the line under the fence. */
export interface Row { s: string; n: number }
export const unread = (r: Row): never => { throw new CannotDraw(`Line ${r.n} can't be read: “${short(r.s)}”.`); };

const SHAPES: readonly [open: string, close: string, shape: Shape][] = [
  ["(((", ")))", "ring"], ["((", "))", "circle"], ["([", "])", "pill"], ["[(", ")]", "drum"], ["[[", "]]", "frame"], ["[/", "/]", "lean"], ["[/", "\\]", "wide"], ["[\\", "\\]", "back"], ["[\\", "/]", "narrow"],
  ["{{", "}}", "hex"], ["[", "]", "box"], ["(", ")", "round"], ["{", "}", "diamond"], [">", "]", "flag"],
];
const NEW_SHAPES: Record<string, Shape> = { rect: "box", rounded: "round", stadium: "pill", subproc: "frame", cyl: "drum", circle: "circle", "dbl-circ": "ring", diam: "diamond", decision: "diamond", hex: "hex", "lean-r": "lean", "lean-l": "back", "trap-b": "wide", "trap-t": "narrow", odd: "flag" };
const ID = /[\p{L}\p{N}_]+(?:[-.](?=[\p{L}\p{N}_])[\p{L}\p{N}_]+)*/uy;
const PLAIN_LINK = /\s*([<xo])?(-{2,}(?=[>xo])|-{3,}|={2,}(?=[>xo])|={3,}|-\.+-|~{3,})([>xo](?![\p{L}\p{N}])|>)?\s*(?:\|([^|]*)\|)?\s*/uy;
const WORDED_LINK = /\s*([<xo])?(--|==|-\.)\s*("[^"]*"|(?:(?!--|==|\.-)[^|"])+?)\s*(-{2,}|={2,}|\.+-)([>xo])?\s*/y;
const headOf = (c: string | undefined): Head => (c === "<" || c === ">" ? "arrow" : c === "o" ? "dot" : c === "x" ? "cross" : "none");

/** The rows of the source, its comments and settings taken out. Several statements on one line become several rows. */
export function rowsOf(src: string): Row[] {
  const all = src.replace(/%%\{[\s\S]*?\}%%/g, (m) => m.replace(/[^\n]/g, "")).split("\n"), out: Row[] = [];
  let from = 0;
  if (all[0]?.trim() === "---") { const end = all.findIndex((l, i) => i > 0 && l.trim() === "---"); if (end > 0) from = end + 1; }
  for (let i = from; i < all.length; i++) {
    const line = (all[i] ?? "").replace(/\s%%(?!.*").*$/, "").trim();
    if (line && !line.startsWith("%%")) out.push({ s: line, n: i + 1 });
  }
  return out;
}
/** `s` at each ";" that is not in quotes or brackets. */
function parted(r: Row): Row[] {
  if (!r.s.includes(";")) return [r];
  const out: Row[] = [];
  let quoted = false, deep = 0, was = 0;
  const cut = (i: number) => { const s = r.s.slice(was, i).trim(); if (s) out.push({ s, n: r.n }); was = i + 1; };
  for (let i = 0; i < r.s.length; i++) {
    const c = r.s[i] as string;
    if (c === '"') quoted = !quoted;
    else if (!quoted && "([{|".includes(c)) deep += c === "|" && deep ? -1 : 1;
    else if (!quoted && ")]}".includes(c)) deep = Math.max(0, deep - 1);
    else if (c === ";" && !quoted && !deep) cut(i);
  }
  cut(r.s.length);
  return out;
}
const wayOf = (s: string | undefined): Way => (s === "LR" || s === "RL" || s === "BT" ? s : "TB");

export function readFlow(rows: readonly Row[]): Chart {
  const chart: Chart = { kind: "Flow chart", way: "TB", steps: new Map(), groups: new Map(), lines: [], styled: false }, open: string[] = [];
  const [first, ...rest] = rows.flatMap(parted), top = /^(?:flowchart(?:-elk)?|graph)(?:\s+(TB|TD|BT|LR|RL))?\s*(.*)$/.exec(first?.s ?? "");
  chart.way = wayOf(top?.[1]);
  if (top?.[2] && first) rest.unshift({ s: top[2], n: first.n });
  let made = 0;
  for (const r of rest) {
    const { s } = r;
    if (/^(?:style|classDef|class|linkStyle)\s/.test(s)) { chart.styled = true; continue; }
    if (/^(?:click|href|accTitle|accDescr|direction)\b/.test(s)) continue;
    const sub = /^subgraph\b\s*(.*)$/.exec(s);
    if (sub) {
      const m = /^([^\s[(]+)\s*[[(]+\s*(.*?)\s*[\])]+$/.exec(sub[1] ?? ""), title = plainOf(m?.[2] ?? sub[1] ?? ""), id = m?.[1] ?? (sub[1]?.trim().replace(/^"|"$/g, "") || `group ${++made}`);
      chart.groups.set(id, { id, title, in: open.at(-1) ?? "" });
      open.push(id);
      continue;
    }
    if (/^end$/.test(s)) { if (!open.pop()) unread(r); continue; }
    readLinks(r, chart, open.at(-1) ?? "");
  }
  if (open.length) throw new CannotDraw(`The group “${short(chart.groups.get(open.at(-1) ?? "")?.title || (open.at(-1) ?? ""))}” has no “end”.`);
  // A step named like a group is that group.
  for (const id of chart.groups.keys()) chart.steps.delete(id);
  return chart;
}

function readLinks(r: Row, chart: Chart, group: string): void {
  const { s } = r;
  let at = 0;
  const take = (re: RegExp): RegExpExecArray | null => { re.lastIndex = at; const m = re.exec(s); if (m) at = re.lastIndex; return m; };
  const step = (): string => {
    const id = take(ID)?.[0] ?? unread(r), was = chart.steps.get(id), now: Step = was ?? { id, label: id, shape: "box", group };
    if (!was) chart.steps.set(id, now); else if (group && !was.group) was.group = group;
    if (s.startsWith("@{", at)) {
      const end = s.indexOf("}", at);
      if (end < 0) unread(r);
      const body = s.slice(at + 2, end), label = /label:\s*("[^"]*"|[^,]+)/.exec(body)?.[1], shape = /shape:\s*([\w-]+)/.exec(body)?.[1];
      if (label) now.label = label;
      if (shape) now.shape = NEW_SHAPES[shape] ?? "box";
      at = end + 1;
    } else {
      const found = SHAPES.filter(([o]) => s.startsWith(o, at)).flatMap(([o, c, shape]) => {
        const from = at + o.length, quote = s[from] === '"' ? s.indexOf('"', from + 1) + 1 : 0, end = s.indexOf(c, quote || from);
        return end < 0 || (quote && s.slice(quote, end).trim()) ? [] : [{ shape, label: s.slice(from, end), end: end + c.length, o }];
      }).sort((a, b) => b.o.length - a.o.length || a.end - b.end)[0];
      if (found) { now.shape = found.shape; now.label = found.label; at = found.end; } else if (/[[({]/.test(s[at] ?? "")) unread(r);
    }
    const cls = /:::[\w-]+/y;
    if (take(cls)) chart.styled = true;
    return id;
  };
  const several = (): string[] => { const all = [step()]; while (take(/\s*&\s*/y)) all.push(step()); return all; };
  let from = several();
  while (at < s.length && s.slice(at).trim()) {
    const plain = take(PLAIN_LINK), worded = plain ? null : take(WORDED_LINK), mark = (plain ?? worded)?.[2] ?? unread(r);
    const to = several(), label = plainOf(plain ? plain[4] ?? "" : worded?.[3] ?? "");
    for (const a of from) for (const b of to) chart.lines.push({ from: a, to: b, label, start: headOf((plain ?? worded)?.[1]), end: headOf(plain ? plain[3] : worded?.[5]), look: mark.startsWith("~") ? "hidden" : mark.startsWith("=") ? "thick" : mark.includes(".") ? "dotted" : "plain" });
    from = to;
  }
}

/** A state chart is a flow chart with a start and an end. */
export function readStates(rows: readonly Row[]): Chart {
  const chart: Chart = { kind: "State chart", way: "TB", steps: new Map(), groups: new Map(), lines: [], styled: false }, open: string[] = [], name = "[\\p{L}\\p{N}_][\\p{L}\\p{N}_.-]*";
  const step = (id: string, side: "start" | "end"): string => {
    const group = open.at(-1) ?? "";
    if (id === "[*]") { const key = `${side} ${group}`; if (!chart.steps.has(key)) chart.steps.set(key, { id: key, label: side === "start" ? "Start" : "End", shape: side, group }); return key; }
    if (!chart.steps.has(id)) chart.steps.set(id, { id, label: id, shape: "round", group });
    return id;
  };
  let note = false;
  for (const r of rows.slice(1)) {
    const { s } = r;
    if (note) { if (/^end note$/.test(s)) note = false; continue; }
    const way = /^direction\s+(\w+)/.exec(s);
    if (way) { if (!open.length) chart.way = wayOf(way[1]); continue; }
    if (/^(?:hide empty description|classDef|class|style|accTitle|accDescr)\b/.test(s)) continue;
    // A note beside a state has no place in the chart: it says so rather than lose it.
    if (/^note\b/.test(s)) throw new CannotDraw(`Line ${r.n} is a note beside a state, which Notes can't draw.`);
    const link = new RegExp(`^(\\[\\*\\]|${name})\\s*-->\\s*(\\[\\*\\]|${name})\\s*(?::\\s*(.*))?$`, "u").exec(s);
    if (link) { const from = step(link[1] ?? "", "start"); chart.lines.push({ from, to: step(link[2] ?? "", "end"), label: plainOf(link[3] ?? ""), start: "none", end: "arrow", look: "plain" }); continue; }
    const as = new RegExp(`^state\\s+"([^"]*)"\\s+as\\s+(${name})\\s*(\\{)?$`, "u").exec(s), held = new RegExp(`^state\\s+(${name})\\s*(\\{|<<(\\w+)>>)?$`, "u").exec(s), said = new RegExp(`^(${name})\\s*(?::\\s*(.*))?$`, "u").exec(s);
    if (as?.[3] || held?.[2] === "{") { const id = as?.[2] ?? held?.[1] ?? ""; chart.groups.set(id, { id, title: plainOf(as?.[1] ?? id), in: open.at(-1) ?? "" }); open.push(id); continue; }
    if (s === "}") { if (!open.pop()) unread(r); continue; }
    const id = step(as?.[2] ?? held?.[1] ?? said?.[1] ?? unread(r), "start"), it = chart.steps.get(id) as Step;
    if (as) it.label = as[1] ?? id;
    else if (held?.[3]) { it.shape = held[3] === "choice" ? "diamond" : "box"; if (held[3] === "choice") it.label = " "; else it.label = " "; }
    else if (said?.[2]) it.label = it.label === id ? said[2] : `${it.label}<br>${said[2]}`;
  }
  if (open.length) throw new CannotDraw(`The state “${short(open.at(-1) ?? "")}” has no “}”.`);
  for (const id of chart.groups.keys()) chart.steps.delete(id);
  return chart;
}

// ---------------------------------------------------------------- drawing

interface Spot { x: number; y: number; w: number; h: number }
interface Point { x: number; y: number; label?: true }
interface Set { w: number; h: number; steps: Map<string, Spot>; groups: Map<string, Spot>; routes: Map<number, Point[]> }

function sizeOf(shape: Shape, lines: readonly string[]): { w: number; h: number } {
  if (shape === "start" || shape === "end") return { w: 18, h: 18 };
  const w = widest(lines), h = lines.length * LINE;
  if (shape === "diamond") { const tall = h * 2 + 18; return { w: Math.max(54, w / (1 - h / tall) + 12), h: tall }; }
  if (shape === "circle" || shape === "ring") { const d = Math.max(44, Math.hypot(w, h) + 16 + (shape === "ring" ? 8 : 0)); return { w: d, h: d }; }
  const more = { hex: 22, lean: 24, back: 24, wide: 30, narrow: 30, flag: 18, frame: 14, pill: 10 }[shape as string] ?? 0;
  return { w: Math.max(48, w + 28 + more), h: Math.max(34, h + 18 + (shape === "drum" ? 14 : 0)) };
}

function stepOf(s: Step, at: Spot, lines: readonly string[]): El {
  const { w, h } = at, x = at.x - w / 2, y = at.y - h / 2, r = x + w, b = y + h, a = { class: "dg-box", fill: "currentColor", "fill-opacity": 0.05 };
  const poly = (...p: [number, number][]) => path(`M${p.map(([px, py]) => pt(px, py)).join("L")}Z`, { ...a, "stroke-linejoin": "round" });
  const shape = (): El[] => {
    switch (s.shape) {
      case "start": return [el("circle", { cx: at.x, cy: at.y, r: 8, class: "dg-head", fill: "currentColor" })];
      case "end": return [el("circle", { cx: at.x, cy: at.y, r: 8.4, class: "dg-line", fill: "none", stroke: "currentColor" }), el("circle", { cx: at.x, cy: at.y, r: 5, class: "dg-head", fill: "currentColor" })];
      case "round": return [rect(x, y, w, h, { ...a, rx: 10 })];
      case "pill": return [rect(x, y, w, h, { ...a, rx: h / 2 })];
      case "frame": return [rect(x, y, w, h, { ...a, rx: 2 }), path(`M${pt(x + 7, y)}V${b}M${pt(r - 7, y)}V${b}`, { class: "dg-edge" })];
      case "drum": return [path(`M${pt(x, y + 6)}A${w / 2} 6 0 0 1 ${pt(r, y + 6)}V${b - 6}A${w / 2} 6 0 0 1 ${pt(x, b - 6)}Z`, a), path(`M${pt(x, y + 6)}A${w / 2} 6 0 0 0 ${pt(r, y + 6)}`, { class: "dg-edge" })];
      case "circle": return [el("circle", { ...a, cx: at.x, cy: at.y, r: w / 2, stroke: "currentColor" })];
      case "ring": return [el("circle", { ...a, cx: at.x, cy: at.y, r: w / 2, stroke: "currentColor" }), el("circle", { cx: at.x, cy: at.y, r: w / 2 - 4, class: "dg-edge", fill: "none", stroke: "currentColor" })];
      case "diamond": return [poly([at.x, y], [r, at.y], [at.x, b], [x, at.y])];
      case "hex": return [poly([x + 12, y], [r - 12, y], [r, at.y], [r - 12, b], [x + 12, b], [x, at.y])];
      case "lean": return [poly([x + 12, y], [r, y], [r - 12, b], [x, b])];
      case "back": return [poly([x, y], [r - 12, y], [r, b], [x + 12, b])];
      case "wide": return [poly([x + 14, y], [r - 14, y], [r, b], [x, b])];
      case "narrow": return [poly([x, y], [r, y], [r - 14, b], [x + 14, b])];
      case "flag": return [poly([x, y], [r, y], [r, b], [x, b], [x + 12, at.y])];
      default: return [rect(x, y, w, h, { ...a, rx: 5 })];
    }
  };
  const shift = s.shape === "drum" ? 4 : 0, side = s.shape === "flag" ? 5 : 0;
  return el("g", { class: "dg-step" }, ...shape(), ...(s.shape === "start" || s.shape === "end" ? [] : [words(lines, at.x + side, at.y + shift, { class: "dg-words" })]));
}

export function drawChart(chart: Chart): Drawing {
  const { steps, groups, lines, way } = chart;
  if (!steps.size && !groups.size) throw new CannotDraw("There are no steps in it yet.");
  if (steps.size > MOST_STEPS || lines.length > MOST_LINES) throw new CannotDraw(`It has ${steps.size} steps and ${lines.length} lines. Notes draws up to ${MOST_STEPS} steps and ${MOST_LINES} lines.`);
  const side = way === "LR" || way === "RL", back = way === "BT" || way === "RL";
  const label = new Map([...steps].map(([id, s]) => [id, linesOf(s.label)])), said = lines.map((l) => (l.label ? linesOf(l.label, 150) : []));
  const inOf = (id: string): string => steps.get(id)?.group ?? groups.get(id)?.in ?? "";
  /** What stands right in `group` and is, or holds, `id`; "" when it is not in there. */
  const lift = (id: string, group: string): string => { for (let at = id, k = 0; at && k < 50; at = inOf(at), k++) if (inOf(at) === group) return at; return ""; };
  const owned = new globalThis.Set<number>();

  const place = (group: string, deep = 0): Set => {
    if (deep > 12) throw new CannotDraw("It has too many groups inside each other.");
    const inner = new Map([...groups.values()].filter((g) => g.in === group && g.id !== group).map((g) => [g.id, place(g.id, deep + 1)]));
    const real: { id: string; w: number; h: number }[] = [
      ...[...steps.values()].filter((s) => s.group === group).map((s) => ({ id: s.id, ...sizeOf(s.shape, label.get(s.id) ?? []) })),
      ...[...inner].map(([id, set]) => ({ id, w: set.w, h: set.h })),
    ];
    const wires: Wire[] = [], which: number[] = [];
    lines.forEach((l, i) => {
      if (owned.has(i)) return;
      const from = lift(l.from, group), to = lift(l.to, group);
      if (!from || !to) return;
      owned.add(i);
      if (from === to && l.from !== l.to) throw new CannotDraw("It has a line from a group to a step of its own.");
      const box = said[i]?.length ? { w: widest(said[i] ?? [], FONT - 1) + 12, h: (said[i]?.length ?? 0) * LINE + 6 } : undefined;
      wires.push({ from, to, ...(box ? { label: side ? { w: box.h, h: box.w } : box } : {}) });
      which.push(i);
    });
    const got = layout(real.map((b): Box => (side ? { id: b.id, w: b.h, h: b.w } : b)), wires);
    const turn = <P extends { x: number; y: number }>(p: P): P => { const along = back ? got.h - p.y : p.y; return side ? { ...p, x: along, y: p.x } : { ...p, x: p.x, y: along }; };
    // A group has room round what it holds, and its title over it.
    const pad = group ? 16 : 0, over = group && groups.get(group)?.title ? 30 : pad, need = group ? wide(groups.get(group)?.title ?? "", FONT) + 24 : 0;
    const bw = side ? got.h : got.w, bh = side ? got.w : got.h, dx = Math.max(pad, (need - bw) / 2), out: Set = { w: bw + 2 * dx, h: bh + over + pad, steps: new Map(), groups: new Map(), routes: new Map() };
    const move = <P extends { x: number; y: number }>(p: P, x = dx, y: number = over): P => ({ ...p, x: p.x + x, y: p.y + y });
    for (const b of real) {
      const at = move(turn(got.at.get(b.id) ?? { x: 0, y: 0 })), set = inner.get(b.id);
      if (!set) { out.steps.set(b.id, { ...at, w: b.w, h: b.h }); continue; }
      const x = at.x - b.w / 2, y = at.y - b.h / 2;
      out.groups.set(b.id, { ...at, w: b.w, h: b.h });
      for (const [id, s] of set.steps) out.steps.set(id, move(s, x, y));
      for (const [id, s] of set.groups) out.groups.set(id, move(s, x, y));
      for (const [i, r] of set.routes) out.routes.set(i, r.map((p) => move(p, x, y)));
    }
    got.via.forEach((v, k) => { out.routes.set(which[k] as number, v.map((p) => move(turn(p)))); });
    return out;
  };
  const set = place("");

  // ---- lines leave and reach a step side by side, in the order of where they go
  const dir = back ? -1 : 1, across = (p: { x: number; y: number }) => (side ? p.y : p.x), along = (p: { x: number; y: number }) => (side ? p.x : p.y);
  const spot = (id: string): Spot => set.steps.get(id) ?? set.groups.get(id) ?? { x: 0, y: 0, w: 0, h: 0 };
  interface End { line: number; at: "start" | "end"; toward: number }
  const ports = new Map<string, End[]>(), sign = new Map<string, number>();
  lines.forEach((l, i) => {
    if (l.from === l.to || l.look === "hidden") return;
    const route = set.routes.get(i) ?? [], a = spot(l.from), b = spot(l.to);
    const put = (id: string, me: Spot, next: { x: number; y: number }, at: End["at"]) => {
      const s = Math.sign(along(next) - along(me)) || dir, key = `${id} ${s}`;
      sign.set(`${i} ${at}`, s);
      ports.set(key, [...(ports.get(key) ?? []), { line: i, at, toward: across(next) }]);
    };
    put(l.from, a, route[0] ?? b, "start");
    put(l.to, b, route.at(-1) ?? a, "end");
  });
  const offset = new Map<string, number>();
  for (const [key, ends] of ports) {
    const id = key.replace(/ -?\d$/, ""), box = spot(id), shape = steps.get(id)?.shape, full = side ? box.h : box.w, gap = Math.min(20, (full * (shape === "diamond" ? 0.45 : 0.62)) / Math.max(1, ends.length - 1));
    ends.sort((a, b) => a.toward - b.toward).forEach((e, k) => { offset.set(`${e.line} ${e.at}`, (k - (ends.length - 1) / 2) * gap); });
  }
  /** The point on a step's edge where line `i` meets it. */
  const port = (i: number, at: "start" | "end", id: string): Point => {
    const box = spot(id), o = offset.get(`${i} ${at}`) ?? 0, s = sign.get(`${i} ${at}`) ?? dir, ha = (side ? box.h : box.w) / 2, hl = (side ? box.w : box.h) / 2, shape = steps.get(id)?.shape;
    const reach = shape === "diamond" ? hl * (1 - Math.abs(o) / ha) : shape === "circle" || shape === "ring" ? Math.sqrt(Math.max(0, ha * ha - o * o)) : side && shape === "flag" && s < 0 ? hl - 12 : hl;
    return side ? { x: box.x + s * reach, y: box.y + o } : { x: box.x + o, y: box.y + s * reach };
  };
  const bend = (p: Point, q: Point): string => { const m = (along(p) + along(q)) / 2; return Math.abs(across(p) - across(q)) < 0.5 ? `L${pt(q.x, q.y)}` : side ? `C${pt(m, p.y)} ${pt(m, q.y)} ${pt(q.x, q.y)}` : `C${pt(p.x, m)} ${pt(q.x, m)} ${pt(q.x, q.y)}`; };
  const step = (p: Point, by: number): Point => (side ? { x: p.x + by, y: p.y } : { x: p.x, y: p.y + by });
  let right = set.w, low = set.h;
  const drawn = lines.flatMap((l, i): El[] => {
    if (l.look === "hidden") return [];
    const look = { class: "dg-line", ...(l.look === "thick" ? { "stroke-width": 2.6 } : l.look === "dotted" ? { "stroke-dasharray": "3 3.5" } : {}) }, ink = { "font-size": FONT - 1, class: "dg-said" };
    if (l.from === l.to) {
      const b = spot(l.from), x = b.x + b.w / 2, r = 26, mid = x + r * 0.78;
      const tw = widest(said[i] ?? [], FONT - 1);
      right = Math.max(right, mid + 8 + tw + 4);
      return [path(`M${pt(x - 1, b.y - 7)}C${pt(x + r, b.y - 20)} ${pt(x + r, b.y + 20)} ${pt(x + 5, b.y + 7)}`, look), ...head(l.end, x, b.y + 7, -1, 0), ...(said[i]?.length ? [words(said[i] ?? [], mid + 6 + tw / 2, b.y, ink)] : [])];
    }
    const from = port(i, "start", l.from), to = port(i, "end", l.to), s0 = sign.get(`${i} start`) ?? dir, s1 = sign.get(`${i} end`) ?? dir;
    const all: Point[] = [step(from, s0 * headRoom(l.start)), ...(set.routes.get(i) ?? []), step(to, s1 * headRoom(l.end))], half = said[i]?.length ? (side ? widest(said[i] ?? [], FONT - 1) + 8 : (said[i]?.length ?? 0) * LINE + 2) / 2 : 0;
    let d = `M${pt((all[0] as Point).x, (all[0] as Point).y)}`, put: El[] = [], was = all[0] as Point;
    for (const p of all.slice(1)) {
      if (!p.label) { d += bend(was, p); was = p; continue; }
      const go = Math.sign(along(p) - along(was)) || dir, before = step(p, -go * half), after = step(p, go * half);
      d += `${bend(was, before)}M${pt(after.x, after.y)}`;
      put = [words(said[i] ?? [], p.x, p.y, ink)];
      was = after;
    }
    const facing = (s: number): [number, number] => (side ? [-s, 0] : [0, -s]);
    return [path(d, look), ...head(l.start, from.x, from.y, ...facing(s0)), ...head(l.end, to.x, to.y, ...facing(s1)), ...put];
  });
  const frames = [...set.groups].map(([id, g]) => el("g", { class: "dg-group" }, rect(g.x - g.w / 2, g.y - g.h / 2, g.w, g.h, { rx: 10, class: "dg-frame", fill: "currentColor", "fill-opacity": 0.03, "stroke-opacity": 0.35 }), ...(groups.get(id)?.title ? [words([groups.get(id)?.title ?? ""], g.x, g.y - g.h / 2 + 16, { class: "dg-title", "font-weight": 600, "font-size": FONT - 0.5 })] : [])));
  for (const s of set.steps.values()) low = Math.max(low, s.y + s.h / 2);
  const M = 6, name = (id: string) => plainOf(steps.get(id)?.label ?? groups.get(id)?.title ?? id) || id, joined = new globalThis.Set(lines.flatMap((l) => [l.from, l.to]));
  const says = [...lines.filter((l) => l.look !== "hidden").map((l) => `${name(l.from)} ${l.end === "none" && l.start === "none" ? "–" : "→"} ${name(l.to)}${l.label ? ` (${l.label})` : ""}.`), ...[...steps.keys()].filter((id) => !joined.has(id)).map((id) => `${name(id)}.`)];
  return sheet(chart.kind, says, right + 2 * M, low + 2 * M, [el("g", { transform: `translate(${M} ${M})` }, ...frames, ...drawn, ...[...steps.values()].map((s) => stepOf(s, spot(s.id), label.get(s.id) ?? [])))], chart.styled ? "The colours chosen in its text are not shown." : undefined);
}
