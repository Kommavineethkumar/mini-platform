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
  const start = Math.max(0, idx);
  return list[(start + delta + list.length) % list.length] ?? null;
}

/**
 * The toast after a step (flow ACC-10, `start.html#flow=ACC-10`): the workspace now open, which way the step went, and the
 * key that goes back, as the shortcuts sheet writes it ("Atlas · Next workspace. Press Ctrl+Shift+[ to go back."). With no
 * key for going back (the person removed it), the second sentence is left out.
 */
export function switchedWords(label: string, delta: -1 | 1, backKey: string | null): string {
  const way = delta > 0 ? "Next workspace" : "Previous workspace";
  const name = label.trim() || "Workspace";
  return backKey ? `${name} · ${way}. Press ${backKey} to go back.` : `${name} · ${way}.`;
}

/** The command that undoes a step of `delta`: a step forward goes back with Previous, a step back with Next. */
export const backCommand = (delta: -1 | 1): "workspacePrev" | "workspaceNext" => (delta > 0 ? "workspacePrev" : "workspaceNext");

/** The toast after a jump by number: the workspace now open and its place in the switcher ("Atlas · Workspace 2."). */
export function jumpedWords(label: string, n: number): string {
  return `${label.trim() || "Workspace"} · Workspace ${n}.`;
}

/** What a jump to a workspace that is not there says. */
export const noWorkspaceWords = (n: number, count: number): string => `There is no workspace ${n} yet. You have ${count}.`;

/** The number in `workspaceGo.<1-9>`, or null for any other command. */
export function workspaceGoNumber(cmd: string): number | null {
  const m = /^workspaceGo\.([1-9])$/.exec(cmd);
  return m ? Number(m[1]) : null;
}
