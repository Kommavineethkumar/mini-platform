import { closeHandoffOffer, dispatchHandoffOffer, K_GRAPH, reserveHandoffOffer, type HandoffScope, type TaskGraph } from "../core/task-graph";
import type { KvStore } from "../core/types";
import { activeHandoffScope } from "./handoffScope";

export { activeHandoffScope };
import type { Mini } from "@mini/sdk";

const enc = encodeURIComponent;
type Portal = Pick<Mini, "context" | "portal">;
export interface OfferText { task: string; question: string; note: string }
export interface OfferReceipt {
  id: string; orgId: string; projectId: string; runId: string; to: { id: string; name?: string };
  status: "offered" | "accepted" | "declined" | "withdrawn" | "expired";
}
interface Member { userId: string; name: string; email: string; role: string }

function requireCurrent(mini: Portal, scope: HandoffScope) {
  const current = activeHandoffScope(mini.context);
  if (!current || Object.entries(scope).some(([k, v]) => current[k as keyof HandoffScope] !== v)) {
    throw new Error("Return to the original Portal project to work on this offer.");
  }
}

const path = (scope: HandoffScope) => `/orgs/${enc(scope.org)}/handoffs`;
export async function handoffMembers(mini: Portal, scope: HandoffScope): Promise<Member[]> {
  requireCurrent(mini, scope);
  const [me, list] = await Promise.all([
    mini.portal.request<{ user: { id: string } }>(scope.account, "GET", "/me"),
    mini.portal.request<{ members: Member[] }>(scope.account, "GET", `/projects/${enc(scope.project)}/members`),
  ]);
  requireCurrent(mini, scope);
  if (!Array.isArray(list?.members)) throw new Error("Could not read project teammates.");
  return list.members.filter((m) => m.userId !== me.user.id && (m.role === "member" || m.role === "manager"));
}

function matches(row: OfferReceipt | undefined, scope: HandoffScope, runId: string, to: string): row is OfferReceipt {
  return !!row?.id && row.orgId === scope.org && row.projectId === scope.project && row.runId === runId && row.to?.id === to
    && ["offered", "accepted", "declined", "withdrawn", "expired"].includes(row.status);
}

const terminalReturn = (r: OfferReceipt) => ["declined", "withdrawn", "expired"].includes(r.status);

/** The human writes this small share text. Never send the graph, transcript, result, grant, or tool state. */
export async function sendGraphHandoff(mini: Portal, store: KvStore, graph: TaskGraph, to: string, text: OfferText, onSaved: (g: TaskGraph) => void): Promise<OfferReceipt> {
  const draft = graph.handoffDraft;
  const scope = draft?.scope;
  if (!draft || !scope || draft.offering) throw new Error("Open an unsent parked draft in its Portal project.");
  requireCurrent(mini, scope);
  const task = text.task.trim(), question = text.question.trim(), note = text.note.trim();
  if (!to || !task || !question || task.length > 200 || question.length > 1000 || note.length > 4000) {
    throw new Error("Choose a teammate and enter a title and decision to share.");
  }
  const attempt = crypto.randomUUID();
  const reserved = await reserveHandoffOffer(store, graph.id, draft.id, to, attempt);
  onSaved(reserved);
  let posted = false;
  try {
    requireCurrent(mini, scope);
    const dispatched = await dispatchHandoffOffer(store, graph.id, draft.id, attempt);
    onSaved(dispatched);
    requireCurrent(mini, scope);
    posted = true;
    const r = await mini.portal.request<{ handoff: OfferReceipt }>(scope.account, "POST", path(scope), {
      projectId: scope.project, runId: attempt, toUserId: to,
      summary: { task, note, decision: { question } },
    });
    if (!matches(r?.handoff, scope, attempt, to) || r.handoff.status !== "offered") throw new Error("Portal did not confirm this offer.");
    return r.handoff;
  } catch (e) {
    if (!posted) {
      // The dispatch fence can be durable even when its acknowledgment was lost.
      // This caller did not send anything; release only its exact recorded attempt.
      requireCurrent(mini, scope);
      const pending = (await store.get<TaskGraph>(K_GRAPH(graph.id)))?.handoffDraft;
      requireCurrent(mini, scope);
      if (pending?.id === draft.id && pending.offering?.attempt === attempt) {
        onSaved(await closeHandoffOffer(store, graph.id, draft.id, attempt, pending.offering.state, false));
      }
      throw e;
    }
    const status = (e as { status?: number } | null)?.status;
    // Restore preparation only for a known refusal (never a duplicate, timeout, or an uncertain response).
    if (status === 400 || status === 401 || status === 403 || status === 404) {
      requireCurrent(mini, scope);
      onSaved(await closeHandoffOffer(store, graph.id, draft.id, attempt, "dispatching", false));
      throw e;
    }
    throw new Error("Mini could not confirm that send. Check Portal before doing anything else; it was not sent again.");
  }
}

/** Check the exact reserved offer; an absent receipt is not proof that a send did not commit. */
export async function checkGraphHandoff(mini: Portal, graph: TaskGraph): Promise<OfferReceipt | undefined> {
  const draft = graph.handoffDraft;
  const scope = draft?.scope, sending = draft?.offering;
  if (!scope || sending?.state !== "dispatching") throw new Error("Open the offer that was sent to Portal.");
  requireCurrent(mini, scope);
  const list = await mini.portal.request<{ sent: OfferReceipt[] }>(scope.account, "GET", path(scope));
  requireCurrent(mini, scope);
  return list.sent?.find((row) => matches(row, scope, sending.attempt, sending.to));
}

export async function returnAfterClosedOffer(mini: Portal, store: KvStore, graph: TaskGraph, onClosed?: (receipt: OfferReceipt) => void): Promise<TaskGraph> {
  const draft = graph.handoffDraft;
  const receipt = await checkGraphHandoff(mini, graph);
  if (!draft?.offering || !receipt || !terminalReturn(receipt)) throw new Error("Portal has not confirmed an offer you can return to local review.");
  onClosed?.(receipt);
  return closeHandoffOffer(store, graph.id, draft.id, draft.offering.attempt, "dispatching", true);
}

export async function discardUnsentHandoff(mini: Portal, store: KvStore, graph: TaskGraph): Promise<TaskGraph> {
  const draft = graph.handoffDraft;
  if (!draft?.scope || draft.offering?.state !== "prepared") throw new Error("The preparation changed. Refresh the plan.");
  requireCurrent(mini, draft.scope);
  return closeHandoffOffer(store, graph.id, draft.id, draft.offering.attempt, "prepared", true);
}
