// "Plan time": setting an hour aside on the person's own Schedule for something in another app (a task on Board, a shape on Canvas),
// without leaving that app. The pure part both share: what is asked of Schedule, how its answers are read, and the words. The panel
// is planTime.tsx. No imports, so an app can use it in its worker and test it without a host (`@mini/kit/src/planTimeModel`).
//
// An app asks for three things, all by action: open times (`schedule.time.open.v1`, times only), one Only me event for the thing
// (`schedule.event.create.v1` with `about`), and when it is planned (`schedule.about.list.v1`, answered to that app alone). A planned
// time is never copied into the app: it is read from Schedule each time, so it cannot go out of date.

const DAY = 86_400_000;
/** The order of a date where the person is (`homeDates` of @mini/types/region, which this file does not import). */
const home = (): string | undefined => (globalThis as { miniHome?: { dates: string } }).miniHome?.dates;
/** `YYYY-MM-DD` on this device's calendar. */
export function dayString(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
const utcDay = (day: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
/** Whole days from `today` to `day`; null when either is not a date. */
function daysUntil(day: string, today: string): number | null {
  const to = utcDay(day), from = utcDay(today);
  return to === null || from === null ? null : Math.round((to - from) / DAY);
}
const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions): string => new Date(utcDay(day) ?? 0).toLocaleDateString(home() ?? "en-US", { ...opts, timeZone: "UTC" });

export const SCHEDULE_APP = "dev.mini.schedule";
export const OPEN_TIME = "schedule.time.open.v1";
export const ADD_EVENT = "schedule.event.create.v1";
export const UNDO_EVENT = "schedule.event.undo.v1";
export const PLANNED = "schedule.about.list.v1";
/** All of them, or no control: an older Schedule has only the second. */
const NEEDED = [OPEN_TIME, ADD_EVENT, UNDO_EVENT, PLANNED];

export const LENGTHS = ["30", "60", "120"] as const;
export type Length = (typeof LENGTHS)[number];
export const LENGTH_LABEL: Record<Length, string> = { "30": "30 min", "60": "1 hour", "120": "2 hours" };
export const readLength = (v: unknown): Length => LENGTHS.find((l) => l === v) ?? "60";

/** How many times are offered at once. */
export const OFFERED = 4;

const rec = (x: unknown): Record<string, unknown> => (typeof x === "object" && x !== null && !Array.isArray(x) ? x as Record<string, unknown> : {});

/** Whether this Schedule can do it, from the host's list of actions. */
export function canPlan(listing: unknown): boolean {
  const { actions } = rec(listing);
  if (!Array.isArray(actions)) return false;
  const here = new Set(actions.map((a) => rec(a).id));
  return NEEDED.every((id) => here.has(id));
}

/** A time on this device's clock: the day (`YYYY-MM-DD`), its start and end as instants, and the start as Schedule wrote it. */
export interface Slot { day: string; stamp: string; start: number; end: number }

const STAMP = /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;
function instant(x: unknown): number | null {
  const m = typeof x === "string" ? STAMP.exec(x) : null;
  if (!m) return null;
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  return at.getMonth() === Number(m[2]) - 1 && at.getDate() === Number(m[3]) ? at.getTime() : null;
}
/** The time in one row of an answer of Schedule's, or null when it is not one. */
export function slotOf(x: unknown): Slot | null {
  const { start: from, end: to } = rec(x);
  const start = instant(from), end = instant(to);
  return start !== null && end !== null && end > start ? { day: dayString(new Date(start)), stamp: from as string, start, end } : null;
}

/** The open times in Schedule's answer, or null when it did not give any answer that can be used. */
export function readTimes(out: unknown, now: number): Slot[] | null {
  const { times, problem } = rec(out);
  if (!Array.isArray(times) || problem !== undefined) return null;
  return times.map(slotOf).filter((s): s is Slot => s !== null && s.start >= now - 60_000).slice(0, OFFERED);
}

export interface PlannedSlot extends Slot { eventId: string }
/** When this task is planned, soonest first: only events that have not ended. */
export function readPlanned(out: unknown, taskId: string, now: number): PlannedSlot[] {
  const { events } = rec(out);
  return (Array.isArray(events) ? events : []).flatMap((e): PlannedSlot[] => {
    const { task, eventId } = rec(e);
    const slot = slotOf(e);
    return slot && task === taskId && typeof eventId === "string" && eventId && slot.end > now ? [{ ...slot, eventId }] : [];
  }).sort((a, b) => a.start - b.start);
}

// ------------------------------------------------------------------ what is asked

/** What the time is for: the app's own id for it (one line, no spaces, at most 200 characters) and its words. `project`: the id of the project a task is in, "" for the workspace's own board; left out where there are no projects. */
export interface PlanFor { id: string; title: string; project?: string }

/** An event's title holds 120 characters and a task's holds more. Never ends on half of a character. */
const TITLE_MAX = 120;
export const eventTitle = (title: string): string => title.replace(/\s+/g, " ").trim().slice(0, TITLE_MAX).replace(/[\ud800-\udbff]$/, "") || "Planned task";

const aboutOf = (app: string, t: PlanFor) => ({ app, task: t.id, title: eventTitle(t.title), ...(t.project === undefined ? {} : { project: t.project }) });

/** What Schedule is given: the title, the time and which thing of `app` it is for, and nothing else. */
export const planInput = (app: string, t: PlanFor, s: Slot) =>
  ({ title: eventTitle(t.title), date: s.stamp.slice(0, 10), time: s.stamp.slice(11), minutes: Math.round((s.end - s.start) / 60_000), about: aboutOf(app, t) });

/** Schedule, on the day of a planned time. `at` keeps a restored window from asking again. */
export const openDay = (day: string, now: number) => ({ app: SCHEDULE_APP, view: "main", params: { day, at: now } });
/** Schedule's New event form, filled in and not saved, at the first open time when there is one. */
export const planForm = (app: string, t: PlanFor, length: Length, first: Slot | undefined, now: number) =>
  ({ app: SCHEDULE_APP, view: "main", params: { planFor: { ...aboutOf(app, t), minutes: Number(length), ...(first ? { start: first.stamp } : {}) }, at: now } });

// ------------------------------------------------------------------ words

/** "2:00 – 3:00 PM". */
export function clockWords(s: Pick<Slot, "start" | "end">): string {
  const f = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: localeHour12() });
  return f.formatRange(s.start, s.end).replace(/[\u2009\u202f\u00a0]/g, " ").replace(/\s*[–-]\s*/, " – ");
}
export function localeHour12(): boolean {
  try { return new Intl.DateTimeFormat(undefined, { hour: "numeric" }).resolvedOptions().hour12 ?? true; } catch { return true; }
}

