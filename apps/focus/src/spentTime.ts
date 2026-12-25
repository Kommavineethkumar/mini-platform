// Where your time went: focused minutes by task or title, for this week and last week, from the finished blocks Focus keeps
// anyway (worker.ts). Pure; TimeByTask.tsx draws it, and the worker takes the number it keeps from here.
import { homeWeek } from "@mini/types/region";
import { dayOf, sameName, taskIdOf } from "./planned";

/** How many finished blocks Focus keeps on this device, however old: past that the oldest goes first. */
export const KEPT_BLOCKS = 200;
/** Two weeks at most, and a day for a clock change. */
export const DAYS_BACK = 15;
/** Rows before the rest is added up as "Other". */
export const ROWS_MAX = 6;
export const NO_TITLE = "Without a title";

export interface Spent {
  title: string;
  taskId?: string;
  category?: string;
  /** How long the block was meant to be. */
  planned?: number;
  minutes: number;
  at: number;
}
export interface Row { key: string; title: string; minutes: number; blocks: number }
export interface Week {
  from: number;
  to: number;
  minutes: number;
  blocks: number;
  /** Largest first. */
  rows: Row[];
  /** The day of the oldest block Focus still has, when this week may have had more before it. */
  since?: number;
}

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The finished blocks in what `focus.digest.list.v1` answers, newest first, or null when it is not a list. */
export function spentOf(answer: unknown): Spent[] | null {
  const list = rec(answer)?.digests;
  if (!Array.isArray(list)) return null;
  return list.flatMap((x): Spent[] => {
    const o = rec(x), at = Date.parse(String(o?.completedAt)), minutes = o?.focusedMin, taskId = taskIdOf(o?.linkedTaskId);
    if (!o || !Number.isFinite(at) || typeof minutes !== "number" || !Number.isFinite(minutes)) return [];
    const category = typeof o.category === "string" ? o.category.replace(/\s+/g, " ").trim() : "", planned = o.plannedMin;
    return [{
      title: typeof o.title === "string" ? o.title.replace(/\s+/g, " ").trim() : "", minutes: Math.max(0, minutes), at,
      ...(taskId ? { taskId } : {}), ...(category ? { category } : {}), ...(typeof planned === "number" && planned > 0 && Number.isFinite(planned) ? { planned } : {}),
    }];
  }).sort((a, b) => b.at - a.at);
}

/** Midnight at the start of the week `now` is in, on the day the person's weeks begin, `back` weeks earlier. Calendar days, so a clock change does not move it. */
export function weekStart(now: number, back = 0): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() - homeWeek().first + 7) % 7) - 7 * back).getTime();
}

/** The same moment one week before, by the calendar. */
export function weekBefore(now: number): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7, d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()).getTime();
}

/**
 * What each of these blocks counts under. One from a board task counts by the task's id. Titles that differ only in case or
 * spaces are one. A block with no task joins the task of the same title when only one task has it.
 */
export function countedAs(spent: readonly Spent[]): (s: Spent) => string {
  const tasks = new Map<string, Set<string>>();
  for (const s of spent) if (s.taskId) { const n = sameName(s.title); tasks.set(n, (tasks.get(n) ?? new Set()).add(s.taskId)); }
  return (s) => {
    const name = sameName(s.title), of = tasks.get(name);
    const id = s.taskId ?? (name && of?.size === 1 ? [...of][0] : undefined);
    return id ? `task:${id}` : `title:${name}`;
  };
}

