// A time to focus together that repeats: what is in the room for it, and the lines it makes. Without a page or a room.
//
// It lives in the same room as the plans for one time (focusTogether.ts), under ids that an older Focus refuses and so never shows:
//   every.<tag>:<who planned it>   the time, its days and zone (repeating.ts), and the days left out for everyone. Only its planner
//                                  writes it: leaves a day out, puts one back, or takes it away, and then it has stopped.
//   in.<tag>:<a person>            what that person says for themselves: in from a day on but for some days, or in on some days only.
// So there is one entry for a plan, however long it goes on, and one for each person who is in it. Both hold a few days at most, and
// those that have passed go with the next write.
//
// Someone who left the workspace can take nothing back. So a person counts for as long as their own Focus has been open here in the
// last weeks: it says again that they are in when that was a week ago (`renewOf`), and nobody else does it for them.
import { BLOCK_MAX } from "./moreTime";
import { cleanWords, inValue, planProblem, PLAN_SHORTEST, type InEntry, type InValue, type MyPart, type PlanRow } from "./focusTogether";
import { cleanName } from "./inFocus";
import { addDays, daysIn, isDate, isDays, knowsZone, minutesOf, skipping, SKIPS_MAX, timesAt, wallAt, type Repeat, type Time } from "./repeating";

const MINUTE = 60_000, DAY = 86_400_000;
const NAME_MAX = 200, ID_MAX = 256;
/** The most days one person's answer names. Only the time that is on and the next one are ever added. */
const DAYS_MAX = 8;
/** How long a person's word counts, and when their own Focus says it again. */
const COUNTS_MS = 35 * DAY, RENEW_MS = 7 * DAY;
/** Further off than this is no plan. */
const FARTHEST_MS = 200 * DAY;
const SERIES = /^every\.([a-z0-9]{1,24}):(.+)$/s, ANSWER = /^in\.([a-z0-9]{1,24}):(.+)$/s;

export interface SeriesValue extends Repeat { words: string; name: string }
/** `since`: in every time from that day on, but for `days`. Without it: in on `days` only. `of`: who planned it. */
export interface AnswerValue { of: string; since?: string; days: string[]; name: string }
export type PlansValue = InValue | SeriesValue | AnswerValue;
export interface PlansEntry { id: string; by: string; at: number; value: PlansValue; pending?: true }
type SeriesEntry = PlansEntry & { value: SeriesValue };
type AnswerEntry = PlansEntry & { value: AnswerValue };

