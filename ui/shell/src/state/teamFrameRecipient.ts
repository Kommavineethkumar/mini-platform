import type { AccountNode, Context } from "@mini/types";
import { decodeTeamFrameLink, type TeamFrameLocation } from "./teamFrameLink";

const FINGERPRINT_DOMAIN = "mini.team-frame.portal-base.v1\0";

/** Identity of an already-enrolled Portal base, never an address read from a link. This does no I/O. */
export async function enrolledPortalFingerprint(enrolledBase: string): Promise<string | null> {
  // The Host already removes trailing slashes. Validate, but do not use URL's potentially normalized spelling
  // as hash input: scheme, host, explicit port and base path belong to the exact enrolled address.
  if (typeof enrolledBase !== "string" || enrolledBase.length > 2048 || enrolledBase.endsWith("/") || /[\s\\?#]/u.test(enrolledBase)) return null;
  for (let i = 0; i < enrolledBase.length; i++) {
    const code = enrolledBase.charCodeAt(i);
    if (code < 32 || code === 127) return null;
  }
  const authority = /^(?:https?):\/\/([^/]+)/u.exec(enrolledBase)?.[1];
  if (!authority || authority.includes("@")) return null;
  try {
    const url = new URL(enrolledBase);
    if (!url.hostname || url.username || url.password) return null;
    // Keep HTTPS and the existing numeric loopback fixture form; do not add another enrollment path.
    if (url.protocol !== "https:" && !/^(?:127\.0\.0\.1|\[::1\])(?::[0-9]+)?$/.test(authority)) return null;
    const bytes = new TextEncoder().encode(FINGERPRINT_DOMAIN + enrolledBase);
    const digest = await crypto.subtle.digest("SHA-256", bytes);
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

export type TeamFrameRecipientContext = Required<Context>;
/** The normal authenticated project GET for a local account. Reject if the ordinary read fails. */
export type ReadTeamFrameProject = (localAccountId: string, portalProjectId: string) => Promise<unknown>;

function candidateContexts(account: AccountNode, link: TeamFrameLocation): TeamFrameRecipientContext[] {
  const contexts: TeamFrameRecipientContext[] = [];
  if (!account.id) return contexts;
  for (const org of account.orgs) {
    if (org.id !== link.orgId) continue;
    for (const workspace of org.workspaces) {
      if (workspace.portalId !== link.workspaceId || workspace.id !== `${account.id}/${workspace.portalId}`) continue;
      for (const project of workspace.projects) {
        if (project.id === link.projectId) {
          contexts.push({ account: account.id, org: org.id, workspace: workspace.id, project: project.id });
        }
      }
    }
  }
  return contexts;
}

function confirmsTuple(response: unknown, link: TeamFrameLocation): boolean {
  if (!response || typeof response !== "object" || !("project" in response)) return false;
  const project = response.project;
  return !!project && typeof project === "object" &&
    "id" in project && project.id === link.projectId &&
    "workspaceId" in project && project.workspaceId === link.workspaceId &&
    "orgId" in project && project.orgId === link.orgId;
}

/** Resolve an exact recipient context, but never activate it. Null is the same refusal for every denied location. */
export async function resolveTeamFrameRecipient(
  text: unknown,
  accounts: readonly AccountNode[],
  readProject: ReadTeamFrameProject,
): Promise<TeamFrameRecipientContext | null> {
  const link = decodeTeamFrameLink(text);
  if (!link) return null;
  let target: TeamFrameRecipientContext | undefined;
  let accountStatus: AccountNode["status"];
  for (const account of accounts) {
    const candidates = candidateContexts(account, link);
    if (!candidates.length || await enrolledPortalFingerprint(account.portalUrl) !== link.portalFingerprint) continue;
    if (target || candidates.length !== 1) return null;
    target = candidates[0];
    accountStatus = account.status;
  }
  if (!target || accountStatus === "signed_out" || accountStatus === "pending_approval") return null;
  const { account, project } = target;
  if (accounts.filter(row => row.id === account).length !== 1) return null;

  try {
    const receipt = await readProject(account, project);
    return confirmsTuple(receipt, link) ? target : null;
  } catch {
    return null;
  }
}
