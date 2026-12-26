// A day, week, month or year of the schedule laid out for paper: the hours, a month's days, a year at a glance, or a list to read
// through. Pure: `measure` says how wide words are, everything else is worked out from the events. ops.ts draws what comes out.
import { awayOn, type Away } from "../away";
import { dayLabel } from "../freeTime";
import { KIND_LABEL, addDays, addMonths, clock, dayFromKey, dayKey, daysBetween, expandEvents, isWeekend, layoutDay, monthWeeks, rangeLabel, repeatSaid, startOfDay, startOfMonth, startOfWeek, weekDays, type EventKind, type Occurrence, type Span, type Stored, type WeekStart } from "../model";
import { isWholeDays, wholeSaid } from "../wholeDays";
import { splitWhere } from "../where";
import { fitted, roughly, wrap, type Measure, type Op, type Sheet } from "./ops";
import { COLOUR, GREY, tintFrom, type PaperLook, type Tint } from "./paperLook";

export type Range = "day" | "week" | "month" | "year";
export type Layout = "calendar" | "list";
export type PaperSize = "a4" | "letter";

/** Portrait, in points. */
const PAPER: Record<PaperSize, readonly [number, number]> = { a4: [595.28, 841.89], letter: [612, 792] };
const M = 34;
const HEAD = 44, FOOT = 22;
/** Whole-day rows above the hours, and lines of notes in the list, before the rest is counted. */
const WHOLE_ROWS = 5, NOTE_LINES = 3;

export interface PaperLabel { name: string; hex: string }
export interface PrintAsk {
  range: Range;
  /** Any moment in it. */
  at: number;
  layout: Layout;
  size: PaperSize;
  grey: boolean;
  notes: boolean;
  events: readonly Stored[];
  /** The search and the project filter, as on screen. */
  keep?: ((o: Occurrence) => boolean) | undefined;
  away: readonly Away[];
  now: number;
  hour12: boolean;
  weekStart: WeekStart;
  /** Whose schedule it is, top right. */
  place: string;
  /** What is not on it, or why only some of it is; at the foot. */
  says?: string | undefined;
  /** The person's own label of an event (labels.ts): its colour takes the place of the kind's, and its name is in the key and the list. */
  label?: ((o: Occurrence) => PaperLabel | undefined) | undefined;
  /** The person's own line for a day (dayLines.ts), by "2026-12-26". */
  lines?: ReadonlyMap<string, string> | undefined;
  /** One page as long as the list is: for a picture, which has no pages. */
  endless?: boolean;
  measure?: Measure;
}
export interface Printed { sheets: Sheet[]; title: string; /** How many events are on it. */ count: number }

// ------------------------------------------------------------------ which days

export function spanOf(range: Range, at: number, weekStart: WeekStart): Span {
  if (range === "day") return { start: startOfDay(at), end: addDays(startOfDay(at), 1) };
  if (range === "week") { const start = startOfWeek(at, weekStart); return { start, end: addDays(start, 7) }; }
  if (range === "month") return { start: startOfMonth(at), end: addMonths(at, 1) };
  const y = new Date(at).getFullYear();
  return { start: new Date(y, 0, 1).getTime(), end: new Date(y + 1, 0, 1).getTime() };
}
/** The same kind of stretch, `by` of them on. */
export function stepOf(range: Range, at: number, by: number): number {
  if (range === "day") return addDays(startOfDay(at), by);
  if (range === "week") return addDays(startOfDay(at), by * 7);
  return addMonths(at, range === "month" ? by : by * 12);
}
export function titleOf(range: Range, at: number, weekStart: WeekStart): string {
  if (range === "day") return new Date(at).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  if (range === "month") return new Date(at).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  if (range === "year") return String(new Date(at).getFullYear());
  const s = spanOf(range, at, weekStart);
  return new Intl.DateTimeFormat(undefined, { month: "long", day: "numeric", year: "numeric" }).formatRange(new Date(s.start), new Date(addDays(s.end, -1)));
}
/** What the file is called: "schedule-2026-12-21-week". The day alone for a day, and no day for a month or a year. */
export function fileName(range: Range, at: number, weekStart: WeekStart): string {
  const key = dayKey(spanOf(range, at, weekStart).start);
  return `schedule-${range === "year" ? key.slice(0, 4) : range === "month" ? key.slice(0, 7) : range === "week" ? `${key}-week` : key}`;
}
export const countSaid = (n: number): string => `${n.toLocaleString()} ${n === 1 ? "event" : "events"}`;

