// Focus fits between your meetings: what is next on the person's Schedule today, and what that means for a block or a break.
// Pure, and read only: NextEventView.tsx asks Schedule and draws the one line. Schedule's own answer decides what may be
// said: an Only me event comes with its title unless the person turned that off in Schedule's settings, when it is a busy
// block with no title, and an event it cannot tell is theirs is called the team's.

/** The day with its titles, which Schedule gives to Mini's own screens only. */
export const DAY_ACTION = "schedule.day.v1";
/** What a Schedule without it answers to any app: an Only me event is a busy block there. */
export const EVENTS_ACTION = "schedule.events.list.v1";
const MIN = 60_000;
/** How far ahead the idle screen looks. */
export const AHEAD_MS = 180 * MIN;
/** How long before an event a block set by it ends. */
export const LEAD_MIN = 5;
/** The lengths a block set by an event may have. */
const UNTIL_MIN = 10, UNTIL_MAX = 180;
const TITLE_MAX = 60;
const DAY_MS = 24 * 60 * MIN;
/** Schedule's kind for time the person set aside to work. */
const WORK_KIND = "build";

/**
 * `title` is "" for one whose words Schedule keeps to itself. `team`: on a shared schedule, and not known to be the person's.
 * `until`: when something they are taken up with ends. Left out for time set aside to work, which is what a block is for, and for
 * one as long as a day, which nobody sits in. `movable`: a block of the person's own that Schedule offers to move along with
 * the rest of the day (its Labs).
 */
export interface DayEvent { title: string; start: number; team: boolean; until?: number; movable?: true }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** One line without control or direction-changing characters, cut and never half a character. */
export function lineOf(v: unknown): string {
  const chars = [...(typeof v === "string" ? v : "").replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()];
  return chars.length <= TITLE_MAX ? chars.join("") : `${chars.slice(0, TITLE_MAX - 1).join("").trimEnd()}…`;
}

/** `YYYY-MM-DDTHH:mm`, local time, in ms; null for anything else. */
export function localTime(v: unknown): number | null {
  const m = typeof v === "string" ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v) : null;
  if (!m) return null;
  const [y = 0, mo = 0, d = 0, h = 0, mi = 0] = m.slice(1).map(Number);
  const at = new Date(y, mo - 1, d, h, mi);
  return at.getMonth() === mo - 1 && at.getDate() === d && h < 24 && mi < 60 ? at.getTime() : null;
}

/** From midnight to midnight, as Schedule keeps whole days: a birthday, a trip. It has no hour, so it is in the way of none. A day of 23 hours is one too. */
export function isWholeDays(start: number, end: number): boolean {
  const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0) === ms;
  return end > start && midnight(start) && midnight(end);
}

/** The day to ask Schedule for, as it wants it. With `until`, up to the day of that: a block started at 23:40 runs into a call at 0:15. */
export function askFor(now: number, until = now): { from: string; to: string; limit: number } {
  const day = (ms: number) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  return { from: day(now), to: day(until), limit: 100 };
}

/**
 * The events in Schedule's answer, soonest first. `shared`: the workspace has other people, so an event with no word on whose
 * it is may be anyone's. One Schedule says is not the person's is left out, and so are whole days. Anything that is not an event is dropped.
 */
export function eventsOf(answer: unknown, shared: boolean): DayEvent[] {
  const list = rec(answer)?.events;
  if (!Array.isArray(list)) return [];
  return list.flatMap((x): DayEvent[] => {
    const e = rec(x), start = localTime(e?.start);
    // `mine` in the day, `yours` in the list: the same word on whose it is.
    const own = e?.mine ?? e?.yours;
    const end = localTime(e?.end);
    if (!e || start === null || own === false || (end !== null && isWholeDays(start, end))) return [];
    const busy = e.busy === true, taken = end !== null && end > start && end - start < DAY_MS && e.kind !== WORK_KIND;
    return [{ title: busy ? "" : lineOf(e.title), start, team: shared && !busy && own !== true, ...(taken ? { until: end } : {}), ...(e.movable === true ? { movable: true as const } : {}) }];
  }).sort((a, b) => a.start - b.start || Number(a.team) - Number(b.team) || Number(!a.title) - Number(!b.title));
}

/** The first event that runs at some point between `from` and `to`: the person's own before one that may be someone else's. `but` is no such event: the plan itself, kept free. */
export function clashOf(answer: unknown, shared: boolean, from: number, to: number, but?: { title: string; start: number }): DayEvent | undefined {
  const list = rec(answer)?.events;
  const during = (Array.isArray(list) ? list : []).filter((x) => {
    const start = localTime(rec(x)?.start), end = localTime(rec(x)?.end);
    return start !== null && start < to && Math.max(end ?? start, start + MIN) > from;
  });
  const found = eventsOf({ events: during }, shared).filter((e) => !(but && !e.team && e.start === but.start && e.title === lineOf(but.title)));
  return found.find((e) => !e.team) ?? found[0];
}

