// What an App or Workspace Auto rule can name (flow SET-15): the apps that can be opened in a pane and the workspaces the
// contexts tree lists. Pure, so the rule editor's choices are tested without a shell. Only ids and names the shell already
// holds are used; nothing is asked of the host.
import type { ContextsTree } from "@mini/types";

export interface AutoTarget { id: string; name: string }
export interface AutoTargets { apps: AutoTarget[]; workspaces: AutoTarget[]; activeWorkspace?: string }

/** Apps by name; workspaces in the tree's order, this computer's first, an organisation's as "Org › Workspace". */
export function autoTargets(apps: readonly AutoTarget[], tree: ContextsTree | null | undefined): AutoTargets {
  const seenApps = new Set<string>();
  const appList: AutoTarget[] = [];
  for (const a of apps) if (a.id && !seenApps.has(a.id)) { seenApps.add(a.id); appList.push({ id: a.id, name: a.name || a.id }); }
  appList.sort((x, y) => x.name.localeCompare(y.name));
  const seen = new Set<string>();
  const workspaces: AutoTarget[] = [];
  const add = (id: string, name: string) => { if (id && !seen.has(id)) { seen.add(id); workspaces.push({ id, name }); } };
  for (const w of tree?.local ?? []) add(w.id, w.name || "Workspace");
  for (const acct of tree?.accounts ?? []) for (const org of acct.orgs ?? []) for (const w of org.workspaces ?? []) add(w.id, `${org.name} › ${w.name}`);
  const active = tree?.active?.workspace;
  return { apps: appList, workspaces, ...(active && seen.has(active) ? { activeWorkspace: active } : {}) };
}
