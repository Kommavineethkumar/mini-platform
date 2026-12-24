// Wrap up the day (Labs, `labsWrapup`), closing the day: what becomes of the tasks that were for today and are still open.
// Pure: which tasks those are, the days they can go to, what one press does, the words, and what is kept so that it can be
// undone and so that the next morning can say what came along. settleRun.ts makes the changes, WrapUpCard.tsx draws them.
//
// Rules:
//   - Only the person's own tasks. On a team's board the Board was asked for theirs alone; on a personal one a bot's are left out.
//   - A due date changes only when it is today or past. A task that was only picked for today (Board, "Plan today") goes into
//     the plan of the day it is carried to, on this device, and its own date, or having none, stays as it is. So does one that
//     only had a time set aside today that is over; planning a new time for it is Schedule's (closeDay.ts).
//   - A task with time set aside later today is still planned: it says when, and stays unless the person chooses otherwise. Once
//     that time is over and it is still open, it is a task like the others.
//   - Nothing happens before the press, and the press says what it does. A task nobody decided about stays as it is.
import type { WorkingDays } from "@mini/kit";
import type { OpenTarget } from "./types";
import { sameName, type Ahead, type Planned } from "./closeDay";
import { dayAfter, dayOf } from "./days";

export const BOARD_APP = "dev.mini.teamboard";
export const UPDATE_TASK = "teamboard.task.update.v1";
export const PICK_TASKS = "teamboard.today.pick.v1";

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown, max = 160): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: unknown): v is string => typeof v === "string" && DAY_RE.test(v);
const count = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** Noon of a local day: a clock change never moves it to another day. */
export const noon = (day: string): Date => { const [y = 0, m = 1, d = 1] = day.split("-").map(Number); return new Date(y, m - 1, d, 12); };
const daysFrom = (a: string, b: string): number => Math.round((noon(b).getTime() - noon(a).getTime()) / 86_400_000);

// ---------------------------------------------------------------- the board

export interface Task { id: string; title: string; due: string; column: string; done: boolean; changed: number; blocked: boolean; bot: boolean }
export interface Board {
  tasks: Task[];
  doneName: string;
  /** The done column's id. */
  doneColumn: string;
  /** Marking done goes through a review here, or is only for a person on the board itself, so it is done on the task's own card. */
  review: boolean;
  readOnly: boolean;
  /** The project's name, else the workspace's. */
  place: string;
  /** The project whose board this is, "" for the workspace's own; left out when the Board does not say. */
  project?: string;
  /** How many tasks the answer held, for the caller's own limit. */
  held: number;
}
/** `teamboard.tasks.list.v1`, checked. Null when it is not an answer that can be read. */
export function boardOf(out: unknown): Board | null {
  if (!isObj(out) || !Array.isArray(out.tasks) || !isObj(out.board) || !Array.isArray(out.board.columns)) return null;
  const board = out.board, columns = (board.columns as unknown[]).filter(isObj);
  const done = columns.find((c) => typeof c.id === "string" && c.id === board.doneColumn) ?? columns[columns.length - 1];
  if (!done) return null;
  const tasks = out.tasks.filter(isObj).flatMap((t): Task[] => {
    const id = text(t.id, 200), title = text(t.title);
    if (!id || !title) return [];
    return [{ id, title, due: isDay(t.due) ? t.due : "", column: text(t.columnId, 200), done: t.columnId === done.id, changed: count(t.updatedAt), blocked: t.blocked === true, bot: typeof t.assignee === "string" && /^(?:bot|agent):/.test(t.assignee) }];
  });
  return { tasks, doneName: text(done.name, 40) || "Done", doneColumn: text(done.id, 200), review: typeof board.doneColumn === "string" || board.finishOnBoard === true, readOnly: board.readOnly === true, place: text(board.project, 80) || text(board.workspace, 80), ...(typeof board.projectId === "string" && /^[\w.-]{0,100}$/.test(board.projectId) ? { project: board.projectId } : {}), held: out.tasks.length };
}
/** The ids picked for `today` in Board's "Plan today" (`teamboard.today.list.v1`), in the person's order. A list of another day is not today's. */
export function picksOf(out: unknown, today: string): string[] {
  if (!isObj(out) || out.day !== today || !Array.isArray(out.tasks)) return [];
  return [...new Set(out.tasks.filter(isObj).map((t) => text(t.id, 200)).filter(Boolean))];
}

// ---------------------------------------------------------------- the days

