// Work periods and estimates. A period is a week or two that tasks go into, with a goal, a first and a last day, and an end at which
// somebody says what happens to what is still open. A milestone is a thing to reach, with no first day, and a task counts for it as long
// as it lives; a period is a stretch of time, and a task is in one at a time.
//
// An estimate is a number field the board has already (Points, Hours): it is in the task, the table, the cards and the file of an
// export without anything new. What is kept here is only which field it is, and what its numbers are of.
//
// All of it is in one room of the board, `board.plan`, with that board's permissions; on a personal board the room is this device's.
// Pure: usePeriods.ts keeps it, PeriodsPanel.tsx and PeriodParts.tsx draw it.
import type { BoardHistory } from "./boardHistory";
import { columnAt } from "./boardHistory";
import { dayString, type FieldDef, type Task } from "./core";
import { addDays, isDay, shortDay } from "./plan";

export const PLAN_ROOM = "board.plan", ESTIMATE_ID = "estimate";
export const NAME_MAX = 60, GOAL_MAX = 280, TASKS_MAX = 400, DAYS_MAX = 62, PERIODS_MAX = 60;
const PERIOD_ID = /^period\.[a-z0-9][a-z0-9-]{5,39}$/, ID_MAX = 200;

export type Unit = "points" | "hours";
export interface By { id: string; name: string }
/** What a period came to: how many tasks, and what they were estimated at. */
export interface Tally { tasks: number; sum: number }
export interface Ended { at: number; finished: Tally; left: Tally; /** Where the open tasks went, and which: "" is out of any period. */ to: string; moved: string[] }
export interface PeriodEntry { t: "period"; v: 1; name: string; goal: string; start: string; end: string; /** Task id to when it was put in. */ tasks: Record<string, number>; by: By; at: number; done?: Ended }
export interface Period extends PeriodEntry { id: string }
export interface EstimateEntry { t: "estimate"; v: 1; field: string; unit: Unit; by: By; at: number }
export type PlanEntry = PeriodEntry | EstimateEntry;

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const text = (v: unknown, most: number, empty = false): v is string => typeof v === "string" && v.length <= most && (empty || v.length > 0);
const isBy = (v: unknown): boolean => { const b = rec(v); return !!b && text(b.id, ID_MAX) && text(b.name, 120, true); };
const isTally = (v: unknown): boolean => { const t = rec(v); return !!t && num(t.tasks) && num(t.sum); };
export const newPeriodId = (random: () => string = () => crypto.randomUUID()): string => `period.${random().toLowerCase()}`;
export const cleanLine = (s: string, most: number): string => s.replace(/\s+/g, " ").trim().slice(0, most).replace(/[\uD800-\uDBFF]$/, "").trim();

/** Why this is not an entry of the room, or null. Asked of what is written and of what is read. */
export function planProblem(id: string, value: unknown): string | null {
  const v = rec(value);
  if (!v || v.v !== 1 || !isBy(v.by) || !num(v.at)) return "not an entry of the plan";
  if (id === ESTIMATE_ID) return v.t === "estimate" && text(v.field, ID_MAX) && (v.unit === "points" || v.unit === "hours") ? null : "not what estimates are kept in";
  if (!PERIOD_ID.test(id) || v.t !== "period") return "a period's id is period.<id>";
  if (!text(v.name, NAME_MAX) || !text(v.goal, GOAL_MAX, true)) return "a period has a name";
  if (!isDay(v.start as string) || !isDay(v.end as string) || (v.end as string) < (v.start as string)) return "a period ends after it starts";
  const tasks = rec(v.tasks);
  if (!tasks || Object.keys(tasks).length > TASKS_MAX || !Object.values(tasks).every(num)) return `a period holds up to ${TASKS_MAX} tasks`;
  if (v.done === undefined) return null;
  const d = rec(v.done);
  return d && num(d.at) && isTally(d.finished) && isTally(d.left) && text(d.to, ID_MAX, true) && Array.isArray(d.moved) && d.moved.every((x) => typeof x === "string") ? null : "not how a period ended";
}

