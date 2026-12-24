// Today across your workspaces, on the home page (labs.acrossDay): what is left of today in each workspace, on one line of hours, and
// which events are at the same time. Pure: acrossDayStore.ts reads, frame/HomeAcross.tsx draws.
//
// What apps answer is checked field by field: titles are other people's words, so they are one cut line of plain text. A workspace that
// did not answer is never drawn as free: it keeps what it last said today and says that it could not be read. An event that Schedule says
// is not the person's is left out, as in "What is on my day?" (dayGlance.ts), so it is never called a clash.
import type { Context, ContextsTree } from "@mini/types";
import { plainName } from "@mini/types/projectNames";
import { dateWords } from "./dateWords";
import { addDays, atMinute, startOfDay } from "./quickAdd";
import { orderedWorkspaces } from "./workspaceStepModel";

const MINUTE = 60_000, HOUR = 60 * MINUTE;
export const LANES_MAX = 6;
export const ROWS_MAX = 6;
/** Lines of words about clashes before "1 more clash". */
export const CLASHES_MAX = 2;
const CLASH_LEAST_MS = 5 * MINUTE;
const DAY_END = 18 * 60;
/** Late in the evening the line still has this much on it. */
const LEAST_MS = 3 * HOUR;

// ---------------------------------------------------------------- which workspaces

export interface Place { key: string; context: Context; name: string; /** The one in front. */ here: boolean }

/** The one in front first, then the switcher's order. In front it is the place the window is in, so a project when it is in one. */
export function placesOf(tree: ContextsTree | null | undefined, active: Context | null | undefined): { places: Place[]; more: number } {
  const all = orderedWorkspaces(tree).map(({ context, label }): Place => {
    const here = context.workspace === active?.workspace, at = here && active ? active : context;
    return { key: `${at.workspace}|${at.project ?? ""}`, context: at, name: plainName(label, 60) || "Workspace", here };
  });
  all.sort((a, b) => Number(b.here) - Number(a.here));
  return { places: all.slice(0, LANES_MAX), more: Math.max(0, all.length - LANES_MAX) };
}

// ---------------------------------------------------------------- what the apps answer

export interface DayEvent { /** Empty for a private event: only its time is known. */ id: string; title: string; start: number; end: number; allDay: boolean; /** The day it starts on, as Schedule names it. */ day: string }
export interface DayEvents { events: DayEvent[]; /** Schedule says it could not give them all. */ partial: boolean }
/** One app's answer. `none`: the workspace does not have the app. `failed`: it did not answer, or not in a way that reads. */
export type Got<T> = T | "none" | "failed";
export interface Reading { events: Got<DayEvents>; tasks: Got<number> }

type Row = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const row = (v: unknown): Row => (v && typeof v === "object" ? (v as Row) : {});
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => !!x && typeof x === "object") : []);

/** `schedule.events.list.v1` for the day of `now`. Its times are local ones without a zone, so they are this computer's. */
export function readDay(out: unknown, now: number): Got<DayEvents> {
  const o = row(out), from = startOfDay(now), to = addDays(from, 1);
  if (!Array.isArray(o.events) || str(o.problem)) return "failed";
  const events = rows(o.events).slice(0, 200).flatMap((e): DayEvent[] => {
    const start = Date.parse(str(e.start)), end = Date.parse(str(e.end));
    if (!Number.isFinite(start) || !(end > start) || end <= from || start >= to || e.yours === false) return [];
    const busy = e.busy === true || e.redacted === true;
    return [{ id: busy ? "" : str(e.id), title: busy ? "Busy" : plainName(e.title) || "An event", start, end, allDay: start <= from && end >= to, day: str(e.day) || str(e.start).slice(0, 10) }];
  });
  return { events: events.sort((a, b) => a.start - b.start || a.end - b.end), partial: o.truncated === true || o.incomplete === true };
}

