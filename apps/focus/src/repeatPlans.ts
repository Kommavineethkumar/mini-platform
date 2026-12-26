// A time to focus together that repeats: what is in the room for it, and the lines it makes. Without a page or a room.
//
// It lives in the same room as the plans for one time (focusTogether.ts), under ids that an older Focus refuses and so never shows:
//   every.<tag>:<who planned it first>   the time, its days and zone (repeating.ts), the days left out for everyone, and who plans it
//                                        now. Only that person writes it: leaves a day out, puts one back, changes it (planCare.ts), or
//                                        takes it away, and then it has stopped.
//   in.<tag>:<a person>                  what that person says for themselves: in from a day on but for some days, or in on some only.
// So there is one entry for a plan, however long it goes on, and one for each person who is in it. Both hold a few days at most, and
// those that have passed go with the next write.
//
// Someone who left the workspace can take nothing back. So a person counts for as long as their own Focus has been open here in the
// last weeks: it says again that they are in when that was a week ago (`renewOf`), and nobody else does it for them.
//
// Who plans it can change: its planner hands it on, or somebody who is in takes it over once the planner is out of it, or has not been
// here for those weeks. That is a write to the same entry (`keeper`), and never another entry. Every write to a plan names the one it
// was made on, and the Portal takes only the first of two (useFocusTogether.ts), so two people who press at once cannot both have it,
// and there is no second copy to be sorted out afterwards. The id goes on naming who planned it first, and so do the answers (`of`):
// everyone who is in stays in without a word, and "in" never has to be moved from one plan to another.
//
// What Focus 0.13 makes of that. It shows a plan only while the entry was last written by the person its id names, and it keeps fields
// it does not know when it writes one.
//   Changed, or handed on, by whoever planned it first: it was written by them, so 0.13 shows it as it is now, with everyone who is
//   in. It does not say what changed. If their own Focus is a 0.13, it still offers them to skip a day or stop it: that is one more
//   write to the same entry, and the plan keeps its planner.
//   Written by anybody else, which is a plan taken over, and any change after it was handed on: 0.13 takes it for stopped, says so, and
//   shows no line. That is on purpose. It would rather show no plan than the old time of one, and an entry left behind for it would be the
//   second copy. Ten minutes later it takes its own person's answer back, as for any plan that stopped, so they press "I'm in" once
//   more when their Mini is up to date. Nobody else's answer is touched.
//   A person whose Focus is a 0.13 can be handed a plan and does not hear of it. So whoever handed it on can have it back, until the
//   new planner has changed something themselves.
import { BLOCK_MAX } from "./moreTime";
import { cleanWords, inValue, planProblem, PLAN_SHORTEST, type InEntry, type InValue, type MyPart, type PlanRow } from "./focusTogether";
import { cleanName } from "./inFocus";
import { isItsDay, newsOf, WAS_MAX, type Last, type Was } from "./planCare";
import { addDays, daysIn, isDate, isDays, knowsZone, momentOf, skipping, SKIPS_MAX, timesAt, wallAt, type Repeat, type Time } from "./repeating";

const MINUTE = 60_000, DAY = 86_400_000;
const NAME_MAX = 200, ID_MAX = 256;
/** The most days one person's answer names. Only the time that is on and the next one are ever added. */
const DAYS_MAX = 8;
/** How long a person's word counts, and when their own Focus says it again. */
const COUNTS_MS = 35 * DAY, RENEW_MS = 7 * DAY;
/** Further off than this is no plan. */
const FARTHEST_MS = 200 * DAY;
const SERIES = /^every\.([a-z0-9]{1,24}):(.+)$/s, ANSWER = /^in\.([a-z0-9]{1,24}):(.+)$/s;

