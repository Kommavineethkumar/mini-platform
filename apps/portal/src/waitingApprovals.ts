// What waits for this approver, read in one place, so the nav, Home, the Overview, the island and the Approvals page all
// say the same number. A kind that cannot be read is left out, as it is on the Approvals page.
import * as api from "./portal";
import { jointToDecide, pendingDevices, totalWaiting, type QueueCounts, type QueueKind } from "./approvalsQueue";
import { can } from "./perms";
import type { JointRun } from "./jointRun";
import type { AgentRequest, Device, Listing } from "./types";

export interface WaitingApprovals {
  agent: AgentRequest[]; listings: Listing[]; devices: Device[]; joint: JointRun[]; project: api.ProjectAccessToDecide[];
  /** The kinds that could not be read just now. */
  failed: QueueKind[];
}

/** Everything this person can decide, as the Approvals page lists it. `org` is the bare id. */
export async function readWaiting(org: string, account: string, role: string): Promise<WaitingApprovals> {
  const failed: QueueKind[] = [];
  const some = async <T>(kind: QueueKind, read: () => Promise<T[]>): Promise<T[]> => { try { return await read(); } catch { failed.push(kind); return []; } };
  const manage = can(role, "members.manage");
  const [agent, listings, devices, joint, project] = await Promise.all([
    some("agent", () => api.agentRequests(org, "pending")), some("listings", () => api.pendingListings(org)),
    manage ? some("devices", () => api.devices(org)) : [], some("joint", () => api.jointRuns(account, org)), some("project", () => api.projectAccessToDecide(org, account)),
  ]);
  return { agent, listings, devices: pendingDevices(devices, manage), joint: jointToDecide(joint), project, failed };
}

export const waitingCounts = (w: WaitingApprovals): QueueCounts =>
  ({ agent: w.agent.length, listings: w.listings.length, devices: w.devices.length, joint: w.joint.length, project: w.project.length });

/** The one number: everything that waits, of every kind. */
export const waitingTotal = (w: WaitingApprovals): number => totalWaiting(waitingCounts(w));