/** How dark a day of the year is: 0 for nothing, then one event, 2 or 3, 4 or 5, and 6 or more. */
export const loadOf = (n: number): number => (n <= 0 ? 0 : n === 1 ? 1 : n <= 3 ? 2 : n <= 5 ? 3 : 4);
export const LOAD_SAID = ["1 event", "2 or 3", "4 or 5", "6 or more"] as const;

const byTime = (a: Occurrence, b: Occurrence): number => Number(isWholeDays(b.value)) - Number(isWholeDays(a.value)) || a.value.start - b.value.start || a.value.end - b.value.end || (a.id < b.id ? -1 : 1);
const onDay = (list: readonly Occurrence[], day: number): Occurrence[] => { const next = addDays(day, 1); return list.filter((o) => o.value.start < next && o.value.end > day); };

/** Something that is on for whole days: an event, or somebody who is away. */
interface Whole { id: string; title: string; tint: Tint; start: number; /** Exclusive. */ end: number; away: boolean }
interface Lane { it: Whole; from: number; to: number; row: number; before: boolean; after: boolean }

/** Whole days side by side with the days shown: from which column to which, in the first row that is free. */
export function lanesOf(list: readonly Whole[], days: readonly number[]): Lane[] {
  const ends: number[] = [], out: Lane[] = [];
  for (const it of [...list].sort((a, b) => a.start - b.start || b.end - a.end || (a.id < b.id ? -1 : 1))) {
    const from = days.findIndex((d) => it.start <= d && it.end > d);
    if (from < 0) continue;
    let to = from;
    while (to + 1 < days.length && it.end > (days[to + 1] ?? Infinity)) to++;
    const free = ends.findIndex((e) => e < from), row = free < 0 ? ends.length : free;
    ends[row] = to;
    out.push({ it, from, to, row, before: it.start < (days[from] ?? 0), after: it.end > addDays(days[to] ?? 0, 1) });
  }
  return out;
}

// ------------------------------------------------------------------ the page around it

interface Pen { ops: Op[]; w: number; h: number; look: PaperLook; m: Measure; ask: PrintAsk }
const text = (p: Pen, x: number, y: number, s: string, size: number, fill: string, o: { weight?: 400 | 550 | 650 | 700; at?: "start" | "middle" | "end"; max?: number } = {}): void => {
  const said = o.max === undefined ? s : fitted(s, o.max, size, o.weight ?? 400, p.m);
  if (said) p.ops.push({ k: "text", x, y, s: said, size, fill, ...(o.weight ? { weight: o.weight } : {}), ...(o.at ? { at: o.at } : {}) });
};
const rect = (p: Pen, x: number, y: number, w: number, h: number, o: { fill?: string; stroke?: string; r?: number; sw?: number; dash?: boolean }): void => { p.ops.push({ k: "rect", x, y, w, h, ...o }); };
const line = (p: Pen, x1: number, y1: number, x2: number, y2: number, stroke: string, sw = 0.6): void => { p.ops.push({ k: "line", x1, y1, x2, y2, stroke, sw }); };

function sheetOf(ask: PrintAsk, landscape: boolean, m: Measure): Pen {
  const [short, long] = PAPER[ask.size], w = landscape ? long : short, h = landscape ? short : long;
  const look = ask.grey ? GREY : COLOUR;
  return { ops: [{ k: "rect", x: 0, y: 0, w, h, fill: look.page }], w, h, look, m, ask };
}

function header(p: Pen, title: string, sub: string): void {
  const { look, ask } = p, right = p.w - M, place = fitted(ask.place, p.w * 0.32, 9.5, 650, p.m), room = p.w - 2 * M - p.m(place, 9.5, 650) - 18;
  text(p, M, M + 17, title, 20, look.ink, { weight: 700, max: room });
  text(p, M, M + 32, sub, 9, look.soft, { max: room });
  if (place) text(p, right, M + 17, place, 9.5, look.ink, { weight: 650, at: "end" });
}

