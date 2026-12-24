// Fill in and sign: what the person has filled in, where each thing lands, and undo. Everything is in points from the left and
// top of the page as it is meant to be seen, whatever the zoom or the turn on screen. Pure.
import type { Blank } from "./blanks";
import type { Look } from "./look";
import { BASE, LEAD, MAX_SIZE, MIN_SIZE, linesOf, measured, sizeThatFits, type Measure } from "./text";

export type Mark = "tick" | "cross";
interface Placed { id: string; page: number; x: number; y: number; w: number; h: number }
/** `w` of 0: the words run on, and only a line break breaks them. `cells`: one letter to each little box. */
export interface TextItem extends Placed { kind: "text"; text: string; size: number; cells?: { x: number; w: number }[]; label?: string }
export interface MarkItem extends Placed { kind: "mark"; mark: Mark }
export interface SignItem extends Placed { kind: "sign"; as: "signature" | "initials"; look: Look }
export type Item = TextItem | MarkItem | SignItem;
/** A form field's answer, by the field's name: words, a tick, the choice pressed in a group, or several choices. */
export type Value = string | boolean | string[];
export interface Filled { values: Readonly<Record<string, Value>>; items: readonly Item[] }
export const NOTHING: Filled = { values: {}, items: [] };
export const isEmpty = (f: Filled): boolean => f.items.length === 0 && Object.keys(f.values).length === 0;

export interface Page { width: number; height: number }
export const MAX_ITEMS = 2000;
let count = 0;
export const newId = (): string => `i${Date.now().toString(36)}${(count++ % 46656).toString(36)}`;

// ---------------------------------------------------------------- landing

/** How far from a line, a box or a square a press still means it. */
const REACH = 9;
/** The blank a press at a point means, or null. For a tick only squares count. */
export function blankAt(blanks: readonly Blank[], x: number, y: number, tick = false): Blank | null {
  let best: Blank | null = null, least = Number.POSITIVE_INFINITY;
  for (const b of blanks) {
    if (tick !== (b.kind === "square")) continue;
    const dx = Math.max(b.x - x, 0, x - b.x - b.w), dy = Math.max(b.y - y, 0, y - b.y - b.h);
    if (dx > REACH || dy > (b.kind === "line" ? 6 : REACH)) continue;
    // Where a box and a line are as near, the one whose middle is nearer.
    const far = dx * dx + dy * dy + Math.abs(b.y + b.h / 2 - y) * 0.01;
    if (far < least) { least = far; best = b; }
  }
  return best;
}

