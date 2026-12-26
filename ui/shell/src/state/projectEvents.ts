// Events in a project (Labs: Events in projects, `labs.projectEvents`; docs/design/projects.md, "Events"), the pure part: what Schedule
// says of when one is, in the few words a row has room for, and the order the rows stand in. What is asked, and when, is
// state/projectEventsStore.ts.
import { plainName } from "@mini/types/projectNames";
import { dateWords } from "./dateWords";
import { momentOf } from "./otherSchedules";
import { dayNumber, isEventId } from "./otherSchedulesMsg";
import { MAX_TITLE, type Project, type ProjectItem, SCHEDULE_APP } from "./projects";

/** When one event is, by its id (apps/schedule/src/eventWhen.ts). */
export const WHEN_ACTION = "schedule.event.when.v1";
/** At most this many events of one project are asked about. */
export const ASKED_MAX = 40;

export interface EventWhen { start: number; end: number; title?: string }
/** What is known of an event: when it is, that Schedule has it no more, or (null) nothing. */
export type Known = EventWhen | "gone" | null;

const time = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
/** Schedule's answer. One that does not read, or that could not look at everything, says nothing: a thing is never guessed to be gone. */
export function readWhen(out: unknown): Known {
  const o = out as { found?: unknown; incomplete?: unknown; start?: unknown; end?: unknown; title?: unknown } | null | undefined;
  if (o?.found === false) return o.incomplete === true ? null : "gone";
  if (o?.found !== true || !time(o.start) || !time(o.end) || o.end < o.start) return null;
  const title = typeof o.title === "string" ? plainName(o.title, MAX_TITLE) : "";
  return { start: o.start, end: o.end, ...(title ? { title } : {}) };
}

/** The project's events, the ones put in last first when there are more than are asked about. */
export const eventsOf = (p: Pick<Project, "items">): ProjectItem[] =>
  p.items.filter((i) => i.appId === SCHEDULE_APP).sort((a, b) => b.addedAt - a.addedAt).slice(0, ASKED_MAX);

// ---------------------------------------------------------------- what comes up on the schedule of a team's project

/** How many days ahead are looked at, and how many of the next events are shown. */
export const COMING_DAYS = 14, COMING_SHOWN = 3;
/** Kept beyond the ones shown, so that one that ends makes room for the next without a new question. */
const COMING_KEPT = 9;
export interface Coming { id: string; day: string; title: string; start: number; end: number }

const pad = (n: number) => String(n).padStart(2, "0");
/** The local days asked about, the first and the last. */
export function comingDays(now: number): { from: string; to: string } {
  const d = new Date(now), key = (n: number) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; };
  return { from: key(0), to: key(COMING_DAYS - 1) };
}
/**
 * The next events of an answer of `schedule.events.list.v1`, soonest first: title and times, nothing else of them. The person's own Only me events come
 * with every schedule of a workspace and are not the team project's, so they are left out. A series is there once, at its next time.
 */
export function readComing(out: unknown, now: number): Coming[] {
  const o = out as { events?: unknown; problem?: unknown } | null | undefined;
  if (!o || !Array.isArray(o.events) || o.problem !== undefined) return [];
  const seen = new Set<string>();
  return (o.events as unknown[]).flatMap((raw): Coming[] => {
    const e = (raw ?? {}) as Record<string, unknown>, start = momentOf(e.start), end = momentOf(e.end);
    if (e.private === true || e.busy === true || !isEventId(e.id) || typeof e.day !== "string" || dayNumber(e.day) === null || start === null || end === null || end <= Math.max(start, now)) return [];
    return [{ id: e.id, day: e.day, title: (typeof e.title === "string" && plainName(e.title, MAX_TITLE)) || "An event", start, end }];
  }).sort((a, b) => a.start - b.start).filter((e) => !seen.has(e.id) && !!seen.add(e.id)).slice(0, COMING_KEPT);
}

// ---------------------------------------------------------------- words

const clock = dateWords({ hour: "numeric", minute: "2-digit" }, true);
const hour = dateWords({ hour: "numeric" }, true);
const weekday = dateWords({ weekday: "short" });
const monthDay = dateWords({ month: "short", day: "numeric" });
const monthDayYear = dateWords({ month: "short", day: "numeric", year: "numeric" });
const DAY = 86_400_000;
const dayOf = (ms: number) => { const d = new Date(ms); return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY); };
const midnight = (ms: number) => { const d = new Date(ms); return d.getHours() === 0 && d.getMinutes() === 0; };
let short: boolean | undefined;
/** "2 PM", "2:30 PM"; where the day has 24 hours, always "14:00", since "14" alone reads as a number. */
function clockWords(ms: number): string {
  short ??= new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 === true;
  return short && new Date(ms).getMinutes() === 0 ? hour(ms) : clock(ms);
}
/** Further away than this, a day is said with its year. */
const SAME_YEAR = 300 * DAY;
const dateOf = (ms: number, now: number) => (Math.abs(ms - now) < SAME_YEAR ? monthDay : monthDayYear)(ms);

/** "Now", "2 PM" today, "Tomorrow 2 PM", "Thu 2 PM" within the week, "Jan 9" after it, "Was Dec 22" once it is over. Whole days have no hour. */
export function whenShort({ start, end }: Pick<EventWhen, "start" | "end">, now: number): string {
  if (end <= now) return `Was ${dateOf(start, now)}`;
  if (start <= now) return "Now";
  const days = dayOf(start) - dayOf(now), whole = midnight(start) && midnight(end);
  if (days === 0) return clockWords(start);
  if (days >= 7) return dateOf(start, now);
  const day = days === 1 ? "Tomorrow" : weekday(start);
  return whole ? day : `${day} ${clockWords(start)}`;
}

// ---------------------------------------------------------------- order

/** On or coming, then the ones without an answer, then the ones that are over, then the ones that are gone. */
const rank = (k: Known, now: number): number => (k === null ? 1 : k === "gone" ? 3 : k.end > now ? 0 : 2);
/** Soonest first and the past ones last, the latest of them first; what has no time keeps the order it came in. */
export function byWhen<T>(list: readonly T[], known: (x: T) => Known, now: number): T[] {
  return list.map((x) => ({ x, k: known(x) })).sort((a, b) => {
    const ra = rank(a.k, now), rb = rank(b.k, now);
    if (ra !== rb || a.k === null || b.k === null || a.k === "gone" || b.k === "gone") return ra - rb;
    return ra === 0 ? a.k.start - b.k.start : b.k.end - a.k.end;
  }).map(({ x }) => x);
}
