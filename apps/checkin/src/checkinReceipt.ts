import { bare, personal, type Context, type Health, type Update } from "./core";
import type { Client } from "./service";

export type ReceiptScope = { account: string; org: string; workspace: string; project: string; author: string };
export type CheckinPayload = { health: Health; body: string };
export type CheckinReceipt = { state: "not_recorded" } | { state: "removed" } | { state: "recorded"; update: Update };
type Transport = Pick<Client, "request">;
const operationId = /^[a-zA-Z0-9_-]{16,128}$/;
const health = (v: unknown): v is Health => v === "on_track" || v === "at_risk" || v === "off_track";
const record = (v: unknown): Record<string, unknown> | undefined => v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : undefined;

export function receiptScope(ctx: Context, authorId: string): ReceiptScope | undefined {
  const org = bare(ctx.org), project = bare(ctx.project), author = bare(authorId);
  if (!ctx.account || personal(ctx) || !org || !project || !author) return;
  return { account: ctx.account, org, workspace: ctx.workspace, project, author };
}

function path(scope: ReceiptScope, operation: string) {
  if (!operationId.test(operation)) throw new Error("Invalid check-in operation.");
  return `projects/${encodeURIComponent(scope.project)}/check-in-operations/${encodeURIComponent(operation)}`;
}

function readReceipt(value: unknown, scope: ReceiptScope, operation: string): CheckinReceipt {
  const r = record(value);
  if (r?.operationId !== operation || r.orgId !== scope.org || r.projectId !== scope.project || r.workspaceId !== bare(scope.workspace)) {
    throw new Error("Portal did not return a receipt for this check-in.");
  }
  if ((r.state === "not_recorded" || r.state === "removed") && r.update === undefined) return { state: r.state };
  const u = record(r.update), author = record(u?.author);
  if (r.state === "recorded" && u?.projectId === scope.project && author?.id === scope.author
    && typeof author.name === "string" && typeof u.id === "string" && u.id.length > 0
    && typeof u.body === "string" && health(u.health) && typeof u.createdAt === "number" && Number.isFinite(u.createdAt)) {
    return { state: "recorded", update: { id: u.id, body: u.body, health: u.health, createdAt: u.createdAt, author: { name: author.name } } };
  }
  throw new Error("Portal did not return a receipt for this check-in.");
}

export async function checkReceipt(client: Transport, scope: ReceiptScope, operation: string): Promise<CheckinReceipt> {
  return readReceipt(await client.request("GET", path(scope, operation)), scope, operation);
}

/** Test support before writing. An absent operation from a supported endpoint differs from an absent route. */
export async function probeReceipt(client: Transport, scope: ReceiptScope, operation: string): Promise<CheckinReceipt | { state: "unsupported" }> {
  try { return await checkReceipt(client, scope, operation); }
  catch (e) {
    const details = record(e);
    if (details?.code === "not_found" && details.message === "No such endpoint.") return { state: "unsupported" };
    throw e;
  }
}

export async function postReceipt(client: Transport, scope: ReceiptScope, operation: string, payload: CheckinPayload): Promise<CheckinReceipt> {
  const r = readReceipt(await client.request("POST", path(scope, operation), {
    ...payload, expectedAuthorId: scope.author, expectedOrgId: scope.org, expectedWorkspaceId: bare(scope.workspace),
  }), scope, operation);
  if (r.state === "not_recorded" || r.state === "recorded" && (r.update.body !== payload.body.trim() || r.update.health !== payload.health)) {
    throw new Error("Portal did not confirm the reviewed check-in.");
  }
  return r;
}
