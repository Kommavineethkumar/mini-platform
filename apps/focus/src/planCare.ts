// Looking after a plan that repeats (repeatPlans.ts): changing it from its next time on, who plans it now, and what each person is
// told of that. Without a page or a room, and it reads no clock.
//
// Whoever plans it writes the plan's one entry, and nobody writes what another person said. So a change asks nothing of the others:
// "in every time" goes on as it is, and a word for one day counts while that day is one of the plan's. Two things stand in the plan
// itself, so that a Focus that was closed meanwhile can say them: what it was before the last few changes (`was`), which each person's
// answer is compared with (`saw`), and the time of the day of the change when that had begun (`last`), which runs to its end as it was.
//
// A plan keeps the time zone it was first planned in, whoever changes it from wherever: 9:30 stays 9:30 there, and the days that
// people named stay the same days.
import type { SeriesValue } from "./repeatPlans";
import { addDays, daysIn, daysWords, isDays, minutesOf, momentOf, repeatFrom, skipping, timesAt, wallAt, weekdayOf, type Repeat, type Time } from "./repeating";

/** How many changes back the plan remembers. Someone who missed more than that reads that it changed, and what it is now. */
export const WAS_MAX = 5;

/** What the plan was before a change, and who planned it then. */
export interface Was { at: number; days: readonly number[]; minutes: number; words: string; keeper: string; name: string }
/** The time that had begun on the day of a change. */
export interface Last { date: string; at: number; minutes: number; words: string }

/** One of its days, or the day whose time was on when it changed. */
export const isItsDay = (v: Pick<SeriesValue, "days" | "last">, date: string): boolean => v.days.includes(weekdayOf(date)) || v.last?.date === date;

/** What a form holds for it, on the clock and the calendar of whoever fills it in. */
export interface PlanForm { time: string; days: readonly number[]; minutes: number; words: string }

/** The clock time and days of the form where the plan is kept. What the form leaves alone stays to the minute. */
function placed(v: SeriesValue, form: PlanForm, now: number, here: string): Pick<Repeat, "at" | "days"> | null {
  const at = minutesOf(form.time), days = [...form.days].sort((a, b) => a - b), next = timesAt(v, now).next;
  if (at === null || !isDays(days)) return null;
  if (next && wallAt(next.start, here).at === at && daysIn(v, next, here).join() === days.join()) return { at: v.at, days: v.days };
  if (here === v.zone) return { at, days };
  const first = repeatFrom({ time: form.time, days, minutes: form.minutes, zone: here }, now);
  if (!first) return null;
  const there = wallAt(first.start, v.zone);
  return { at: there.at, days: daysIn({ days }, { date: wallAt(first.start, here).date, start: first.start }, v.zone) };
}

/** The day of the plan that has begun last and may still run, as it is kept through a change. */
function begun(v: SeriesValue, now: number): Last | undefined {
  const today = wallAt(now, v.zone).date, of = (date: string): Last => ({ date, at: v.at, minutes: v.minutes, words: v.words });
  if (v.first <= today && v.days.includes(weekdayOf(today)) && !v.skip.includes(today) && momentOf(today, v.at, v.zone) <= now) return of(today);
  const on = timesAt(v, now).running;
  return on ? of(on.date) : v.last && v.last.date >= addDays(today, -1) ? v.last : undefined;
}

const remembered = (v: SeriesValue, keeper: string): Pick<SeriesValue, "turn" | "was"> =>
  ({ turn: (v.turn ?? 0) + 1, was: [...(v.was ?? []), { at: v.at, days: v.days, minutes: v.minutes, words: v.words, keeper, name: v.name }].slice(-WAS_MAX) });

/**
 * The plan as the form has it, from its next time on, and when that is. A day whose time has begun is not one again, so nobody is
 * asked twice on one day. `same`: the form changes nothing. Null while it has no time or no day.
 */
