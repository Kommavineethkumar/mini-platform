// Time set aside on the person's own Schedule for a shape on the board (Labs, `labsBoardTime`). Pure: which shapes this device knows
// it planned, and the words of their marks. What is asked of Schedule and how its answers are read is the kit's (planTimeModel.ts, the
// same as Board's "Plan time"); PlanTime.tsx asks and draws.
//
// The time lives in one place, an Only me event on Schedule, which names the shape by the string of its link (`shapeTask`, links.ts).
// Nothing is written on the board: a planned time is that person's alone, and others on the board cannot tell there is one. What is
// kept on this device is only which shapes to ask Schedule about, never when.
import { dayWord, slotWords, startClock, type PlannedSlot, type Slot } from "@mini/kit/src/planTimeModel";
import { linkIsHere, linkOfTask, type LinkPlace } from "./links";
import type { ShapeId } from "./model";

/** The Canvas app's own Labs switch (manifest setting `labsBoardTime`): only an explicit `true` turns it on. */
export const boardTimeLab = (settings: unknown): boolean =>
  !!settings && typeof settings === "object" && (settings as Record<string, unknown>).labsBoardTime === true;

/** Device storage: the shapes time was planned for, and the length chosen last. */
export const PLANS_KEY = "mini.canvas.planned.v1", PLAN_LENGTH_KEY = "mini.canvas.planned.length.v1";
export const PLANS_MAX = 400;
/** The most one ask to Schedule names. */
export const ASK_MAX = 100;

/** One shape, and when it was last known to have a time, or was about to get one. */
export interface PlanRow { task: string; at: number }

export function readPlans(stored: unknown): PlanRow[] {
  const s = stored as { v?: unknown; rows?: unknown } | null | undefined;
  if (!s || typeof s !== "object" || s.v !== 1 || !Array.isArray(s.rows)) return [];
  return s.rows.slice(-PLANS_MAX).flatMap((x: unknown): PlanRow[] => {
    const r = x as Partial<PlanRow> | null;
    return r && typeof r.at === "number" && typeof r.task === "string" && linkOfTask(r.task) ? [{ task: r.task, at: r.at }] : [];
  });
}
export const plansToKeep = (rows: readonly PlanRow[]) => ({ v: 1 as const, rows: rows.slice(-PLANS_MAX) });
/** The book with this shape as its newest. */
export const withPlan = (rows: readonly PlanRow[], task: string, at: number): PlanRow[] => [...rows.filter((r) => r.task !== task), { task, at }].slice(-PLANS_MAX);

/** The rows of this board, newest first: what Schedule is asked about. Never a shape of another board, workspace or project. */
export function plansHere(rows: readonly PlanRow[], board: string | null, place: LinkPlace | null): string[] {
  return rows.flatMap((r) => { const t = linkOfTask(r.task); return t && t.board === board && linkIsHere(t, place) ? [r.task] : []; }).reverse().slice(0, ASK_MAX);
}
export const shapeOf = (task: string): ShapeId | undefined => linkOfTask(task)?.ids[0];

/**
 * How long a shape without a coming time is still asked about. An event deleted in Schedule can come back with Undo there, and
 * Schedule's own form may be saved a while after it was opened from here.
 */
export const KEEP_MS = 24 * 60 * 60_000;
/** The book after Schedule said which of `asked` have a coming time, or null when nothing changes in it. */
export function afterAnswer(rows: readonly PlanRow[], asked: readonly string[], has: (task: string) => boolean, now: number): PlanRow[] | null {
  const of = new Set(asked);
  let changed = false;
  const next = rows.flatMap((r): PlanRow[] => {
    if (!of.has(r.task)) return [r];
    // Noted now and then, not at every look: the storage is not written each time the person comes back.
    if (has(r.task)) { if (now - r.at < KEEP_MS / 2) return [r]; changed = true; return [{ task: r.task, at: now }]; }
    if (now - r.at < KEEP_MS) return [r];
    changed = true;
    return [];
  });
  return changed ? next : null;
}

// ------------------------------------------------------------------ in words

/** Schedule gives this many times of one shape at most (a repeating event has no end of them). */
const TIMES_MAX = 10;
const others = (all: readonly Slot[]): string => (all.length < 2 ? "" : all.length >= TIMES_MAX ? " and more" : ` and ${all.length - 1} more`);

/** "Today 2:00 PM", "Thu 2:00 PM", "Jan 14, 2:00 PM", with "and 1 more" when there are more. */
export function markWords(all: readonly Slot[], today: string): string {
  const [first] = all;
  if (!first) return "";
  return `${dayWord(first.day, today).replace(/^\w+, (?=.*,$)/, "")} ${startClock(first)}${others(all)}`;
}
/** The mark's whole name: which shape, when, who sees it and what a press does. */
export function markName(title: string, all: readonly PlannedSlot[], today: string): string {
  const [first] = all;
  return first ? `Time for “${title}”: ${slotWords(first, today)}${others(all)}. Only you see this. Open it in Schedule` : "";
}