/** The days off where the person is, 1 for Monday to 7 for Sunday. */
export function daysOff(): readonly number[] {
  try {
    const locale = new Intl.Locale(new Intl.DateTimeFormat().resolvedOptions().locale) as Intl.Locale & { weekInfo?: { weekend?: number[] }; getWeekInfo?(): { weekend?: number[] } };
    const off = (locale.getWeekInfo?.() ?? locale.weekInfo)?.weekend;
    if (Array.isArray(off) && off.length > 0 && off.length < 7) return off;
  } catch { /* an engine without it: Saturday and Sunday */ }
  return [6, 7];
}
const isOff = (day: string, off: readonly number[]): boolean => off.includes(noon(day).getDay() || 7);
const after = (day: string): string => dayAfter(noon(day).getTime());

/** `next` is the default. `to` is how the day reads after "to" and "for". */
export interface CarryDay { id: "next" | "tomorrow" | "week"; day: string; label: string; to: string; sub: string }
/**
 * The days off that part one week from the next, for someone whose own days off are `own`: of the runs of days off, the one that
 * falls on the weekend where they are, else the longest. A free Wednesday does not start a new week. With no day off, `off` stands.
 */
function weekendOf(own: readonly number[], off: readonly number[]): readonly number[] {
  const at = (d: number) => ((d - 1 + 7) % 7) + 1;
  const runs = own.filter((d) => !own.includes(at(d - 1))).map((first) => { const run = [first]; while (own.includes(at(first + run.length))) run.push(at(first + run.length)); return run; });
  const shared = (r: readonly number[]) => r.filter((d) => off.includes(d)).length;
  return runs.sort((a, b) => shared(b) - shared(a) || b.length - a.length)[0] ?? off;
}
/** How many days ahead `carryDays` can look: next week's first working day is never further. */
export const CARRY_AHEAD = 15;

/**
 * Where a task can go: the next working day, named when that is not tomorrow; tomorrow all the same; and the start of next week. A
 * day is offered once. `known`: the person's own working days, where they set them in Schedule; else the weekend where they are counts.
 */
export function carryDays(now: number, locale: readonly number[] = daysOff(), known?: WorkingDays): [CarryDay, ...CarryDay[]] {
  const today = dayOf(now), tomorrow = after(today);
  const own = known?.size ? [...new Set([...known].flatMap(([d, w]) => (w.off ? [noon(d).getDay() || 7] : [])))] : null;
  const off = own ?? locale, weekend = own ? weekendOf(own, locale) : locale;
  let next = tomorrow;
  for (let i = 0; i < 6 && isOff(next, off); i++) next = after(next);
  // Next week starts after the coming days off, or after these when today is one.
  let week = today;
  for (let i = 0; i < 7 && !isOff(week, weekend); i++) week = after(week);
  for (let i = 0; i < 7 && isOff(week, weekend); i++) week = after(week);
  for (let i = 0; i < 6 && isOff(week, off); i++) week = after(week);
  const sub = (day: string) => noon(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });
  const name = noon(next).toLocaleDateString(undefined, { weekday: "long" });
  const first: CarryDay = next === tomorrow ? { id: "next", day: next, label: "Tomorrow", to: "tomorrow", sub: sub(next) } : { id: "next", day: next, label: name, to: name, sub: sub(next) };
  const more: CarryDay[] = [
    { id: "tomorrow", day: tomorrow, label: "Tomorrow", to: "tomorrow", sub: sub(tomorrow) },
    { id: "week", day: week, label: "Next week", to: "next week", sub: sub(week) },
  ];
  return [first, ...more.filter((d, i) => d.day !== first.day && more.findIndex((x) => x.day === d.day) === i)];
}