type Key = { swatch: "edge" | "fill" | "under" | "ring"; colour: string; said: string };
function footer(p: Pen, keys: readonly Key[], page?: string): void {
  const { look, ask } = p, y = p.h - M + 6;
  const right = [ask.says, `Printed ${dayLabel(startOfDay(ask.now))}`, page].filter(Boolean).join("  ·  "), said = fitted(right, (p.w - 2 * M) * 0.62, 7.5, 400, p.m);
  text(p, p.w - M, y, said, 7.5, look.soft, { at: "end" });
  let x = M;
  const most = p.w - M - p.m(said, 7.5, 400) - 14;
  for (const k of keys) {
    const w = 13 + p.m(k.said, 7.5, 400);
    if (x + w > most) break;
    if (k.swatch === "edge") rect(p, x, y - 7, 2.6, 8.4, { fill: k.colour, r: 1.3 });
    else if (k.swatch === "under") rect(p, x, y - 3.4, 8.4, 2, { fill: k.colour, r: 1 });
    else rect(p, x + 0.4, y - 6.8, 7.8, 7.8, k.swatch === "ring" ? { stroke: k.colour, sw: 1.1, r: 2 } : { fill: k.colour, r: 2 });
    text(p, x + (k.swatch === "edge" ? 6.5 : 12), y, k.said, 7.5, look.soft);
    x += w + 9;
  }
}

/** Black and white has no room for a label's colour beside the kinds: there its name says it, in the list. */
const tintOf = (p: Pen, o: Occurrence): Tint => { const l = p.ask.grey ? undefined : p.ask.label?.(o); return l ? tintFrom(l.hex) : p.look.kind[o.value.kind]; };
/** The labels that are on the page, then the kinds of what has none, each once. */
function kindKeys(p: Pen, list: readonly Occurrence[]): Key[] {
  const on = new Set<EventKind>(), labels = new Map<string, Key>();
  for (const o of list) {
    const l = p.ask.grey ? undefined : p.ask.label?.(o);
    if (l) labels.set(l.name, { swatch: "edge", colour: l.hex, said: l.name }); else on.add(o.value.kind);
  }
  return [...labels.values(), ...(Object.keys(KIND_LABEL) as EventKind[]).filter((k) => on.has(k)).map((k): Key => ({ swatch: "edge", colour: p.look.kind[k].edge, said: KIND_LABEL[k] }))];
}

function wholesOf(p: Pen, list: readonly Occurrence[], span: Span): Whole[] {
  const events = list.filter((o) => isWholeDays(o.value)).map((o): Whole => ({ id: o.id, title: o.value.title, tint: tintOf(p, o), start: o.value.start, end: o.value.end, away: false }));
  const gone = p.ask.away.flatMap((a): Whole[] => {
    const start = dayFromKey(a.from), last = dayFromKey(a.to);
    if (start === null || last === null) return [];
    const end = addDays(last, 1);
    return end > span.start && start < span.end ? [{ id: `away/${a.id}`, title: `${a.mine ? "You are" : `${a.person.name} is`} away`, tint: p.look.away, start, end, away: true }] : [];
  });
  return [...events, ...gone];
}

function bar(p: Pen, l: Lane, x: number, y: number, w: number, h: number, size: number): void {
  const { tint, title, away } = l.it;
  rect(p, x, y, w, h, { fill: tint.wash, r: 2.4, ...(away || p.ask.grey ? { stroke: tint.edge, sw: 0.5, ...(away ? { dash: true } : {}) } : {}) });
  if (!away) rect(p, x, y, 2.4, h, { fill: tint.edge, r: 1.2 });
  text(p, x + 6, y + h / 2 + size * 0.35, `${l.before ? "‹ " : ""}${title}${l.after ? " ›" : ""}`, size, tint.ink, { weight: 550, max: w - 9 });
}

const todayDot = (p: Pen, x: number, y: number, r: number, label: string, size: number): void => {
  rect(p, x - r, y - r, r * 2, r * 2, { fill: p.look.today, r });
  text(p, x, y + size * 0.36, label, size, p.look.onToday, { weight: 700, at: "middle" });
};

// ------------------------------------------------------------------ hours: a day or a week

/** The first and last hour drawn: the working day, or more where something is earlier or later. */
export function hoursFor(list: Occurrence[], days: readonly number[]): { from: number; to: number } {
  let from = 8, to = 18;
  for (const d of days) for (const b of layoutDay(list, d, 0)) { from = Math.min(from, Math.floor(b.from / 60)); to = Math.max(to, Math.ceil(b.to / 60)); }
  return { from, to: Math.min(24, to) };
}