/** "Today", "Tomorrow", "Fri", or "Fri, Jan 9," a week or more away. */
export function dayWord(day: string, today: string): string {
  const away = daysUntil(day, today) ?? 0;
  if (away === 0) return "Today";
  if (away === 1) return "Tomorrow";
  return away < 7 ? dayLabel(day, { weekday: "short" }) : `${dayLabel(day, { weekday: "short", month: "short", day: "numeric" })},`;
}

/** "Today 2:00 – 3:00 PM". */
export const slotWords = (s: Slot, today: string): string => `${dayWord(s.day, today)} ${clockWords(s)}`;
/** Its start alone: "2:00 PM". */
export const startClock = (s: Slot): string =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", hour12: localeHour12() }).format(s.start).replace(/[\u2009\u202f\u00a0]/g, " ");

export interface Offer { /** Times up to the end of the due day (every time, when there is no due date ahead). */ first: Slot[]; /** Times after it. */ later: Slot[]; /** Said above `later`. */ said: string }

/**
 * The times as they are offered. While the due date is still ahead, what is open before it goes first; when nothing is, that is
 * said and only the first time after it is offered. An overdue task has no "before" left, so its times are simply the next ones.
 */
export function offerOf(times: readonly Slot[], due: string, today: string): Offer {
  const away = daysUntil(due, today);
  if (away === null || away < 0) return { first: [...times], later: [], said: "" };
  const first = times.filter((s) => s.day <= due), later = times.filter((s) => s.day > due);
  if (first.length) return { first, later, said: later.length ? "After the due date" : "" };
  const word = away === 0 ? "today" : away === 1 ? "tomorrow" : dayLabel(due, { weekday: "short", month: "short", day: "numeric" });
  return { first, later: later.slice(0, 1), said: later.length ? `Nothing is open before it is due (${word}). The first open time after that:` : "" };
}