/** "Due today", "Was due yesterday", "Was due Monday", "Was due Dec 3", "Due Friday". */
export function dueWords(due: string, today: string): string {
  const n = daysFrom(today, due);
  const day = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : noon(due).toLocaleDateString(undefined, n > -7 && n < 7 ? { weekday: "long" } : due.slice(0, 4) === today.slice(0, 4) ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  return `${n < 0 ? "Was due" : "Due"} ${day}`;
}

// ---------------------------------------------------------------- what is still open

export interface SettleItem {
  id: string; title: string;
  due: string; column: string; picked: boolean;
  /** Why it is here: "Due today", "Was due Monday", "Picked for today", "Planned for 11:00 today". */
  note: string;
  /** The time set aside for it today that is over. */
  passed?: Planned;
  /** The time set aside for it that is on now or still to come today. */
  ahead?: Ahead;
  /** Whether the press can carry it to another day, and whether it can mark it done. */
  canMove: boolean; canDone: boolean;
  open: OpenTarget;
}
export interface SettleOf { board: Board; picks: readonly string[]; /** Times set aside today that are over. */ passed?: readonly Planned[]; /** The person's own times that are not over yet today, soonest first. */ ahead?: readonly Ahead[]; today: string; /** This Board can put a task in the plan of a later day. */ canPick: boolean; carried: Carried }

/** "5:00 – 6:00 PM", as the person's clock says it. */
const rangeWords = (a: Ahead): string => new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).formatRange(a.start, a.end);
const clock = (p: Planned | undefined): number => (p ? Number(p.start.slice(11, 13)) * 60 + Number(p.start.slice(14, 16)) : 0);
/** The person's open tasks that were for today: what they picked, then what is due today, then what was due before, the latest first, then what had a time today. */
export function settleItems({ board, picks, passed = [], ahead = [], today, canPick, carried }: SettleOf): SettleItem[] {
  const at = new Map(picks.map((id, i) => [id, i])), times = new Map(passed.map((p) => [p.task, p])), told = dayIn(carried, today);
  const left = new Set(told?.left ?? []), moved = new Map((told?.moved ?? []).map((m) => [m.id, m]));
  const settled = (t: Task): boolean => {
    const m = moved.get(t.id);
    // An answer from before the move still has the old date; one from after it is believed, whoever changed it again.
    return left.has(t.id) || (!!m && (m.kind === "pick" || m.stamp === null || t.changed < m.stamp || (m.kind === "due" && t.due === m.to)));
  };
  const isDue = (t: Task): boolean => !!t.due && t.due <= today;
  const rank = (t: Task): [number, number] => { const i = at.get(t.id); return i !== undefined ? [0, i] : isDue(t) ? [1, -daysFrom(today, t.due)] : [2, clock(times.get(t.id))]; };
  return board.tasks.filter((t) => !t.done && !t.bot && (at.has(t.id) || isDue(t) || times.has(t.id)) && !settled(t))
    .map((t, i) => ({ t, i, r: rank(t) })).sort((a, b) => a.r[0] - b.r[0] || a.r[1] - b.r[1] || a.i - b.i)
    .map(({ t }): SettleItem => {
      const picked = at.has(t.id), dated = isDue(t), time = times.get(t.id);
      const later = ahead.find((a) => sameName(a.title, t.title)), planned = later && `Planned ${rangeWords(later)} today`;
      const why = planned ?? (picked || !time ? "Picked for today" : `Planned for ${new Date(time.start).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} today`);
      const due = t.due && dueWords(t.due, today);
      return {
        id: t.id, title: t.title, due: t.due, column: t.column, picked, ...(time ? { passed: time } : {}), ...(later ? { ahead: later } : {}),
        // "Planned 5 to 6 PM today" says already that it is for today.
        note: planned && t.due === today ? planned : dated && !planned ? due : due ? `${why}, ${due.charAt(0).toLowerCase()}${due.slice(1)}` : why,
        canMove: !board.readOnly && (dated || canPick), canDone: !board.readOnly && !board.review && !t.blocked,
        open: { app: BOARD_APP, view: "main", params: { task: t.id } },
      };
    });
}

// ---------------------------------------------------------------- what the press does

export type Choice = CarryDay["id"] | "leave" | "done";
/** The choice that stands for a task: the person's, as long as it can still be made, else the default. */
export function choiceOf(i: SettleItem, chosen: ReadonlyMap<string, Choice>, days: readonly CarryDay[]): Choice {
  const c = chosen.get(i.id);
  if (c === "leave" || (c === "done" && i.canDone) || (i.canMove && days.some((d) => d.id === c))) return c as Choice;
  return i.canMove && !i.ahead ? "next" : "leave";
}

export type Step =
  /** A new due date. `pick`: it was in the plan for today too, so it goes into that day's. */
  | { kind: "due"; id: string; title: string; was: string; to: string; pick: boolean }
  | { kind: "pick"; id: string; title: string; was: string; to: string }
  | { kind: "done"; id: string; title: string; was: string; from: string }
  /** `waits`: nobody decided it, its time today is still to come. */
  | { kind: "leave"; id: string; title: string; waits?: true };

