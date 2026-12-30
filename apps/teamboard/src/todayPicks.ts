// Plan today (Labs, Board's own `labsPlanToday` setting, off by default): which tasks a person means to do today, in what
// order and for how long, and whether that fits before the end of the working day. Pure: the kept list and its edits, the
// groups to choose from, the free time and the words. useToday.tsx keeps it, PlanToday.tsx draws it, the worker reads it.
//
// The picks are the person's own: they stay in `storage.kv` on this device, per board and per day, and never go on the board.
import { assignedUserId, bare, boardDoneColumn, daysUntil, isBotTask } from "./core";
import { cannotRead } from "./boardParts";
import type { BoardData, Column, Ctx, Task } from "./core";
import { readPicked, standing, todoTask } from "./noteTodos";
import type { NotesSaid, PickedTodo } from "./noteTodos";
import { addDays, dayLabel, isDay, weekStart } from "./plan";
import type { KvStore } from "./personal";
import { readPlanned } from "./taskTime";
import type { PlannedSlot } from "./taskTime";
import { waitingColumns } from "./waiting";

/** How long a task may be planned for, in minutes. */
export const LENGTHS = [15, 30, 45, 60, 90, 120] as const;
export const DEFAULT_LENGTH = 30;
/** A day longer ago than this is dropped, and one further ahead (what the person carried over to a later day). */
export const KEEP_DAYS = 7;
/** More than this in one day is not a plan. */
export const MAX_PICKS = 30;
/** The working day, in minutes after midnight: the hours Schedule's own Labs count by. */
export const DAY_STARTS = 8 * 60, DAY_ENDS = 18 * 60;

/** `todo`: not a task of the board but a to-do in a note (noteTodos.ts). A Board from before it keeps the id and shows nothing for it. */
export interface Planned { id: string; minutes: number; todo?: PickedTodo }
/** `settled`: what was left of this day was already offered on a later one, and answered. */
export interface DayPicks { picks: Planned[]; settled?: true }
export interface Kept { v: 1; days: Record<string, DayPicks> }

/** One list for each board: a project's, or the workspace's own (the personal board is the workspace's). */
export const todayKey = (ctx: Pick<Ctx, "project">): string => `teamboard.today.${bare(ctx.project) || "workspace"}`;

const lengthOf = (v: unknown): number => LENGTHS.find((n) => n === v) ?? DEFAULT_LENGTH;
const record = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null);

/** What is kept, as it can be trusted: anything unexpected is left out, and so is every day too old (or not yet here) to matter. */
export function parseKept(raw: unknown, today: string): Kept {
  const days: Kept["days"] = {}, stored = record(record(raw)?.v === 1 ? record(raw)?.days : null);
  for (const [day, value] of Object.entries(stored ?? {})) {
    // a day more ahead stays: the clock of someone who travels west goes back a day
    if (!isDay(day) || day < addDays(today, -KEEP_DAYS) || day > addDays(today, KEEP_DAYS + 1)) continue;
    const entry = record(value), seen = new Set<string>(), picks: Planned[] = [];
    for (const p of Array.isArray(entry?.picks) ? entry.picks : []) {
      const id = record(p)?.id, kept = record(p)?.todo;
      if (typeof id !== "string" || !id || id.length > 200 || seen.has(id) || picks.length >= MAX_PICKS) continue;
      const todo = kept === undefined ? null : readPicked(kept, id);
      if (kept !== undefined && !todo) continue;
      seen.add(id);
      picks.push({ id, minutes: lengthOf(record(p)?.minutes), ...(todo ? { todo } : {}) });
    }
    if (picks.length || entry?.settled === true) days[day] = { picks, ...(entry?.settled === true ? { settled: true as const } : {}) };
  }
  return { v: 1, days };
}

export const picksOn = (k: Kept, day: string): Planned[] => k.days[day]?.picks ?? [];
const withPicks = (k: Kept, day: string, picks: Planned[]): Kept => ({ v: 1, days: { ...k.days, [day]: { ...k.days[day], picks } } });