/** Text for a blank, with nothing in it yet: on the line, in the box, or one letter to a little box. */
export function textFor(b: Blank, page: number): TextItem {
  const base = { id: newId(), page, kind: "text" as const, text: "", ...(b.label ? { label: b.label } : {}) };
  if (b.kind === "comb" && b.cells) {
    const size = Math.max(MIN_SIZE, Math.min(18, b.h * 0.78, (b.cells[0]?.w ?? 14) * 1.25));
    return { ...base, x: b.x, y: b.y + (b.h - size * LEAD) / 2, w: b.w, h: size * LEAD, size: round(size), cells: b.cells };
  }
  if (b.kind === "line") {
    const size = round(Math.max(MIN_SIZE + 1, Math.min(b.near, (b.h - 1) / 1.02)));
    // The letters stand just above the line, tails crossing it as they do in handwriting.
    return { ...base, x: b.x + 2, y: b.y + b.h - 2.4 - BASE * size, w: 0, h: size * LEAD, size };
  }
  const size = round(Math.max(MIN_SIZE + 1, Math.min(b.near, b.h * 0.72))), tall = b.h >= 2.6 * size * LEAD;
  return { ...base, x: b.x + 4, y: tall ? b.y + 3 : b.y + (b.h - size * LEAD) / 2, w: Math.max(10, b.w - 8), h: tall ? b.h - 6 : size * LEAD, size };
}
/** Text at a press where the page has nothing to land on: its first line stands where the press was. */
export function textAt(x: number, y: number, page: number, size = 11): TextItem {
  return { id: newId(), page, kind: "text", text: "", x, y: y - size * 0.62, w: 0, h: size * LEAD, size };
}
export function markFor(b: Blank | null, x: number, y: number, page: number, mark: Mark = "tick"): MarkItem {
  // A tick stands a little out of its square, as one made with a pen does.
  const s = b ? Math.min(b.w, b.h) * 1.16 : 13, cx = b ? b.x + b.w / 2 : x, cy = b ? b.y + b.h / 2 : y;
  return { id: newId(), page, kind: "mark", mark, x: cx - s / 2, y: cy - s / 2, w: s, h: s };
}
/** A signature for a blank: standing on the line, as tall as there is room for; or where the press was. */
export function signFor(b: Blank | { x: number; y: number; w: number; h: number; kind?: string } | null, at: { x: number; y: number }, page: number, look: Look, as: "signature" | "initials", sheet: Page): SignItem {
  const ratio = look.w / look.h || 3, most = as === "initials" ? 60 : 190;
  let h = as === "initials" ? 26 : look.how === "typed" ? 26 : 40, w = h * ratio;
  if (b) {
    const room = b.kind === "line" || b.kind === undefined ? Math.max(b.h * 1.25, as === "initials" ? 20 : 30) : b.h * 0.94;
    h = Math.min(h * 1.15, room);
    w = h * ratio;
  }
  const wide = Math.min(most, b ? b.w * 0.94 : most);
  if (w > wide) { w = wide; h = w / ratio; }
  const x = b ? Math.min(b.x + Math.min(8, (b.w - w) / 2), sheet.width - w) : at.x - w / 2;
  // Ink crosses the line it stands on a little.
  const y = b ? (b.kind === "line" ? b.y + b.h - h * (look.how === "typed" ? 0.94 : 0.86) : b.y + (b.h - h) / 2) : at.y - h / 2;
  return { id: newId(), page, kind: "sign", as, look, ...kept({ x, y, w, h }, sheet) };
}

// ---------------------------------------------------------------- changing what is placed

const round = (n: number) => Math.round(n * 10) / 10;
/** At least a corner stays on the page, so nothing can be lost off its edge. */
export function kept<T extends { x: number; y: number; w: number; h: number }>(b: T, sheet: Page): T {
  const w = Math.max(b.w, 12), h = Math.max(b.h, 8);
  return { ...b, x: Math.min(Math.max(b.x, 8 - w), sheet.width - 8), y: Math.min(Math.max(b.y, 6 - h), sheet.height - 6) };
}
/** How much of the page a text takes now. */
export function extent(t: TextItem, measure?: Measure): { w: number; h: number; lines: string[] } {
  if (t.cells) return { w: t.w, h: t.h, lines: [t.text] };
  const lines = linesOf(t.text, t.size, t.w, measure);
  return { w: t.w || Math.max(6, ...lines.map((l) => measured(l, measure) * t.size)), h: Math.max(1, lines.length) * t.size * LEAD, lines };
}
/** Bigger or smaller by a step. Text keeps the line it stands on; a mark or a signature its middle. */
export function resized(i: Item, dir: 1 | -1, sheet: Page): Item {
  if (i.kind === "text") {
    const size = Math.min(MAX_SIZE, Math.max(MIN_SIZE, i.size + dir * (i.size >= 18 ? 2 : 1)));
    return { ...i, size, y: i.y + BASE * (i.size - size), h: i.cells || !i.w ? size * LEAD : i.h };
  }
  const by = dir > 0 ? 1.12 : 1 / 1.12, w = i.w * by, h = i.h * by;
  if (Math.min(w, h) < 5 || Math.max(w, h) > Math.max(sheet.width, sheet.height)) return i;
  return kept({ ...i, x: i.x - (w - i.w) / 2, y: i.kind === "sign" ? i.y - (h - i.h) : i.y - (h - i.h) / 2, w, h }, sheet);
}
/** Dragged by its lower right corner to a new size. */
export function stretched(i: Item, dx: number, dy: number, sheet: Page): Item {
  if (i.kind === "text") return i.cells ? i : { ...i, w: Math.min(sheet.width, Math.max(24, (i.w || extent(i).w) + dx)) };
  const by = Math.max(6 / Math.min(i.w, i.h), 1 + (Math.abs(dx) * i.h > Math.abs(dy) * i.w ? dx / i.w : dy / i.h));
  return { ...i, w: Math.min(sheet.width, i.w * by), h: Math.min(sheet.width, i.w * by) * (i.h / i.w) };
}
/** Text that has to fit where it stands: smaller when it runs past the end of its line. */
export const fitted = (t: TextItem, room: number, measure?: Measure): TextItem => {
  if (t.cells || t.w || !t.text) return t;
  const size = Math.min(t.size, Math.max(7, sizeThatFits(t.text, { w: room, h: t.size * LEAD }, t.size, measure))); // smaller than 7 nobody reads
  return size === t.size ? t : { ...t, size, y: t.y + BASE * (t.size - size), h: size * LEAD };
};

