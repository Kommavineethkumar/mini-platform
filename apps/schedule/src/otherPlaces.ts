// Your events from other workspaces, beside this schedule's (Labs, core switch `labs.otherSchedules`; docs/design/other-schedules.md).
// The shell reads the person's other workspaces and tells this view what is theirs there (ui/shell/src/frame/otherScheduleFrames.ts):
// a title, two times and the place. This file reads that strictly, says which fall on a day, and finds what clashes. Pure.
//
// They are only ever drawn. Nothing here reaches a room, an export, a widget, an action or what others see: `stored` never holds them.
import { MINUTE, addDays, dayFromKey, dayKey, daysBetween, rangeLabel, startOfDay, type Span } from "./model";
import { clean } from "./reminders";

export interface Place { key: string; name: string; /** `#rrggbb`. */ color: string; kind: "personal" | "team"; state: "ok" | "unopened" | "unavailable" }
/** One event of another place, on the day it starts. `key` is its own among all of them. */
export interface AwayItem extends Span { key: string; id: string; day: string; title: string; onlyMe: boolean; place: Place }
export interface Others { places: readonly Place[]; items: readonly AwayItem[] }
export const NO_OTHERS: Others = { places: [], items: [] };

/** What the shell sends at most (ui/shell/src/state/otherSchedules.ts), and no more is read. */
export const PLACES_MAX = 24, EVENTS_MAX = 300, DAYS_MAX = 42;
const HEX = /^#[0-9a-f]{6}$/i, KEY = /^p[0-9a-f]{16}$/;
const STATES: readonly unknown[] = ["ok", "unopened", "unavailable"];
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);
const list = (v: unknown, max: number): Record<string, unknown>[] => (Array.isArray(v) ? v.slice(0, max).flatMap((x) => { const o = obj(x); return o ? [o] : []; }) : []);
const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

