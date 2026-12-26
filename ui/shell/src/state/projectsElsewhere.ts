// A project of another of the person's workspaces, found by its name (labs.projects; docs/design/projects.md, "Finding"). The shell keeps
// each workspace's projects on this device (state/projectsStore.ts); only their names and the names of what is in them are looked
// through, for the workspaces the person has now. Nothing is asked of any app, and nothing is told to one.
import type { Context, ContextsTree } from "@mini/types";
import { findInProjects, type Elsewhere } from "./projectFind";
import { MAX_PROJECTS, parseProjects, type Project } from "./projects";
import { enterProject, projects, projectsKey } from "./projectsStore";
import { activeWorkspaceId, sidebarSheet, sidebarShown, switchContext, toast } from "./store";
import { orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

/** The projects kept for a workspace that is not in front. */
export interface KeptElsewhere extends WorkspaceTarget { projects: Project[] }

/** The workspaces that may be looked in from the one in front: an organisation's only while its account answers. */
export function reachable(tree: ContextsTree | null | undefined): WorkspaceTarget[] {
  const up = new Set(tree?.accounts.filter((a) => !a.status || a.status === "ok" || a.status === "connected").map((a) => a.id));
  return orderedWorkspaces(tree).filter((w) => w.context.workspace !== tree?.active?.workspace && (!w.context.account || up.has(w.context.account)));
}

/** Read what is kept for each of them. One saved by a newer Mini, or damaged, is passed over. */
export function readElsewhere(tree: ContextsTree | null | undefined): KeptElsewhere[] {
  if (typeof localStorage === "undefined") return [];
  return reachable(tree).flatMap((w) => {
    let raw: string | null = null;
    try { raw = localStorage.getItem(projectsKey(w.context.workspace)); } catch { /* storage is off */ }
    const { state, keep } = parseProjects(raw);
    const list = state.projects.filter((p) => p.items.length).sort((a, b) => b.openedAt - a.openedAt).slice(0, MAX_PROJECTS);
    return keep || !list.length ? [] : [{ ...w, projects: list }];
  });
}

/** The one workspace whose project the words name best, or null. Only what is typed right counts: a guess is not worth leaving for. */
export function findElsewhere(kept: readonly KeptElsewhere[], query: string, front: Context | null | undefined): Elsewhere | null {
  let best: Elsewhere | null = null;
  for (const { projects: list, ...w } of kept) {
    const hit = findInProjects(list, query, { slips: false }).found[0];
    if (!hit || (best && !(hit.exact && !best.hit.exact))) continue;
    best = { ...w, hit, named: !front?.account || (front.account === w.context.account && front.org === w.context.org) };
  }
  return best;
}

/** Go to that workspace, as its row in the workspace menu does, and into the project there. */
export async function openElsewhere(e: Elsewhere): Promise<void> {
  const ws = e.context.workspace;
  await switchContext(e.context);
  if (activeWorkspaceId.peek() !== ws) return; // The switch was refused, or the person went on to another.
  if (!projects.peek().some((p) => p.id === e.hit.project.id)) { toast("That project is not there any more.", { icon: "warn" }); return; }
  if (!sidebarShown.peek()) sidebarSheet.value = true;
  enterProject(e.hit.project.id);
}
