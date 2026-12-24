// Start what you planned (Labs, Focus's own `labsPlannedNext` setting, off by default): what the person's plan for today says is
// now or next. Schedule's own time blocks come first, then the tasks picked for today on the Team board. Pure: PlannedCard.tsx
// asks and draws. Both answers come from other apps, so nothing in them is trusted to have its shape.
import { BLOCK_MAX, BLOCK_MIN } from "./moreTime";
import { lineOf, runsInto, untilMinutes, type DayEvent } from "./nextEvent";
import { todosOf, type TodoRef } from "./noteTodos";

export const BLOCKS_ACTION = "schedule.blocks.list.v1";
export const TODAY_ACTION = "teamboard.today.list.v1";
/** The `storage.kv` key that holds what was put aside today. */
export const SKIPS_KEY = "focus.plannedSkips";
/** How many wait behind "Later today". */
export const LATER_MAX = 3;
/** A time block with less than this left counts as over: even the shortest block would run past its end. */
const LEFT_MIN = 5;
const TITLE_MAX = 200, READ_MAX = 200, SKIPS_MAX = 50;
const MINUTE = 60_000;

export interface PlannedItem {
  /** Names it for as long as the plan holds: a block that is moved is a new one. */
  key: string;
  title: string;
  taskId?: string;
  /** The to-dos in Notes a time block was set aside for. */
  todos?: TodoRef[];
  /** The minutes the board has for it. */
  minutes?: number;
  start?: number;
  end?: number;
}
/** A time block: one with its times. */
export type TimeBlock = PlannedItem & { start: number; end: number };
export interface Plan { lead?: PlannedItem; later: PlannedItem[] }

const rec = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const text = (v: unknown): string => (typeof v === "string" ? v : "");
const title = (v: unknown): string => [...text(v).replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim()].slice(0, TITLE_MAX).join("");

/** A task id as the board writes them, or "" for anything else. */
export const taskIdOf = (v: unknown): string => (/^[\w.:-]{1,100}$/.test(text(v)) ? text(v) : "");
/** Titles that differ only in case or spaces are the same thing. */
export const sameName = (v: string): string => v.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();

