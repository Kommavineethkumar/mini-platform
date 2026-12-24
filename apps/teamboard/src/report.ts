// "What is the state of this board" as data and as words (`teamboard.report.v1`): what was finished, what is late, what is due
// and what has gone quiet. Pure: the worker reads the board and hands it here.
//
// Only what a board really keeps is said. It keeps no "finished at", so a finished task counts by its last change
// (`updatedAt`): editing an old finished task brings it back into the list, and the action's description says so.
// Dates are written by hand, because the worker's runtime ignores the options of `toLocaleDateString`.
import { assigneeKind, assigneeName, boardDoneColumn, dayString } from "./core";
import type { BoardData, Task } from "./core";
import { addDays, isDay } from "./plan";
import { DEFAULT_QUIET, quietCards } from "./quiet";

export interface ReportTask { id: string; title: string; assignee?: string; /** Last change of a finished task, in ms. */ at?: number; due?: string; /** Days without a change. */ days?: number }
export interface BoardReport {
  done: ReportTask[]; overdue: ReportTask[]; soon: ReportTask[]; stuck: ReportTask[];
  counts: { done: number; overdue: number; soon: number; stuck: number; open: number };
  /** How many tasks there is something to say about: 0 when nothing is done, late, due soon or stuck. */
  count: number;
  text: string;
}

export const REPORT_DAYS = 7;
export const REPORT_DAYS_MAX = 90;
/** Tasks a section of the text names; the counts and the lists always hold all of them. */
export const NAMED = 20;
const TITLE_MAX = 120;

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Thu 24 Dec" of a `YYYY-MM-DD` day. */
export function dayWords(day: string): string {
  const [y = 0, m = 1, d = 1] = day.split("-").map(Number);
  return `${WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]} ${d} ${MONTHS[m - 1]}`;
}

/**
 * Someone's words as the start of one bullet: one line, cut to `max`, and without the marks that would make a heading, a quote,
 * a list or a to-do of it where the text is pasted or saved as Markdown.
 */
export function bulletWords(raw: string, max = TITLE_MAX): string {
  const line = raw.replace(/[\p{Cc}\u200b\u200e\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/gu, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:#{1,6}|[>*+-]|\[[ xX]?\])(?:\s+|$))+/, "");
  return line.length > max ? `${line.slice(0, max - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…` : line;
}

const daysOf = (v: unknown): number => {
  if (v === undefined || v === null) return REPORT_DAYS;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > REPORT_DAYS_MAX) throw Object.assign(new Error(`"days" must be a whole number from 1 to ${REPORT_DAYS_MAX}.`), { code: "invalid_input" });
  return v;
};

const tasks = (n: number): string => `${n} ${n === 1 ? "task" : "tasks"}`;

/** `withNames` false: the report is about one person, so their name is not repeated on every line. */
export function boardReport(data: Pick<BoardData, "board" | "tasks"> | null, input: { days?: unknown } | undefined, now: number, withNames = true): BoardReport {
  const days = daysOf(input?.days);
  const all = data?.tasks ?? [];
  const doneColumn = boardDoneColumn(data?.board);
  const today = dayString(new Date(now)), last = addDays(today, days);
  const t = new Date(now);
  const since = new Date(t.getFullYear(), t.getMonth(), t.getDate() - days + 1).getTime();
  const open = all.filter((x) => x.column !== doneColumn);
  const due = open.filter((x) => isDay(x.due) && x.due <= last).sort((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.order - b.order);
  const quiet = quietCards(open, { columns: data?.board.columns ?? [], doneColumn, now, after: DEFAULT_QUIET });

  const row = (x: Task, more: Partial<ReportTask>): ReportTask => ({ id: x.id, title: x.title, ...(assigneeKind(x) ? { assignee: assigneeName(x) } : {}), ...more });
  const done = all.filter((x) => x.column === doneColumn && x.updatedAt >= since).sort((a, b) => b.updatedAt - a.updatedAt).map((x) => row(x, { at: x.updatedAt }));
  const dated = (x: Task) => row(x, x.due ? { due: x.due } : {});
  const overdue = due.filter((x) => x.due && x.due < today).map(dated);
  const soon = due.filter((x) => x.due && x.due >= today).map(dated);
  const stuck = open.flatMap((x) => { const d = quiet.get(x.id); return d === undefined ? [] : [row(x, { days: d })]; }).sort((a, b) => (b.days ?? 0) - (a.days ?? 0));
  const counts = { done: done.length, overdue: overdue.length, soon: soon.length, stuck: stuck.length, open: open.length };

  const section = (title: string, rows: ReportTask[], tail: (r: ReportTask) => string): string[] => {
    if (!rows.length) return [];
    const lines = rows.slice(0, NAMED).map((r) => `- ${bulletWords(r.title) || "A task with no name"}${withNames && r.assignee ? ` (${bulletWords(r.assignee, 40)})` : ""}${tail(r)}`);
    return [[title, ...lines, ...(rows.length > NAMED ? [`- and ${rows.length - NAMED} more`] : [])].join("\n")];
  };
  const period = days === 1 ? "today" : `in the last ${days} days`;
  const parts = [
    ...section(`Done ${period}`, done, () => ""),
    ...section("Overdue", overdue, (r) => (r.due ? `, was due ${dayWords(r.due)}` : "")),
    ...section("Due soon", soon, (r) => (r.due ? `, due ${dayWords(r.due)}` : "")),
    ...section("Not moving", stuck, (r) => `, no change in ${r.days} days`),
  ];
  const left = open.length ? `${tasks(open.length)} open in all.` : "No open tasks.";
  return { done, overdue, soon, stuck, counts, count: done.length + overdue.length + soon.length + stuck.length, text: parts.length ? [...parts, left].join("\n\n") : `Nothing finished ${period}, and nothing late, due soon or stuck. ${left}` };
}
