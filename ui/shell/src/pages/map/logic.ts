// Map (S3) logic: turn the contexts tree and layouts into frames (pure, unit tested).
import type { Context, ContextsTree, Layout } from "@mini/types";
import { fromLayout, sidePanelOf, dockOf, columns, weights, type ViewItem } from "../../state/layout";
import { humanizeId } from "../common/format";

export interface ViewTile { key: string; appId: string; viewId: string; slot: string; app: string; title: string }
export interface Frame {
  id: string;                 // workspace id
  name: string;
  group: string;              // "On this Mac" ("On this computer" on Windows and Linux) or the organisation name
  context: Context;
  projects: { id: string; name: string; context: Context }[];
  active: boolean;
  local: boolean;
}

/** `device` is what this computer is called: "this Mac", or "this computer" on Windows and Linux. */
export function framesOf(tree: ContextsTree, device = "this computer"): Frame[] {
  const out: Frame[] = tree.local.map((w) => ({
    id: w.id, name: w.name, group: `On ${device}`, context: { workspace: w.id }, projects: [], active: tree.active.workspace === w.id && !tree.active.account, local: true,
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

/** `page` gives the title of one of Mini's own pages (the relay page is "Use Mini remotely", not "Relay"). */
export function tilesOf(layout: Layout | undefined, names: Record<string, { name: string; views: Record<string, string> }>, page: (id: string) => string = humanizeId): ViewTile[] {
  if (!layout) return [];
  const mk = (appId: string, viewId: string, slot: string, key: string): ViewTile => {
    // Mini's own pages are kept under the app id "core", which is no name for a person.
    if (appId === "core") return { key, appId, viewId, slot, app: "Mini", title: page(viewId.split("/")[0]!) };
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

/** One view of a workspace's picture: its box, as shares of the picture's width and height. */
export interface PictureBox { tile: ViewTile; x: number; y: number; w: number; h: number }
const SIDE = 0.24, DOCK = 0.26;

/** The workspace as it stands on screen, small: the side panel, the panes in their widths and the dock under them. */
export function pictureOf(layout: Layout | undefined, tiles: ViewTile[]): PictureBox[] {
  const l = fromLayout(layout), panes = columns(l), dock = dockOf(l), side = sidePanelOf(l);
  const left = new Map<string, ViewTile[]>();
  for (const t of tiles) { const k = `${t.slot} ${t.appId} ${t.viewId}`; left.set(k, [...(left.get(k) ?? []), t]); }
  const out: PictureBox[] = [];
  const put = (v: ViewItem, x: number, y: number, w: number, h: number) => { const tile = left.get(`${v.slot} ${v.appId} ${v.viewId}`)?.shift(); if (tile) out.push({ tile, x, y, w, h }); };
  const x0 = side ? SIDE : 0, share = weights(panes), total = share.reduce((a, b) => a + b, 0) || 1;
  // The dock stands under the first pane, or under all of them when the person spread it.
  const under = (i: number) => (dock && (l.dockSpan === "all" || i === 0) ? 1 - DOCK : 1);
  let x = x0;
  panes.forEach((v, i) => { const w = ((1 - x0) * share[i]!) / total; put(v, x, 0, w, under(i)); x += w; });
  if (side) put(side, 0, 0, SIDE, 1);
  if (dock) put(dock, x0, panes.length ? 1 - DOCK : 0, l.dockSpan === "all" || !panes.length ? 1 - x0 : ((1 - x0) * share[0]!) / total, panes.length ? DOCK : 1);
  return out;
}

/** Where a view sits, in words: "Pane", "Dock", "Sidebar panel". */
export const slotWord = (slot: string): string => humanizeId(slot);

export function layoutSummary(layout: Layout | undefined, tiles: ViewTile[]): string {
  if (!layout) return "No layout saved yet.";
  if (!tiles.length) return "Empty. Open an app to start.";
  const panes = tiles.filter((t) => t.slot === "pane");
  const cols = panes.length === 1 ? "One pane" : panes.length === 2 ? "Two panes" : panes.length ? `${panes.length} panes` : "No panes";
  const extra = [tiles.some((t) => t.slot === "dock") && "a dock", tiles.some((t) => t.slot === "sidebar-panel") && "a sidebar panel"].filter(Boolean).join(" and ");
  return `${cols}: ${panes.map((t) => (t.appId === "core" ? t.title : t.app)).join(", ") || "none"}${extra ? `, plus ${extra}` : ""}. Saved with the workspace.`;
}