/** Adds at the end, or at `at`. What is picked already stays where it is. */
export function addPicks(k: Kept, day: string, add: readonly Planned[], at?: number): Kept {
  const cur = picksOn(k, day), have = new Set(cur.map((p) => p.id));
  const fresh = add.filter((p) => !have.has(p.id) && have.add(p.id)).slice(0, Math.max(0, MAX_PICKS - cur.length));
  if (!fresh.length) return k;
  const i = at === undefined ? cur.length : Math.max(0, Math.min(cur.length, at));
  return withPicks(k, day, [...cur.slice(0, i), ...fresh, ...cur.slice(i)]);
}
export function dropPicks(k: Kept, day: string, ids: readonly string[]): Kept {
  return withPicks(k, day, picksOn(k, day).filter((p) => !ids.includes(p.id)));
}
export function setLength(k: Kept, day: string, id: string, minutes: number): Kept {
  return withPicks(k, day, picksOn(k, day).map((p) => (p.id === id ? { ...p, minutes: lengthOf(minutes) } : p)));
}
/** A picked to-do was ticked in its note from here, or opened again. */
export function markTodo(k: Kept, day: string, id: string, done: boolean): Kept {
  return withPicks(k, day, picksOn(k, day).map((p) => {
    if (p.id !== id || !p.todo) return p;
    const { done: _was, ...todo } = p.todo;
    return { ...p, todo: done ? { ...todo, done: true as const } : todo };
  }));
}
/** Moves one before another, or to the end (`before` null). By the tasks' ids, since the list may hold some not on the board any more. */
export function placePick(k: Kept, day: string, id: string, before: string | null): Kept {
  const cur = picksOn(k, day), p = cur.find((x) => x.id === id);
  if (!p || id === before) return k;
  const rest = cur.filter((x) => x.id !== id), i = before === null ? -1 : rest.findIndex((x) => x.id === before);
  return withPicks(k, day, i < 0 ? [...rest, p] : [...rest.slice(0, i), p, ...rest.slice(i)]);
}
export function settleDay(k: Kept, day: string, settled: boolean): Kept {
  const { settled: _was, ...rest } = k.days[day] ?? { picks: [] };
  return { v: 1, days: { ...k.days, [day]: settled ? { ...rest, settled: true } : rest } };
}

/** What was picked on the last planned day before this one, is still open, was not offered yet and is not in the plan of this day or a later one. */
export function leftOver(k: Kept, today: string, open: (id: string) => boolean): { day: string; picks: Planned[] } | null {
  const day = Object.keys(k.days).filter((d) => d < today && picksOn(k, d).length > 0).sort().at(-1);
  if (!day || k.days[day]?.settled) return null;
  const now = new Set(Object.keys(k.days).filter((d) => d >= today).flatMap((d) => picksOn(k, d).map((p) => p.id)));
  const picks = picksOn(k, day).filter((p) => !now.has(p.id) && open(p.id));
  return picks.length ? { day, picks } : null;
}
/** "Not finished yesterday", or the day it was when the last plan is older. */
export const leftOverWords = (day: string, today: string): string => `Not finished ${day === addDays(today, -1) ? "yesterday" : `on ${dayLabel(day, { weekday: "long" })}`}`;

const matters = (day: string, today: string): boolean => isDay(day) && day >= addDays(today, -KEEP_DAYS) && day <= addDays(today, KEEP_DAYS + 1);
/**
 * What to store in place of `raw`: a pick or a day in it that cannot be read stays with the rest. Throws when none of it can be
 * and it is about a day that still matters; later it is in nobody's way.
 */
function keptOver(raw: unknown, next: Kept, today: string): unknown {
  if (raw === undefined || raw === null) return next;
  const o = record(raw), stored = o?.v === 1 ? record(o.days) : null, was = parseKept(raw, today), days: Record<string, unknown> = { ...next.days };
  if (!stored) {
    if ((JSON.stringify(raw).match(/\d{4}-\d\d-\d\d/g) ?? []).some((day) => matters(day, today))) throw cannotRead("What you picked for today");
    return next;
  }
  for (const [day, value] of Object.entries(stored)) {
    if (!matters(day, today) || value === null) continue;
    const picks = record(value)?.picks, now = next.days[day];
    if (!Array.isArray(picks)) {
      if (now && JSON.stringify(now) !== JSON.stringify(was.days[day])) throw cannotRead("What you picked for that day");
      days[day] = value;
      continue;
    }
    const known = new Set(picksOn(was, day).map((p) => p.id)), odd = picks.filter((p) => p !== null && !known.has(String(record(p)?.id)));
    if (odd.length) days[day] = { ...now, picks: [...(now?.picks ?? []), ...odd] };
  }
  return { v: 1, days };
}

