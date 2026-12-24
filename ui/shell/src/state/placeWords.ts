// What a place (a workspace, or a project in one) is called on a pane that shows it while the window is somewhere else.
import type { Context, ContextsTree } from "@mini/types";
import { resolveContext } from "./contextSwitch";

export interface Place { kind: "workspace" | "project"; name: string; /** The whole address in words, for the tooltip: "Website in Design team, Northwind". */ full: string }

/** The place at `context` in the person's own list, or null when it is not one of theirs. */
export function placeOf(tree: ContextsTree | null | undefined, context: Context | null | undefined): Place | null {
  const c = resolveContext(tree, context);
  if (!tree || !c) return null;
  const named = (name: string | undefined, or: string) => name?.trim() || or;
  const own = tree.local.find((w) => w.id === c.workspace);
  if (own) return { kind: "workspace", name: named(own.name, "Workspace"), full: named(own.name, "Workspace") };
  const org = tree.accounts.find((a) => a.id === c.account)?.orgs.find((o) => o.id === c.org);
  const ws = org?.workspaces.find((w) => w.id === c.workspace);
  const workspace = named(ws?.name, "Workspace"), of = org?.name?.trim() ? `, ${org.name.trim()}` : "";
  const project = c.project ? ws?.projects?.find((p) => p.id === c.project) : undefined;
  if (!project) return { kind: "workspace", name: workspace, full: `${workspace}${of}` };
  const name = named(project.name, "Project");
  return { kind: "project", name, full: `${name} in ${workspace}${of}` };
}
