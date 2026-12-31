// What waits for this approver, read in one place, so the nav, Home, the Overview, the island and the Approvals page all
// say the same number. A kind that cannot be read is left out, as it is on the Approvals page.
import * as api from "./portal";
import { jointTitle, jointToDecide, listingTitle, oldestFirst, pendingDevices, requesterName, totalWaiting, type QueueCounts, type QueueKind } from "./approvalsQueue";
import { can } from "./perms";
import type { JointRun } from "./jointRun";
import type { AgentRequest, Device, Listing } from "./types";
import { workspaceAccess, type AccessRequest } from "./workspaceAccess";

export interface WaitingApprovals {
  agent: AgentRequest[]; listings: Listing[]; devices: Device[]; joint: JointRun[]; project: api.ProjectAccessToDecide[];
  /** People who ask to join a workspace. On the Approvals page they stand above the queue, not in it. */
  workspace: AccessRequest[];
  /** The kinds that could not be read just now. */
  failed: QueueKind[];
}

/** Everything this person can decide, as the Approvals page lists it. `org` is the bare id. */
export async function readWaiting(org: string, account: string, role: string): Promise<WaitingApprovals> {
  const failed: QueueKind[] = [];
  const some = async <T>(kind: QueueKind, read: () => Promise<T[]>): Promise<T[]> => { try { return await read(); } catch { failed.push(kind); return []; } };
  const manage = can(role, "members.manage");
  const [agent, listings, devices, joint, project, workspace] = await Promise.all([
    some("agent", () => api.agentRequests(org, "pending")), some("listings", () => api.pendingListings(org)),
    manage ? some("devices", () => api.devices(org)) : [], some("joint", () => api.jointRuns(account, org)), some("project", () => api.projectAccessToDecide(org, account)),
    // The page says itself when these cannot be read, and an older Portal has none.
    workspaceAccess(account, org).then((a) => a.toDecide, () => []),
  ]);
  return { agent, listings, devices: pendingDevices(devices, manage), joint: jointToDecide(joint), project, workspace, failed };
}

export const waitingCounts = (w: WaitingApprovals): QueueCounts =>
  ({ agent: w.agent.length, listings: w.listings.length, devices: w.devices.length, joint: w.joint.length, project: w.project.length });

/** The one number: everything that waits, of every kind. */
export const waitingTotal = (w: WaitingApprovals): number => totalWaiting(waitingCounts(w)) + w.workspace.length;

/** What waits, one plain line each: who, and what they asked for. The longest waiting first. */
export function waitingLines(w: WaitingApprovals, nameOf: (id: string) => string): string[] {
  const rows: { at?: number | null; text: string }[] = [
    ...w.agent.map((r) => ({ at: r.createdAt, text: `${r.user?.name ?? nameOf(r.userId)}'s agent: ${r.summary}` })),
    ...w.listings.map((l) => ({ at: l.requestedAt, text: `${requesterName(l, nameOf)} wants to add ${listingTitle(l)} to the catalog` })),
    ...w.devices.map((d) => ({ at: d.createdAt, text: `${d.ownerName ?? nameOf(d.userId)} wants to use a new device, ${d.name}` })),
    ...w.project.map((r) => ({ at: r.createdAt, text: `${r.requester} wants back into ${r.projectName}` })),
    ...w.workspace.map((r) => ({ at: r.createdAt, text: `${r.requester} wants to join ${r.workspaceName}` })),
    ...w.joint.map((r) => ({ text: `A run with partners: ${jointTitle(r)}` })),
  ];
  return oldestFirst(rows, (r) => r.at).map((r) => r.text);
}