/** `teamboard.tasks.list.v1`: how many are due today or late, and open. Done is what Board calls done: the reviewed board's own column, else the last one. A task whose column is not known is not counted. */
export function readDue(out: unknown, today: string): Got<number> {
  const o = row(out), board = row(o.board);
  if (!Array.isArray(o.tasks)) return "failed";
  const done = str(board.doneColumn) || str(rows(board.columns).at(-1)?.id);
  return rows(o.tasks).filter((t) => {
    const due = /^\d{4}-\d{2}-\d{2}/.exec(str(t.due))?.[0], column = str(t.columnId);
    return !!due && due <= today && !!done && !!column && column !== done;
  }).length;
}

/** What is known of a workspace's day, kept for the session in memory only. */
export interface Held extends DayEvents { today: string; tasks: number; schedule: "ok" | "none" | "failed"; board: "ok" | "none" | "failed" }

/** The last answer with a new reading on it: what did not answer keeps what it said earlier today. */
export function hold(last: Held | undefined, r: Reading, today: string): Held {
  const was = last?.today === today ? last : undefined;
  const day = typeof r.events === "object" ? r.events : r.events === "failed" && was ? was : { events: [], partial: false };
  return {
    today, events: day.events, partial: day.partial, schedule: typeof r.events === "object" ? "ok" : r.events,
    tasks: typeof r.tasks === "number" ? r.tasks : r.tasks === "failed" && was ? was.tasks : 0, board: typeof r.tasks === "number" ? "ok" : r.tasks,
  };
}

// ---------------------------------------------------------------- the lanes

export interface Lane { place: Place; /** With a time, not over yet. */ events: DayEvent[]; allDay: DayEvent[]; tasks: number; /** What could not be read, in words. */ note: string; /** Schedule answered: an empty lane is a free one. */ sure: boolean }

/** A lane for each workspace that has answered or failed to today, and has Schedule or a board with something due. */
export function lanesOf(places: readonly Place[], held: ReadonlyMap<string, Held>, now: number, today: string): Lane[] {
  return places.flatMap((place) => {
    const h = held.get(place.key);
    if (!h || h.today !== today || (h.schedule === "none" && h.board !== "failed" && !h.tasks)) return [];
    const left = h.events.filter((e) => e.end > now);
    const note = h.schedule === "failed" ? "Couldn't be read just now" : h.board === "failed" ? "Tasks couldn't be read just now" : h.partial ? "Some events may be missing" : "";
    return [{ place, events: left.filter((e) => !e.allDay), allDay: left.filter((e) => e.allDay), tasks: h.tasks, note, sure: h.schedule === "ok" && !h.partial }];
  });
}
/** Only news from another workspace is worth the space: the one in front has its own Schedule. */
export const worthShowing = (lanes: readonly Lane[]): boolean => lanes.some((l) => !l.place.here && (l.events.length > 0 || l.allDay.length > 0 || l.tasks > 0));

// ---------------------------------------------------------------- the line of hours

export interface Axis { from: number; to: number }
/** From this hour to the end of the last event or 6 PM, on the hour, and at most to midnight. */
export function axisOf(lanes: readonly Lane[], now: number): Axis {
  const day = startOfDay(now), midnight = addDays(day, 1), from = atMinute(day, new Date(now).getHours() * 60);
  const last = Math.max(atMinute(day, DAY_END), from + LEAST_MS, ...lanes.flatMap((l) => l.events.map((e) => e.end)));
  return { from, to: Math.min(midnight, from + Math.ceil((last - from) / HOUR) * HOUR) };
}
/** Where a time stands on the line, 0 to 1. */
export const at = (a: Axis, t: number): number => Math.min(1, Math.max(0, (t - a.from) / (a.to - a.from)));

/** The hours written above it: every one, or every second or third when they would touch (`px`: the line's width, `least`: what one needs). */
export function hourMarks(a: Axis, px: number, least: number): number[] {
  const hours = Math.round((a.to - a.from) / HOUR), step = [1, 2, 3].find((s) => (px / hours) * s >= least) ?? 3;
  return Array.from({ length: Math.ceil(hours / step) }, (_, i) => a.from + i * step * HOUR);
}