/** One change over what is stored now. A write of another window in between is kept: the change is made again on top of it. */
export async function writeKept(store: KvStore, key: string, today: string, edit: (k: Kept) => Kept): Promise<Kept> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const raw = await store.get(key), next = edit(parseKept(raw, today)), all = keptOver(raw, next, today);
    if (JSON.stringify(raw ?? null) === JSON.stringify(all)) return next;
    if (store.compareExchange) {
      try { if (await store.compareExchange(key, raw ?? undefined, all)) return next; continue; }
      catch (e) { if ((e as { code?: unknown })?.code !== "unsupported") throw e; }
    }
    await store.set(key, all);
    return next;
  }
  throw new Error("The picks kept changing in another window.");
}

// ---------------------------------------------------------------- carried over from the Dashboard

/** Ids asked for in one call are at most this many. */
const CARRY_MOST = 100;
const refuse = (code: string, message: string) => Object.assign(new Error(message), { code });

/**
 * Who may put a task in the plan of a day (`teamboard.today.pick.v1`): the person, and the Dashboard's evening card, which asks
 * only when they press its button. Never an agent, a run, a recipe or another app: this plan is what the person means to do.
 */
export function mayPick(actor: { kind: string; appId?: string }, task: string | undefined): void {
  if (!task && (actor.kind === "user" || (actor.kind === "app" && actor.appId === "dev.mini.dashboard"))) return;
  throw refuse("forbidden", "Only you can change your plan for a day.");
}
export interface Carry { day: string; add: string[]; remove: string[] }
/** What was asked, checked: a day from today to a week ahead, and tasks by id. */
export function readCarry(input: unknown, today: string): Carry {
  const i = record(input) ?? {}, day = typeof i.day === "string" ? i.day : "";
  if (!isDay(day) || day < today || day > addDays(today, KEEP_DAYS)) throw refuse("invalid_input", `"day" must be a day from today to ${KEEP_DAYS} days ahead, YYYY-MM-DD.`);
  const ids = (v: unknown, name: string): string[] => {
    if (v === undefined) return [];
    if (!Array.isArray(v) || v.length > CARRY_MOST || v.some((x) => typeof x !== "string" || !/^tsk_[a-z0-9]+$/i.test(x))) throw refuse("invalid_input", `"${name}" must be up to ${CARRY_MOST} task ids from teamboard.tasks.list.v1.`);
    return [...new Set(v as string[])];
  };
  return { day, add: ids(i.add, "add"), remove: ids(i.remove, "remove") };
}
/** The change, with how long each was last planned for. What is in the day's plan already stays where it is. */
export function carry(k: Kept, c: Carry): Kept {
  const last = new Map(Object.keys(k.days).sort().flatMap((d) => picksOn(k, d).map((p) => [p.id, p.minutes] as const)));
  const without = c.remove.length ? dropPicks(k, c.day, c.remove) : k;
  return addPicks(without, c.day, c.add.map((id) => ({ id, minutes: last.get(id) ?? DEFAULT_LENGTH })));
}

// ---------------------------------------------------------------- choosing

export type GroupId = "slipped" | "today" | "doing" | "week" | "rest";
export interface Group { id: GroupId; title: string; tasks: Task[] }
const TITLES: [GroupId, string][] = [["slipped", "Slipped"], ["today", "Due today"], ["doing", "Under way"], ["week", "Due in the next 7 days"], ["rest", "Everything else"]];

/** Whether a task is for this person: assigned to them, or on their own board any that no bot has. */
export const isMine = (t: Task, meId: string, personal: boolean): boolean => (personal ? !isBotTask(t) : !!meId && assignedUserId(t) === meId);

