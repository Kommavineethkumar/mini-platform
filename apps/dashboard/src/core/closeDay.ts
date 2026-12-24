// Close the day (Labs, `labsWrapup`): what the wrap-up card can do about what is still open. A task that is due goes to the next
// working day on Board, a time that was set aside today and passed is planned again in Schedule, and Check-ins is opened on the
// day. Pure: closeDayState.ts asks the other apps, and ui/OpenPart.tsx draws the lines.
//
// Only a task's due date is ever sent to Board, and only while the task still reads as it was shown. Check-ins gets a date and
// nothing else. Schedule gets back what it needs to fill in its own form, which saves nothing until the person says so.
import type { OpenTarget } from "./types";
import { TASK_LINES, boardOf, dayOf, dueOf, type Task, type WrapInput, type WrapLine, type WrapSource } from "./wrapup";

export const BOARD_APP = "dev.mini.teamboard";
export const SCHEDULE_APP = "dev.mini.schedule";
export const CHECKIN_APP = "dev.mini.checkin";
export const LIST_TASKS = "teamboard.tasks.list.v1";
export const MOVE_TASK = "teamboard.task.update.v1";
export const ASKING = "Waiting for your answer in Requests.";
export const PLANNED_TODAY = "schedule.about.today.v1";
/** "Move all" shows from this many tasks, and moves no more than this many in one press. */
export const ALL_FROM = 3, ALL_MOST = 25;

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** Noon of a day written YYYY-MM-DD, local time: safe to read the day from whatever the clock does at night. */
const noon = (day: string): Date => new Date(`${day}T12:00`);

// ---------------------------------------------------------------- the next working day

/** The days off where the person is, 1 for Monday to 7 for Sunday. */
function daysOff(): number[] {
  try {
    const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { weekInfo?: { weekend?: number[] }; getWeekInfo?(): { weekend?: number[] } };
    const off = (locale.getWeekInfo?.() ?? locale.weekInfo)?.weekend;
    if (Array.isArray(off) && off.length < 7) return off;
  } catch { /* an engine without it: Saturday and Sunday */ }
  return [6, 7];
}
/** The next day that is not a day off, `YYYY-MM-DD`. */
export function nextWorkingDay(now: number, off: readonly number[] = daysOff()): string {
  const d = new Date(now), at = (n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
  let n = 1;
  while (n < 7 && off.includes(at(n).getDay() || 7)) n++;
  return dayOf(at(n).getTime());
}
/** "Mon 28 Dec", in the person's own order. */
export const dateWords = (day: string): string => noon(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
/** What the button says: "Tomorrow", or "Monday" when tomorrow is a day off. */
export function dayButton(day: string, now: number): string {
  const d = new Date(now);
  return day === dayOf(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 12).getTime()) ? "Tomorrow" : noon(day).toLocaleDateString(undefined, { weekday: "long" });
}

// ---------------------------------------------------------------- moving a task

export interface DueTask { id: string; title: string; due: string }

/** Where one task the person pressed for stands. A task that is not in the record is simply due. `all`: it went with "Move all". */
export type Move = { task: DueTask; to: string; all?: boolean } & (
  | { is: "moving" | "returning"; asking: boolean }
  | { is: "moved"; problem?: string }
  /** Not moved, or left as it is on Board, with why. */
  | { is: "said"; note: string; alert?: boolean }
);
export type Moves = ReadonlyMap<string, Move>;

/** The presses that still say something: once the day a task went to has come, it is due again like any other. */
export const movesOf = (moves: Moves, now: number): Moves => new Map([...moves].filter(([, m]) => m.to > dayOf(now)));

/** The task as Board has it now, or null when it is not there. */
export const taskIn = (out: unknown, id: string): Task | null => boardOf(out)?.tasks.find((t) => t.id === id) ?? null;

/** Why a task may not be moved from what was shown, or "" when it may. */
export function changedSince(shown: DueTask, now: Task | null): string {
  if (!now) return "It is no longer on this board.";
  if (now.done) return "It is already done on Board.";
  return now.due === shown.due && now.title === shown.title ? "" : "It changed on Board, so it was not moved.";
}
/** Why a move may not be taken back, or "" when it may: only while the date is still the one this card set. */
export const leftAlone = (to: string, now: Task | null): string =>
  !now ? "It is no longer on this board." : now.done ? "It is already done on Board." : now.due === to ? "" : "Its date changed on Board since, so it was left there.";

/** What the person reads when Board, Mini or a rule did not let the date change. `asking`: their own answer was waited for. */
export function refusal(e: unknown, asking: boolean, back: boolean): string {
  const o = isObj(e) || e instanceof Error ? (e as { code?: unknown; message?: unknown }) : {};
  const not = back ? "Not moved back." : "Not moved.";
  if (o.code === "request_denied") return `${not} You did not allow it.`;
  if (o.code === "request_expired" || (o.code === "timeout" && asking)) return `${not} The request was not answered in time.`;
  if (unsure(e)) return `${not} Board did not answer. Try again.`;
  if (o.code === "denied_by_rule") return `${not} A rule in Mini does not let the Dashboard change your board.`;
  if (o.code === "capability_not_granted" || o.code === "capability_not_declared") return `${not} The Dashboard is not allowed to use other apps. You can change that in Settings.`;
  const said = typeof o.message === "string" ? [...o.message.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, 160).join("") : "";
  return `${not} ${said || "Board did not say why."}`;
}
/** Failures after which the date may have changed all the same: the board is read again to see. */
export const unsure = (e: unknown): boolean => ["timeout", "upstream_error", "network_error"].includes(String((e as { code?: unknown } | null)?.code));
/** Failures the next task would meet as well: "Move all" stops there. */
export const stopsAll = (e: unknown): boolean => ["request_denied", "request_expired", "denied_by_rule", "capability_not_granted", "capability_not_declared", "network_error"].includes(String((e as { code?: unknown } | null)?.code));

// ---------------------------------------------------------------- planned earlier today

export interface Planned { task: string; start: string; minutes: number }
const STAMP = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)$/;