export function changedPlan(v: SeriesValue, form: PlanForm, o: { keeper: string; name: string; now: number; here: string }): { value: SeriesValue; start: number; same: boolean } | null {
  const to = placed(v, form, o.now, o.here);
  if (!to) return null;
  const same = to.at === v.at && to.days.join() === v.days.join() && form.minutes === v.minutes && form.words === v.words;
  if (same) { const next = timesAt(v, o.now).next; return next ? { value: v, start: next.start, same } : null; }
  const today = wallAt(o.now, v.zone).date, last = begun(v, o.now), { last: _was, ...rest } = v;
  const terms: Repeat = { ...to, zone: v.zone, minutes: form.minutes, skip: skipping(v.skip, "", false, today).filter((d) => to.days.includes(weekdayOf(d))), first: last && last.date >= today ? addDays(last.date, 1) : today };
  const { next, skipped } = timesAt(terms, o.now), first = [...skipped, next][0];
  if (!next || !first) return null;
  return { value: { ...rest, ...terms, first: first.date, words: form.words, name: o.name, ...(last ? { last } : {}), ...remembered(v, o.keeper) }, start: next.start, same };
}

/** The same plan with somebody else planning it. */
export const handedPlan = (v: SeriesValue, keeper: string, to: { id: string; name: string }): SeriesValue => ({ ...v, keeper: to.id, name: to.name, ...remembered(v, keeper) });

// ------------------------------------------------------------------ what a person is told

/** What changed since a person last said something of the plan. */
export interface News {
  /** It was somebody else's then: `theirs` now, or this person's own (`mine`), handed on by `from`. */
  holder?: "mine" | "theirs";
  /** Who plans it now, and who did just before. */
  name: string;
  from: string;
  /** What it was, only the parts that are different now. Undefined when the plan does not remember that far back. */
  was?: { time?: number; days?: number[]; minutes?: number; words?: true };
  /** Whoever plans it now made every one of the changes. */
  alone: boolean;
}

/** `saw`: how many changes the person knew of. `next`: the plan's next time, on whose day the old time is put. */
export function newsOf(v: SeriesValue, keeper: string, saw: number, me: string | undefined, next: Time): News | undefined {
  const missed = (v.turn ?? 0) - saw, since = missed > 0 ? (v.was ?? []).slice(-missed) : [], was = since[0];
  if (missed <= 0) return undefined;
  if (!was || since.length < missed) return { name: v.name, from: "", alone: false };
  const holder = was.keeper === keeper ? {} : { holder: keeper === me ? "mine" as const : "theirs" as const };
  const then: Time = { date: next.date, start: momentOf(next.date, was.at, v.zone) }, days = daysIn(was, then);
  const diff = { ...(was.at !== v.at ? { time: then.start } : {}), ...(days.join() !== daysIn(v, next).join() ? { days } : {}), ...(was.minutes !== v.minutes ? { minutes: was.minutes } : {}), ...(was.words !== v.words ? { words: true as const } : {}) };
  if (!holder.holder && !Object.keys(diff).length) return undefined;
  return { ...holder, name: v.name, from: since.at(-1)?.name ?? "", was: diff, alone: since.every((w) => w.keeper === keeper) };
}

const listed = (parts: readonly string[]) => (parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join());

/** The sentence for it, in pieces, so that a name can stand apart from the words about it. `now`: the line it is written on. */
export function newsWords(news: News, now: { start: number; days: readonly number[]; minutes: number }, timeOf: (ms: number) => string): { text: string; name?: true }[] {
  const { was, holder } = news, who = (name: string) => ({ text: name, name: true as const });
  if (!was) return [{ text: "This plan has changed since you last looked." }];
  const moved = was.time !== undefined || was.days !== undefined;
  if (!holder && news.alone) {
    const place = (time: number, days: readonly number[]) => [...(was.time !== undefined ? [timeOf(time)] : []), ...(was.days ? [daysWords(days)] : [])].join(", ");
    return [who(news.name), { text: ` ${listed([
      ...(moved ? [`moved it from ${place(was.time ?? 0, was.days ?? [])} to ${place(now.start, now.days)}`] : []),
      ...(was.minutes !== undefined ? [`made it ${now.minutes} min instead of ${was.minutes}`] : []),
      ...(was.words ? ["changed what it is for"] : []),
    ])}.` }];
  }
  const before = [...(was.time !== undefined ? [timeOf(was.time)] : []), ...(was.days ? [daysWords(was.days)] : []), ...(was.minutes !== undefined ? [`${was.minutes} min`] : [])].join(", ");
  const rest = before ? ` It was ${before} before.` : was.words ? " What it is for has changed." : "";
  if (holder === "mine") return [who(news.from), { text: ` handed you this plan.${rest}` }];
  if (holder) return [who(news.name), { text: ` has this plan now.${rest}` }];
  return [{ text: `This plan has changed.${rest}` }];
}