/** What the shell said. `{}` is nothing: the switch is off, or someone else may be looking. A part that does not read is left out. */
export function readOthers(args: unknown): Others {
  const places: Place[] = [], items: AwayItem[] = [];
  for (const p of list(obj(args)?.places, PLACES_MAX)) {
    const name = clean(p.name, 80);
    if (typeof p.key !== "string" || !KEY.test(p.key) || !name || typeof p.color !== "string" || !HEX.test(p.color) || !STATES.includes(p.state) || places.some((x) => x.key === p.key)) continue;
    const place: Place = { key: p.key, name, color: p.color.toLowerCase(), kind: p.kind === "personal" ? "personal" : "team", state: p.state as Place["state"] };
    places.push(place);
    const seen = new Set<string>();
    for (const e of list(p.events, EVENTS_MAX)) {
      const { id, day, start, end } = e;
      if (typeof id !== "string" || !id || id.length > 256 || typeof day !== "string" || dayFromKey(day) === null || !time(start) || !time(end) || end <= start) continue;
      const key = `${place.key}/${id}@${day}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({ key, id, day, start, end, title: clean(e.title, 120) || "An event", onlyMe: e.onlyMe === true, place });
    }
  }
  return { places, items: items.sort((a, b) => a.start - b.start || (a.key < b.key ? -1 : 1)) };
}

/** Those that take any of `span`. */
export const awayIn = (items: readonly AwayItem[], span: Span): AwayItem[] => items.filter((i) => i.start < span.end && i.end > span.start);
export const awayOnDay = (items: readonly AwayItem[], day: number): AwayItem[] => awayIn(items, { start: day, end: addDays(day, 1) });
/** The search in the header, over what is known of them. */
export const awayMatches = (i: AwayItem, q: string): boolean => [i.title, i.place.name].some((s) => s.toLowerCase().includes(q));

/**
 * The days to ask about: the ones on screen, and with them the ones a dialog looks at (`ahead`). Never more than `DAYS_MAX`: when both do
 * not fit, the ones the dialog looks at are asked until it closes.
 */
export function askDays(first: number, last: number, ahead: Span | null): { from: string; to: string } {
  const upTo = (from: number, to: number) => ({ from: dayKey(from), to: dayKey(Math.min(to, addDays(from, DAYS_MAX - 1))) });
  if (!ahead) return upTo(first, last);
  const start = startOfDay(ahead.start), end = startOfDay(ahead.end - 1), from = Math.min(first, start), to = Math.max(last, end);
  return daysBetween(from, to) < DAYS_MAX ? upTo(from, to) : upTo(start, end);
}

// ------------------------------------------------------------------ clashes

/** Something that takes the person's time. `where`: the other place it is in, null for this schedule. */
export interface Taken extends Span { key: string; title: string; where: string | null }
export interface Clash { a: Taken; b: Taken; /** When both began. */ at: number }
export const takenOf = (i: AwayItem): Taken => ({ key: i.key, title: i.title, where: i.place.name, start: i.start, end: i.end });

/** Longer than this is a day away or a trip: it says where someone is, not that they are in a meeting. */
const LONG = 12 * 60 * MINUTE;
const timed = (x: Span): boolean => x.end - x.start <= LONG;
const together = (a: Span, b: Span): boolean => Math.min(a.end, b.end) - Math.max(a.start, b.start) >= MINUTE;
/** The same thing kept in two places is not in its own way. */
const sameThing = (a: Taken, b: Taken): boolean => a.start === b.start && a.end === b.end && a.title.toLowerCase() === b.title.toLowerCase();

/** Two things at once, one of them at least in another place, that are not over yet: soonest first. */
export function clashesOf(here: readonly Taken[], away: readonly Taken[], now: number): Clash[] {
  const all = [...here, ...away].filter((x) => timed(x) && x.end > now).sort((a, b) => a.start - b.start || (a.key < b.key ? -1 : 1));
  const out: Clash[] = [];
  all.forEach((a, i) => {
    for (let j = i + 1; j < all.length; j++) {
      const b = all[j];
      if (!b || b.start >= a.end) break;
      if ((a.where !== null || b.where !== null) && a.key !== b.key && together(a, b) && !sameThing(a, b) && Math.min(a.end, b.end) > now) out.push({ a, b, at: b.start });
    }
  });
  return out.sort((x, y) => x.at - y.at);
}

const more = (n: number): string => (n > 0 ? `, and ${n} more` : "");
const placed = (x: Taken): string => (x.where === null ? "here" : `in ${x.where}`);
/** "Clashes with Dentist in Personal, 3 – 4 PM", for each thing that clashes, by its key. */
export function clashWords(clashes: readonly Clash[], hour12: boolean): Map<string, string> {
  const others = new Map<string, Taken[]>();
  for (const { a, b } of clashes) for (const [x, y] of [[a, b], [b, a]] as const) others.set(x.key, [...(others.get(x.key) ?? []), y]);
  return new Map([...others].flatMap(([key, [first, ...rest]]) => (first ? [[key, `Clashes with ${first.title} ${placed(first)}, ${rangeLabel(first.start, first.end, hour12)}${more(rest.length)}`]] : [])));
}
/** "You have Dentist in Personal then, 3 – 4 PM.", for a time that is being looked at or chosen. Null when nothing is in the way. */
export function thenSaid(span: Span & { title: string }, items: readonly AwayItem[], hour12: boolean): string | null {
  const me: Taken = { ...span, key: "", where: null };
  const [first, ...rest] = timed(span) ? items.map(takenOf).filter((x) => timed(x) && together(x, me) && !sameThing(x, me)) : [];
  return first ? `You have ${first.title} ${placed(first)} then, ${rangeLabel(first.start, first.end, hour12)}${more(rest.length)}.` : null;
}

/** Said where open times are offered (Find a time, Copy my free times): only that they are left out, never by what. */
export const LEFT_OUT = "Times your events in other workspaces take are left out.";

/** The button that goes from one clash to the next: "2 clashes this week". `current`: today is among the days shown. */
export function clashCount(n: number, period: "day" | "week" | "month", current: boolean): string {
  const when = period === "day" ? (current ? "today" : "this day") : current ? `this ${period}` : `in the ${period} shown`;
  return `${n} ${n === 1 ? "clash" : "clashes"} ${when}`;
}

// ------------------------------------------------------------------ what the person hid

/** Where the hidden places are kept on this device: their keys, which say nothing of what they are. */
export const HIDDEN_KEY = "schedule.places.hidden.v1";
export const readHidden = (v: unknown): ReadonlySet<string> => new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string" && KEY.test(k)).slice(-100) : []);