export function stepsOf(items: readonly SettleItem[], chosen: ReadonlyMap<string, Choice>, days: readonly CarryDay[], today: string, canPick: boolean): Step[] {
  return items.map((i): Step => {
    const base = { id: i.id, title: i.title }, c = choiceOf(i, chosen, days);
    if (c === "done") return { ...base, kind: "done", was: i.due, from: i.column };
    const to = days.find((d) => d.id === c)?.day;
    if (!to) return { ...base, kind: "leave", ...(i.ahead && !chosen.has(i.id) ? { waits: true as const } : {}) };
    return i.due && i.due <= today ? { ...base, kind: "due", was: i.due, to, pick: i.picked && canPick } : { ...base, kind: "pick", was: i.due, to };
  });
}
const moves = (s: readonly Step[]) => s.filter((x) => x.kind === "due" || x.kind === "pick");
const placeOf = (steps: readonly { to: string }[], days: readonly CarryDay[]): string => {
  const all = new Set(steps.map((x) => x.to)), [one] = all;
  return all.size === 1 ? days.find((d) => d.day === one)?.to ?? (one ? dayName(one) : "") : "";
};
const dayName = (day: string): string => noon(day).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

/** What the button says it does. Empty when everything stays as it is: then there is nothing to press. */
export function pressWords(steps: readonly Step[], days: readonly CarryDay[]): string {
  const m = moves(steps), done = steps.filter((x) => x.kind === "done").length, to = placeOf(m, days);
  if (steps.length === 1) return m.length ? `Move to ${to}` : done ? "Mark done" : "";
  const parts = [...(m.length ? [`Move ${m.length}${to ? ` to ${to}` : ""}`] : []), ...(done ? [`mark ${done} done`] : [])].join(", ");
  return parts.charAt(0).toUpperCase() + parts.slice(1);
}
/** What the button's words leave out: who else sees it, and what happens to a task without a date of its own to move. */
export function hintWords(steps: readonly Step[], days: readonly CarryDay[], team: boolean): string {
  const dated = steps.some((x) => x.kind === "due"), done = steps.some((x) => x.kind === "done");
  const plan = steps.filter((x) => x.kind === "pick"), n = plan.length, to = placeOf(plan, days) || "that day";
  return [
    ...(team && (dated || done) ? [`Your team sees ${[...(dated ? ["new due dates"] : []), ...(done ? ["what is done"] : [])].join(" and ")}.`] : []),
    ...(!n ? [] : plan.every((x) => !x.was)
      ? [`${n === 1 ? "1 without a due date goes" : `${n} without a due date go`} into your plan for ${to}, on this device.`]
      : [`${n === 1 ? "1 goes" : `${n} go`} into your plan for ${to}, on this device. ${n === 1 ? "Its due date does" : "Their due dates do"} not change.`]),
  ].join(" ");
}

// ---------------------------------------------------------------- what is kept

export const CARRY_KEY = "wrapup.carried.v1";
/** Days kept: long enough for what went to next week to be told on its morning. */
const CARRY_DAYS = 8;
const CARRY_MOST = 500;

/** One change that was made. */
export interface Moved {
  id: string; title: string; kind: "due" | "pick" | "done";
  /** The due date before, or "" for none. */
  was: string;
  /** The day it went to. Empty for one marked done. */
  to: string;
  /** The column it was in, for one marked done. */
  from?: string;
  /** The Board's own stamp on the task right after. Null: the answer was lost. */
  stamp: number | null;
  /** It was put in the plan of `to` by this. */
  planned?: true;
  /** It changed since, so Undo leaves it alone. */
  kept?: true;
}
export interface CarriedDay { day: string; moved: Moved[]; /** Decided to stay as they are. */ left: string[]; /** The day the line about it first showed. */ shown?: string; /** Opened, done or dismissed. */ closed?: true }
export type Carried = readonly CarriedDay[];
export const dayIn = (c: Carried, day: string): CarriedDay | undefined => c.find((x) => x.day === day);