/** `name` is that of who plans it now. `keeper` is their id, when it is not who planned it first. `turn` counts the changes. */
export interface SeriesValue extends Repeat { words: string; name: string; keeper?: string; turn?: number; was?: readonly Was[]; last?: Last }
/** `since`: in every time from that day on, but for `days`. Without it: in on `days` only. `of`: who planned it first. `saw`: the changes they know of. */
export interface AnswerValue { of: string; since?: string; days: string[]; name: string; saw?: number }
export type PlansValue = InValue | SeriesValue | AnswerValue;
export interface PlansEntry { id: string; by: string; at: number; value: PlansValue; pending?: true }
type SeriesEntry = PlansEntry & { value: SeriesValue };
type AnswerEntry = PlansEntry & { value: AnswerValue };

export const seriesId = (tag: string, who: string): string => `every.${tag}:${who}`;
export const answerId = (tag: string, who: string): string => `in.${tag}:${who}`;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const areDates = (v: unknown, max: number) => Array.isArray(v) && v.length <= max && v.every(isDate);

const isWho = (v: unknown) => typeof v === "string" && v.length >= 1 && v.length <= ID_MAX;
const isCount = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 1;
/** The clock time, length and words of a plan, or of what it was. */
function termsProblem(v: Record<string, unknown>): string | null {
  if (typeof v.at !== "number" || !Number.isInteger(v.at) || v.at < 0 || v.at >= 24 * 60) return "at";
  if (typeof v.minutes !== "number" || !Number.isInteger(v.minutes) || v.minutes < PLAN_SHORTEST || v.minutes > BLOCK_MAX) return "minutes";
  return typeof v.words !== "string" || cleanWords(v.words) !== v.words ? "words" : null;
}
const isName = (v: unknown) => typeof v === "string" && v.length <= NAME_MAX;
function seriesProblem(v: unknown): string | null {
  if (!isObj(v)) return "not a plan";
  const terms = termsProblem(v);
  if (terms) return terms;
  if (!isDays(v.days)) return "days";
  if (!knowsZone(v.zone)) return "zone";
  if (!isDate(v.first)) return "first";
  if (!areDates(v.skip, SKIPS_MAX)) return "skip";
  if (v.keeper !== undefined && !isWho(v.keeper)) return "keeper";
  if (v.turn !== undefined && !isCount(v.turn)) return "turn";
  if (v.was !== undefined && !(Array.isArray(v.was) && v.was.length <= WAS_MAX && v.was.every((w) => isObj(w) && !termsProblem(w) && isDays(w.days) && isWho(w.keeper) && isName(w.name)))) return "was";
  if (v.last !== undefined && !(isObj(v.last) && isDate(v.last.date) && !termsProblem(v.last))) return "last";
  return isName(v.name) ? null : "name";
}
function answerProblem(v: unknown): string | null {
  if (!isObj(v)) return "not an answer";
  if (!isWho(v.of)) return "of";
  if (v.since !== undefined && !isDate(v.since)) return "since";
  if (!areDates(v.days, DAYS_MAX)) return "days";
  if (v.saw !== undefined && !isCount(v.saw)) return "saw";
  return isName(v.name) ? null : "name";
}
/** For the room: why an entry is nothing Focus wrote, or null. */
export const plansProblem = (id: string, value: unknown): string | null =>
  SERIES.test(id) ? seriesProblem(value) : ANSWER.test(id) ? answerProblem(value) : planProblem(id, value);

/** The entries, each kind apart. An answer is its writer's own, and so is a plan until it names somebody who plans it now. */
export function sorted(entries: readonly PlansEntry[]): { once: InEntry[]; series: SeriesEntry[]; answers: AnswerEntry[] } {
  const out = { once: [] as InEntry[], series: [] as SeriesEntry[], answers: [] as AnswerEntry[] };
  for (const e of entries) {
    const s = SERIES.exec(e.id), a = s ? null : ANSWER.exec(e.id);
    if (s) { if (s[2] === e.by || (e as SeriesEntry).value.keeper !== undefined) out.series.push(e as SeriesEntry); }
    else if (a) { if (a[2] === e.by) out.answers.push(e as AnswerEntry); }
    else out.once.push(e as InEntry);
  }
  return out;
}
const tagOf = (e: PlansEntry) => (SERIES.exec(e.id) ?? ANSWER.exec(e.id))?.[1] ?? "";
/** Who planned it first, as its id says. */
const firstOf = (e: PlansEntry) => SERIES.exec(e.id)?.[2] ?? "";
/** Who plans it now. */
export const keeperOf = (e: PlansEntry): string => (e as SeriesEntry).value.keeper ?? firstOf(e);
const isFor = (s: SeriesEntry, a: AnswerEntry) => firstOf(s) === a.value.of && tagOf(s) === tagOf(a);

