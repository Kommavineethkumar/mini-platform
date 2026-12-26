// The timeline of a session: its cards seen by when they happen, in place of by lane. Which cards are on it, when each starts and ends,
// who has it and what has no date yet. Pure: Timeline.tsx draws it, useTimeline.ts reads and writes.
//
// - A date is kept once. A card with a Board task is due when the task is; one with an action item, when that is; any other card keeps
//   its days in the room (timelineItems.ts). The Board and an action item have no start, so the start is always kept there.
// - A card is on the timeline when people put it there, and by itself once it has a task or an action item, until they take it off.
// - The cards handed in are the ones this person's board shows, so what the board keeps back (face down, hidden, another table's,
//   parked) never comes up here.
import { actionId, type ActionItem } from "./actionItems";
import type { Standing } from "./cardTasks";
import type { CardTaskHere } from "./cardTaskItems";
import { oneLine, type Card, type CardView, type Entry, type Item, type Person } from "./model";
import { whenId, type When } from "./timelineItems";
import { dayMonth, dayOf, dueOf, guessOwner, isDay } from "./whoWhen";

export const TIMELINE = "Timeline";
export const PUT_ON = "Put on the timeline";
export const SEE_ON = "Show on the timeline";

// ------------------------------------------------------------------ days

const parts = (day: string): [number, number, number] => day.split("-").map(Number) as [number, number, number];
/** A day as a number, so days can be counted across a change of the clocks. */
export const dayNo = (day: string): number => { const [y, m, d] = parts(day); return Math.round(Date.UTC(y, m - 1, d) / 86_400_000); };
export const dayAt = (no: number): string => new Date(no * 86_400_000).toISOString().slice(0, 10);
export const addDays = (day: string, n: number): string => dayAt(dayNo(day) + n);
/** 0 Monday … 6 Sunday. */
export const weekdayNo = (no: number): number => (((no + 3) % 7) + 7) % 7;

export interface Span { start: string | null; end: string | null }
/** The first and the last day a span takes, or null without a date. */
export function reach(s: Span): { from: number; to: number } | null {
  if (!s.start && !s.end) return null;
  const to = dayNo((s.end ?? s.start) as string), from = dayNo((s.start ?? s.end) as string);
  // Its day on the Board can have moved to before it starts: what is due counts.
  return s.end && from > to ? { from: to, to } : { from, to };
}
export type Grip = "move" | "start" | "end";
/** A span after it was moved by `n` days, whole or by one end. An end that is dragged over the other stops there. */
export function shifted(s: Span, grip: Grip, n: number): Span {
  const r = reach(s);
  if (!r || n === 0) return s;
  if (grip === "move") return { start: s.start === null ? null : dayAt(r.from + n), end: s.end === null ? null : dayAt(r.to + n) };
  if (grip === "start") return { start: dayAt(Math.min(r.from + n, r.to)), end: dayAt(r.to) };
  return { start: s.start === null && s.end !== null && n > 0 ? dayAt(r.from) : s.start === null ? null : dayAt(r.from), end: dayAt(Math.max(r.to + n, s.start === null ? r.to + n : r.from)) };
}
export const sameSpan = (a: Span, b: Span): boolean => a.start === b.start && a.end === b.end;
/** The same span with its days the right way round, as a person typed them. `last`: which of them they typed last, which stays. */
export function inOrder(s: Span, last: "start" | "end"): Span {
  if (!s.start || !s.end || s.start <= s.end) return s;
  return last === "start" ? { start: s.start, end: s.start } : { start: s.end, end: s.end };
}

/** "Dec 28 to Jan 2", "Dec 28", "From Dec 28", "No date yet". */
export function spanWords(s: Span, locale?: string): string {
  const r = reach(s);
  if (!r) return "No date yet";
  if (!s.end) return `From ${dayMonth(dayAt(r.from), locale)}`;
  return r.from === r.to ? dayMonth(dayAt(r.to), locale) : `${dayMonth(dayAt(r.from), locale)} to ${dayMonth(dayAt(r.to), locale)}`;
}
export const daysText = (n: number): string => (n === 1 ? "1 day" : `${n} days`);

// ------------------------------------------------------------------ the cards on it

/** Where a card's last day and its person are kept. */
export type Keeper = "task" | "action" | "here";
export interface Row extends Span {
  card: string; text: string; lane: string; laneTitle: string;
  who: Person | null;
  keeper: Keeper;
  /** Its task's id on the Board, and whether the Board has said where it stands. */
  task?: string; known: boolean;
  /** The Board's column, for a task that is not done. */
  column?: string;
  done: boolean;
  /** People put it here, or gave it a day here. */
  chosen: boolean;
  /** Who changed it last, and when; not for a card without a name. */
  by?: Person; at: number;
  /** The day its words name, while it has none. */
  hint?: string;
}

/** What the session knows of its cards' tasks (CardTask.tsx). */
export interface TasksHere { task(card: string): CardTaskHere | undefined; stands(card: string): Standing | undefined }
export const NO_TASKS: TasksHere = { task: () => undefined, stands: () => undefined };

