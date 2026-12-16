// My requests (PTL-18): one list of what the signed-in person asked for — workspace access, app listings and their
// devices — and what each row may say. Privacy rules live here so the screen cannot get them wrong:
// - a workspace access request names who would decide only while it is pending (the approver names the requester was
//   already shown on Workspaces); who decided is never shown, the portal keeps that for the audit log;
// - a listing names who decided only when it was approved or sent back, never when it or its version is blocked;
// - a device records no decider at all.
// See docs/design/design-system/research/my-requests-follow-up.md.
import { mini, toPortalError } from "./host";
import type { Listing } from "./types";
import { normWorkspaceAccess, type MyAccessRequest } from "./workspaceAccess";

const enc = encodeURIComponent;
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export type RequestKind = "workspace" | "listing" | "device";
export type RequestState = "pending" | "approved" | "denied" | "withdrawn" | "blocked" | "revoked";

/** One row of My requests. `decider` is empty when it must not or cannot be shown. */
export interface MyRequest {
  key: string;
  kind: RequestKind;
  title: string;
  askedAt: number;
  state: RequestState;
  decider: string;
  /** The people named as decider, one name each, for "Message …" (PTL-18). Empty when no decider is shown. */
  deciders: string[];
  note: string;
  /** Exact destination of a confirmed workspace approval. The current roster still decides whether it can be opened. */
  approvedWorkspaceId?: string;
  /** What Withdraw needs; absent when the row cannot be withdrawn. */
  withdraw?: { kind: "workspace"; workspaceId: string; id: string } | { kind: "listing"; id: string };
}

export interface MyDevice { id: string; name: string; status: string; createdAt: number }

export const KIND_LABEL: Record<RequestKind, string> = { workspace: "Workspace", listing: "Listing", device: "Device" };
export const KIND_ICON: Record<RequestKind, string> = { workspace: "layers", listing: "upload", device: "laptop" };
export const STATE_LABEL: Record<RequestState, string> = {
  pending: "Pending", approved: "Approved", denied: "Denied", withdrawn: "Withdrawn", blocked: "Blocked", revoked: "Revoked",
};
export const STATE_TONE: Record<RequestState, "warn" | "ok" | "danger" | "neutral"> = {
  pending: "warn", approved: "ok", denied: "danger", withdrawn: "neutral", blocked: "danger", revoked: "danger",
};

/** "Priya Nair", "Priya Nair or Marcus Lee", "Priya Nair, Marcus Lee or Aiko Tanaka". */
export function eitherOf(names: string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} or ${names[names.length - 1]}`;
}

export function fromAccess(mine: MyAccessRequest[], approversOf: (workspaceId: string) => string[]): MyRequest[] {
  return mine.map((r) => {
    const state: RequestState = r.status === "approved" ? "approved" : r.status === "denied" ? "denied" : r.status === "withdrawn" ? "withdrawn" : "pending";
    return {
      key: `workspace:${r.id}`, kind: "workspace", title: `Access to ${r.workspaceName}`, askedAt: r.createdAt, state,
      decider: state === "pending" ? eitherOf(approversOf(r.workspaceId)) : "",
      deciders: state === "pending" ? approversOf(r.workspaceId).slice() : [],
      note: "No reason needed",
      ...(state === "approved" ? { approvedWorkspaceId: r.workspaceId } : {}),
      withdraw: state === "pending" ? { kind: "workspace", workspaceId: r.workspaceId, id: r.id } : undefined,
    };
  });
}

export function listingState(status: string, versionBlocked: boolean): RequestState {
  if (status === "blocked" || versionBlocked) return "blocked";
  if (status === "approved") return "approved";
  if (status === "rejected") return "denied";
  if (status === "withdrawn") return "withdrawn";
  return "pending";
}

export function fromListings(rows: Listing[], nameOf: (l: Listing) => string): MyRequest[] {
  return rows.map((l) => {
    const state = listingState(String(l.status), !!l.versionBlockedAt);
    const decided = state === "approved" || state === "denied";
    return {
      key: `listing:${l.id}`, kind: "listing", title: `${nameOf(l)} listing`, askedAt: l.requestedAt, state,
      decider: decided ? (l.decidedByName ?? "") : "",
      deciders: decided && l.decidedByName ? [l.decidedByName] : [],
      note: state === "blocked" ? "" : (l.note ?? ""),
      withdraw: state === "pending" ? { kind: "listing", id: l.id } : undefined,
    };
  });
}

export function fromDevices(rows: MyDevice[]): MyRequest[] {
  return rows.map((d) => ({
    key: `device:${d.id}`, kind: "device", title: d.name || "A device", askedAt: d.createdAt,
    state: d.status === "approved" ? "approved" : d.status === "revoked" ? "revoked" : "pending",
    decider: "", deciders: [], note: "",
  }));
}

/**
 * Who the requester can write to about a request that still waits (PTL-18): the named deciders of a pending request, at
 * most three. The portal sends no reminder itself, so this only opens a message the person writes and sends.
 */
export function followUpNames(r: Pick<MyRequest, "state" | "deciders">): string[] {
  if (r.state !== "pending") return [];
  return [...new Set(r.deciders.map((n) => n.trim()).filter(Boolean))].slice(0, 3);
}

/** Newest first. */
export const newestFirst = (rows: MyRequest[]): MyRequest[] => [...rows].sort((a, b) => b.askedAt - a.askedAt);

async function req(account: string, method: string, path: string, body?: unknown): Promise<any> {
  try {
    return await mini.portal.request<unknown>(account, method, path, body);
  } catch (e) {
    throw toPortalError(e);
  }
}

export function normDevices(raw: any): MyDevice[] {
  const list: any[] = Array.isArray(raw?.devices) ? raw.devices : [];
  return list.filter((d) => str(d?.id)).map((d) => ({ id: str(d.id), name: str(d.name), status: str(d.status), createdAt: Number(d.createdAt) || 0 }));
}

/** The caller's own devices (`GET /me/devices`), across the account. */
export async function myDevices(account: string): Promise<MyDevice[]> {
  return normDevices(await req(account, "GET", "/me/devices"));
}

/** Takes back the caller's own pending request to join a workspace. */
export async function withdrawWorkspaceAccess(account: string, workspace: string, id: string): Promise<void> {
  await req(account, "POST", `/workspaces/${enc(workspace)}/access-requests/${enc(id)}/withdraw`, {});
}

export { normWorkspaceAccess };