// ------------------------------------------------------------------ who is in

/** `since` is the day of the next time there was when they said it. So a time that a change put before that day is one of "every" too, if it had not begun by then. */
const inOn = ({ value: a, at }: AnswerEntry, t: Time): boolean => (a.since === undefined ? a.days.includes(t.date) : (t.date >= a.since || at < t.start) && !a.days.includes(t.date));
/** What is left of an answer that names days only: nothing, once they have passed. */
const spent = (a: AnswerValue, today: string) => a.since === undefined && !a.days.some((d) => d >= addDays(today, -1));
/** An answer that says something now: a word for days alone is nothing while the plan does not have them. */
const stands = (a: AnswerValue, v: SeriesValue, today: string) => a.since !== undefined || a.days.some((d) => d >= addDays(today, -1) && isItsDay(v, d));
/** The answers to a plan that count now. */
const saidTo = (s: SeriesEntry, answers: readonly AnswerEntry[], now: number) => answers.filter((a) => isFor(s, a) && stands(a.value, s.value, wallAt(now, s.value.zone).date) && (a.pending || now - a.at < COUNTS_MS));

/**
 * Why a person may have the plan now, or nothing: they are in it, and whoever plans it is not (`out`), or has it from them and has not
 * touched it since (`back`).
 */
export function mayTake(entries: readonly PlansEntry[], id: string, me: string, now: number): "out" | "back" | undefined {
  const { series, answers } = sorted(entries), s = series.find((x) => x.id === id), said = s ? saidTo(s, answers, now) : [];
  if (!s || keeperOf(s) === me || !said.some((a) => a.by === me)) return undefined;
  return !said.some((a) => a.by === keeperOf(s)) ? "out" : s.by === me ? "back" : undefined;
}

