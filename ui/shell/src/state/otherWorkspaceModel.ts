// A pane from another workspace (D103), the pure part. One pane of the split can show an app of a workspace that is not the
// one in front: the person's own notes beside the team's board. The window stays in its workspace.
//
// The pane is a page of the shell (`core` / `other-workspace`) that hosts the app's frame, and not an app pane with a flag. So
// everything that looks for "the Notes pane" (a sidebar row, an open, an agent's action) can only ever find this workspace's,
// and never acts in another workspace by accident. What the pane shows is in its params: the workspace's address (D86), the
// app, the view and the view's own params. Saved with the layout like any pane; a shared layout drops params, so a shared one
// asks which workspace to show.
import type { Context } from "@mini/types";
import { CORE, type ShellLayout, type ViewItem } from "./layout";

export const OTHER_PAGE = "other-workspace";

/** What the pane shows. No `app` yet: the pane lists that workspace's apps. */
export interface OtherView { context: Context; app?: string; view?: string; params?: unknown }

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);

export const isOtherItem = (i: Pick<ViewItem, "appId" | "viewId">): boolean => i.appId === CORE && i.viewId === OTHER_PAGE;

/** Read the pane's params. Null when it names no workspace (a shared layout, a hand-edited one): the pane then asks. */
export function parseOther(params: unknown): OtherView | null {
  if (!params || typeof params !== "object" || Array.isArray(params)) return null;
  const p = params as Record<string, unknown>;
  const c = p.context && typeof p.context === "object" ? (p.context as Record<string, unknown>) : null;
  const workspace = str(c?.workspace);
  if (!c || !workspace) return null;
  const context: Context = { workspace };
  for (const k of ["account", "org", "project"] as const) { const v = str(c[k]); if (v) context[k] = v; }
  const app = str(p.app);
  if (!app || app === CORE) return { context };
  const view = str(p.view);
  return { context, app, ...(view ? { view } : {}), ...(p.params !== undefined ? { params: p.params } : {}) };
}

// ---------------------------------------------------------------- the app's frame inside the pane

const INNER = "~other";
/** The id of the frame a pane hosts. Titles, focus and the frame layer know the app by it. */
export const innerIdOf = (paneId: string): string => `${paneId}${INNER}`;
/** The pane a frame belongs to: itself, or the pane that hosts it. */
export const paneIdOf = (id: string): string => (id.endsWith(INNER) ? id.slice(0, -INNER.length) : id);

/** The pane hosting frame `id` and what it shows, or null for an ordinary frame. */
export function otherPaneOf(l: ShellLayout, id: string | null | undefined): { item: ViewItem; other: OtherView } | null {
  if (!id || paneIdOf(id) === id) return null;
  const item = l.items.find((i) => i.id === paneIdOf(id) && isOtherItem(i));
  const other = item && parseOther(item.params);
  return item && other ? { item, other } : null;
}

/** The item the hosted frame is drawn for: the pane's slot, the app's view and params. Null while no app is chosen. */
export function innerItem(item: ViewItem, other: OtherView): ViewItem | null {
  if (!other.app || !other.view) return null;
  return { id: innerIdOf(item.id), appId: other.app, viewId: other.view, slot: item.slot, ...(other.params !== undefined ? { params: other.params } : {}) };
}

/** Same frame, same place, same params: the drawn item can be kept. */
export const sameInner = (a: ViewItem | undefined, b: ViewItem): boolean =>
  !!a && a.id === b.id && a.appId === b.appId && a.viewId === b.viewId && a.slot === b.slot && a.params === b.params;
