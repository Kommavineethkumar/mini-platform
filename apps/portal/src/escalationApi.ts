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