export function parseCarried(v: unknown, today: string): CarriedDay[] {
  const seen = new Set<string>();
  return (isObj(v) && Array.isArray(v.days) ? v.days : []).filter(isObj).flatMap((d): CarriedDay[] => {
    if (!isDay(d.day) || seen.has(d.day) || daysFrom(d.day, today) > CARRY_DAYS) return [];
    seen.add(d.day);
    const ids = new Set<string>();
    const moved = (Array.isArray(d.moved) ? d.moved : []).slice(0, CARRY_MOST).filter(isObj).flatMap((m): Moved[] => {
      const id = text(m.id, 200), title = text(m.title), kind = m.kind === "due" || m.kind === "pick" || m.kind === "done" ? m.kind : null;
      if (!id || ids.has(id) || !kind || (kind !== "done" && !isDay(m.to)) || (kind === "done" && !text(m.from, 200))) return [];
      ids.add(id);
      return [{ id, title: title || "A task", kind, was: isDay(m.was) ? m.was : "", to: isDay(m.to) ? m.to : "", ...(kind === "done" ? { from: text(m.from, 200) } : {}), stamp: count(m.stamp) || null, ...(m.planned === true ? { planned: true as const } : {}), ...(m.kept === true ? { kept: true as const } : {}) }];
    });
    const left = [...new Set((Array.isArray(d.left) ? d.left : []).slice(0, CARRY_MOST).map((x) => text(x, 200)).filter(Boolean))];
    return moved.length || left.length ? [{ day: d.day, moved, left, ...(isDay(d.shown) ? { shown: d.shown } : {}), ...(d.closed === true ? { closed: true as const } : {}) }] : [];
  }).sort((a, b) => a.day.localeCompare(b.day));
}
/** One day changed. A day with nothing left in it goes. */
export function withDay(c: Carried, day: string, edit: (d: CarriedDay) => CarriedDay): CarriedDay[] {
  const next = edit(dayIn(c, day) ?? { day, moved: [], left: [] });
  return [...c.filter((x) => x.day !== day), ...(next.moved.length || next.left.length ? [next] : [])].sort((a, b) => a.day.localeCompare(b.day));
}
/** Something done to a task, over whatever this day had for it. */
export const addMoved = (d: CarriedDay, m: Moved): CarriedDay => ({ ...d, moved: [...d.moved.filter((x) => x.id !== m.id), m], left: d.left.filter((x) => x !== m.id) });
export const undoable = (d: CarriedDay | undefined): Moved[] => (d?.moved ?? []).filter((m) => !m.kept);

// ---------------------------------------------------------------- the words afterwards

/** "3 moved to tomorrow. 1 marked done. 2 left as they are." */
export function settledWords(d: CarriedDay | undefined, days: readonly CarryDay[]): string {
  const now = undoable(d), m = now.filter((x) => x.kind !== "done"), done = now.length - m.length, left = d?.left.length ?? 0;
  const places = new Set(m.map((x) => x.to));
  return [
    ...[...places].sort().map((to) => { const n = m.filter((x) => x.to === to).length; return `${n} moved to ${placeOf([{ to }], days)}.`; }),
    ...(done ? [`${done} marked done.`] : []),
    ...(left ? [`${left} left as ${left === 1 ? "it is" : "they are"}.`] : []),
  ].join(" ");
}

// ---------------------------------------------------------------- the next morning

export interface Morning { /** Whose day it is told for. */ days: string[]; ids: string[]; text: string; open: OpenTarget }
/**
 * The one line about what was carried over: on the day it was carried to, or the first day after it that the Dashboard is open,
 * and only that day. `board` leaves out what is done, gone or on another day by now; without an answer the record itself speaks.
 */
export function morningOf(c: Carried, board: Board | null, now: number): Morning | null {
  const today = dayOf(now), by = new Map((board?.tasks ?? []).map((t) => [t.id, t]));
  const still = (m: Moved): boolean => { if (!board) return true; const t = by.get(m.id); return !!t && !t.done && (m.kind === "pick" || t.due === m.to || (!!t.due && t.due <= today)); };
  const days: string[] = [], from: string[] = [], ids = new Set<string>();
  for (const d of c) {
    if (d.day >= today || d.closed || (d.shown && d.shown !== today)) continue;
    const here = d.moved.filter((m) => m.kind !== "done" && m.to <= today);
    if (!here.length) continue;
    days.push(d.day);
    const open = here.filter(still);
    if (open.length) from.push(d.day);
    for (const m of open) ids.add(m.id);
  }
  if (!days.length) return null;
  const n = ids.size, [one] = from, [id] = ids;
  const back = one ? daysFrom(one, today) : 0;
  const when = from.length !== 1 || !one ? "over to today" : back === 1 ? "from yesterday" : back < 7 ? `from ${noon(one).toLocaleDateString(undefined, { weekday: "long" })}` : `from ${dayName(one)}`;
  return { days, ids: [...ids], text: n ? `${n} ${n === 1 ? "task" : "tasks"} carried ${when}` : "", open: { app: BOARD_APP, view: "main", params: n === 1 ? { task: id } : { plan: "today" } } };
}
