// A goal for a year: so many books, so many films, or so many titles of any kind. What was finished is counted from the titles, never
// kept beside them, so a day that is corrected moves the goal along. Pure.
import { daysBetween, yearOf } from "./days";
import { finishedOn, KIND_WORD, ONE_MANY, type Row } from "./rows";
import { KINDS, type Kind, problem, unreadable } from "./title";

export const GOAL_KINDS = ["all", ...KINDS] as const;
export type GoalKind = (typeof GOAL_KINDS)[number];
/** The numbers of one year. A kind without a goal is left out. */
export type YearGoals = Partial<Record<GoalKind, number>>;
export type Goals = Record<string, YearGoals>;
export const GOAL_MAX = 999;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isYear = (y: string): boolean => /^(19|20|21)\d\d$/.test(y);

/** What is stored, with anything odd left out. */
export function readGoals(v: unknown): Goals {
  const years = isObj(v) && isObj(v.years) ? v.years : {}, out: Goals = {};
  for (const [year, of] of Object.entries(years)) {
    if (!isYear(year) || !isObj(of)) continue;
    const kept = GOAL_KINDS.flatMap((k) => { const n = of[k]; return Number.isInteger(n) && (n as number) >= 1 && (n as number) <= GOAL_MAX ? [[k, n as number] as const] : []; });
    if (kept.length) out[year] = Object.fromEntries(kept);
  }
  return out;
}

/** The goals with those of one year changed: what is left out stays, 0 takes a goal away. */
export function withGoals(all: Goals, year: number, given: Partial<Record<GoalKind, unknown>>): Goals {
  const next: YearGoals = { ...all[year] };
  for (const k of GOAL_KINDS) {
    const n = given[k];
    if (n === undefined) continue;
    if (n === 0 || n === null) { delete next[k]; continue; }
    if (!Number.isInteger(n) || (n as number) < 1 || (n as number) > GOAL_MAX) throw problem(`Give a goal as a whole number from 1 to ${GOAL_MAX}.`);
    next[k] = n as number;
  }
  const { [year]: _was, ...others } = all;
  return Object.keys(next).length ? { ...others, [year]: next } : others;
}

/** The goals to store once those of one year were changed: the other years, and a goal that cannot be read here, stay as they are stored. */
export function goalsOver(stored: unknown, now: Goals, year: number, touched: readonly GoalKind[]): Record<string, unknown> {
  if (stored === undefined || stored === null) return { v: 1, years: now };
  if (!isObj(stored) || !isObj(stored.years)) throw unreadable("Your goals");
  const { [year]: was, ...others } = stored.years, left = Object.entries(isObj(was) ? was : {}).filter(([k]) => !touched.some((t) => t === k)), of = { ...Object.fromEntries(left), ...now[year] };
  return { v: 1, ...stored, years: { ...others, ...(Object.keys(of).length ? { [year]: of } : {}) } };
}

export interface GoalStand { kind: GoalKind; target: number; done: number; /** "24 books". */ words: string; /** How it goes, in one line. */ line: string; reached: boolean }

/** How many were finished in a year, each time counted. */
export const doneIn = (rows: readonly Pick<Row, "kind" | "ended" | "before" | "stopped">[], year: number, kind: GoalKind): number =>
  rows.reduce((n, r) => (kind === "all" || r.kind === kind ? n + finishedOn(r).filter((d) => yearOf(d) === year).length : n), 0);

export const goalWords = (kind: GoalKind, n: number): string => (kind === "all" ? `${n} ${n === 1 ? "title" : "titles"}` : ONE_MANY(kind, n));
export const goalName = (kind: GoalKind): string => (kind === "all" ? "Everything" : KIND_WORD[kind].many);

/** What it takes from here, as a person would plan it. */
function paceTo(left: number, days: number): string {
  if (left > days) return `${left} to go by the end of the year`;
  if (left === 1) return "1 to go";
  const every = Math.floor(days / left);
  return every >= 45 ? `${left} to go, about one every ${Math.round(every / 30)} months` : every >= 10 ? `${left} to go, about one every ${Math.max(2, Math.round(every / 7))} weeks` : every >= 6 ? `${left} to go, about one a week` : every > 1 ? `${left} to go, one every ${every} days` : `${left} to go, one a day`;
}

function lineOf(target: number, done: number, year: number, today: string): string {
  const over = done - target, now = yearOf(today);
  if (over >= 0) return over ? `Reached, and ${over} more` : "Reached";
  if (year < now) return `${done} of ${target} by the end of the year`;
  if (year > now) return "Starts on the first day of the year";
  const first = `${year}-01-01`, length = daysBetween(first, `${year + 1}-01-01`), gone = daysBetween(first, today) + 1, ahead = done - Math.ceil((target * gone) / length);
  const pace = paceTo(-over, length - gone + 1);
  return ahead > 0 ? `${ahead} ahead of plan. ${pace}` : pace;
}

export const standsOf = (goals: YearGoals | undefined, rows: readonly Row[], year: number, today: string): GoalStand[] => GOAL_KINDS.flatMap((kind) => {
  const target = goals?.[kind];
  if (!target) return [];
  const done = doneIn(rows, year, kind);
  return [{ kind, target, done, words: goalWords(kind, target), line: lineOf(target, done, year, today), reached: done >= target }];
});

/** The goal a title just finished counts for: its own kind's before the one for everything. */
export function goalNow(goals: YearGoals | undefined, rows: readonly Row[], kind: Kind, year: number): string | undefined {
  const k = goals?.[kind] ? kind : goals?.all ? "all" : undefined, target = k && goals?.[k];
  if (!k || !target) return undefined;
  const done = doneIn(rows, year, k);
  return done === target ? `Goal reached, ${goalWords(k, target)}` : `${done} of ${goalWords(k, target)}`;
}
