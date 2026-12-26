// Labs: How the plan went, the model (app setting `labsPlanActual`, off by default; Settings › Labs). On a run's checklist,
// each item says how long it took (or has taken so far), the items added along the way are marked as such, and one line
// under the list says how the plan went: how many steps it had, how many were added, and which took longest. Times come
// from core/todoTimes.ts. Idea from affectUI's Plan vs Actual (ideas only). Design note: docs/design/agent-plan-actual.md.
import type { Run, TodoItem } from "../core/types";
import { spoken } from "./timeSplitModel";

export const PLAN_ACTUAL_SETTING = "labsPlanActual";
/** Read like the other labs: only `true` turns it on. */
export const planActualOn = (settings: Record<string, unknown> | null | undefined): boolean => settings?.[PLAN_ACTUAL_SETTING] === true;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);

export interface PlanRow {
  /** How long the item took, or has taken so far while it is being worked on; undefined when it was never started. */
  took?: number;
  /** Still being worked on (its time is growing). */
  going: boolean;
  /** Added after the run's first checklist. */
  added: boolean;
  /** Took the largest share of the plan's time, by a clear margin. */
  longest: boolean;
}
export interface PlanActual {
  rows: PlanRow[];
  planned: number;
  added: number;
  words: string;
}

/**
 * The checklist's items read against their times, or null when none carries a time (a list saved before times were kept).
 * `now` is the clock for an item still being worked on in a live run; times never reach before the run's start.
 */
export function planActual(items: readonly TodoItem[], run: Pick<Run, "startedAt" | "endedAt" | "status">, now: number): PlanActual | null {
  if (!items.length || !items.some((i) => finite(i.addedAt))) return null;
  const live = run.status === "running" || run.status === "waiting";
  const end = live ? now : finite(run.endedAt) ? run.endedAt : now;
  const rows: PlanRow[] = items.map((i) => {
    const from = finite(i.startedAt) ? Math.max(i.startedAt, run.startedAt) : undefined;
    const to = finite(i.doneAt) ? i.doneAt : i.status === "in_progress" ? end : undefined;
    const took = from !== undefined && to !== undefined && to >= from ? to - from : undefined;
    return { took, going: live && i.status === "in_progress", added: finite(i.addedAt) && !i.planned, longest: false };
  });
  const timed = rows.filter((r) => r.took !== undefined);
  const sum = timed.reduce((a, r) => a + (r.took ?? 0), 0);
  let top = -1;
  rows.forEach((r, n) => { if (r.took !== undefined && (top < 0 || r.took > (rows[top]?.took ?? 0))) top = n; });
  const topRow = rows[top];
  // Only call one out when it clearly stands apart: three timed items or more, and over 40% of their time.
  if (topRow && timed.length >= 3 && sum > 0 && (topRow.took ?? 0) / sum > 0.4 && (topRow.took ?? 0) >= 5000) topRow.longest = true;
  const planned = rows.filter((r) => !r.added).length;
  const added = rows.length - planned;
  const steps = (n: number) => `${n} ${n === 1 ? "step" : "steps"}`;
  const head = added ? `The plan had ${steps(planned)}, and ${added} more ${added === 1 ? "was" : "were"} added along the way.` : `The plan had ${steps(planned)}.`;
  const topItem = items[top];
  const tail = topRow?.longest && topItem ? ` "${topItem.text}" took longest: ${spoken(topRow.took ?? 0)}${topRow.going ? " so far" : ""}.` : "";
  return { rows, planned, added, words: `${head}${tail}` };
}
