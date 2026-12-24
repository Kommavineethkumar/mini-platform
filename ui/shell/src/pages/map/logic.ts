// Map (S3) logic: turn the contexts tree and layouts into frames (pure, unit tested).
import type { Context, ContextsTree, Layout } from "@mini/types";
import { humanizeId } from "../common/format";

export interface ViewTile { key: string; appId: string; viewId: string; slot: string; app: string; title: string }
export interface Frame {
  id: string;                 // workspace id
  name: string;
  group: string;              // "On this Mac" or the organisation name
  context: Context;
  projects: { id: string; name: string; context: Context }[];
  active: boolean;
  local: boolean;
}

export function framesOf(tree: ContextsTree): Frame[] {
  const out: Frame[] = tree.local.map((w) => ({
    id: w.id, name: w.name, group: "On this computer", context: { workspace: w.id }, projects: [], active: tree.active.workspace === w.id && !tree.active.account, local: true,
  }));
  for (const a of tree.accounts) for (const o of a.orgs) for (const w of o.workspaces) {
    const ctx: Context = { account: a.id, org: o.id, workspace: w.id };
    out.push({
      id: w.id, name: w.name, group: o.name, context: ctx, local: false,
      projects: w.projects.map((p) => ({ id: p.id, name: p.name, context: { ...ctx, project: p.id } })),
      active: tree.active.workspace === w.id,
    });
  }
  return out;
}

export function tilesOf(layout: Layout | undefined, names: Record<string, { name: string; views: Record<string, string> }>): ViewTile[] {
  if (!layout) return [];
  const mk = (appId: string, viewId: string, slot: string, key: string): ViewTile => {
    const n = names[appId];
    const app = n?.name ?? humanizeId(appId);
    const title = n?.views[viewId] ?? (viewId === "main" ? "" : humanizeId(viewId));
    return { key, appId, viewId, slot, app, title: title === app ? "" : title };
  };
  const tiles = (layout.panes ?? []).map((p, i) => mk(p.appId, p.viewId, p.slot ?? "pane", p.id ?? `p${i}`));
  if (layout.dock) tiles.push(mk(layout.dock.appId, layout.dock.viewId, "dock", "dock"));
  if (layout.sidebarPanel) tiles.push(mk(layout.sidebarPanel.appId, layout.sidebarPanel.viewId, "sidebar-panel", "side"));
  return tiles;
}

export function layoutSummary(layout: Layout | undefined, tiles: ViewTile[]): string {
  if (!layout) return "No layout saved yet.";
  if (!tiles.length) return "Empty. Open an app to start.";
  const panes = tiles.filter((t) => t.slot === "pane");
  const cols = panes.length === 1 ? "One pane" : panes.length === 2 ? "Two panes" : panes.length ? `${panes.length} panes` : "No panes";
  const extra = [tiles.some((t) => t.slot === "dock") && "a dock", tiles.some((t) => t.slot === "sidebar-panel") && "a sidebar panel"].filter(Boolean).join(" and ");
  return `${cols}: ${panes.map((t) => t.app).join(", ") || "none"}${extra ? `, plus ${extra}` : ""}. Saved with the workspace.`;
}
