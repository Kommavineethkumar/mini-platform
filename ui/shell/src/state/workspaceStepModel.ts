import type { Context, ContextsTree } from "@mini/types";

export interface WorkspaceTarget {
  context: Context;
  label: string;
}

/** Ordered list of workspaces (local first, then organisation workspaces) for gesture/keyboard cycling. */
export function orderedWorkspaces(tree: ContextsTree | null | undefined): WorkspaceTarget[] {
  if (!tree) return [];
  const out: WorkspaceTarget[] = [];
  for (const w of tree.local) {
    out.push({ context: { workspace: w.id }, label: w.name });
  }
  for (const a of tree.accounts) {
    for (const o of a.orgs) {
      for (const w of o.workspaces) {
        out.push({ context: { account: a.id, org: o.id, workspace: w.id }, label: w.name });
      }
    }
  }
  return out;
}

/** Pick the adjacent workspace in `delta` direction (-1 previous, +1 next), wrapping around. */
export function adjacentWorkspace(tree: ContextsTree | null | undefined, delta: -1 | 1): WorkspaceTarget | null {
  const list = orderedWorkspaces(tree);
  if (list.length <= 1) return null;
  const activeWs = tree?.active?.workspace;
  const idx = list.findIndex((w) => w.context.workspace === activeWs);
  const start = idx >= 0 ? idx : 0;
  return list[(start + delta + list.length) % list.length] ?? null;
}