/** The times Schedule says are over, checked: only today's, and only as long as a time can be. */
export function plannedOf(out: unknown, now: number): Planned[] {
  const today = dayOf(now);
  return (isObj(out) && Array.isArray(out.tasks) ? out.tasks : []).slice(0, 100).flatMap((x): Planned[] => {
    if (!isObj(x) || typeof x.task !== "string" || typeof x.start !== "string" || typeof x.end !== "string" || !STAMP.test(x.start) || !STAMP.test(x.end)) return [];
    const minutes = Math.round((new Date(x.end).getTime() - new Date(x.start).getTime()) / 60_000);
    return x.start.startsWith(today) && minutes >= 5 && minutes < 1440 ? [{ task: x.task, start: x.start, minutes }] : [];
  });
}

/** Schedule's own form, filled in for the task at the same hour of the next working day. `at` keeps a restored window from asking again. */
export function planAgain(t: { id: string; title: string }, p: Planned, now: number): OpenTarget {
  const title = t.title.slice(0, 120).replace(/[\ud800-\udbff]$/, "").trim();
  return { app: SCHEDULE_APP, view: "main", params: { planFor: { app: BOARD_APP, task: t.id, title, minutes: p.minutes, start: `${nextWorkingDay(now)}${p.start.slice(10)}` }, at: now } };
}

/** Check-ins, asked to gather today: the date and when it was asked, nothing of what the day held. */
export const writeCheckin = (now: number): OpenTarget => ({ app: CHECKIN_APP, view: "main", params: { fromDay: dayOf(now), at: now } });

// ---------------------------------------------------------------- the lines

