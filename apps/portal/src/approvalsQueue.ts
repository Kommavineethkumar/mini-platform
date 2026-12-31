// PTL-37: the Approvals queue gathers what this approver can decide from sources they can already read, and
// counts each kind. A kind whose source fails or is not theirs to decide counts 0 rather than blanking the queue.
import { actionsFor, type JointRun } from "./jointRun";
import { decidedWords } from "./approvalCard";
import type { AgentRequest, Device, Listing } from "./types";
import { FORMER, plural } from "./util";

export type QueueKind = "listings" | "agent" | "devices" | "joint" | "project";
export const QUEUE_KINDS: readonly QueueKind[] = ["listings", "agent", "devices", "joint", "project"];
export const KIND_LABEL: Record<QueueKind, string> = {
  listings: "Listings", agent: "Agent requests", devices: "Devices", joint: "Runs with partners", project: "Project access",
};
/** One of a kind and several, as a count says them. */
const KIND_NOUN: Record<QueueKind, [string, string]> = {
  listings: ["listing", "listings"], agent: ["agent request", "agent requests"], devices: ["device", "devices"], joint: ["run with partners", "runs with partners"], project: ["request to rejoin a project", "requests to rejoin a project"],
};
export type QueueCounts = Record<QueueKind, number>;

/** Listings come pre-filtered by the server to those the caller may approve; the rest are filtered here. */
export const pendingDevices = (all: readonly Device[] | undefined, canManage: boolean): Device[] =>
  canManage ? (all ?? []).filter((d) => d.status === "pending") : [];
/** Only runs waiting on this viewer as sponsor; a proposed run they merely requested is not theirs to decide. */
export const jointToDecide = (all: readonly JointRun[] | undefined): JointRun[] => (all ?? []).filter((r) => actionsFor(r).approve);

export function totalWaiting(c: QueueCounts): number {
  return QUEUE_KINDS.reduce((n, k) => n + c[k], 0);
}

/** The line under the title. While other kinds wait too, it says how many of them the list shows: "1 listing of 5 waiting." Requests to rejoin a project are read separately, so until they are known it never says "nothing". `beside`: how many people ask to join a workspace, who stand beside the queue. */
export function waitingLine(c: QueueCounts, project: "known" | "checking" | "failed" = "known", shown?: QueueKind, beside = 0): string {
  const n = totalWaiting(c) + beside, part = shown && c[shown] > 0 && c[shown] < n ? `${plural(c[shown], ...KIND_NOUN[shown])} of ` : "";
  const words = n > 0 ? `${part}${n} waiting.` : "";
  if (project === "failed") return `${words} Requests to rejoin a project could not be checked.`.trim();
  return words || (project === "checking" ? "Checking what is waiting…" : "Nothing waiting.");
}

/** The chip to open first: a deep link to an agent request wins, then the first kind with something waiting. */
export function defaultKind(c: QueueCounts, deepLinkedAgent: boolean): QueueKind {
  if (deepLinkedAgent) return "agent";
  return QUEUE_KINDS.find((k) => c[k] > 0) ?? "listings";
}

/** Sending something back needs a reason the requester will read; approving does not. */
export function reasonError(decision: "approve" | "sendBack", reason: string): string | null {
  return decision === "sendBack" && !reason.trim() ? "Say why, so they know what to change." : null;
}

export const listingTitle = (l: Pick<Listing, "name" | "packageId" | "version">): string => `${l.name ?? l.packageId} ${l.version}`;
/** Who asked for a listing. The portal says "Unknown" for an account that is gone. */
export function requesterName(l: Pick<Listing, "requestedByName" | "requestedBy">, nameOf: (id: string) => string): string {
  return l.requestedByName === "Unknown" ? FORMER : l.requestedByName || nameOf(l.requestedBy);
}
export function listingSub(l: Pick<Listing, "requestedByName" | "requestedBy" | "scopeName">, nameOf: (id: string) => string): string {
  const who = requesterName(l, nameOf);
  return l.scopeName ? `${who} · ${l.scopeName}` : who;
}

export function jointTitle(r: Pick<JointRun, "requestingWorkspace" | "producingWorkspace">): string {
  return `${r.requestingWorkspace?.name ?? "A workspace"} → ${r.producingWorkspace?.name ?? "a workspace"}`;
}

/** The longest waiting first, so nobody is passed over by newer requests; what has no date keeps its place at the end. */
export const oldestFirst = <T>(list: readonly T[], since: (row: T) => number | null | undefined): T[] =>
  [...list].sort((a, b) => { const x = since(a) || Infinity, y = since(b) || Infinity; return x === y ? 0 : x - y; });

/** Decided requests that hold every word of `query`, in what was asked, by whom, who decided, what they decided or why. */
export function findDecided(list: readonly AgentRequest[], query: string, nameOf: (id: string) => string): AgentRequest[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...list];
  return list.filter((r) => {
    const said = [r.summary, r.user?.name ?? nameOf(r.userId), r.user?.email, r.decidedBy ? nameOf(r.decidedBy) : "", decidedWords(r), r.status, r.note].join(" ").toLowerCase();
    return words.every((w) => said.includes(w));
  });
}