/** `YYYY-MM-DD` of the local day `t` is in. */
export function dayOf(t: number): string {
  const d = new Date(t), pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The time blocks in what `schedule.blocks.list.v1` answers, soonest first. */
export function blocksOf(answer: unknown): TimeBlock[] {
  const list = rec(answer)?.blocks;
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.slice(0, READ_MAX).flatMap((x): TimeBlock[] => {
    const o = rec(x), name = title(o?.title), id = text(o?.id), start = o?.start, end = o?.end, taskId = taskIdOf(o?.taskId), todos = todosOf(o?.todos);
    if (!id || !name || typeof start !== "number" || typeof end !== "number" || !Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    const key = `block:${id}:${start}`;
    if (seen.has(key)) return [];
    seen.add(key);
    return [{ key, title: name, start, end, ...(taskId ? { taskId } : todos.length ? { todos } : {}) }];
  }).sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The tasks picked for `day` in what `teamboard.today.list.v1` answers, in the person's own order, and which are done. */
export function picksOf(answer: unknown, day: string): { open: PlannedItem[]; done: ReadonlySet<string> } {
  const o = rec(answer), done = new Set<string>(), open: PlannedItem[] = [];
  // A list for another day is yesterday's plan, still open somewhere.
  if (!o || !Array.isArray(o.tasks) || (o.day !== undefined && o.day !== day)) return { open, done };
  for (const x of o.tasks.slice(0, READ_MAX)) {
    const t = rec(x), id = taskIdOf(t?.id), name = title(t?.title), minutes = t?.minutes;
    if (!id) continue;
    if (t?.done === true) { done.add(id); continue; }
    if (name && !open.some((y) => y.taskId === id)) open.push({ key: `task:${id}`, title: name, taskId: id, ...(typeof minutes === "number" && Number.isFinite(minutes) && minutes > 0 ? { minutes } : {}) });
  }
  return { open, done };
}

/** The block that has just been finished, so the plan does not offer it straight back. */
export interface Finished { title: string; taskId?: string; completedAt: number }

/** Whether a time block is for what a focus block was, or is, for. */
const sameThing = (b: TimeBlock, f: { title: string; taskId?: string }): boolean => (b.taskId || f.taskId ? b.taskId === f.taskId : sameName(b.title) === sameName(f.title));
const over = (b: TimeBlock, f: Finished): boolean => sameThing(b, f) && f.completedAt >= b.start - BLOCK_MIN * MINUTE;

/**
 * What the plan says now: the time block that is on, else the next one today, else the first open task picked for today; and
 * up to three after it. Each task is in it once, at its earliest place. A task that is done, and the block just finished, are left out.
 */
export function planOf(blocks: readonly TimeBlock[], picks: { open: readonly PlannedItem[]; done: ReadonlySet<string> }, now: number, finished?: Finished): Plan {
  const today = dayOf(now), gone = (t: PlannedItem) => !!t.taskId && picks.done.has(t.taskId);
  const items = [
    ...blocks.filter((b) => b.end - now >= LEFT_MIN * MINUTE && (b.start <= now || dayOf(b.start) === today) && !gone(b) && !(finished && over(b, finished))),
    ...picks.open.filter((t) => !(finished?.taskId && finished.taskId === t.taskId)),
  ];
  const ids = new Set<string>(), names = new Set<string>(), plain = new Set<string>();
  const once = items.filter((t) => {
    // The same title twice is two things only when both are tasks of their own, or blocks for to-dos ("3 quick things").
    const name = t.todos ? t.key : sameName(t.title);
    if (t.taskId ? ids.has(t.taskId) || plain.has(name) : names.has(name)) return false;
    if (t.taskId) ids.add(t.taskId); else plain.add(name);
    names.add(name);
    return true;
  });
  const [lead, ...rest] = once;
  return { ...(lead ? { lead } : {}), later: rest.slice(0, LATER_MAX) };
}

const isOn = (t: PlannedItem, now: number): boolean => t.start !== undefined && t.start <= now;

/** How long a block for it would be: to the end of the time block that is on, else as long as it was planned, 10 to 180 minutes, and over 5 minutes before `next` starts when it would run into that. */
export function lengthOf(t: PlannedItem, now: number, usual: number, next?: DayEvent): number {
  const minutes = t.start === undefined || t.end === undefined ? t.minutes ?? usual : (t.end - Math.max(now, t.start)) / MINUTE;
  // Whole minutes that end with the plan or just before it, never into what comes straight after.
  const long = Math.min(BLOCK_MAX, Math.max(BLOCK_MIN, Math.floor(minutes)));
  return next && runsInto(next, long, now) ? Math.min(long, untilMinutes(next, now) ?? long) : long;
}

/** What stands before the title: "Planned now, until 11:00 AM". */
export function leadWords(t: PlannedItem, now: number, timeOf: (ms: number) => string): string {
  if (t.start === undefined || t.end === undefined) return "Next on your list for today";
  return isOn(t, now) ? `Planned now, until ${timeOf(t.end)}` : `Planned next, ${timeOf(t.start)} to ${timeOf(t.end)}`;
}

/** When a later one is, or "" for a task with no time. */
export const laterWords = (t: PlannedItem, now: number, timeOf: (ms: number) => string): string =>
  t.start === undefined || t.end === undefined ? "" : isOn(t, now) ? `Until ${timeOf(t.end)}` : `${timeOf(t.start)} to ${timeOf(t.end)}`;

/**
 * The day's events beside the plan, so that Schedule is quoted once. The person's own time blocks are events there too, and come
 * from it as busy ones without a title: here each gets its name, or is left out when `quiet` says it is spoken of already.
 */
export function eventsBeside(events: readonly DayEvent[], blocks: readonly TimeBlock[], quiet: (b: TimeBlock) => boolean): DayEvent[] {
  const left = [...blocks], minute = (ms: number) => Math.floor(ms / MINUTE);
  return events.flatMap((e) => {
    const i = left.findIndex((b) => minute(b.start) === minute(e.start) && (!e.title || e.title === lineOf(b.title)));
    const b = left[i];
    if (!b) return [e];
    left.splice(i, 1);
    return quiet(b) ? [] : [{ title: lineOf(b.title), start: e.start, team: false }];
  });
}
/** What stays out of that line in any case: a task that is done, and what the running or the last block is for. */
export const spokenOf = (b: TimeBlock, done: ReadonlySet<string>, block?: { title: string; taskId?: string }): boolean => (!!b.taskId && done.has(b.taskId)) || (!!block && sameThing(b, block));

// ------------------------------------------------------------------ what was put aside, for today only

export interface Skips { day: string; keys: string[] }
export function parseSkips(v: unknown, now: number): Skips {
  const o = rec(v), day = dayOf(now);
  return { day, keys: o?.day === day && Array.isArray(o.keys) ? o.keys.filter((k): k is string => typeof k === "string").slice(-SKIPS_MAX) : [] };
}
export const withSkip = (s: Skips, key: string): Skips => (s.keys.includes(key) ? s : { ...s, keys: [...s.keys, key].slice(-SKIPS_MAX) });
export const withoutSkip = (s: Skips, key: string): Skips => (s.keys.includes(key) ? { ...s, keys: s.keys.filter((k) => k !== key) } : s);