export interface TaskRow { task: DueTask; /** Still due and still pressable. */ due: boolean; move?: Move; /** A time set aside for it today that is over. */ planned?: Planned }
export interface OpenTasks {
  /** The first few that are due, and every one that was pressed on its own, in one order: a line stays where it was pressed. */
  rows: TaskRow[];
  /** How many more are due. */
  more: number;
  /** Everything that is due now: what "Move all" would move. */
  due: DueTask[];
  /** Not due, with a time set aside today that is over. */
  planned: { task: DueTask; planned: Planned }[];
  /** Moved from this card, and still where they were put. */
  moved: DueTask[];
  busy: boolean;
  /** The board holds more tasks than were read, so every count is only a lower bound. */
  capped: boolean;
}

export function openTasks(board: unknown, passed: readonly Planned[], pressed: Moves, now: number): OpenTasks {
  const moves = movesOf(pressed, now);
  const read = boardOf(board), tasks = read?.tasks ?? [];
  const times = new Map(passed.map((p) => [p.task, p]));
  const is = (id: string, ...what: Move["is"][]): boolean => { const m = moves.get(id); return !!m && what.includes(m.is); };
  const plain = ({ id, title, due }: Task): DueTask => ({ id, title, due });
  const byDate = (a: DueTask, b: DueTask) => a.due.localeCompare(b.due) || a.id.localeCompare(b.id);
  const due = dueOf(tasks, dayOf(now)).filter((t) => !is(t.id, "moved", "returning", "moving")).map(plain).sort(byDate);
  const all = [...moves.values()];
  const moving = all.filter((m) => m.is === "moving").map((m) => m.task);
  const lines = [...due, ...moving].sort(byDate).slice(0, TASK_LINES);
  const alone = all.filter((m) => !m.all && !lines.some((t) => t.id === m.task.id)).map((m) => m.task);
  const rows = [...lines, ...alone].sort(byDate).map((task): TaskRow => {
    const move = moves.get(task.id), planned = times.get(task.id);
    return { task, due: due.some((t) => t.id === task.id), ...(move ? { move } : {}), ...(planned ? { planned } : {}) };
  });
  return {
    rows, due,
    more: due.filter((t) => !rows.some((r) => r.task.id === t.id)).length,
    planned: tasks.flatMap((t) => { const p = times.get(t.id); return p && !t.done && !due.some((d) => d.id === t.id) && !moves.has(t.id) ? [{ task: plain(t), planned: p }] : []; }),
    moved: all.filter((m) => m.is === "moved" || m.is === "returning").map((m) => m.task),
    busy: all.some((m) => m.is === "moving" || m.is === "returning"),
    capped: read?.capped === true,
  };
}

/** "3 tasks moved to Mon 28 Dec.", or the one task by its name. */
export const movedWords = (moved: readonly DueTask[], to: string): string =>
  moved.length === 1 ? `\u201c${moved[0]?.title}\u201d moved to ${dateWords(to)}.` : `${moved.length} tasks moved to ${dateWords(to)}.`;

/** An app's answer that may be read and shown now. */
export const readable = (s: WrapSource): boolean => s.installed && !s.hidden && s.error === undefined;
/** The open lines that are not about a due task: those are drawn from `openTasks`. */
export const otherLines = (lines: readonly WrapLine[]): WrapLine[] => lines.filter((l) => !l.id.startsWith("task:") && l.id !== "tasks-more");

/** Nothing is open, as far as every app that is here could say. One that could not be read may still hold something. */
export function nothingOpen(i: WrapInput, others: readonly WrapLine[], t: OpenTasks): boolean {
  const heard = (s: WrapSource) => !s.installed || readable(s);
  return !others.length && !t.due.length && !t.planned.length && !t.busy && heard(i.runs) && heard(i.board) && (!i.board.installed || boardOf(i.board.out) !== null) && !t.capped
    && !(i.requests && !i.requests.ok && i.requests.reason === "error");
}