/** What a person can say: in every time, in this once, not this time, or not at all. */
export type Say = "every" | "once" | "skip" | "out";
/** Their answer after that, or null for none. `date` is the day of the time they said it on. Days for which `fits` is false are not the plan's any more. */
export function answered(before: AnswerValue | undefined, say: Say, o: { of: string; date: string; name: string; today: string; saw?: number; fits?: (date: string) => boolean }): AnswerValue | null {
  if (say === "out") return null;
  const was = before && { ...before, days: before.days.filter((d) => o.fits?.(d) ?? true) };
  const value = (days: string[], since?: string): AnswerValue => ({ of: o.of, ...(since === undefined ? {} : { since }), days: days.slice(-DAYS_MAX), name: inValue({ start: 0, minutes: 0, words: "" }, o.name).name, ...(o.saw ? { saw: o.saw } : {}) });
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
/** The same answer from someone who has read what changed. Null when it was for days alone that the plan does not have any more. */
export function acknowledged(a: AnswerValue, v: SeriesValue, today: string): AnswerValue | null {
  const days = skipping(a.days, "", false, today).filter((d) => isItsDay(v, d));
  return a.since === undefined && !days.length ? null : { ...a, days, ...(v.turn ? { saw: v.turn } : {}) };
}

// ------------------------------------------------------------------ the lines

/** Every repeating plan as lines: the time that is on now, and the next one. One that nobody is in shows to its planner alone. */
export function repeatRows(entries: readonly PlansEntry[], me: string | undefined, now: number): PlanRow[] {
  const { series, answers } = sorted(entries);
  return series.flatMap((s) => {
    const { value: v } = s, tag = tagOf(s), of = firstOf(s), keeper = keeperOf(s), { running, next, skipped } = timesAt(v, now), today = wallAt(now, v.zone).date;
    const said = saidTo(s, answers, now), my = said.find((a) => a.by === me), rest = said.filter((a) => a.by !== me);
    // Someone who is not in any more, but was: they still read why, and that their day is not one of its days now.
    // Whoever wrote the plan last knows what it is.
    const word = answers.find((a) => a.by === me && isFor(s, a)), had = keeper !== me && (of === me || !!v.was?.some((w) => w.keeper === me));
    const news = next && s.by !== me && (word ? newsOf(v, keeper, word.value.saw ?? 0, me, next) : had ? { holder: "theirs" as const, name: v.name, from: "", was: {}, alone: true } : undefined);
    if (keeper !== me && !said.length && !(word && news)) return [];
    // Whoever plans it first, then by name: the order does not change when somebody's Focus says it again.
    const names = rest.map((a) => ({ id: a.by, name: cleanName(a.value.name), says: a })).sort((a, b) => Number(b.id === keeper) - Number(a.id === keeper) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    const take = me === undefined ? undefined : mayTake(entries, s.id, me, now);
    const row = (t: Time, { minutes, words }: { minutes: number; words: string }): PlanRow => {
      const others = names.filter((n) => inOn(n.says, t)).map(({ id, name }) => ({ id, name })), inIt = !!my && inOn(my, t);
      const part: MyPart = !my ? "none" : my.value.since === undefined ? (inIt ? "once" : "none") : inIt ? "every" : "skipped";
      return {
        key: JSON.stringify([s.id, t.date]), tag, start: t.start, end: t.start + minutes * MINUTE, minutes, words,
        me: inIt, first: keeper === me, waiting: my?.pending === true, others, names: others.map((o) => o.name),
        series: {
          id: s.id, of, planner: cleanName(v.name), date: t.date, days: daysIn(v, t), my: part, alone: rest.length === 0, skipped, full: skipping(v.skip, "", false, today).length >= SKIPS_MAX,
          turn: v.turn ?? 0, people: names.map(({ id, name }) => ({ id, name })), ...(take ? { take } : {}),
          ...(news && t === next ? { news: { ...news, name: cleanName(news.name), from: cleanName(news.from), may: !!word, out: !!word && !my } } : {}),
        },
      };
    };
    // The time that had begun when the plan changed goes on as it was.
    const last = v.last && { date: v.last.date, start: momentOf(v.last.date, v.last.at, v.zone) };
    return [
      ...(v.last && last && last.start <= now && last.start + v.last.minutes * MINUTE > now ? [row(last, v.last)] : []),
      ...[running, next].filter((t): t is Time => !!t && t.start - now <= FARTHEST_MS).map((t) => row(t, v)),
    ];
  }).sort((a, b) => a.start - b.start || a.key.localeCompare(b.key));
}

// ------------------------------------------------------------------ what a person's own Focus keeps in order

/** This person's answers whose days have passed. */
export const spentOf = (entries: readonly PlansEntry[], me: string, now: number): string[] => {
  const { series, answers } = sorted(entries);
  return answers.filter((a) => {
    const s = series.find((x) => isFor(x, a));
    return a.by === me && !a.pending && !!s && spent(a.value, wallAt(now, s.value.zone).date);
  }).map((a) => a.id);
};
/** This person's answers to a plan that is not there any more. It may still come back by Undo, so they are not taken away at once. */
export const orphansOf = (entries: readonly PlansEntry[], me: string): string[] => {
  const { series, answers } = sorted(entries);
  return answers.filter((a) => a.by === me && !a.pending && !series.some((s) => isFor(s, a))).map((a) => a.id);
};
/** This person's answers that are to be said again, with the name they have now. */
export const renewOf = (entries: readonly PlansEntry[], me: string, name: string, now: number): { id: string; value: AnswerValue }[] => {
  const { series, answers } = sorted(entries);
  return answers.flatMap((a) => {
    const s = series.find((x) => isFor(x, a));
    if (a.by !== me || a.pending || a.value.since === undefined || !s || now - a.at < RENEW_MS) return [];
    const value = { ...a.value, days: skipping(a.value.days, "", false, wallAt(now, s.value.zone).date), name: name.slice(0, NAME_MAX) || a.value.name };
    return [{ id: a.id, value }];
  });
};
