// What "Needs you" means, in one place: pending requests plus agent runs that are waiting on you or stopped and need you
// to look (failed or interrupted). The pulse chip and the Needs you widget both count this, so they cannot disagree.
export interface NeedsRun { id: string; conversationId: string; title: string; status: string; startedAt: number }

/** Run statuses that need a person: waiting for an answer, failed, or cut off by a restart. Done or running ones do not. */
export const NEEDS_RUN_STATUSES: ReadonlySet<string> = new Set(["waiting", "error", "interrupted"]);

/** The runs (from `agent.runs.list.v1`) that need you, in the order given. Anything malformed is left out. */
export function runsNeedingYou(runs: unknown): NeedsRun[] {
  if (!Array.isArray(runs)) return [];
  return runs.filter((r): r is NeedsRun => !!r && typeof r === "object" && typeof (r as NeedsRun).id === "string"
    && typeof (r as NeedsRun).conversationId === "string" && NEEDS_RUN_STATUSES.has((r as NeedsRun).status));
}