export interface GroupInput {
  tasks: readonly Task[]; columns: readonly Column[]; doneColumn: string | undefined; meId: string; personal: boolean; today: string; picked: ReadonlySet<string>;
  /** Tasks whose date was moved from here, with the date they had: they keep their place until this view closes. */
  moved?: ReadonlyMap<string, string | null>;
}
/** My open tasks that are not picked yet, each once under the first group it fits. Empty groups are left out. */
export function planGroups(i: GroupInput): Group[] {
  const order = new Map(i.columns.map((c, n) => [c.id, n])), waiting = waitingColumns(i.columns, i.doneColumn);
  const into: Record<GroupId, { t: Task; due: string | null }[]> = { slipped: [], today: [], doing: [], week: [], rest: [] };
  for (const t of i.tasks) {
    if (!order.has(t.column) || t.column === i.doneColumn || i.picked.has(t.id) || !isMine(t, i.meId, i.personal)) continue;
    const was = i.moved?.get(t.id), due = was !== undefined ? was : isDay(t.due) ? t.due : null, days = daysUntil(due, i.today);
    const id: GroupId = days !== null && days < 0 ? "slipped" : days === 0 ? "today" : !waiting.has(t.column) ? "doing" : days !== null && days <= 7 ? "week" : "rest";
    into[id].push({ t, due });
  }
  const byDue = (a: string | null, b: string | null) => (a === b ? 0 : (a ?? "9999") < (b ?? "9999") ? -1 : 1);
  const place = (a: Task, b: Task) => (order.get(a.column) ?? 0) - (order.get(b.column) ?? 0) || a.order - b.order || a.createdAt - b.createdAt;
  return TITLES.flatMap(([id, title]) => {
    const list = into[id].sort((a, b) => byDue(a.due, b.due) || place(a.t, b.t)).map((x) => x.t);
    return list.length ? [{ id, title, tasks: list }] : [];
  });
}