export interface Block { event: DayEvent; /** Where it starts and how wide it is, 0 to 1. */ x: number; w: number; /** How far its title may run, to the next one on its line. */ room: number; /** The line it is on: what overlaps goes under. */ line: number }
/** A lane's events by their times. None is narrower than `least` (0 to 1), and none lies on another. */
export function blocksOf(events: readonly DayEvent[], a: Axis, least: number): Block[] {
  const ends: number[] = [];
  const blocks = events.map((event) => {
    const w = Math.min(1, Math.max(at(a, event.end) - at(a, event.start), least)), x = Math.min(at(a, event.start), 1 - w);
    let line = ends.findIndex((end) => end <= x + 1e-6);
    if (line < 0) line = ends.length;
    ends[line] = x + w;
    return { event, x, w, line };
  });
  return blocks.map((b) => ({ ...b, room: Math.min(1, ...blocks.filter((o) => o.line === b.line && o.x > b.x).map((o) => o.x)) - b.x }));
}

// ---------------------------------------------------------------- clashes

export interface Side { event: DayEvent; name: string }
export interface Clash { a: Side; b: Side; from: number; to: number }
/** Events of different workspaces that are on together for five minutes or more from now on, the soonest first. */
export function clashesOf(lanes: readonly Lane[], now: number): Clash[] {
  const out: Clash[] = [];
  for (const [i, la] of lanes.entries()) for (const lb of lanes.slice(i + 1)) for (const x of la.events) for (const y of lb.events) {
    const from = Math.max(x.start, y.start), to = Math.min(x.end, y.end);
    if (to - Math.max(from, now) < CLASH_LEAST_MS) continue;
    const a = { event: x, name: la.place.name }, b = { event: y, name: lb.place.name };
    out.push(y.start < x.start ? { a: b, b: a, from, to } : { a, b, from, to });
  }
  return out.sort((p, q) => p.from - q.from || p.to - q.to);
}

// ---------------------------------------------------------------- words

export const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
export const hourWords = dateWords({ hour: "numeric" }, true);
const named = (s: Side) => `${s.event.title} in ${s.name}`;

export function clashWords({ a, b, from, to }: Clash, now: number): string {
  if (a.event.start === b.event.start) return `${named(a)} and ${named(b)} are both at ${clock(a.event.start)}.`;
  return `${named(a)} and ${named(b)} overlap ${from <= now ? "" : `from ${clock(from)} `}${from <= now ? "until" : "to"} ${clock(to)}.`;
}
export const moreClashes = (n: number): string => (n === 1 ? "1 more clash" : `${n} more clashes`);
/** What an event is on together with, for its own row: "Overlaps with Dentist in Personal", or nothing. */
export function overlapWords(event: DayEvent, clashes: readonly Clash[]): string {
  const others = clashes.flatMap((c) => (c.a.event === event ? [named(c.b)] : c.b.event === event ? [named(c.a)] : []));
  return others.length ? `Overlaps with ${others[0]}${others.length > 1 ? ` and ${others.length - 1} more` : ""}` : "";
}
export const eventWords = (event: DayEvent, name: string, overlaps: string): string =>
  `${event.title}, ${event.allDay ? "all day" : `${clock(event.start)} to ${clock(event.end)}`}, ${name}${overlaps ? `. ${overlaps}` : ""}`;
export const dueWords = (n: number): string => (n === 1 ? "1 task due" : `${n} tasks due`);
export const moreWorkspaces = (n: number): string => (n === 1 ? "And 1 more workspace" : `And ${n} more workspaces`);

/** Every lane's events in one list for a narrow pane: all day first, then by the clock. */
export const mergedRows = (lanes: readonly Lane[]): { lane: Lane; event: DayEvent }[] =>
  lanes.flatMap((lane) => [...lane.allDay, ...lane.events].map((event) => ({ lane, event }))).sort((p, q) => Number(q.event.allDay) - Number(p.event.allDay) || p.event.start - q.event.start);