function hoursGrid(p: Pen, list: readonly Occurrence[], days: readonly number[], box: { x: number; y: number; w: number; h: number }): void {
  const { look, ask } = p, gutter = 40, x0 = box.x + gutter, col = (box.w - gutter) / days.length, today = startOfDay(ask.now);
  const span = { start: days[0] ?? 0, end: addDays(days[days.length - 1] ?? 0, 1) };
  const timed = list.filter((o) => !isWholeDays(o.value)), one = days.length === 1;
  let y = box.y;
  if (!one) {
    days.forEach((d, i) => {
      const cx = x0 + i * col + col / 2, name = new Date(d).toLocaleDateString(undefined, { weekday: "short" }), num = String(new Date(d).getDate());
      const wide = p.m(name, 9, 550) + 6 + p.m(num, 12, 700);
      text(p, cx - wide / 2, y + 14, name, 9, look.soft, { weight: 550 });
      const nx = cx + wide / 2 - p.m(num, 12, 700) / 2;
      if (d === today) todayDot(p, nx, y + 10, 9, num, 11); else text(p, nx, y + 14.5, num, 12, look.ink, { weight: 700, at: "middle" });
    });
    y += 24;
    const said = days.map((d) => ask.lines?.get(dayKey(d)) ?? "").map((s) => (s ? wrap(s, col - 8, 2, 7.6, 550, p.m) : []));
    const most = Math.max(0, ...said.map((s) => s.length));
    said.forEach((rows, i) => { rows.forEach((s, k) => { text(p, x0 + i * col + col / 2, y + 7 + k * 9.4, s, 7.6, look.ink, { weight: 550, at: "middle" }); }); });
    if (most) y += most * 9.4 + 3;
  }
  const lanes = lanesOf(wholesOf(p, list, span), days), rows = lanes.reduce((n, l) => Math.max(n, l.row + 1), 0);
  if (rows > 0) {
    const shown = rows > WHOLE_ROWS ? WHOLE_ROWS - 1 : rows, high = 14;
    text(p, x0 - 6, y + 10, "All day", 7.5, look.soft, { at: "end" });
    for (const l of lanes) if (l.row < shown) bar(p, l, x0 + l.from * col + 1.5, y + l.row * high + 1, (l.to - l.from + 1) * col - 3, high - 2.4, 7.8);
    if (rows > shown) days.forEach((_, i) => {
      const more = lanes.filter((l) => l.row >= shown && l.from <= i && l.to >= i).length;
      if (more) text(p, x0 + i * col + 6, y + shown * high + 9.5, `${more} more`, 7.5, look.soft);
    });
    y += Math.min(rows, WHOLE_ROWS) * high + 4;
  }
  const { from, to } = hoursFor(timed, days), top = y + 2, bottom = box.y + box.h, hour = (bottom - top) / (to - from);
  days.forEach((d, i) => { if (!one && isWeekend(d)) rect(p, x0 + i * col, top, col, bottom - top, { fill: look.ground }); });
  for (let h = from; h <= to; h++) {
    const at = top + (h - from) * hour;
    line(p, x0, at, box.x + box.w, at, h === from || h === to ? look.line : look.hair);
    if (hour > 26 && h < to) line(p, x0, at + hour / 2, box.x + box.w, at + hour / 2, look.hair, 0.3);
    if (h < 24) text(p, x0 - 6, at + (h === from ? 6 : 2.6), clock(new Date(2024, 0, 1, h).getTime(), ask.hour12), 7.5, look.soft, { at: "end" });
  }
  for (let i = 0; i <= days.length; i++) line(p, x0 + i * col, top, x0 + i * col, bottom, i === 0 || i === days.length ? look.line : look.hair);
  // An event is never drawn lower than one line of its title, and what is under it moves beside it.
  const least = 10.5, minutes = (least / hour) * 60;
  days.forEach((d, i) => {
    for (const b of layoutDay(timed, d, minutes)) {
      const lane = (col - 4) / b.columns, x = x0 + i * col + 2 + b.column * lane, w = lane - 1.5;
      const at = top + (b.from / 60 - from) * hour, h = Math.max(least, Math.min(((b.to - b.from) / 60) * hour, bottom - at) - 1);
      const o = timed.find((e) => e.id === b.id), v = b.value;
      if (!o) continue;
      const t = tintOf(p, o), size = one ? 9 : 7.8, when = rangeLabel(v.start, v.end, ask.hour12), room = w - 9;
      rect(p, x, at, w, h, { fill: t.wash, stroke: look.page, sw: 0.8, r: 3 });
      rect(p, x, at, 2.6, h, { fill: t.edge, r: 1.3 });
      const lines = Math.max(1, Math.floor((h - 3) / (size + 2)));
      if (lines === 1) { text(p, x + 6, at + Math.min(h, size + 5) / 2 + size * 0.36, one ? `${v.title}  ·  ${when}` : v.title, size, t.ink, { weight: 650, max: room }); continue; }
      const title = wrap(v.title, room, Math.min(3, lines - 1), size, 650, p.m);
      let ty = at + size + 2.4;
      for (const s of title) { text(p, x + 6, ty, s, size, t.ink, { weight: 650 }); ty += size + 1.8; }
      text(p, x + 6, ty, when, size - 0.9, t.ink, { max: room });
      const left = lines - title.length - 1;
      if (left > 0) text(p, x + 6, ty + size + 1.6, one ? aboutLine(ask, o, false) : splitWhere(v).where, size - 0.9, one ? look.soft : t.ink, { max: room });
    }
  });
}