export const seriesId = (tag: string, who: string): string => `every.${tag}:${who}`;
export const answerId = (tag: string, who: string): string => `in.${tag}:${who}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const areDates = (v: unknown, max: number) => Array.isArray(v) && v.length <= max && v.every(isDate);

function seriesProblem(v: unknown): string | null {
  if (!isObj(v)) return "not a plan";
  if (typeof v.at !== "number" || !Number.isInteger(v.at) || v.at < 0 || v.at >= 24 * 60) return "at";
  if (!isDays(v.days)) return "days";
  if (!knowsZone(v.zone)) return "zone";
  if (!isDate(v.first)) return "first";
  if (typeof v.minutes !== "number" || !Number.isInteger(v.minutes) || v.minutes < PLAN_SHORTEST || v.minutes > BLOCK_MAX) return "minutes";
  if (!areDates(v.skip, SKIPS_MAX)) return "skip";
  if (typeof v.words !== "string" || cleanWords(v.words) !== v.words) return "words";
  return typeof v.name === "string" && v.name.length <= NAME_MAX ? null : "name";
}
function answerProblem(v: unknown): string | null {
  if (!isObj(v)) return "not an answer";
  if (typeof v.of !== "string" || !v.of || v.of.length > ID_MAX) return "of";
  if (v.since !== undefined && !isDate(v.since)) return "since";
  if (!areDates(v.days, DAYS_MAX)) return "days";
  return typeof v.name === "string" && v.name.length <= NAME_MAX ? null : "name";
}
/** For the room: why an entry is nothing Focus wrote, or null. */
export const plansProblem = (id: string, value: unknown): string | null =>
  SERIES.test(id) ? seriesProblem(value) : ANSWER.test(id) ? answerProblem(value) : planProblem(id, value);

/** The entries, each kind apart, and only those that are their writer's own. */
export function sorted(entries: readonly PlansEntry[]): { once: InEntry[]; series: SeriesEntry[]; answers: AnswerEntry[] } {
  const out = { once: [] as InEntry[], series: [] as SeriesEntry[], answers: [] as AnswerEntry[] };
  for (const e of entries) {
    const s = SERIES.exec(e.id), a = s ? null : ANSWER.exec(e.id);
    if (s) { if (s[2] === e.by) out.series.push(e as SeriesEntry); }
    else if (a) { if (a[2] === e.by) out.answers.push(e as AnswerEntry); }
    else out.once.push(e as InEntry);
  }
  return out;
}
const tagOf = (e: PlansEntry) => (SERIES.exec(e.id) ?? ANSWER.exec(e.id))?.[1] ?? "";

// ------------------------------------------------------------------ who is in

const inOn = (a: AnswerValue, date: string): boolean => (a.since === undefined ? a.days.includes(date) : date >= a.since && !a.days.includes(date));
/** What is left of an answer that names days only: nothing, once they have passed. */
const spent = (a: AnswerValue, today: string) => a.since === undefined && !a.days.some((d) => d >= addDays(today, -1));

/** What a person can say: in every time, in this once, not this time, or not at all. */
export type Say = "every" | "once" | "skip" | "out";
/** Their answer after that, or null for none. `date` is the day of the time they said it on. */
export function answered(was: AnswerValue | undefined, say: Say, o: { of: string; date: string; name: string; today: string }): AnswerValue | null {
  if (say === "out") return null;
  const value = (days: string[], since?: string): AnswerValue => ({ of: o.of, ...(since === undefined ? {} : { since }), days: days.slice(-DAYS_MAX), name: inValue({ start: 0, minutes: 0, words: "" }, o.name).name });
  const without = skipping(was?.days ?? [], o.date, false, o.today), and = skipping(was?.days ?? [], o.date, true, o.today);
  if (say === "every") {
    if (was?.since !== undefined) return value(without, [was.since, o.date].sort()[0]);
    // In once already for the time that is on now: that stays.
    return value([], and[0] ?? o.date);
  }
  if (say === "once") return was?.since === undefined ? value(and) : value([o.date]);
  if (was?.since !== undefined) return value(and, was.since);
  return without.length ? value(without) : null;
}

// ------------------------------------------------------------------ the lines

/** Every repeating plan as lines: the time that is on now, and the next one. One that nobody is in shows to its planner alone. */
export function repeatRows(entries: readonly PlansEntry[], me: string | undefined, now: number): PlanRow[] {
  const { series, answers } = sorted(entries);
  return series.flatMap((s) => {
    const { value: v, by } = s, tag = tagOf(s), { running, next, skipped } = timesAt(v, now), today = wallAt(now, v.zone).date;
    const said = answers.filter((a) => a.value.of === by && tagOf(a) === tag && !spent(a.value, today) && (a.pending || now - a.at < COUNTS_MS));
    const my = said.find((a) => a.by === me), rest = said.filter((a) => a.by !== me);
    if (by !== me && !said.length) return [];
    // Whoever planned it first, then by name: the order does not change when somebody's Focus says it again.
    const names = rest.map((a) => ({ id: a.by, name: cleanName(a.value.name), days: a.value })).sort((a, b) => Number(b.id === by) - Number(a.id === by) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const row = (t: Time): PlanRow => {
      const others = names.filter((n) => inOn(n.days, t.date)).map(({ id, name }) => ({ id, name })), inIt = !!my && inOn(my.value, t.date);
      const part: MyPart = !my ? "none" : my.value.since === undefined ? (inIt ? "once" : "none") : inIt ? "every" : "skipped";
      return {
        key: JSON.stringify([s.id, t.date]), tag, start: t.start, end: t.start + v.minutes * MINUTE, minutes: v.minutes, words: v.words,
        me: inIt, first: by === me, waiting: my?.pending === true, others, names: others.map((o) => o.name),
        series: { id: s.id, of: by, planner: cleanName(v.name), date: t.date, days: daysIn(v, t), my: part, alone: rest.length === 0, skipped, full: skipping(v.skip, "", false, today).length >= SKIPS_MAX },
      };
    };
    return [running, next].filter((t): t is Time => !!t && t.start - now <= FARTHEST_MS).map(row);
  }).sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

// ------------------------------------------------------------------ what a person's own Focus keeps in order

/** This person's answers whose days have passed. */
export const spentOf = (entries: readonly PlansEntry[], me: string, now: number): string[] => {
  const { series, answers } = sorted(entries);
  return answers.filter((a) => {
    const s = series.find((x) => x.by === a.value.of && tagOf(x) === tagOf(a));
    return a.by === me && !a.pending && !!s && spent(a.value, wallAt(now, s.value.zone).date);
  }).map((a) => a.id);
};
/** This person's answers to a plan that is not there any more. It may still come back by Undo, so they are not taken away at once. */
export const orphansOf = (entries: readonly PlansEntry[], me: string): string[] => {
  const { series, answers } = sorted(entries);
  return answers.filter((a) => a.by === me && !a.pending && !series.some((s) => s.by === a.value.of && tagOf(s) === tagOf(a))).map((a) => a.id);
};
/** This person's answers that are to be said again, with the name they have now. */
export const renewOf = (entries: readonly PlansEntry[], me: string, name: string, now: number): { id: string; value: AnswerValue }[] => {
  const { series, answers } = sorted(entries);
  return answers.flatMap((a) => {
    const s = series.find((x) => x.by === a.value.of && tagOf(x) === tagOf(a));
    if (a.by !== me || a.pending || a.value.since === undefined || !s || now - a.at < RENEW_MS) return [];
    const value = { ...a.value, days: skipping(a.value.days, "", false, wallAt(now, s.value.zone).date), name: name.slice(0, NAME_MAX) || a.value.name };
    return [{ id: a.id, value }];
  });
};

// ------------------------------------------------------------------ planning one

/** The repeating plan a form describes, from its next time on; null while it has no time or no day. */
export function repeatFrom(o: { time: string; days: readonly number[]; minutes: number; zone: string }, now: number): { repeat: Repeat; start: number } | null {
  const at = minutesOf(o.time), days = [...o.days].sort((a, b) => a - b);
  if (at === null || !isDays(days)) return null;
  const repeat: Repeat = { at, days, zone: o.zone, first: wallAt(now, o.zone).date, minutes: o.minutes, skip: [] }, next = timesAt(repeat, now).next;
  return next ? { repeat: { ...repeat, first: next.date }, start: next.start } : null;
}
