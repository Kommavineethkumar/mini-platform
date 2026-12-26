// "When am I free?" as an action (schedule.time.open.v1): the next open times of a length, for an app that offers to set time
// aside (Board's "Plan time"). Pure: the worker reads the events and passes them in.
//
// A time is open by the rule Find a time, Hold focus time and Share when you are free already use (freeTime.ts): in working
// hours on a weekday, and no event this person hosts or is on, and none of their Only me events, takes any of it. The answer
// is times and nothing else: no title, no person and no word on why another time is left out.
//
// The person's own working hours (workHours.ts) count only for the person and for Board's "Plan time" (`asksForOwnTimes`).
// Anyone else, an assistant among them, is answered by the common hours, as before.
//
// An ask can name the hours it is about (`after`, `before`, `weekends`), for a time that is not work, such as a call with a friend.
import { localStamp } from "./agentEvents";
import { spacedTimes, takesTimeOf } from "./freeTime";
import { DAY_MINUTES, MINUTE, addDays, dayFromKey, daysBetween, expandEvents, startOfDay, type Person, type Stored } from "./model";
import { NO_WAYS, wayFor, withTravel, type Ways } from "./travel";
import { COMMON, usualOf, type WorkHours } from "./workHours";

export const OPEN_TIME_ACTION = "schedule.time.open.v1";

/** How many days are looked through when nobody says, and at most; how many times come back when nobody says, and at most. */
export const DAYS = 28;
export const MAX_DAYS = 62;
export const LIMIT = 4;
export const MAX_LIMIT = 20;
/** The shortest and the longest time asked for, in minutes. The working day is ten hours long. */
export const SHORTEST = 5;
export const LONGEST = 600;

export interface OpenTimes {
  /** Local times, `YYYY-MM-DDTHH:mm`, soonest first. */
  times: { start: string; end: string }[];
  now: string;
  /** Some events could not be looked at, so a time here may be taken. */
  incomplete?: boolean;
  problem?: string;
}

const PROBLEM = {
  minutes: `Say how many whole minutes, from ${SHORTEST} to ${LONGEST}.`,
  date: "Give the days as YYYY-MM-DD, for example 2026-03-14.",
  clock: "Give the hours as HH:mm on a 24-hour clock, the earlier one as after and the later one as before.",
  reversed: "The last day is before the first day. Give the first day, then the last.",
};

const whole = (x: unknown, fallback: number, most: number): number =>
  typeof x === "number" && Number.isFinite(x) ? Math.min(most, Math.max(1, Math.floor(x))) : fallback;
/** The day a field names, undefined when it is left out, null when it is not a day. */
const dayOf = (x: unknown): number | null | undefined => x === undefined || x === null ? undefined : typeof x === "string" ? dayFromKey(x) : null;

/** The minute of the day a field names, undefined when it is left out, null when it is not a time. "24:00" is midnight. */
function minuteOf(x: unknown): number | null | undefined {
  if (x === undefined || x === null) return undefined;
  const m = typeof x === "string" ? /^(\d{2}):(\d{2})$/.exec(x) : null, at = m ? Number(m[1]) * 60 + Number(m[2]) : -1;
  return m && Number(m[2]) < 60 && at >= 0 && at <= DAY_MINUTES ? at : null;
}
/** The hours the ask is about: the ones it names, on the days that are worked or on all seven. Undefined when it names none. */
function hoursOf(o: Record<string, unknown>, own: WorkHours): WorkHours | null | undefined {
  const from = minuteOf(o.after), to = minuteOf(o.before), week = o.weekends === true;
  if (from === null || to === null) return null;
  if (from === undefined && to === undefined && !week) return undefined;
  const usual = usualOf(own), start = from ?? usual.from, end = to ?? usual.to;
  if (end - start < SHORTEST) return null;
  return { days: own.days.map((d) => (d || week ? { from: start, to: end } : null)), lunch: null };
}

/**
 * The open times an ask gets. `me` is null when it is not known who this person is on a shared schedule: then every event there
 * counts as taking their time, so that a busy time is never offered as open.
 */
export function openTimesFor(events: Stored[], input: unknown, now: number, me: Person | null, incomplete = false, hours?: WorkHours, /** How long the way to each event is: the person's own, and only in what is left out of the answer. */ ways: Ways = NO_WAYS): OpenTimes {
  const o = typeof input === "object" && input !== null && !Array.isArray(input) ? input as Record<string, unknown> : {};
  const refuse = (problem: string): OpenTimes => ({ times: [], now: localStamp(now), problem });
  const { minutes } = o;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < SHORTEST || minutes > LONGEST) return refuse(PROBLEM.minutes);
  const from = dayOf(o.from), until = dayOf(o.until);
  if (from === null || until === null) return refuse(PROBLEM.date);
  const named = hoursOf(o, hours ?? COMMON);
  if (named === null) return refuse(PROBLEM.clock);
  const first = Math.max(from ?? 0, startOfDay(now));
  if (until !== undefined && until < (from ?? until)) return refuse(PROBLEM.reversed);
  const days = until === undefined ? whole(o.days, DAYS, MAX_DAYS) : Math.min(MAX_DAYS, daysBetween(first, until) + 1);
  const busy = days < 1 ? [] : expandEvents(events, { start: first, end: addDays(first, days) })
    .filter((x) => x.private || me === null || takesTimeOf(x, me, me)).map((x) => withTravel(x.value, wayFor(ways, x)));
  return {
    times: spacedTimes({ busy, length: minutes * MINUTE, from: first, now, days, most: whole(o.limit, LIMIT, MAX_LIMIT), hours: named ?? hours })
      .map((s) => ({ start: localStamp(s.start), end: localStamp(s.end) })),
    now: localStamp(now),
    ...(incomplete ? { incomplete: true } : {}),
  };
}

// ------------------------------------------------------------------ who the person is on a shared schedule
// The worker is told the workspace and not the person, so Schedule's screen keeps who they are in each shared schedule it
// opens: their id and name there, on this device, and whether their role there only looks.

/** `scopeKey` is the shared schedule's own key, which the worker works out from the workspace it runs in. */
export const personKey = (scopeKey: string): string => `schedule.person.v1/${scopeKey}`;

export function readPerson(v: unknown): (Person & { viewer?: true }) | null {
  const p = typeof v === "object" && v !== null ? v as { id?: unknown; name?: unknown; viewer?: unknown } : {};
  return typeof p.id === "string" && p.id.length > 0 && p.id.length <= 200 && typeof p.name === "string" ? { id: p.id, name: p.name, ...(p.viewer === true ? { viewer: true as const } : {}) } : null;
}