/** What an event says of itself beside its title and time. */
function aboutLine(ask: PrintAsk, o: Occurrence, kind = true): string {
  const v = o.value, repeat = repeatSaid(v), others = v.attendees.filter((a) => a.id !== v.host.id);
  const who = others.length === 0 ? "" : others.length <= 3 ? `With ${others.map((a) => a.name).join(", ")}` : `With ${others.slice(0, 2).map((a) => a.name).join(", ")} and ${others.length - 2} more`;
  return [splitWhere(v).where, kind && v.kind !== "meeting" ? KIND_LABEL[v.kind] : "", who, repeat ?? "", o.private ? "Only me" : "", ask.label?.(o)?.name ?? ""].filter(Boolean).join("  ·  ");
}

function dayPage(ask: PrintAsk, list: Occurrence[], m: Measure): Sheet {
  const p = sheetOf(ask, false, m), day = startOfDay(ask.at), top = M + HEAD, h = p.h - M - FOOT - top, side = 158, w = p.w - 2 * M - side - 16;
  header(p, titleOf("day", ask.at, ask.weekStart), [ask.lines?.get(dayKey(day)), list.length ? countSaid(list.length) : "Nothing planned"].filter(Boolean).join("  ·  "));
  hoursGrid(p, list, [day], { x: M, y: top, w, h });
  // Room to write in, beside the hours: the reason many people print a day.
  const x = p.w - M - side;
  text(p, x, top + 10, "To do", 9.5, p.look.ink, { weight: 650 });
  const half = top + h * 0.46;
  for (let y = top + 30; y < half - 16; y += 21) { rect(p, x + 0.5, y - 8.5, 8.5, 8.5, { stroke: p.look.faint, sw: 0.8, r: 2 }); line(p, x + 15, y, x + side, y, p.look.line, 0.5); }
  text(p, x, half + 10, "Notes", 9.5, p.look.ink, { weight: 650 });
  for (let y = half + 32; y <= top + h; y += 21) line(p, x, y, x + side, y, p.look.line, 0.5);
  footer(p, kindKeys(p, list));
  return { w: p.w, h: p.h, ops: p.ops };
}

function weekPage(ask: PrintAsk, list: Occurrence[], m: Measure): Sheet {
  const p = sheetOf(ask, true, m), top = M + HEAD;
  header(p, titleOf("week", ask.at, ask.weekStart), list.length ? countSaid(list.length) : "Nothing planned");
  hoursGrid(p, list, weekDays(ask.at, ask.weekStart), { x: M, y: top, w: p.w - 2 * M, h: p.h - M - FOOT - top });
  footer(p, kindKeys(p, list));
  return { w: p.w, h: p.h, ops: p.ops };
}

// ------------------------------------------------------------------ a month

