// Times to focus together that fit: what Schedule says is taken today and tomorrow, which are the days a plan for one time can be
// on, and up to three times between. Pure: usePlanTimes.ts asks Schedule, FocusTogetherView.tsx draws the times.
//
// Schedule knows the person's own events, what is on the shared schedule, when others share that they are busy, and who said that they
// are away. Nothing is known of anybody who shares nothing, and Schedule leaves out somebody whose name it does not know. So the words say
// what Schedule shows and never that everybody is free. Whose a time is and what it is for is left behind here, but for who said that
// they are away: that is said before a plan is sent. A time that the team keeps free of meetings (teamFree.ts) comes before the others.
import { works, type WorkDays } from "./focusGoal";
import { cleanName } from "./inFocus";
import { askFor, isWholeDays, localTime } from "./nextEvent";
import type { Span } from "./teamFree";

const MIN = 60_000;
/** `mine`: the person's own time, and events nobody can say are not theirs. `others`: anybody else's. */
export interface Taken { mine: Span[]; others: Span[] }

/** How many times are offered. */
const FEW = 3;
/** The hours of a working day they are looked for in, on a half hour, and none that is just about to come. */
const FROM = 9, NOON = 12, AFTER = 13, UNTIL = 18, STEP = 30, LEAD_MIN = 10;

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.map(rec).filter((x) => x !== null) : []);
const midnight = (now: number, days = 0) => { const d = new Date(now); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime(); };

/** Today and tomorrow, as Schedule wants them. */
export const daysToAsk = (now: number): { from: string; to: string; limit: number } => ({ ...askFor(now), to: askFor(midnight(now, 1)).from });

/** From today until the day of the last plan, a month ahead at most: only who is away is read of the answer, so the events are left out. */
export const daysToLook = (now: number, last: number): { from: string; to: string; limit: number } => ({ from: askFor(now).from, to: askFor(Math.max(now, Math.min(last, midnight(now, 30)))).from, limit: 1 });

/** Whole days take no hours, as in Schedule itself: a birthday is no reason to find no time. Who is away is said apart. */
function spanOf(o: Record<string, unknown>): Span[] {
  const start = localTime(o.start), end = localTime(o.end);
  return start === null || (end !== null && isWholeDays(start, end)) ? [] : [{ start, end: Math.max(end ?? start, start + MIN) }];
}
/** From the first day to the last, both whole. */
function daysOf(o: Record<string, unknown>): Span[] {
  const start = localTime(`${o.from}T00:00`), last = localTime(`${o.to}T00:00`);
  return start === null || last === null || last < start ? [] : [{ start, end: midnight(last, 1) }];
}

/** What is taken in the answer of `schedule.events.list.v1`; null when it is no answer, or may lack something: then no time can be called free. */
export function takenOf(answer: unknown): Taken | null {
  const o = rec(answer);
  if (!o || !Array.isArray(o.events) || o.problem !== undefined || o.truncated === true || o.incomplete === true) return null;
  const events = list(o.events), away = list(o.away);
  return {
    mine: events.filter((e) => e.yours !== false).flatMap(spanOf).concat(away.filter((a) => a.yours === true).flatMap(daysOf)),
    others: [...events.filter((e) => e.yours === false), ...list(o.othersBusy)].flatMap(spanOf).concat(away.filter((a) => a.yours !== true).flatMap(daysOf)),
  };
}

/** Who said that they are away, and when. */
export interface AwaySpan extends Span { me: boolean; name: string }
export function awayOf(answer: unknown): AwaySpan[] {
  return list(rec(answer)?.away).flatMap((a) => (typeof a.person === "string" && a.person.trim() ? daysOf(a).map((d) => ({ ...d, me: a.yours === true, name: cleanName(a.person as string) })) : []));
}
/** Of the people in a plan, those who are away then. Two of them with one name cannot be told apart, so nothing is said of either. `most`: half of them or more. */
export function awayFrom(plan: { me: boolean; names: readonly string[] }, away: { me: boolean; names: readonly string[] } | null): { me: boolean; names: string[]; most: boolean } | null {
  const me = plan.me && !!away?.me, names = plan.names.filter((n) => away?.names.includes(n) && plan.names.filter((x) => x === n).length === 1), gone = names.length + Number(me);
  return gone ? { me, names, most: gone * 2 >= plan.names.length + Number(plan.me) } : null;
}
/** Those who are away on the day of `at`, as a line names people; null for nobody. */
export function awayOn(away: readonly AwaySpan[], at: number): { me: boolean; names: string[] } | null {
  const then = away.filter((a) => a.start <= at && at < a.end), names = [...new Set(then.filter((a) => !a.me).map((a) => a.name))], me = then.some((a) => a.me);
  return me || names.length ? { me, names } : null;
}

export interface Fitting { times: number[]; /** Nothing that anybody shares is in the way of any of them. */ clear: boolean; /** Those the team keeps free of meetings, which come first. Left out when there is none. */ kept?: number[] }

/**
 * The times that suit: at most one in the morning and one in the afternoon of each working day, one that lies in time the team keeps free
 * of meetings (`kept`) where there is one. Those come first, and each kind is soonest first. Those nothing shared is in the way of; when
 * there is none, those that are free for the person alone.
 */
export function timesThatFit(taken: Taken, work: WorkDays, minutes: number, now: number, kept: readonly Span[] = []): Fitting {
  const find = (busy: readonly Span[]) => [0, 1].flatMap((n) => {
    const day = new Date(midnight(now, n)), at = (min: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min).getTime();
    if (!works(work, day)) return [];
    const over = Math.min(at(UNTIL * 60), work.get(askFor(day.getTime()).from)?.ends ?? Infinity);
    const endOf = (start: number) => start + minutes * MIN;
    const free = (start: number) => start - now >= LEAD_MIN * MIN && endOf(start) <= over && !busy.some((b) => b.start < endOf(start) && b.end > start);
    return [[FROM, NOON], [AFTER, UNTIL]].flatMap(([from = 0, before = 0]) => {
      const starts = Array.from({ length: ((before - from) * 60) / STEP }, (_, i) => at(from * 60 + i * STEP));
      // What is kept may begin between two of them.
      const own = kept.map((k) => k.start).filter((s) => s > at(from * 60) && s < at(before * 60));
      const good = [...starts, ...own].sort((a, b) => a - b).find((s) => free(s) && kept.some((k) => k.start <= s && endOf(s) <= k.end)), start = good ?? starts.find(free);
      return start === undefined ? [] : [{ start, kept: good !== undefined }];
    });
  }).sort((a, b) => Number(b.kept) - Number(a.kept) || a.start - b.start).slice(0, FEW);
  const all = find([...taken.mine, ...taken.others]), found = all.length ? all : find(taken.mine), inKept = found.filter((t) => t.kept).map((t) => t.start);
  return { times: found.map((t) => t.start), clear: all.length > 0, ...(inKept.length ? { kept: inKept } : {}) };
}

/** Said before the times. */
export const fitWords = (clear: boolean): string => (clear ? "Free in your Schedule, and it shows nobody else busy then:" : "Free in your Schedule, but it shows somebody else busy then:");
/** Said beside the first of them. */
export const keptWords = (n: number): string => `Your team keeps ${n > 1 ? "these" : "this"} free of meetings`;
