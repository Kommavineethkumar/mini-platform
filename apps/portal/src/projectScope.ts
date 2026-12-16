import { mini, toPortalError } from "./host";
import type { Me } from "./types";
import { bare } from "./util";

/** A request to verify a project for the current Portal viewer. IDs, never display names, bind the scope. */
export interface ProjectReadScope {
  account: string; viewer: string; org: string; workspace: string; project: string;
}

export interface ProjectReadReceipt { workspaceName: string; projectName: string }

export interface ProjectPinEntry { scope: ProjectReadScope; portal?: string; id: string }
const pinEntries = new WeakMap<Record<string, string>, ProjectPinEntry>();

/** Navigation params carry the project; only this in-app press adds a one-use item choice. */
export function projectPinParams(entry: ProjectPinEntry): Record<string, string> {
  const { account, org, workspace, project } = entry.scope;
  const params = { tab: "snapshots", snapshotAccount: account, snapshotOrg: org, snapshotWorkspace: workspace, snapshotProject: project };
  pinEntries.set(params, entry);
  return params;
}

export function takeProjectPin(params: Record<string, string>): ProjectPinEntry | undefined {
  const entry = pinEntries.get(params);
  pinEntries.delete(params);
  return entry;
}

function exact<T extends { id: string }>(rows: readonly T[], id: string): T | undefined {
  const matches = rows.filter(row => typeof row?.id === "string" && bare(row.id) === id);
  if (matches.length > 1) throw new Error("Portal returned an ambiguous project directory.");
  return matches[0];
}

/** The authenticated directory answers access, not ownership or permission to act. No snapshot body is read here. */
export async function checkProjectReadScope(scope: ProjectReadScope, signal: AbortSignal): Promise<ProjectReadReceipt | null> {
  let me: Me;
  try {
    me = await mini.request<Me>("GET", `/api/v1/portal/${encodeURIComponent(scope.account)}/me`, undefined, { cache: "no-store", signal });
  } catch (e) { throw toPortalError(e); }
  if (typeof me?.user?.id !== "string" || bare(me.user.id) !== scope.viewer || !Array.isArray(me.orgs)) {
    throw new Error("Portal did not confirm the current viewer.");
  }
  const org = exact(me.orgs, scope.org);
  if (!org) return null;
  if (!Array.isArray(org.workspaces)) throw new Error("Portal did not confirm the workspace directory.");
  const workspace = exact(org.workspaces, scope.workspace);
  if (!workspace) return null;
  if (!Array.isArray(workspace.projects)) throw new Error("Portal did not confirm the project directory.");
  const project = exact(workspace.projects, scope.project);
  if (!project) return null;
  if (typeof workspace.name !== "string" || !workspace.name.trim() || typeof project.name !== "string" || !project.name.trim()) {
    throw new Error("Portal did not confirm the project names.");
  }
  return { workspaceName: workspace.name, projectName: project.name };
}