export interface LaneCards { lane: { id: string; title: string }; cards: readonly Pick<CardView, "id" | "card">[] }

/** Every card's own dates, by card. */
export function whensOf(entries: Iterable<Entry<Item>>): Map<string, When> {
  const out = new Map<string, When>();
  for (const { id, value } of entries) if (value.t === "when" && id === whenId(value.card)) out.set(value.card, value);
  return out;
}
function actionsBy(entries: Iterable<Entry<Item>>): Map<string, ActionItem> {
  const out = new Map<string, ActionItem>();
  for (const { id, value } of entries) if (value.t === "todo" && id === actionId(value.card)) out.set(value.card, value);
  return out;
}

/** The cards on the timeline, by day and then as the board has them; the ones without a date last. */
export function rowsOf(entries: readonly Entry<Item>[], lanes: readonly LaneCards[], tasks: TasksHere, people: readonly Person[], today: string): Row[] {
  const whens = whensOf(entries), items = actionsBy(entries), out: Row[] = [];
  for (const { lane, cards } of lanes) for (const { id, card } of cards) {
    const when = whens.get(id), item = items.get(id), link = tasks.task(id), made = link?.state === "made" ? link : undefined;
    if (when?.off || (!when && !item && !made)) continue;
    const s = made ? tasks.stands(id) : undefined, state = s?.is === "known" ? s.state : undefined;
    // Nothing says when, and it is here only for a task the Board has said nothing of (yet, or it is not installed).
    if (made && !state && !when && !item) continue;
    const keeper: Keeper = made ? "task" : item ? "action" : "here";
    const holder = state?.holder;
    const who = made && state ? (holder ? people.find((p) => p.name === holder) ?? { id: holder, name: holder } : null) : item ? item.owner : when?.who ?? null;
    const span: Span = { start: when?.start ?? null, end: made && state ? state.due ?? null : item ? item.due : when?.end ?? null };
    const hint = span.start || span.end ? null : dueOf(card, today);
    out.push({
      card: id, text: card.text, lane: lane.id, laneTitle: lane.title, ...span, who, keeper, known: !made || !!state, done: !!state?.done, chosen: !!when, at: when?.at ?? 0,
      ...(made ? { task: made.task } : {}), ...(state && !state.done && state.column ? { column: state.column } : {}),
      ...(when && !card.anon ? { by: when.by } : {}), ...(hint ? { hint } : {}),
    });
  }
  return inTime(out);
}
const inTime = (rows: readonly Row[]): Row[] => rows.map((r, i) => ({ r, i, at: reach(r) })).sort((a, b) =>
  (a.at ? 0 : 1) - (b.at ? 0 : 1) || (a.at && b.at ? a.at.from - b.at.from || a.at.to - b.at.to : 0) || a.i - b.i).map((x) => x.r);

/** Late: its last day is over and it is not done. A card with only a start is never late. */
export const isLate = (r: Row, today: string): boolean => !r.done && r.end !== null && r.end < today;

/** What a card starts with when it is put on the timeline: who and when, as its words say. A card without a name suggests nobody. */
export function newWhen(id: string, card: Pick<Card, "text" | "by" | "at">, people: readonly Person[], me: Person, now: number): When {
  return { t: "when", card: id, start: null, end: dueOf(card, dayOf(now)), who: guessOwner(card.text, people, card.by ?? null), by: me, at: now };
}
/** What a card's dates say of who and when, for a task or an action item made from it; nothing while it has neither. */
export function saidBy(when: When | undefined): { owner: Person | null; due: string | null } | undefined {
  return when && !when.off && (when.end || when.who) ? { owner: when.who, due: when.end } : undefined;
}

// ------------------------------------------------------------------ groups

export type By = "when" | "who" | "lane";
export const BY: readonly { value: By; label: string }[] = [{ value: "when", label: "By date" }, { value: "who", label: "By person" }, { value: "lane", label: "By lane" }];
export interface Group { key: string; title: string; who?: Person | null; rows: Row[] }
export const NOBODY_YET = "No one yet";
/** The dated cards in groups; one group without a title when they go by date. This person comes first, and cards nobody has come last. */
export function groupsOf(rows: readonly Row[], by: By, me: string): Group[] {
  const dated = rows.filter((r) => reach(r));
  if (by === "when") return dated.length ? [{ key: "all", title: "", rows: dated }] : [];
  const out = new Map<string, Group>();
  for (const r of dated) {
    const key = by === "lane" ? r.lane : r.who ? r.who.id || r.who.name : "";
    const g = out.get(key) ?? { key: `${by}:${key}`, title: by === "lane" ? r.laneTitle : !r.who ? NOBODY_YET : r.who.id === me ? "You" : r.who.name, ...(by === "who" ? { who: r.who } : {}), rows: [] };
    g.rows.push(r);
    out.set(key, g);
  }
  const list = [...out.values()];
  if (by === "lane") return list;
  return list.sort((a, b) => (a.who ? 0 : 1) - (b.who ? 0 : 1) || (a.who?.id === me ? 0 : 1) - (b.who?.id === me ? 0 : 1) || a.title.localeCompare(b.title));
}