// ---------------------------------------------------------------- undo

export interface Past { now: Filled; back: readonly Filled[]; next: readonly Filled[]; /** What the last change was to: typing on in one place is one step. */ of: string }
const MAX_STEPS = 200;
export const starting = (now: Filled = NOTHING): Past => ({ now, back: [], next: [], of: "" });
export function changed(p: Past, now: Filled, of = ""): Past {
  if (now === p.now) return p;
  return of && of === p.of && p.back.length ? { ...p, now, next: [] } : { now, back: [...p.back.slice(-MAX_STEPS + 1), p.now], next: [], of };
}
export const undone = (p: Past): Past => { const now = p.back.at(-1); return now ? { now, back: p.back.slice(0, -1), next: [p.now, ...p.next], of: "" } : p; };
export const redone = (p: Past): Past => { const [now, ...next] = p.next; return now ? { now, back: [...p.back, p.now], next, of: "" } : p; };

export const withItem = (f: Filled, i: Item): Filled => ({ ...f, items: f.items.some((o) => o.id === i.id) ? f.items.map((o) => (o.id === i.id ? i : o)) : f.items.length < MAX_ITEMS ? [...f.items, i] : f.items });
export const withoutItem = (f: Filled, id: string): Filled => ({ ...f, items: f.items.filter((o) => o.id !== id) });
export const withValue = (f: Filled, key: string, v: Value): Filled => ({ ...f, values: { ...f.values, [key]: v } });

// ---------------------------------------------------------------- today

/** Today as the form asks for it: DD/MM/YYYY when it says so, digits alone for a row of boxes, else with the month in words. */
export function dateWords(hint: string, cells: number, today = new Date(), locale?: string): string {
  const d = String(today.getDate()).padStart(2, "0"), m = String(today.getMonth() + 1).padStart(2, "0"), y = String(today.getFullYear());
  const asked = /\b(d{1,2}|m{1,2}|y{2,4})([ ./-]*)(d{1,2}|m{1,2}|y{2,4})([ ./-]*)(y{2,4}|d{1,2})\b/i.exec(hint.replace(/[()]/g, " ")), part = (p: string) => (/^d/i.test(p) ? d : /^m/i.test(p) ? m : p.length === 2 ? y.slice(2) : y);
  const dayFirst = !/^(\D*\d+\D+)?12/.test(new Date(2020, 11, 30).toLocaleDateString(locale)) || /^30/.test(new Date(2020, 11, 30).toLocaleDateString(locale));
  if (cells >= 6) {
    const short = cells < 8;
    if (asked) return [asked[1], asked[3], asked[5]].map((p) => { const w = part(p as string); return short && w.length === 4 ? w.slice(2) : w; }).join("");
    return (dayFirst ? d + m : m + d) + (short ? y.slice(2) : y);
  }
  if (asked) return `${part(asked[1] as string)}${asked[2]?.trim() || asked[2] ? asked[2] : "/"}${part(asked[3] as string)}${asked[4]?.trim() || asked[4] ? asked[4] : "/"}${part(asked[5] as string)}`;
  return today.toLocaleDateString(locale, { day: "numeric", month: "long", year: "numeric" });
}
