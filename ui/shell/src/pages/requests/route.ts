// Where a route into Requests points, and whether the Dashboard's Approve or Deny can be answered in place (NTF-05). A leaf:
// it imports only types, so the frame (frame/AppFrame.tsx) can use it without loading the Requests page's logic.
import type { ApprovalRequest } from "@mini/types";

/** Whether the person can decide: only when routed to them and still waiting. */
export const decidable = (r: ApprovalRequest, now: number) => r.status === "pending" && r.routedTo === "user" && r.expiresAt > now;

/** The request a route points at: `request` (sent by the Dashboard; the island and toast open Requests without one), then `id`, then the `sub` path segment. */
export function routeRequestId(params: Record<string, unknown> | undefined): string | undefined {
  for (const k of ["request", "id", "sub"]) {
    const v = params?.[k];
    if (typeof v === "string" && v) return v;
  }
  return undefined;
}

/** The decision a route carries, as the Dashboard's Needs you widget sends it (`approve` or `deny`). Undefined otherwise. */
export function routeDecision(params: Record<string, unknown> | undefined): "approve" | "deny" | undefined {
  const v = params?.decision;
  return v === "approve" || v === "deny" ? v : undefined;
}

/**
 * Whether an app's "open Requests at this request, to approve or deny it" can be answered in place, on Mini's own approval
 * card over the view the person is on, instead of taking them to the Requests page: only from Mini's own Dashboard, only
 * with a decision, and only for a request this window lists as waiting for the person and that is not a question (a
 * question is answered, never approved). The card decides nothing by itself: the person still presses on it.
 */
export function answerInPlace(from: string, view: string | undefined, params: Record<string, unknown> | undefined, pending: readonly ApprovalRequest[], now: number, dashboard = DASHBOARD_APP): string | undefined {
  if (from !== dashboard || view !== "requests" || !routeDecision(params)) return undefined;
  const id = routeRequestId(params);
  const r = id ? pending.find((x) => x.id === id) : undefined;
  return r && r.kind !== "question" && decidable(r, now) ? r.id : undefined;
}

/** Mini's own Dashboard app. */
export const DASHBOARD_APP = "dev.mini.dashboard";