/** The minutes from `from` up to `to`, by task and by title (`countedAs`), a task under its newest title. */
export function weekOf(spent: readonly Spent[], from: number, to: number): Week {
  const mine = spent.filter((s) => s.at >= from && s.at < to), counted = countedAs(mine);
  const rows = new Map<string, Row>();
  for (const s of mine) {
    const key = counted(s);
    const row = rows.get(key) ?? { key, title: s.title || NO_TITLE, minutes: 0, blocks: 0 };
    row.minutes += s.minutes; row.blocks++;
    rows.set(key, row);
  }
  const oldest = spent[spent.length - 1]?.at;
  return {
    from, to,
    minutes: mine.reduce((n, s) => n + s.minutes, 0), blocks: mine.length,
    rows: [...rows.values()].sort((a, b) => b.minutes - a.minutes || b.blocks - a.blocks || a.title.localeCompare(b.title)),
    // Only a full list can have lost a block, and only one from before the oldest that is left.
    ...(spent.length >= KEPT_BLOCKS && oldest !== undefined && dayOf(oldest) > dayOf(from) ? { since: oldest } : {}),
  };
}

/** The rows that are shown, with the tail added up. One left over is shown as itself. */
export function shownRows(rows: readonly Row[]): { rows: Row[]; other?: { things: number; minutes: number; blocks: number } } {
  if (rows.length <= ROWS_MAX) return { rows: [...rows] };
  const tail = rows.slice(ROWS_MAX - 1);
  return { rows: rows.slice(0, ROWS_MAX - 1), other: { things: tail.length, minutes: tail.reduce((n, r) => n + r.minutes, 0), blocks: tail.reduce((n, r) => n + r.blocks, 0) } };
}

export const blocksSaid = (n: number): string => `${n} ${n === 1 ? "block" : "blocks"}`;
const spentSaid = (minutes: number, say: (m: number) => string): string => (minutes > 0 ? say(minutes) : "Under 1 min");
export const rowSaid = (r: { minutes: number; blocks: number }, say: (m: number) => string): string => `${spentSaid(r.minutes, say)} · ${blocksSaid(r.blocks)}`;

/**
 * The week in one sentence. This week is held against the same stretch of last week, never against all of it: on a Tuesday that
 * would always read as falling behind.
 */
export function weekSaid(which: "this" | "last", spent: readonly Spent[], now: number, say: (m: number) => string): string {
  const start = weekStart(now), before = weekStart(now, 1), last = weekOf(spent, before, start);
  if (which === "last") return last.blocks ? `${spentSaid(last.minutes, say)} in ${blocksSaid(last.blocks)} last week.` : "No finished blocks last week.";
  const week = weekOf(spent, start, Number.POSITIVE_INFINITY);
  // What last week had by now cannot be told when some of it is gone.
  const then = last.since === undefined ? weekOf(spent, before, weekBefore(now)).minutes : undefined;
  if (!week.blocks) return then ? `No finished blocks yet this week. By this time last week it was ${say(then)}.` : "No finished blocks yet this week.";
  const head = `${spentSaid(week.minutes, say)} in ${blocksSaid(week.blocks)} so far this week`;
  if (then === undefined) return `${head}.`;
  if (!last.blocks) return `${head}, and none last week.`;
  const gap = week.minutes - then;
  return `${head}, ${gap === 0 ? "the same as" : `${say(Math.abs(gap))} ${gap > 0 ? "more" : "less"} than`} by this time last week.`;
}

/** The week as plain text, every row of it, to paste somewhere else. */
export function weekText(week: Week, sentence: string, say: (m: number) => string, dateOf: (ms: number) => string): string {
  const last = Math.min(week.to - 1, weekEnd(week.from));
  return [
    `Focus, ${dateOf(week.from)} to ${dateOf(last)}`, sentence,
    ...(week.since === undefined ? [] : [keptSaid(week.since, dateOf)]),
    ...(week.rows.length ? ["", ...week.rows.map((r) => `- ${r.title}: ${rowSaid(r, say)}`)] : []),
  ].join("\n");
}

const weekEnd = (from: number): number => { const d = new Date(from); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7).getTime() - 1; };

/** Said when the week may have had more. */
export const keptSaid = (since: number, dateOf: (ms: number) => string): string => `Focus keeps your latest ${KEPT_BLOCKS} blocks, so this starts on ${dateOf(since)} and may leave some out.`;
