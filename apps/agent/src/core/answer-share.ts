import { sha256Hex } from "./store";

export interface AnswerShareScope { account: string; org: string; workspace: string; project: string }
export interface AnswerShareTarget extends AnswerShareScope { author: string; projectName: string; orgName?: string; authorName?: string }
export interface AnswerSharePortal {
  request(account: string, method: "GET" | "POST", path: string, body?: unknown): Promise<unknown>;
}
export interface AnswerShareAttempt extends AnswerShareScope {
  author: string;
  key: string;
  contentSha256: string;
}
export type AnswerShareReceipt = { state: "shared" | "unavailable"; snapshotId: string; projectId: string; contentSha256: string };
export type AnswerShareSupport =
  | { state: "supported"; target: AnswerShareTarget }
  | { state: "unsupported" | "out-of-scope" | "unconfirmed" };
type PortalProject = { id?: string; name?: string };
type PortalWorkspace = { id?: string; projects?: PortalProject[] };
type PortalOrg = { id?: string; name?: string; workspaces?: PortalWorkspace[] };
type PortalIdentity = { projectAnswerSharing?: unknown; user?: { id?: string; name?: string }; orgs?: PortalOrg[] };

/** An older server is not a failed receipt lookup. Read the selected account and require its exact project. */
export async function answerShareSupport(portal: AnswerSharePortal, scope: AnswerShareScope): Promise<AnswerShareSupport> {
  if (!scope.account || !scope.org || !scope.workspace || !scope.project) return { state: "out-of-scope" };
  try {
    const reply = await portal.request(scope.account, "GET", "/me") as PortalIdentity | null;
    if (!reply || typeof reply.user?.id !== "string" || !reply.user.id || !Array.isArray(reply.orgs)) return { state: "unconfirmed" };
    if (reply.projectAnswerSharing !== 1) return { state: "unsupported" };
    const org = reply.orgs.find(value => value?.id === scope.org);
    const ws = Array.isArray(org?.workspaces) ? org.workspaces.find(value => value?.id === scope.workspace) : undefined;
    const project = Array.isArray(ws?.projects) ? ws.projects.find(value => value?.id === scope.project) : undefined;
    if (typeof project?.name !== "string" || !project.name.trim()) return { state: "out-of-scope" };
    return { state: "supported", target: { ...scope, author: reply.user.id, projectName: project.name,
      ...(typeof org?.name === "string" && org.name.trim() ? { orgName: org.name } : {}),
      ...(typeof reply.user.name === "string" && reply.user.name.trim() ? { authorName: reply.user.name } : {}),
    } };
  } catch {
    return { state: "unconfirmed" };
  }
}

/** Persist this attempt (no answer text) before the network write. Only use it for the reviewed content and target. */
export function newAnswerShareAttempt(target: AnswerShareTarget, content: string): AnswerShareAttempt {
  const { account, org, workspace, project, author } = target;
  const nonce = globalThis.crypto.randomUUID().replaceAll("-", "");
  return { account, org, workspace, project, author, key: `${Date.now()}.${nonce}`, contentSha256: sha256Hex(content) };
}

function attemptPath(attempt: AnswerShareAttempt) {
  if (!/^\d{13}\.[0-9a-f]{32}$/.test(attempt.key)) throw new Error("Invalid original answer-share attempt.");
  return `/projects/${encodeURIComponent(attempt.project)}/answer-shares/${attempt.key}`;
}

function exactReceipt(value: unknown, attempt: AnswerShareAttempt): AnswerShareReceipt | undefined {
  const expectedId = "snap_" + sha256Hex(`agent-answer-v1\0${attempt.author}\0${attempt.key}`);
  const receipt = value as Partial<AnswerShareReceipt> | null;
  if (!receipt || receipt.snapshotId !== expectedId || receipt.projectId !== attempt.project
    || receipt.contentSha256 !== attempt.contentSha256 || (receipt.state !== "shared" && receipt.state !== "unavailable")) return undefined;
  return { state: receipt.state, snapshotId: expectedId, projectId: attempt.project, contentSha256: attempt.contentSha256 };
}

/** One explicit caller-controlled POST. An uncertain response does not call a fallback route or resend. */
export async function postReviewedAnswer(portal: AnswerSharePortal, attempt: AnswerShareAttempt, title: string, content: string) {
  if (!content.trim() || sha256Hex(content) !== attempt.contentSha256) throw new Error("The reviewed answer changed.");
  return exactReceipt(await portal.request(attempt.account, "POST", attemptPath(attempt), { title, content }), attempt);
}

/** Recovery is a read of the exact attempt; a missing response is never a reason to POST. */
export async function readAnswerShareReceipt(portal: AnswerSharePortal, attempt: AnswerShareAttempt) {
  return exactReceipt(await portal.request(attempt.account, "GET", attemptPath(attempt)), attempt);
}
