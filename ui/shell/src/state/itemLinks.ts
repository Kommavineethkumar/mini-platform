// Links to shared items, the shell's side (docs/design/collaboration-framework.md, "Links to an item"): copying one for what a view
// shows, and what an item in a link is called where this computer knows it. Writing and reading the text is sdk/types/itemLink.ts;
// opening one is `openLink` (openUrl.ts), the same way for every Mini link.
import { itemLink, type ItemLink } from "@mini/types/itemLink";
import { scopeFor } from "./collabScope";
import { activeTeamScope, entryOf } from "./itemDiscussions";
import { itemLinkContext } from "./openLink";
import { peopleHere } from "./peopleHere";
import { sharedViews, type SharedView } from "./sharedItems";
import { activeContext, appById, contexts, toast } from "./store";
import { keptEntry } from "./teamShelf";

type Shown = Pick<SharedView, "appId" | "key" | "title" | "scope"> & { viewId?: string };

/** The link to what a view shows, or null when it cannot be written as one. The view is named only when it is not the app's first. */
export function linkOf(v: Omit<Shown, "title">): string | null {
  const views = appById.value.get(v.appId)?.manifest.views ?? [];
  const view = views.find((x, i) => i > 0 && x.id === v.viewId && x.unlisted !== true)?.id;
  return itemLink({ app: v.appId, key: v.key, ...(view ? { view } : {}), workspace: v.scope.workspaceId, project: v.scope.projectId });
}

/** Put the link on the clipboard, and say who can open it. */
export async function copyItemLink(v: Shown): Promise<void> {
  const link = linkOf(v), { label, kind } = v.scope;
  try {
    if (!link) throw new Error("no link");
    await navigator.clipboard.writeText(link);
    toast(`Link to ${v.title} copied. It opens for people in ${(kind === "project" && label.project) || label.workspace}.`, { icon: "link" });
  } catch { toast(`Mini could not copy a link to ${v.title}.`, { icon: "warn" }); }
}

/**
 * The name of the item a link leads to, as this computer knows it: what a view here says, else the workspace's discussions, its
 * shelf, or what a teammate there has open. Nothing for a workspace that is not the reader's, and nothing is asked for.
 */
export function titleOfLink(l: ItemLink): string | undefined {
  const tree = contexts.value;
  const at = l.workspace && tree ? itemLinkContext(tree, activeContext.value, { workspace: l.workspace, ...(l.project ? { project: l.project } : {}) }) : null;
  const scope = l.workspace ? at && tree && scopeFor({ ...tree, active: at }, "team") : activeTeamScope.value;
  if (!scope) return undefined;
  const item = { scope, appId: l.app, key: l.key };
  for (const v of sharedViews.value.values()) if (v.scope.key === scope.key && v.appId === l.app && v.key === l.key) return v.title;
  return entryOf(item)?.title ?? keptEntry(item)?.title
    ?? (activeTeamScope.value?.key === scope.key ? peopleHere.value.find((p) => p.app?.id === l.app && p.item?.key === l.key)?.item?.title : undefined);
}