export interface Plan { periods: Period[]; estimate: EstimateEntry | null; /** The open period each task is in. */ of: ReadonlyMap<string, Period> }
export const NO_PLAN: Plan = { periods: [], estimate: null, of: new Map() };
/** The plan as the room holds it: open periods in the order they come, then the finished ones, the last first. */
export function readPlan(entries: Iterable<{ id: string; value: unknown }>): Plan {
  const periods: Period[] = [], of = new Map<string, Period>(), when = new Map<string, number>();
  let estimate: EstimateEntry | null = null;
  for (const e of entries) {
    if (planProblem(e.id, e.value) !== null) continue;
    if (e.id === ESTIMATE_ID) estimate = e.value as EstimateEntry; else periods.push({ ...(e.value as PeriodEntry), id: e.id });
  }
  periods.sort((a, b) => Number(!!a.done) - Number(!!b.done) || (a.done && b.done ? b.end.localeCompare(a.end) || b.done.at - a.done.at : a.start.localeCompare(b.start)));
  // Two people may put one task in two periods at the same moment: it is in the one it was put in last.
  for (const p of periods) if (!p.done) for (const [task, at] of Object.entries(p.tasks)) if (!(at <= (when.get(task) ?? -1))) { when.set(task, at); of.set(task, p); }
  return { periods, estimate, of };
}
export const tasksIn = (plan: Plan, p: Period, tasks: readonly Task[]): Task[] => tasks.filter((t) => (p.done ? t.id in p.tasks : plan.of.get(t.id)?.id === p.id));