function monthPage(ask: PrintAsk, inside: Occurrence[], m: Measure): Sheet {
  const p = sheetOf(ask, true, m), { look } = p, weeks = monthWeeks(ask.at, ask.weekStart), month = startOfMonth(ask.at), today = startOfDay(ask.now);
  const first = weeks[0]?.[0] ?? month, end = addDays(weeks.at(-1)?.at(-1) ?? month, 1), all = occurrencesIn(ask, { start: first, end });
  header(p, titleOf("month", ask.at, ask.weekStart), inside.length ? countSaid(inside.length) : "Nothing planned");
  const top = M + HEAD + 12, w = p.w - 2 * M, h = p.h - M - FOOT - top, col = w / 7, high = h / weeks.length;
  (weeks[0] ?? []).forEach((d, i) => { text(p, M + i * col + 5, top - 5, new Date(d).toLocaleDateString(undefined, { weekday: "short" }), 8.5, look.soft, { weight: 550 }); });
  weeks.forEach((days, r) => {
    const y = top + r * high, step = 12, head = 17, room = Math.max(1, Math.floor((high - head - 2) / step));
    days.forEach((d, i) => { if (startOfMonth(d) !== month) rect(p, M + i * col, y, col, high, { fill: look.ground }); });
    const lanes = lanesOf(wholesOf(p, all, { start: days[0] ?? 0, end: addDays(days[6] ?? 0, 1) }), days);
    const timed = days.map((d) => onDay(all, d).filter((o) => !isWholeDays(o.value)).sort(byTime));
    // Which row each thing of a day takes: whole days keep theirs right through, and the rest fill what is open around them.
    const places = days.map((_, i) => {
      const taken = new Set(lanes.filter((l) => l.from <= i && l.to >= i).map((l) => l.row)), rows: number[] = [];
      let at = 0;
      for (const _o of timed[i] ?? []) { while (taken.has(at)) at++; rows.push(at++); }
      const last = Math.max(-1, ...taken, ...rows);
      return { rows, taken, limit: last >= room ? room - 1 : room };
    });
    for (const l of lanes) {
      // A day too full for it says "more"; on the others it is drawn.
      for (let i = l.from; i <= l.to; i++) {
        if (l.row >= (places[i]?.limit ?? 0)) continue;
        let to = i;
        while (to < l.to && l.row < (places[to + 1]?.limit ?? 0)) to++;
        bar(p, { ...l, before: l.before || i > l.from, after: l.after || to < l.to }, M + i * col + 2, y + head + l.row * step, (to - i + 1) * col - 4, step - 1.6, 7.6);
        i = to;
      }
    }
    days.forEach((d, i) => {
      const x = M + i * col, out = startOfMonth(d) !== month, at = places[i], num = String(new Date(d).getDate());
      if (d === today) todayDot(p, x + 11, y + 9.5, 7.4, num, 8.5); else text(p, x + 5, y + 12.5, num, 9, out ? look.faint : look.ink, { weight: 650 });
      const own = ask.lines?.get(dayKey(d));
      if (own) text(p, x + 21, y + 12.2, own, 7.2, out ? look.faint : look.soft, { weight: 550, max: col - 25 });
      if (!at) return;
      let hidden = [...at.taken].filter((row) => row >= at.limit).length;
      (timed[i] ?? []).forEach((o, k) => {
        const row = at.rows[k] ?? 0;
        if (row >= at.limit) { hidden++; return; }
        const by = y + head + row * step, t = tintOf(p, o), when = o.value.start >= d ? clock(o.value.start, ask.hour12).replace(":00", "") : "‹", used = p.m(when, 7, 400);
        rect(p, x + 3.5, by + 1, 2.4, step - 3.6, { fill: t.edge, r: 1.2 });
        text(p, x + 9, by + 8.4, when, 7, look.soft);
        text(p, x + 9 + used + 3, by + 8.4, o.value.title, 7.6, out ? look.soft : look.ink, { weight: 550, max: col - 13 - used - 3 });
      });
      if (hidden) text(p, x + 9, y + head + (room - 1) * step + 8.4, `${hidden} more`, 7.4, look.soft, { weight: 550 });
    });
    line(p, M, y, M + w, y, look.line);
  });
  line(p, M, top + h, M + w, top + h, look.line);
  for (let i = 0; i <= 7; i++) line(p, M + i * col, top, M + i * col, top + h, i === 0 || i === 7 ? look.line : look.hair);
  footer(p, kindKeys(p, all));
  return { w: p.w, h: p.h, ops: p.ops };
}

// ------------------------------------------------------------------ a year