/** When a task is or was due, in calm words: "Was due yesterday", "Was due Monday", "Was due Nov 30", "Due today", "Due Friday". */
export function whenDue(due: string | null, today: string): string {
  const n = daysUntil(due, today);
  if (due === null || n === null) return "";
  const day = n === 0 ? "today" : n === 1 ? "tomorrow" : n === -1 ? "yesterday" : dayLabel(due, n > -7 && n < 7 ? { weekday: "long" } : due.slice(0, 4) === today.slice(0, 4) ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
  return `${n < 0 ? "Was due" : "Due"} ${day}`;
}

/** The days a slipped task can go to in one press. On a Sunday the next week starts tomorrow, so it is not said twice. */
export function quickDays(today: string): { label: string; day: string; sub: string }[] {
  const sub = (day: string) => dayLabel(day, { weekday: "short", month: "short", day: "numeric" });
  const tomorrow = addDays(today, 1), monday = addDays(weekStart(today), 7);
  return [{ label: "Tomorrow", day: tomorrow, sub: sub(tomorrow) }, ...(monday === tomorrow ? [] : [{ label: "Next week", day: monday, sub: sub(monday) }])];
}
/** "Moved to tomorrow", "Moved to Monday, Dec 28", "Has no date now". */
export function movedWords(to: string | null, today: string): string {
  if (to === null) return "Has no date now";
  const n = daysUntil(to, today);
  return `Moved to ${n === 0 ? "today" : n === 1 ? "tomorrow" : dayLabel(to, { weekday: "long", month: "short", day: "numeric" })}`;
}

// ---------------------------------------------------------------- what is picked

/** `todo`: it is a to-do in a note, and `task` only holds its words and date. */
export interface TodayTask { task: Task; minutes: number; done: boolean; todo?: PickedTodo; /** An open to-do of a note only the person changes, in Notes. */ locked?: true }
/**
 * The picked tasks that are on the board, in the person's order, and between them the picked to-dos as `notes` says they stand.
 * Without `notes` (no answer from it, or somebody who can do nothing with a to-do) the to-dos are left out.
 */
export function todayTasks(picks: readonly Planned[], tasks: readonly Task[], doneColumn: string | undefined, notes: NotesSaid | null = null): TodayTask[] {
  const by = new Map(tasks.map((t) => [t.id, t]));
  return picks.flatMap((p): TodayTask[] => {
    if (p.todo) {
      const now = notes && standing({ id: p.id, todo: p.todo }, notes);
      return !now || now === "gone" ? [] : [{ task: todoTask(p.id, p.todo), minutes: p.minutes, done: now === "done", todo: notes?.open.get(p.id) ?? p.todo, ...(notes?.open.get(p.id)?.locked ? { locked: true as const } : {}) }];
    }
    const task = by.get(p.id);
    return task ? [{ task, minutes: p.minutes, done: task.column === doneColumn }] : [];
  });
}
/** The picked to-dos whose line is not open in its note any more, and was not seen to be ticked. */
export const goneTodos = (picks: readonly Planned[], notes: NotesSaid | null): (Planned & { todo: PickedTodo })[] =>
  picks.flatMap((p) => (p.todo && notes && standing({ id: p.id, todo: p.todo }, notes) === "gone" ? [{ ...p, todo: p.todo }] : []));

/** The line above the board. Null when nothing is picked. */
export function boardLine(list: readonly TodayTask[]): { text: string; next: string | null } | null {
  if (!list.length) return null;
  const done = list.filter((x) => x.done).length;
  return { text: `Today: ${done} of ${list.length} done`, next: list.find((x) => !x.done)?.task.title ?? null };
}

export interface ListedToday { id: string; title: string; minutes: number; column: string; columnId: string; due: string | null; done: boolean }
/**
 * `teamboard.today.list.v1`: what is kept joined with the board. A task that has left the board is left out. So are to-dos from
 * notes: who reads this (Focus, Check-ins, Capital) takes each id for a task of the board, to open it, link to it or mark it done.
 */
export function listToday(raw: unknown, today: string, data: BoardData): ListedToday[] {
  return todayTasks(picksOn(parseKept(raw, today), today), data.tasks, boardDoneColumn(data.board)).map(({ task: t, minutes, done }) => ({
    id: t.id, title: t.title, minutes, column: data.board.columns.find((c) => c.id === t.column)?.name ?? t.column, columnId: t.column, due: t.due, done,
  }));
}

// ---------------------------------------------------------------- the time it takes, and the time there is

/** From and to, in minutes after today's midnight. */
export interface Span { from: number; to: number }
const DAY = 24 * 60;

/** A local `YYYY-MM-DDTHH:mm` as minutes of `day`, held to that day. */
export function minuteOf(stamp: unknown, day: string): number | null {
  const m = typeof stamp === "string" ? /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(stamp) : null;
  if (!m?.[1]) return null;
  return m[1] < day ? 0 : m[1] > day ? DAY : Number(m[2]) * 60 + Number(m[3]);
}
/**
 * When Schedule says the person is busy on `day` (`schedule.events.list.v1`; only the times are read). Null when it could not
 * say. An event that takes the whole day, like a holiday, names the day and does not fill it.
 */
export function busyOn(answer: unknown, day: string): Span[] | null {
  const a = record(answer);
  if (!a || !Array.isArray(a.events) || a.problem !== undefined || a.incomplete === true) return null;
  return a.events.flatMap((e) => {
    const from = minuteOf(record(e)?.start, day), to = minuteOf(record(e)?.end, day);
    return from === null || to === null || to <= from || to - from >= DAY ? [] : [{ from, to }];
  });
}
/** The planned times that fall on `day`, as minutes of it. One block set aside for several of them is one time. */
export const spansOn = (slots: readonly PlannedSlot[], day: string): Span[] => slots.flatMap((s, i) => {
  if (slots.findIndex((x) => x.eventId === s.eventId && x.start === s.start) !== i) return [];
  const from = s.day === day ? minuteOf(s.stamp, day) : null, long = Math.round((s.end - s.start) / 60_000);
  return from === null || from + long > DAY ? [] : [{ from, to: from + long }];
});
/** When each of these picks is planned (`schedule.about.list.v1`), soonest first; one with no time is left out. */
export const plannedTimes = (answer: unknown, ids: readonly string[], now: number): Map<string, PlannedSlot[]> =>
  new Map(ids.flatMap((id) => { const all = readPlanned(answer, id, now); return all.length ? [[id, all] as const] : []; }));
/** What Schedule is asked for these picks: tasks by their id, to-dos from notes by their note and words, which is how a block names them. */
export function plannedAsk(app: string, picks: readonly Planned[]) {
  const todos = picks.flatMap((p) => (p.todo ? [{ id: p.id, noteId: p.todo.noteId, text: p.todo.title }] : []));
  return { app, tasks: picks.flatMap((p) => (p.todo ? [] : [p.id])), ...(todos.length ? { todos } : {}) };
}

/** A gap shorter than the shortest task is no time to plan with. */
const GAP = LENGTHS[0];
/** The stretches worked on a day by someone who has not set their own hours in Schedule. */
export const COMMON_WORK: readonly Span[] = [{ from: DAY_STARTS, to: DAY_ENDS }];
/** Minutes nobody has taken yet, from now to the end of the working day, down to a whole 5. `mine`: blocks for what is in the plan, whose time is theirs to use. `work`: the stretches worked, with lunch between two of them. */
export function freeMinutes(busy: readonly Span[], now: number, mine: readonly Span[] = [], work: readonly Span[] = COMMON_WORK): number {
  const taken = [...busy];
  for (const m of mine) { const i = taken.findIndex((b) => b.from === m.from && b.to === m.to); if (i >= 0) taken.splice(i, 1); }
  taken.sort((x, y) => x.from - y.from);
  let free = 0;
  for (const { from, to } of work) {
    let at = Math.max(now, from);
    for (const b of [...taken, { from: to, to }]) {
      const gap = Math.min(b.from, to) - at;
      if (gap >= GAP) free += gap;
      at = Math.max(at, b.to);
    }
  }
  return free - (free % 5);
}

/** "30 min", "1 hr", "2 hr 15 min". */
export function lengthWords(minutes: number): string {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} hr` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
}
/** A minute of the day on the reader's own clock: "6 PM", "2:30 PM", "18:00". */
export function clockWords(minute: number, locale?: string): string {
  const d = new Date(2026, 0, 5, Math.floor(minute / 60), minute % 60);
  const twelve = new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hour12;
  return d.toLocaleTimeString(locale, twelve && minute % 60 === 0 ? { hour: "numeric" } : { hour: "numeric", minute: "2-digit" }).replace(/[\u202f\u00a0]/g, " ");
}

/** What is known of the day: no Schedule here, one that could not be read, or the free minutes left. */
export type Free = { kind: "none" } | { kind: "unread" } | { kind: "free"; minutes: number; now: number; /** When the working day ends, where the person set their own hours. */ end?: number | undefined };
/** A sentence or two: how much is picked, and whether it fits. `elsewhere`: tasks with a time on another day, which need none today. */
export function fitWords(list: readonly TodayTask[], free: Free, locale?: string, elsewhere: ReadonlySet<string> = new Set()): string {
  const open = list.filter((x) => !x.done), total = open.reduce((n, x) => n + x.minutes, 0), away = open.filter((x) => elsewhere.has(x.task.id));
  const need = total - away.reduce((n, x) => n + x.minutes, 0), ends = (free.kind === "free" ? free.end : undefined) ?? DAY_ENDS, end = ends === DAY ? "midnight" : clockWords(ends, locale);
  if (!list.length) return free.kind === "free" && free.minutes > 0 ? `You have ${lengthWords(free.minutes)} free before ${end}.` : "";
  if (!open.length) return list.length === 1 ? "The task you picked is done." : `All ${list.length} tasks you picked are done.`;
  const sum = `${open.length} ${open.length === 1 ? "task" : "tasks"}${open.length < list.length ? " left" : ""}, ${lengthWords(total)}.${away.length ? ` ${away.length === open.length ? (away.length === 1 ? "It is" : "All are") : away.length === 1 ? "1 is" : `${away.length} are`} planned for another day.` : ""}`;
  if (!need) return sum;
  if (free.kind === "none") return sum;
  if (free.kind === "unread") return `${sum} Your schedule could not be read, so free time is not counted.`;
  if (free.now >= ends) return `${sum} It is past ${end}, so no working time is left today.`;
  if (free.minutes === 0) return `${sum} You have no free time left before ${end}.`;
  return `${sum} You have ${lengthWords(free.minutes)} free before ${end}${need > free.minutes ? `, so ${lengthWords(need - free.minutes)} of it does not fit` : ""}.`;
}

/** `{ plan: "today" }` in view params: opened from the Dashboard's widget. */
export const planParam = (p: unknown): boolean => record(p)?.plan === "today";