export type State = "now" | "planned" | "over" | "done";
export const stateOf = (p: PeriodEntry, today: string): State => (p.done ? "done" : p.start > today ? "planned" : p.end < today ? "over" : "now");
/** The period the board is in: the one of today, else the last that is over and nobody has finished. */
export const currentOf = (plan: Plan, today: string): Period | undefined => plan.periods.find((p) => stateOf(p, today) === "now") ?? plan.periods.filter((p) => stateOf(p, today) === "over").pop();
const between = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00Z`) - Date.parse(`${a}T00:00Z`)) / 86_400_000);
export const daysOf = (p: Pick<PeriodEntry, "start" | "end">): number => between(p.start, p.end) + 1;
const daysWord = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;
export function stateWords(p: PeriodEntry, today: string): string {
  const s = stateOf(p, today);
  if (s === "done") return "Finished";
  if (s === "planned") return `Starts ${shortDay(p.start)}`;
  if (s === "over") return `Ended ${daysWord(between(p.end, today))} ago`;
  const left = between(today, p.end);
  return left === 0 ? "Last day" : `${daysWord(left)} left`;
}
export const rangeOf = (p: Pick<PeriodEntry, "start" | "end">): string => `${shortDay(p.start)} to ${shortDay(p.end)}`;

export interface Draft { name: string; goal: string; start: string; end: string }
/** Why a period cannot be like this, or null. One at a time, so that "now" is always one period. */
export function draftProblem(d: Draft, others: readonly Period[]): string | null {
  if (!cleanLine(d.name, NAME_MAX)) return "Give the period a name.";
  if (!isDay(d.start) || !isDay(d.end)) return "Choose the first and the last day.";
  if (d.end < d.start) return "The last day is before the first.";
  if (daysOf(d) > DAYS_MAX) return `A period is up to ${DAYS_MAX} days. For something longer, use a milestone.`;
  const met = others.find((o) => !o.done && o.start <= d.end && d.start <= o.end);
  return met ? `These days are also in ${met.name}, ${rangeOf(met)}.` : null;
}
/** What a new period starts from: the days after the last one, as long as it was, and the next number. */
export function nextDraft(periods: readonly Period[], today: string): Draft {
  const last = [...periods].sort((a, b) => b.end.localeCompare(a.end))[0], after = last ? addDays(last.end, 1) : today, start = after > today ? after : today;
  const numbers = periods.flatMap((p) => { const m = /(\d+)$/.exec(p.name); return m ? [Number(m[1])] : []; });
  const stem = last ? last.name.replace(/\s*\d+$/, "") || "Period" : "Period";
  return { name: `${stem} ${Math.max(periods.length, ...numbers, 0) + 1}`, goal: "", start, end: addDays(start, (last ? daysOf(last) : 14) - 1) };
}

// ---------------------------------------------------------------- estimates

/** The number fields estimates can be kept in. */
export const estimateFields = (defs: readonly FieldDef[]): FieldDef[] => defs.filter((d) => d.type === "number");
/** What a board's estimates are, once their field is still there. */
export interface Estimates { field: FieldDef; unit: Unit }
export function estimatesOf(plan: Plan, defs: readonly FieldDef[]): Estimates | null {
  const field = estimateFields(defs).find((d) => d.id === plan.estimate?.field);
  return field && plan.estimate ? { field, unit: plan.estimate.unit } : null;
}
export const guessUnit = (name: string): Unit => (/hour|time|hrs?\b/i.test(name) ? "hours" : "points");
export const estimateOf = (t: Pick<Task, "fields">, e: Estimates | null): number => { const v = e ? t.fields?.[e.field.id] : undefined; return num(v) && v > 0 ? v : 0; };
/** Sums of tenths add up as people write them: 0.1 and 0.2 are 0.3. */
const tidy = (n: number): number => Math.round(n * 100) / 100;
export const sumOf = (tasks: readonly Task[], e: Estimates | null): number => tidy(tasks.reduce((a, t) => a + estimateOf(t, e), 0));
export const tallyOf = (tasks: readonly Task[], e: Estimates | null): Tally => ({ tasks: tasks.length, sum: sumOf(tasks, e) });
export const amountWords = (n: number, unit: Unit): string => `${n} ${n === 1 ? unit.slice(0, -1) : unit}`;
/** "21 points" for the head of a column or a row; nothing where nothing is estimated. */
export const totalWords = (tasks: readonly Task[], e: Estimates | null): string => { const n = e ? sumOf(tasks, e) : 0; return e && n ? amountWords(n, e.unit) : ""; };
export const tasksWord = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

// ---------------------------------------------------------------- what is left

export interface LeftDay { day: string; /** Null: the day is still to come, or was before the record of moves. */ left: number | null; /** What would be left at a steady pace. */ pace: number }
export interface Left { days: LeftDay[]; total: number; now: number; /** Counted in estimates, else in tasks. */ unit: Unit | "tasks"; /** Set when the record of moves began after the period did. */ since: string | null; /** Tasks in it without an estimate, while estimates are counted. */ without: number }
/** What was left at the end of each day. A task that came in later counts from the day it did; what it is estimated at now is what it counts for on every day. */
export function leftOf(p: Period, inside: readonly Task[], e: Estimates | null, o: { history: BoardHistory | null; doneColumn: string | undefined; today: string; now: number }): Left {
  const byEstimate = !!e && sumOf(inside, e) > 0, weight = (t: Task): number => (byEstimate ? estimateOf(t, e) : 1);
  const total = tidy(inside.reduce((a, t) => a + weight(t), 0)), n = daysOf(p), since = o.history ? dayString(new Date(o.history.from)) : null;
  const end = (day: string): number => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d + 1).getTime() - 1; };
  // What went in on the first day, or on the day the period was made when that was later, was planned from its start.
  const planned = Math.max(end(p.start), p.at + 86_400_000);
  const at = (day: string): number | null => {
    if (day > o.today) return null;
    const last = day === o.today, when = last ? o.now : end(day);
    if (!last && (!since || day < since)) return null;
    return tidy(inside.reduce((a, t) => {
      const put = (p.tasks[t.id] ?? 0) <= planned ? 0 : p.tasks[t.id] ?? 0, column = last ? t.column : columnAt(t, o.history?.tasks[t.id], when);
      // A task that was planned from the start counts from the first day, though it may have been written later.
      return put > when || column === o.doneColumn ? a : a + weight(t);
    }, 0));
  };
  const days = Array.from({ length: n }, (_, i) => { const day = addDays(p.start, i); return { day, left: at(day), pace: tidy(total * (1 - (i + 1) / n)) }; });
  return { days, total, now: tidy(inside.reduce((a, t) => (t.column === o.doneColumn ? a : a + weight(t)), 0)), unit: byEstimate && e ? e.unit : "tasks", since: since && since > p.start && since <= p.end ? since : null, without: byEstimate ? inside.filter((t) => !estimateOf(t, e)).length : 0 };
}
export const leftWords = (n: number, unit: Left["unit"]): string => (unit === "tasks" ? tasksWord(n) : amountWords(n, unit));
/** How it goes, in one sentence. `beside`: beside a number that already says what is left. */
export function paceWords(p: Period, l: Left, today: string, beside = false): string {
  if (!l.total) return "No tasks in it yet.";
  if (l.now === 0) return `Everything in it is done, ${leftWords(l.total, l.unit)}.`;
  const s = stateOf(p, today), left = `${l.now} of ${leftWords(l.total, l.unit)} left`;
  if (s === "over") return `It is over${beside ? "" : ` with ${left}`}. Finish it to say what happens to them.`;
  if (s !== "now") return `${leftWords(l.total, l.unit)} planned.`;
  const pace = l.days.find((d) => d.day === today)?.pace ?? 0, off = Math.abs(l.now - pace) <= l.total * 0.1 ? "about at a steady pace" : l.now > pace ? "behind a steady pace" : "ahead of a steady pace";
  return beside ? `${off[0]?.toUpperCase()}${off.slice(1)}.` : `${left}, ${off}.`;
}
/** What a finished period came to. */
export function endedWords(p: Period, unit: Unit | null, periods: readonly Period[]): string {
  if (!p.done) return "";
  const { finished, left, to } = p.done, all = finished.tasks + left.tasks, sum = finished.sum + left.sum;
  const amount = unit && sum ? `, ${amountWords(tidy(finished.sum), unit)} of ${tidy(sum)}` : "";
  const went = !left.tasks ? "" : to ? ` ${tasksWord(left.tasks)} went on to ${periods.find((x) => x.id === to)?.name ?? "another period"}.` : ` ${tasksWord(left.tasks)} went back to the board.`;
  return `${finished.tasks} of ${tasksWord(all)} finished${amount}.${went}`;
}