function yearPage(ask: PrintAsk, list: Occurrence[], m: Measure): Sheet {
  const p = sheetOf(ask, true, m), { look } = p, y0 = new Date(ask.at).getFullYear(), today = startOfDay(ask.now), span = spanOf("year", ask.at, ask.weekStart);
  // Counted once for all the days, not looked for day by day: a year can hold thousands of times.
  const on = new Map<string, number>();
  for (const o of list) for (let d = Math.max(startOfDay(o.value.start), span.start); d < o.value.end && d < span.end; d = addDays(d, 1)) { const k = dayKey(d); on.set(k, (on.get(k) ?? 0) + 1); }
  const whole = wholesOf(p, list, span), months = Array.from({ length: 12 }, (_, i) => new Date(y0, i, 1).getTime());
  const busiest = months.map((mo) => ({ mo, n: list.filter((o) => o.value.start < addMonths(mo, 1) && o.value.end > mo).length }));
  const most = [...busiest].sort((a, b) => b.n - a.n)[0];
  header(p, String(y0), list.length ? `${countSaid(list.length)}${most && most.n > 0 && list.length > 1 ? `. ${new Date(most.mo).toLocaleDateString(undefined, { month: "long" })} has the most, with ${most.n.toLocaleString()}.` : ""}` : "Nothing planned");
  const top = M + HEAD, gap = 20, w = (p.w - 2 * M - 3 * gap) / 4, h = (p.h - M - FOOT - top - 2 * 12) / 3;
  months.forEach((mo, i) => {
    const x = M + (i % 4) * (w + gap), y = top + Math.floor(i / 4) * (h + 12), col = w / 7, row = (h - 27) / 6, n = busiest[i]?.n ?? 0;
    text(p, x + 2, y + 10, new Date(mo).toLocaleDateString(undefined, { month: "long" }), 10.5, look.ink, { weight: 650 });
    if (n) text(p, x + w - 2, y + 10, countSaid(n), 7.2, look.soft, { at: "end" });
    const weeks = monthWeeks(mo, ask.weekStart);
    (weeks[0] ?? []).forEach((d, c) => { text(p, x + c * col + col / 2, y + 22, new Date(d).toLocaleDateString(undefined, { weekday: "narrow" }), 6.6, look.faint, { weight: 550, at: "middle" }); });
    weeks.forEach((days, r) => {
      const at = y + 26 + r * row;
      days.forEach((d, c) => {
        if (startOfMonth(d) !== mo) return;
        const load = loadOf(on.get(dayKey(d)) ?? 0), shade = look.load[load - 1], cx = x + c * col;
        if (shade) rect(p, cx + 0.9, at + 0.9, col - 1.8, row - 1.8, { fill: shade.fill, r: 2.6 });
        if (d === today) rect(p, cx + 0.9, at + 0.9, col - 1.8, row - 1.8, { stroke: look.ink, sw: 1.3, r: 2.6 });
        text(p, cx + col / 2, at + row / 2 + 2.6, String(new Date(d).getDate()), 7.4, shade?.ink ?? (isWeekend(d) ? look.faint : look.soft), { at: "middle", ...(d === today ? { weight: 700 as const } : {}) });
      });
      const mine = days.filter((d) => startOfMonth(d) === mo), shift = days.indexOf(mine[0] ?? 0);
      // Two rows of lines have room under the numbers: an event, and somebody away.
      for (const kind of [false, true]) for (const l of lanesOf(whole.filter((q) => q.away === kind), mine)) {
        if (l.row > 0) continue;
        rect(p, x + (shift + l.from) * col + (l.before ? 0 : 2.4), at + row - (kind ? 5 : 2.6), (l.to - l.from + 1) * col - (l.before ? 0 : 2.4) - (l.after ? 0 : 2.4), 1.6, { fill: kind ? look.away.edge : l.it.tint.edge, r: 0.8 });
      }
    });
  });
  const has = (away: boolean): boolean => whole.some((q) => q.away === away);
  footer(p, [...look.load.map((s, i): Key => ({ swatch: "fill", colour: s.fill, said: LOAD_SAID[i] ?? "" })),
    ...(has(false) ? [{ swatch: "under", colour: look.kind.meeting.edge, said: "All day" } as Key] : []), ...(has(true) ? [{ swatch: "under", colour: look.away.edge, said: "Someone is away" } as Key] : []),
    ...(today >= span.start && today < span.end ? [{ swatch: "ring", colour: look.ink, said: "Today" } as Key] : [])]);
  return { w: p.w, h: p.h, ops: p.ops };
}

// ------------------------------------------------------------------ a list to read through

