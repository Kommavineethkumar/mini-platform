// Finding one workspace in a long list: by its name, its short name, what it is for, or a project in it. Pure,
// unit-tested in workspaceFind.test.ts.
import { bare } from "./util";
import type { Workspace } from "./types";

/** A list this long is worth a search field; a shorter one is read at a glance. */
export const FIND_FROM = 8;

export interface WorkspaceHit {
  ws: Workspace;
  /** The project that matched, when the workspace itself did not: the row says why it is there. */
  project?: string;
}

/** The workspaces that hold every word of `query`, in the list's own order. No query: all of them. `projectsOf` gives the names of the projects this person can see in a workspace. */
export function findWorkspaces(list: readonly Workspace[], query: string, projectsOf: (id: string) => readonly string[] = () => []): WorkspaceHit[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return list.map((ws) => ({ ws }));
  const has = (text: string) => { const t = text.toLowerCase(); return words.every((w) => t.includes(w)); };
  const hits: WorkspaceHit[] = [];
  for (const ws of list) {
    if (has(`${ws.name} ${ws.slug ?? ""} ${ws.description ?? ""}`)) { hits.push({ ws }); continue; }
    // "design brand" finds the Brand project in Design: the words may be shared between the two.
    const project = projectsOf(bare(ws.id)).find((p) => has(`${ws.name} ${p}`));
    if (project !== undefined) hits.push({ ws, project });
  }
  return hits;
}

/** `projectsOf` from the session's workspace tree. */
export function projectNames(tree: readonly { id: string; projects?: readonly { name: string }[] }[]): (id: string) => readonly string[] {
  const names = new Map(tree.map((w) => [bare(w.id), (w.projects ?? []).map((p) => p.name)]));
  return (id) => names.get(bare(id)) ?? [];
}