/** The first event still to start, at most `within` ms from now. */
export const nextOf = (events: readonly DayEvent[], now: number, within = Infinity): DayEvent | undefined =>
  events.find((e) => e.start > now && e.start - now <= within);

/**
 * What the person is in at `now`, the one that ends last when two overlap. Only what is theirs: an event of the team that may be
 * someone else's keeps nobody from a block.
 */
export function onNow(events: readonly DayEvent[], now: number): DayEvent & { until: number } | undefined {
  let found: DayEvent & { until: number } | undefined;
  for (const e of events) if (!e.team && e.until !== undefined && e.start <= now && e.until > now && (!found || e.until > found.until)) found = { ...e, until: e.until };
  return found;
}

/** When a block set by this event ends. */
export const untilTime = (e: DayEvent): number => e.start - LEAD_MIN * MIN;

/** The whole minutes that end at `untilTime`'s minute, or null when that is too short or too long for a block. */
export function untilMinutes(e: DayEvent, now: number): number | null {
  const n = Math.ceil((untilTime(e) - now) / MIN);
  return n >= UNTIL_MIN && n <= UNTIL_MAX ? n : null;
}

/** An end in the same minute as the start is not past it: a block has whole minutes, and one set to end at 3:00 ends some seconds after. */
const past = (end: number, start: number): boolean => Math.floor(end / MIN) > Math.floor(start / MIN);
/** Whether `minutes` from now goes past the start of the next event. */
export const runsInto = (e: DayEvent, minutes: number, now: number): boolean => past(now + minutes * MIN, e.start);

/** The event a block that ends at `deadline` would run into, and when the block can end instead: a minute from now at the least. */
export function cutShort(events: readonly DayEvent[], deadline: number, now: number): { event: DayEvent; endAt: number | null } | null {
  const event = nextOf(events, now);
  if (!event || !past(deadline, event.start)) return null;
  return { event, endAt: untilTime(event) - now >= MIN ? untilTime(event) : null };
}

// ------------------------------------------------------------------ the words

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** "in 43 minutes", "in 2 hours 5 minutes": whole minutes, as a clock on the wall would count them. */
export function inWords(ms: number): string {
  const all = Math.max(1, Math.ceil(ms / MIN)), h = Math.floor(all / 60), m = all % 60;
  return `in ${[h ? plural(h, "hour") : "", m ? plural(m, "minute") : ""].filter(Boolean).join(" ")}`;
}

/** An event whose words Schedule keeps to itself, inside a sentence. */
const SOMETHING = "something on your schedule";
const a = (n: number) => (n === 11 || n === 18 || String(n).startsWith("8") ? "An" : "A");

/** "Design review starts at 11:00", naming the team's schedule for one that may be someone else's. */
function starts(e: DayEvent, at: string): string {
  if (!e.title) return `${e.team ? "Something on the team schedule" : "Something on your schedule"} starts at ${at}`;
  return `${e.team ? "On the team schedule, " : ""}${e.title} starts at ${at}`;
}

/** The idle screen's one line while something is on: a block that ends before the next event would run over this one, so none is offered. */
export const onWords = (e: { title: string; until: number }, timeOf: (ms: number) => string): string => `${e.title || "Something on your schedule"} is on until ${timeOf(e.until)}.`;

/** The idle screen's one line: when the next event starts, or that a block of `minutes` would run into it. */
export function idleWords(e: DayEvent, minutes: number | null, now: number, timeOf: (ms: number) => string): string {
  const at = timeOf(e.start);
  if (minutes === null || !runsInto(e, minutes, now)) return `${starts(e, at)}, ${inWords(e.start - now)}.`;
  const what = e.title || (e.team ? "something" : SOMETHING);
  return `${a(minutes)} ${minutes} minute block would run into ${what} at ${at}${e.team ? ", on the team schedule" : ""}.`;
}

/** Before a block is planned for the time of an event. */
export const clashWords = (e: DayEvent, timeOf: (ms: number) => string): string =>
  e.team ? `${e.title || "Something"} is on the team schedule at ${timeOf(e.start)}.` : `You have ${e.title || SOMETHING} at ${timeOf(e.start)}.`;

export const runningWords = (e: DayEvent, timeOf: (ms: number) => string): string => `${starts(e, timeOf(e.start))}, before this block ends.`;

/** After a block was made to end sooner for the event that follows its new end. */
export const cutWords = (e: DayEvent | undefined): string => `Set to end ${e ? `before ${e.title || SOMETHING}` : "sooner"}.`;

/** The break lengths that end before the next event starts. */
export function breaksThatFit(lengths: readonly number[], events: readonly DayEvent[], now: number): number[] {
  const e = nextOf(events, now);
  return lengths.filter((n) => !e || !runsInto(e, n, now));
}
