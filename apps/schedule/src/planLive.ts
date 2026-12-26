// "Plan a live session" from Creative: Creative opens Schedule with `{ plan: { title?, kind? } }`, and Schedule opens its own
// New event form with Live in Mini already on. Nothing is saved until the person presses Save there: Creative never writes
// to the schedule. Pure, so the reading of what was sent is tested on its own.
import { KINDS, LIMITS, type EventKind } from "./model";
import { newDraft, type Draft } from "./form";

export interface LivePlan { title: string; kind: EventKind }

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** What Creative asked to plan, or null when the view was opened for something else. Bad fields fall back, never fail. */
export function readLivePlan(params: unknown): LivePlan | null {
  if (!isRecord(params) || !isRecord(params.plan)) return null;
  const { title, kind } = params.plan;
  return {
    title: typeof title === "string" ? title.replace(/\s+/g, " ").trim().slice(0, LIMITS.title) : "",
    kind: typeof kind === "string" && (KINDS as readonly string[]).includes(kind) ? kind as EventKind : "brainstorm",
  };
}

/**
 * The draft the New event form opens with: the next half hour on `day` (as a plain New event would), held live in Mini and
 * kept for everyone (a live session is shared, so it is never Only me).
 */
export function liveDraft(plan: LivePlan, now: number, day?: number): Draft {
  return { ...newDraft(now, undefined, "everyone", day), title: plan.title, kind: plan.kind, live: true };
}
