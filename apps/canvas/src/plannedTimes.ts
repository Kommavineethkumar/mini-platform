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

// ------------------------------------------------------------------ where the panel opens

interface Box { left: number; top: number; right: number; bottom: number }
/**
 * The panel's own size with four times in it, and the gap that keeps it clear of the shape's resize handles. Above the shape it is
 * closer, so that it lies over the whole of the colour row there and not over a part of it.
 */
const PANEL = { w: 288, h: 228 }, MORE_ROW = 50, GAP = 12, GAP_ABOVE = 6, EDGE = 8;
/**
 * Where "Plan time" opens for a shape, in the window: under it, else beside it, else above it, so that the shape it is for stays in
 * sight. `more`: the panel has its row for an event for everyone. `stage` is the board's part of the window. The panel itself keeps inside the window where none of the four has room.
 */
export function panelAt(shape: Box, stage: Box, win: { w: number; h: number }, more = false): { x: number; y: number } {
  const tall = PANEL.h + (more ? MORE_ROW : 0);
  const within = (n: number, low: number, high: number) => Math.max(low, Math.min(n, Math.max(low, high)));
  // Of a shape that reaches out of view, the part that is seen.
  const left = within(shape.left, stage.left, stage.right), right = within(shape.right, stage.left, stage.right);
  const top = within(shape.top, stage.top, stage.bottom), bottom = within(shape.bottom, stage.top, stage.bottom);
  const x = within(left, EDGE, win.w - PANEL.w - EDGE), y = within(top, stage.top + EDGE, win.h - tall - EDGE);
  if (bottom + GAP + tall + EDGE <= win.h) return { x, y: bottom + GAP };
  if (right + GAP + PANEL.w + EDGE <= win.w) return { x: right + GAP, y };
  if (left - GAP - PANEL.w >= EDGE) return { x: left - GAP - PANEL.w, y };
  if (top - GAP_ABOVE - tall >= EDGE) return { x, y: top - GAP_ABOVE - tall };
  return { x, y: win.h - tall - EDGE };
}

// ------------------------------------------------------------------ marks that would meet

/** A mark under a shape's bottom right corner, in pixels of the screen: the corner, how many rows of marks stand above it, how wide it is. */
export interface MarkAt { x: number; y: number; row: number; w: number }
/** The room one row of marks takes, and about how wide a pill of so many letters is. */
const ROW = 26;
export const pillWidth = (letters: number): number => 34 + letters * 6;
/** Past this many rows a mark would no longer be read as its shape's. */
const ROWS_MOST = 4;
const meet = (a: MarkAt, b: MarkAt): boolean => a.x - a.w < b.x && b.x - b.w < a.x && Math.abs(a.y + a.row * ROW - b.y - b.row * ROW) < ROW - 4;
/** The first row where this mark, and those under it (`lines` of them in all), lie on none of the others: a note in the corner of a frame has its marks where the frame's go. */
export function freeRow(mark: MarkAt, others: readonly MarkAt[], lines = 1): number {
  const free = (row: number) => Array.from({ length: lines }, (_, i) => row + i).every((r) => !others.some((o) => meet({ ...mark, row: r }, o)));
  for (let row = mark.row; row <= ROWS_MOST; row++) if (free(row)) return row;
  return mark.row;
}

// ------------------------------------------------------------------ in words

/** Schedule gives this many times of one shape at most (a repeating event has no end of them). */
const TIMES_MAX = 10;
export const others = (all: readonly Slot[]): string => (all.length < 2 ? "" : all.length >= TIMES_MAX ? " and more" : ` and ${all.length - 1} more`);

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
