// Asking to join a workspace you are not in, and deciding those requests (docs/PORTAL_API.md § Workspace access
// requests). One small module so portal.ts stays untouched; the Workspaces page and Approvals share it.
import { mini, PortalError, toPortalError } from "./host";

const enc = encodeURIComponent;

/**
 * A workspace the member may ask to join. Names only: the server shows no description, counts or member lists for it.
 * `requestId` is the member's own pending request, when the Portal named it, which is what Withdraw needs.
 */
export interface AccessOption { workspaceId: string; name: string; approvers: string[]; requested: boolean; requestId?: string }
/** One request waiting for a workspace admin. */
export interface AccessRequest { id: string; workspaceId: string; workspaceName: string; requesterId: string; requester: string; createdAt: number }
/** One of the caller's own requests. It never says who decided: the portal keeps that for the audit log. */
export interface MyAccessRequest { id: string; workspaceId: string; workspaceName: string; status: string; createdAt: number }
export interface WorkspaceAccess { available: AccessOption[]; mine: MyAccessRequest[]; recentWithdrawals?: MyAccessRequest[]; toDecide: AccessRequest[] }

const str = (v: unknown): string => (typeof v === "string" ? v : "");

async function req(account: string, method: string, path: string, body?: unknown): Promise<any> {
  try {
    return await mini.portal.request<unknown>(account, method, path, body);
  } catch (e) {
    throw toPortalError(e);
  }
}

/** Tolerates a portal that does not know the endpoint or leaves fields out: nothing to ask, asked or decide. */
export function normWorkspaceAccess(raw: any): WorkspaceAccess {
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  return {
    available: list(raw?.available).filter((a) => str(a?.workspaceId)).map((a) => ({
      workspaceId: str(a.workspaceId), name: str(a.name) || str(a.workspaceId),
      approvers: list(a.approvers).map(str).filter(Boolean), requested: a.request?.status === "pending",
      ...(a.request?.status === "pending" && str(a.request?.id) ? { requestId: str(a.request.id) } : {}),
    })),
    mine: list(raw?.mine).filter((r) => str(r?.id)).map((r) => ({
      id: str(r.id), workspaceId: str(r.workspaceId), workspaceName: str(r.workspaceName) || "a workspace",
      status: str(r.status) || "pending", createdAt: Number(r.createdAt) || 0,
    })),
    ...(Array.isArray(raw?.recentWithdrawals) ? { recentWithdrawals: list(raw.recentWithdrawals)
      .filter(r => str(r?.id) && str(r?.workspaceId) && r.status === "withdrawn")
      .map(r => ({ id: str(r.id), workspaceId: str(r.workspaceId), workspaceName: str(r.workspaceName) || "a workspace",
        status: "withdrawn", createdAt: Number(r.createdAt) || 0 })) } : {}),
    toDecide: list(raw?.toDecide).filter((r) => str(r?.id)).map((r) => ({
      id: str(r.id), workspaceId: str(r.workspaceId), workspaceName: str(r.workspaceName) || "a workspace",
      requesterId: str(r.requester?.userId), requester: str(r.requester?.name) || str(r.requester?.email) || "Someone",
      createdAt: Number(r.createdAt) || 0,
    })),
  };
}

const readOverview = (account: string, org: string) => req(account, "GET", `/orgs/${enc(org)}/workspace-access`);

export async function workspaceAccess(account: string, org: string): Promise<WorkspaceAccess> {
  return normWorkspaceAccess(await readOverview(account, org));
}

// The manager's queue cannot infer an empty result from a partial overview.
export async function workspaceAccessToDecide(account: string, org: string): Promise<AccessRequest[]> {
  const { toDecide } = (await readOverview(account, org)) ?? {};
  if (!Array.isArray(toDecide) || toDecide.some(row => !str(row?.id).trim() ||
      !str(row?.workspaceId).trim() || !str(row?.requester?.userId).trim() || row.status !== "pending" ||
      !Number.isSafeInteger(row.createdAt) || row.createdAt <= 0)) {
    throw new Error("Portal returned an incomplete workspace approval list.");
  }
  return normWorkspaceAccess({ toDecide }).toDecide;
}

/** Prefer the exact read. Only a Portal lacking the route needs the paged compatibility read. */
export async function checkWorkspaceRequest(account: string, org: string, workspace: string, id: string): Promise<string | undefined> {
  try {
    const reply = await req(account, "GET", `/workspaces/${enc(workspace)}/access-requests/${enc(id)}`);
    const row = reply?.request;
    if (row?.id !== id || row.workspaceId !== workspace || typeof row.status !== "string") {
      throw new Error("Portal returned a different workspace access request.");
    }
    return row.status;
  } catch (e) {
    if (!(e instanceof PortalError) || e.status !== 404) throw e;
    if (e.message !== "No such endpoint.") return undefined;
    const { mine } = await workspaceAccess(account, org);
    return mine.find(row => row.id === id && row.workspaceId === workspace)?.status;
  }
}

/** Ask to join. Asking again while a request is pending answers with it, so a retry is safe. */
export async function requestWorkspaceAccess(account: string, workspace: string): Promise<{ approvers: string[]; requestId?: string }> {
  const r = await req(account, "POST", `/workspaces/${enc(workspace)}/access-requests`, {});
  const id = str(r?.request?.id);
  return { approvers: Array.isArray(r?.approvers) ? r.approvers.map(str).filter(Boolean) : [], ...(id ? { requestId: id } : {}) };
}

export async function decideWorkspaceAccess(account: string, workspace: string, request: string, createdAt: number, decision: "approve" | "deny"): Promise<boolean> {
  const reply = await req(account, "POST", `/workspaces/${enc(workspace)}/access-requests/${enc(request)}/decision`, { decision });
  const row = reply?.request;
  return row?.id === request && row.workspaceId === workspace && row.createdAt === createdAt &&
    row.status === (decision === "approve" ? "approved" : "denied") &&
    Number.isSafeInteger(row.decidedAt) && row.decidedAt > 0;
}

/** "Request goes to Priya Nair", "… Priya Nair and Marcus Lee", "… Priya Nair, Marcus Lee and Aiko Tanaka". */
export function approverWords(names: string[]): string {
  if (!names.length) return "Ask a workspace admin to add you";
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Request goes to ${who}`;
}

/** The second line of a pending request: "Pending with Priya Nair", or with any workspace admin when none is named. */
export function pendingWords(names: string[]): string {
  if (!names.length) return "Pending with a workspace admin";
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
  return `Pending with ${who}`;
}

/** Who a toast names: the first approver, as in "Request sent to Priya Nair". */
export const sentWords = (names: string[]): string => (names.length ? `Request sent to ${names[0]}` : "Request sent");
