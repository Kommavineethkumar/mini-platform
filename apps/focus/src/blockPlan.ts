// Plan a few blocks (Labs, Focus's own `labsBlockPlan` setting, off by default). Two to five blocks lined up with a short
// break between them, for today only. The plan never starts anything: it remembers which of its blocks were begun, and works
// out the times of the rest from now or from the block that runs. Pure: BlockPlanView.tsx keeps it and draws it.
import type { TaskPlace } from "./focusTasks";
import { BLOCK_MAX, BLOCK_MIN } from "./moreTime";
import { NOT_READ } from "./store";

/** The `storage.kv` key, one plan per workspace on this device. */
export const PLAN_KEY = "focus.blockPlan";
export const PLAN_MIN = 2, PLAN_MAX = 5;
const TITLE_MAX = 200;

export interface PlannedTask { taskId: string; place: TaskPlace }
export interface PlannedBlock {
  id: string;
  title: string;
  minutes: number;
  /** The start of the block the timer made of it, once it was begun. */
  startedAt?: string;
  /** That block was cancelled, so this one is still to do. */
  cancelled?: boolean;
  /** The task it came from, for Focus's "Open task". */
  task?: PlannedTask;
}
export interface BlockPlan { day: string; blocks: PlannedBlock[] }

/** The local day as `YYYY-MM-DD`. */
export function dayOf(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** One line, no spaces round it, at most `TITLE_MAX` characters and never half a character. */
export function cleanTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= TITLE_MAX ? line : line.slice(0, TITLE_MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
}

/** What was stored. A plan of another day keeps its day and none of its blocks, so it can be cleared. `readTask` checks a task. */
export function parsePlan(v: unknown, today: string, readTask: (v: unknown) => PlannedTask | undefined = () => undefined): BlockPlan {
  const o = typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
  if (typeof o.day !== "string" || !Array.isArray(o.blocks)) return { day: today, blocks: [] };
  if (o.day !== today) return { day: o.day, blocks: [] };
  const seen = new Set<string>();
  const blocks = o.blocks.flatMap((x): PlannedBlock[] => {
    const b = typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
    if (typeof b.id !== "string" || !b.id || seen.has(b.id) || typeof b.minutes !== "number" || !Number.isInteger(b.minutes) || b.minutes < BLOCK_MIN || b.minutes > BLOCK_MAX) return [];
    seen.add(b.id);
    const task = b.task === undefined ? undefined : readTask(b.task);
    return [{
      id: b.id, title: typeof b.title === "string" ? cleanTitle(b.title) : "", minutes: b.minutes,
      ...(typeof b.startedAt === "string" && Number.isFinite(Date.parse(b.startedAt)) ? { startedAt: b.startedAt } : {}),
      ...(b.cancelled === true ? { cancelled: true } : {}), ...(task ? { task } : {}),
    }];
  });
  return { day: o.day, blocks: blocks.slice(0, PLAN_MAX) };
}

/** What to store in place of `stored`. A block of today's plan that cannot be read stays in it; a plan of another day goes. One that cannot be read at all is not written over on the day it is about. */
export function packPlan(plan: BlockPlan, stored: unknown, today: string): unknown {
  const o = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  if (stored !== undefined && stored !== null && !(typeof o.day === "string" && Array.isArray(o.blocks)) && JSON.stringify(stored).includes(today)) throw new Error(NOT_READ);
  const known = new Set(parsePlan(stored, today).blocks.map((b) => b.id)), rows: unknown[] = o.day === today && Array.isArray(o.blocks) ? o.blocks : [];
  const odd = rows.filter((x) => x !== null && !known.has((x as { id?: string }).id ?? ""));
  return plan.blocks.length || odd.length ? { ...plan, blocks: [...plan.blocks, ...odd] } : undefined;
}

// ------------------------------------------------------------------ changes; the same plan back means nothing changed

export function addBlock(plan: BlockPlan, b: PlannedBlock, today: string): BlockPlan {
  const blocks = plan.day === today ? plan.blocks : [];
  return blocks.length >= PLAN_MAX || blocks.some((x) => x.id === b.id) ? plan : { day: today, blocks: [...blocks, b] };
}

export const removeBlock = (plan: BlockPlan, id: string): BlockPlan =>
  plan.blocks.some((b) => b.id === id) ? { ...plan, blocks: plan.blocks.filter((b) => b.id !== id) } : plan;

/** Two blocks change places. */
export function swapBlocks(plan: BlockPlan, a: string, b: string): BlockPlan {
  const one = plan.blocks.find((x) => x.id === a), two = plan.blocks.find((x) => x.id === b);
  return one && two && one !== two ? { ...plan, blocks: plan.blocks.map((x) => (x === one ? two : x === two ? one : x)) } : plan;
}

export const beginBlock = (plan: BlockPlan, id: string, startedAt: string): BlockPlan =>
  ({ ...plan, blocks: plan.blocks.map((b) => { if (b.id !== id) return b; const { cancelled: _was, ...rest } = b; return { ...rest, startedAt }; }) });

/** Remember how the block begun at `startedAt` stands, for when the timer has gone on to another. */
export function noteCancelled(plan: BlockPlan, startedAt: string, cancelled: boolean): BlockPlan {
  if (!plan.blocks.some((b) => b.startedAt === startedAt && !!b.cancelled !== cancelled)) return plan;
  return { ...plan, blocks: plan.blocks.map((b) => { if (b.startedAt !== startedAt) return b; const { cancelled: _was, ...rest } = b; return cancelled ? { ...rest, cancelled } : rest; }) };
}

// ------------------------------------------------------------------ where the plan stands

export interface TimerNow { startedAt?: string; status: string }

/** One planned block against the block the timer reads: still to do, going on now, or done. */
export function stateOf(b: PlannedBlock, timer: TimerNow | undefined): "todo" | "now" | "done" {
  if (!b.startedAt) return "todo";
  if (timer?.startedAt === b.startedAt) return timer.status === "completed" ? "done" : timer.status === "cancelled" ? "todo" : "now";
  // Just begun: the timer has not been read since.
  if (!timer?.startedAt || Date.parse(b.startedAt) > Date.parse(timer.startedAt)) return "now";
  return b.cancelled ? "todo" : "done";
}

export interface PlannedTime { id: string; start: number; end: number }

/** When each block would start and end if the first starts at `from`. Real minutes, so a clock change moves only how they read. */
export function timesFrom(blocks: readonly PlannedBlock[], from: number, breakMin: number): PlannedTime[] {
  let at = from;
  return blocks.map((b) => {
    const start = at, end = start + b.minutes * 60_000;
    at = end + breakMin * 60_000;
    return { id: b.id, start, end };
  });
}

/** What to know about the times: that the plan clears before some blocks begin, or that the clocks change on the way. */
export function timeNotes(times: readonly PlannedTime[], now: number): { clears: boolean; clocks: boolean } {
  const today = dayOf(now), last = times[times.length - 1];
  return {
    clears: times.some((t) => dayOf(t.start) !== today),
    clocks: !!last && new Date(now).getTimezoneOffset() !== new Date(last.end).getTimezoneOffset(),
  };
}
