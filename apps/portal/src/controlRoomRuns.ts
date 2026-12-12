// Agent runs (PTL-19, PTL-20): pure helpers for the Control room. What a run waits on, which work orders have a blocked
// decision, and which blocked decisions belong to no work order listed here. The server decides who may act; these only
// choose words and what to show.
import type { ControlOrder, ControlRun } from "./portal";
import { escStatus, type EscDecision } from "./escalation";

/** What a run waits on, in a few words, for the Needs column. Empty when it waits on nobody. */
export function runNeeds(r: Pick<ControlRun, "pendingDecision">): string {
  const d = r.pendingDecision;
  if (!d) return "";
  if (d.kind === "approval") return "An approver";
  if (d.kind === "owner") return "Its owner";
  return "A decision";
}

/** The workspace a run's task lives in, which the Team board opens at; null when the run's team is not readable. */
export function runWorkspace(r: Pick<ControlRun, "team">): string | null {
  return r.team?.id ? r.team.id : null;
}

/** A decision that is still pending and past its deadline: the job it belongs to is blocked. */
export const isBlocked = (d: EscDecision): boolean => {
  const st = escStatus(d);
  return st !== "waiting" && st !== "resolved";
};

/** Pending decisions grouped by the work order they belong to. */
export function decisionsByOrder(list: readonly EscDecision[]): Map<string, EscDecision[]> {
  const out = new Map<string, EscDecision[]>();
  for (const d of list) {
    if (d.status !== "pending" || !d.workOrderId) continue;
    const at = out.get(d.workOrderId);
    if (at) at.push(d);
    else out.set(d.workOrderId, [d]);
  }
  return out;
}

/** Ids of the work orders with at least one blocked decision. */
export function blockedOrderIds(list: readonly EscDecision[]): Set<string> {
  return new Set(list.filter((d) => d.status === "pending" && isBlocked(d) && d.workOrderId).map((d) => d.workOrderId));
}

/** Blocked decisions whose work order is not one of the rows on the run desk; they are shown in Approvals. */
export function blockedElsewhere(list: readonly EscDecision[], orders: readonly Pick<ControlOrder, "id">[]): EscDecision[] {
  const here = new Set(orders.map((o) => o.id));
  return list.filter((d) => d.status === "pending" && isBlocked(d) && !here.has(d.workOrderId));
}
