// Times to focus together that fit: what Schedule says is taken today and tomorrow, which are the days a plan for one time can be
// on, and up to three times between. Pure: usePlanTimes.ts asks Schedule, FocusTogetherView.tsx draws the times.
//
// Schedule knows the person's own events, what is on the shared schedule, when others share that they are busy, and who said that they
// are away. Nothing is known of anybody who shares nothing, and Schedule leaves out somebody whose name it does not know. So the words say
// what Schedule shows and never that everybody is free. Whose a time is and what it is for is left behind here.
import { works, type WorkDays } from "./focusGoal";
import { askFor, localTime } from "./nextEvent";

const MIN = 60_000;
export interface Span { start: number; end: number }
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

function spanOf(o: Record<string, unknown>): Span[] {
  const start = localTime(o.start), end = localTime(o.end);
  return start === null ? [] : [{ start, end: Math.max(end ?? start, start + MIN) }];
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

export interface Fitting { times: number[]; /** Nothing that anybody shares is in the way of any of them. */ clear: boolean }

/**
 * The times that suit, soonest first: at most one in the morning and one in the afternoon of each working day. Those nothing shared is
 * in the way of; when there is none, those that are free for the person alone.
 */
export function timesThatFit(taken: Taken, work: WorkDays, minutes: number, now: number): Fitting {
  const find = (busy: readonly Span[]) => [0, 1].flatMap((n) => {
    const day = new Date(midnight(now, n)), at = (min: number) => new Date(day.getFullYear(), day.getMonth(), day.getDate(), 0, min).getTime();
    if (!works(work, day)) return [];
    const over = Math.min(at(UNTIL * 60), work.get(askFor(day.getTime()).from)?.ends ?? Infinity);
    const first = (from: number, before: number): number[] => {
      for (let m = from * 60; m < before * 60; m += STEP) {
        const start = at(m), end = start + minutes * MIN;
        if (start - now >= LEAD_MIN * MIN && end <= over && !busy.some((b) => b.start < end && b.end > start)) return [start];
      }
      return [];
    };
    return [...first(FROM, NOON), ...first(AFTER, UNTIL)];
  }).slice(0, FEW);
  const all = find([...taken.mine, ...taken.others]);
  return all.length ? { times: all, clear: true } : { times: find(taken.mine), clear: false };
}

/** Said before the times. */
export const fitWords = (clear: boolean): string => (clear ? "Free in your Schedule, and it shows nobody else busy then:" : "Free in your Schedule, but it shows somebody else busy then:");