/** A colour for each person on it, by name: the one they have here, else one of the others that nobody on it has yet, so two people
 *  are told apart while there are colours left. */
export function coloursOf(rows: readonly Row[], here: ReadonlyMap<string, number>): Map<string, number> {
  const names = [...new Set(rows.flatMap((r) => (r.who ? [r.who.name.trim()] : [])))].sort(), out = new Map<string, number>(here), used = new Set(names.flatMap((n) => here.get(n) ?? []));
  for (const n of names) {
    if (out.has(n)) continue;
    let hue = [...n].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7) % HUES;
    for (let i = 0; i < HUES && used.has(hue); i++) hue = (hue + 3) % HUES;
    out.set(n, hue);
    used.add(hue);
  }
  return out;
}
/** The kit's colours for people. */
const HUES = 8;

// ------------------------------------------------------------------ the days across

export type Zoom = "days" | "weeks" | "months";
export const ZOOMS: readonly { value: Zoom; label: string }[] = [{ value: "days", label: "Days" }, { value: "weeks", label: "Weeks" }, { value: "months", label: "Months" }];
export const DAY_PX: Record<Zoom, number> = { days: 44, weeks: 22, months: 8 };
/** The most days drawn; a date further off is at the edge, and its words still say it. */
export const DAYS_MAX = 800;
export interface Days { first: number; count: number }
/** The days to draw: whole weeks around every date and today, with room after the last one to drag into, and at least `least` of them. */
export function daysFor(rows: readonly Row[], today: string, least = 0): Days {
  const now = dayNo(today), all = rows.flatMap((r) => { const x = reach(r); return x ? [x.from, x.to] : []; });
  const near = all.filter((n) => Math.abs(n - now) < DAYS_MAX / 2);
  let first = Math.min(now - 7, ...near.map((n) => n - 7)), last = Math.max(now + 21, ...near.map((n) => n + 21));
  first -= weekdayNo(first);
  last += 6 - weekdayNo(last);
  if (last - first + 1 < least) last = first + Math.ceil(least / 7) * 7 - 1;
  return { first, count: Math.min(last - first + 1, DAYS_MAX) };
}
/** The months the days run through, each with its first day drawn and how many of them. */
export function monthsIn(d: Days, locale?: string): { at: number; days: number; label: string }[] {
  const out: { at: number; days: number; label: string; key: string }[] = [], year = new Date().getFullYear();
  for (let i = 0; i < d.count; i++) {
    const day = dayAt(d.first + i), key = day.slice(0, 7), last = out[out.length - 1];
    if (last?.key === key) { last.days++; continue; }
    const [y, m] = parts(day);
    out.push({ at: i, days: 1, key, label: new Date(y, m - 1, 1, 12).toLocaleDateString(locale, { month: "long", ...(y === year ? {} : { year: "numeric" }) }) });
  }
  return out.map(({ at, days, label }) => ({ at, days, label }));
}

// ------------------------------------------------------------------ words

/** "6 cards, 2 without a date, 1 late". */
export function timelineTally(rows: readonly Row[], today: string): string {
  const none = rows.filter((r) => !reach(r)).length, late = rows.filter((r) => isLate(r, today)).length;
  return [rows.length === 1 ? "1 card" : `${rows.length} cards`, none ? `${none} without a date` : "", late ? `${late} late` : ""].filter(Boolean).join(", ");
}
const who = (r: Row): string => r.who?.name ?? NOBODY_YET;
/** The timeline as text: a line for each card, in the order of the days, then what has no date. Names, never "You": it is read by people who were not there. */
export function timelineText(rows: readonly Row[], locale?: string): string {
  if (!rows.length) return "";
  const dated = rows.filter((r) => reach(r)), none = rows.filter((r) => !reach(r));
  const line = (r: Row, day = true) => `- ${day ? `${spanWords(r, locale)}: ` : ""}${oneLine(r.text, 300) || "A card"} (${[who(r), r.done ? "done" : r.column ?? ""].filter(Boolean).join(", ")})`;
  return `\n## Timeline\n\n${[...dated.map((r) => line(r)), ...(none.length ? [...(dated.length ? ["", "No date yet:", ""] : ["No date yet:", ""]), ...none.map((r) => line(r, false))] : [])].join("\n")}\n`;
}
/** The rows a summary or a report tells of beside the actions, which say who and when themselves: only once somebody put a card on the
 *  timeline or gave one a start. */
export const worthTelling = (rows: readonly Row[]): readonly Row[] => (rows.some((r) => r.chosen) ? rows : []);

/** Said to a screen reader for a bar: what, when, who and how it stands. */
export function rowLabel(r: Row, today: string, me: string): string {
  const x = reach(r);
  return [oneLine(r.text, 120), x ? spanWords(r) : "No date yet", x && x.to > x.from ? daysText(x.to - x.from + 1) : "", r.who ? (r.who.id === me ? "You" : r.who.name) : NOBODY_YET, r.done ? "Done" : isLate(r, today) ? "Late" : r.column ?? ""].filter(Boolean).join(". ");
}
export { isDay };