function listPages(ask: PrintAsk, list: Occurrence[], m: Measure): Sheet[] {
  const span = spanOf(ask.range, ask.at, ask.weekStart), pages: Pen[] = [], title = titleOf(ask.range, ask.at, ask.weekStart);
  let p = sheetOf(ask, false, m), y = 0;
  const bottom = p.h - M - FOOT, { look } = p, x = M, w = p.w - 2 * M, time = 96;
  const open = (): void => { if (pages.length) p = sheetOf(ask, false, m); pages.push(p); header(p, title, `${list.length ? countSaid(list.length) : "Nothing planned"}${pages.length > 1 ? ", continued" : ""}`); y = M + HEAD + 8; };
  const need = (h: number): boolean => { if (ask.endless || y + h <= bottom) return false; open(); return true; };
  open();
  const days = Array.from({ length: Math.max(1, daysBetween(span.start, span.end)) }, (_, i) => addDays(span.start, i)), today = startOfDay(ask.now);
  for (const d of days) {
    const events = onDay(list, d).sort(byTime), gone = awayOn(ask.away, dayKey(d));
    // A month says only the days that hold something; a week is short enough to show the open ones as well.
    const own = ask.lines?.get(dayKey(d));
    if (!events.length && !gone.length && !own && ask.range !== "week") continue;
    const heading = (again: boolean): void => {
      const said = new Date(d).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
      if (ask.range !== "day") {
        text(p, x, y + 11, said, 11, d === today ? look.today : look.ink, { weight: 650 });
        const note = [d === today ? "Today" : "", again ? "Continued" : "", gone.length && !again ? `${gone.map((a) => (a.mine ? "You" : a.person.name)).join(", ")} away` : ""].filter(Boolean).join("  ·  ");
        if (note) text(p, x + w, y + 11, note, 8, look.soft, { at: "end", max: w - m(said, 11, 650) - 20 });
        line(p, x, y + 17, x + w, y + 17, look.line);
        y += 23;
      } else if (gone.length && !again) { text(p, x, y + 9, `${gone.map((a) => (a.mine ? "You" : a.person.name)).join(", ")} away`, 9, look.soft, { max: w }); y += 18; }
    };
    // A day's heading never stands alone at the foot of a page.
    need((events.length ? 62 : 44) + (own ? 17 : 0));
    heading(false);
    if (own) { text(p, x, y + 9, own, 9, look.ink, { weight: 550, max: w }); y += 17; }
    if (!events.length) { if (ask.range === "week") { text(p, x, y + 9, "Nothing planned", 9, look.faint); y += 24; } else y += 6; continue; }
    for (const o of events) {
      const v = o.value, t = tintOf(p, o), room = w - time - 12;
      const titleLines = wrap(v.title, room, 3, 10, 650, m), about = aboutLine(ask, o), said = splitWhere(v).notes;
      const notes = ask.notes && said ? said.split(/\n+/).flatMap((s) => wrap(s, room, NOTE_LINES, 8.2, 400, m)) : [], some = notes.slice(0, NOTE_LINES);
      if (notes.length > some.length) some[some.length - 1] = `${(some.at(-1) ?? "").replace(/…$/, "")}…`;
      const high = titleLines.length * 13 + (about ? 11 : 0) + some.length * 10.5 + 2;
      if (need(high + 4)) heading(true);
      const when = isWholeDays(v) ? wholeSaid(v) : v.start < d ? (v.end > addDays(d, 1) ? "Goes on all day" : `Until ${clock(v.end, ask.hour12)}`) : rangeLabel(v.start, v.end, ask.hour12);
      wrap(when, time - 6, 2, 8.6, 550, m).forEach((s, i) => { text(p, x, y + 9.5 + i * 10.5, s, 8.6, look.soft, { weight: 550 }); });
      rect(p, x + time, y + 1, 2.6, high - 3, { fill: t.edge, r: 1.3 });
      let ty = y + 9.8;
      for (const s of titleLines) { text(p, x + time + 10, ty, s, 10, look.ink, { weight: 650 }); ty += 13; }
      if (about) { text(p, x + time + 10, ty - 1.4, about, 8.2, look.soft, { max: room }); ty += 11; }
      for (const s of some) { text(p, x + time + 10, ty - 1.4, s, 8.2, look.ink); ty += 10.5; }
      y += Math.max(high, 14) + 7;
    }
    y += 8;
  }
  if (!list.length && ask.range === "month") text(p, x, y + 9, "Nothing is planned this month.", 9.5, look.soft);
  if (ask.endless) {
    p.h = Math.max(y + FOOT + M, 260);
    const ground = p.ops[0];
    if (ground?.k === "rect") ground.h = p.h;
  }
  pages.forEach((q, i) => { footer(q, kindKeys(q, list), pages.length > 1 ? `Page ${i + 1} of ${pages.length}` : undefined); });
  return pages.map((q) => ({ w: q.w, h: q.h, ops: q.ops }));
}

// ------------------------------------------------------------------ all of it

const occurrencesIn = (ask: PrintAsk, span: Span): Occurrence[] => { const all = expandEvents([...ask.events], span); return ask.keep ? all.filter(ask.keep) : all; };

/** The pages. A year has no list: nobody reads one through on paper. */
export function printedOf(ask: PrintAsk): Printed {
  const m = ask.measure ?? roughly, list = occurrencesIn(ask, spanOf(ask.range, ask.at, ask.weekStart)).sort(byTime), title = titleOf(ask.range, ask.at, ask.weekStart);
  const sheets = ask.range === "year" ? [yearPage(ask, list, m)] : ask.layout === "list" ? listPages(ask, list, m)
    : ask.range === "month" ? [monthPage(ask, list, m)] : [(ask.range === "week" ? weekPage : dayPage)(ask, list, m)];
  return { sheets, title, count: list.length };
}
