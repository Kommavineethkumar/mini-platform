// Calls for blocked-job escalation (Prompt 59). One small module so portal.ts stays untouched.
import { mini, toPortalError } from "./host";
import { normDecision, normDecisions, type EscDecision } from "./escalation";

const enc = encodeURIComponent;

async function req(account: string, method: string, path: string, body?: unknown): Promise<unknown> {
  try {
    return await mini.portal.request<unknown>(account, method, path, body);
  } catch (e) {
    throw toPortalError(e);
  }
}

export async function blockedDecisions(account: string, org: string, f: { workOrderId?: string; routedToMe?: boolean } = {}): Promise<EscDecision[]> {
  const q = new URLSearchParams();
  if (f.workOrderId) q.set("workOrderId", f.workOrderId);
  if (f.routedToMe) q.set("routedToMe", "true");
  const s = q.toString();
  return normDecisions(await req(account, "GET", `/orgs/${enc(org)}/blocked-decisions${s ? `?${s}` : ""}`));
}

export async function acknowledgeDecision(account: string, id: string): Promise<EscDecision> {
  const r: any = await req(account, "POST", `/blocked-decisions/${enc(id)}/acknowledge`, {});
  return normDecision(r?.decision ?? r);
}

export async function resolveDecision(account: string, id: string, outcome: "approved" | "rejected"): Promise<EscDecision> {
  const r: any = await req(account, "POST", `/blocked-decisions/${enc(id)}/resolve`, { outcome });
  return normDecision(r?.decision ?? r);
}

export interface DecisionAccessIdentity {
  orgId: string;
  workOrderId: string;
  decisionId: string;
  deciderWorkspaceId: string;
  escalatedAt: number;
  routeCount: number;
  acknowledgedAt: number;
}

/** A deliberate read of one acknowledgment, never the cached decision list or a shared pending request. */
export async function checkDecisionAccess(account: string, exact: DecisionAccessIdentity): Promise<{ status: "eligible" | "ineligible"; checkedAt: number }> {
  const { orgId, workOrderId, decisionId, deciderWorkspaceId, escalatedAt, routeCount, acknowledgedAt } = exact;
  const query = new URLSearchParams({ deciderWorkspaceId, escalatedAt: String(escalatedAt), routeCount: String(routeCount), acknowledgedAt: String(acknowledgedAt) });
  const path = `/api/v1/portal/${enc(account)}/orgs/${enc(orgId)}/work-orders/${enc(workOrderId)}/blocked-decisions/${enc(decisionId)}/decision-access?${query}`;
  const raw = await mini.request<unknown>("GET", path, undefined, { cache: "no-store" });
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("Unknown decision access.");
  const r = raw as Record<string, unknown>;
  if (Object.keys(r).length !== 10 || r.v !== 1 || r.orgId !== orgId || r.workOrderId !== workOrderId || r.decisionId !== decisionId ||
      r.deciderWorkspaceId !== deciderWorkspaceId || r.escalatedAt !== escalatedAt || r.routeCount !== routeCount ||
      r.acknowledgedAt !== acknowledgedAt || (r.status !== "eligible" && r.status !== "ineligible") ||
      typeof r.checkedAt !== "number" || !Number.isSafeInteger(r.checkedAt) || r.checkedAt < acknowledgedAt ||
      r.checkedAt > 8_640_000_000_000_000) throw new Error("Unknown decision access.");
  return { status: r.status, checkedAt: r.checkedAt };
}
