// Which sidebar row each view of an app shows. Two views of one app (two Browser panes, two chats side by side) publish one list
// between them, so a row's own `active` mark is whichever view published last and cannot say which pane shows it. The view's own
// word is better: the Browser's toolbar names its tab, and every other app says `sidebar.shows` (the SDK does, from what the app
// marks active). state/sidebar.ts marks the rows from here, so the lists, the pane map and the row menus all agree, and a press on
// a row (frame/sidebar/commands.ts) finds the pane that shows it, or the pane of the app that was used last.
import { computed, effect, signal } from "@preact/signals";
import { CORE, columnSlots, type ShellLayout, type ViewItem } from "./layout";
import { focused, hooks, layout } from "./store";
import { toolbarStates } from "./toolbar";

/** What each view said it shows (`sidebar.shows`), by the view's item id; null: none of its app's rows. Memory only. */
const said = signal<ReadonlyMap<string, string | null>>(new Map());

/** View `itemId` said which row it shows. */
export function viewSaid(itemId: string, id: string | null): void {
  if (said.peek().get(itemId) === id) return;
  said.value = new Map(said.peek()).set(itemId, id);
}
/** The view's document is gone or starts over: what it said no longer holds. */
export function viewForgot(itemId: string): void {
  if (!said.peek().has(itemId)) return;
  const next = new Map(said.peek());
  next.delete(itemId);
  said.value = next;
}

let last: ReadonlyMap<string, string | null> = new Map();
/** The row each view shows: an id, null for none, no entry when the view does not say. The same map while nothing in it changed. */
export const viewRows = computed<ReadonlyMap<string, string | null>>(() => {
  const next = new Map(said.value);
  for (const [id, bar] of Object.entries(toolbarStates.value)) if (bar.tabId !== undefined) next.set(id, bar.tabId);
  if (next.size === last.size && [...next].every(([k, v]) => last.has(k) && last.get(k) === v)) return last;
  last = next;
  return next;
});

/** What the views of one app on screen show. */
export interface AppViews {
  /** How many of its views are on screen. */
  count: number;
  /** Every one of them says what it shows, so a row none of them names is not on screen, whatever its own mark says. */
  sure: boolean;
  /** Row id to the view that shows it: the focused one when several do. */
  by: ReadonlyMap<string, string>;
}

/** The app views on screen: in a visible column, the dock or the side panel. */
const onScreen = (l: ShellLayout) => [
  ...columnSlots(l, l.mode).filter((i) => i !== null), ...l.items.filter((i) => i.slot !== "pane"),
].filter((i) => i.appId !== CORE);

/** Per app, what its views on screen show. Pure. */
export function appViews(l: ShellLayout, focusedId: string | null | undefined, rows: ReadonlyMap<string, string | null>): ReadonlyMap<string, AppViews> {
  const out = new Map<string, { count: number; sure: boolean; by: Map<string, string> }>();
  for (const i of onScreen(l)) {
    const a = out.get(i.appId) ?? { count: 0, sure: true, by: new Map<string, string>() };
    out.set(i.appId, a);
    a.count++;
    const row = rows.get(i.id);
    if (row === undefined) a.sure = false;
    else if (row !== null && (!a.by.has(row) || i.id === focusedId)) a.by.set(row, i.id);
  }
  return out;
}

const sameViews = (a: AppViews | undefined, b: AppViews): boolean =>
  !!a && a.count === b.count && a.sure === b.sure && a.by.size === b.by.size && [...b.by].every(([k, v]) => a.by.get(k) === v);
let lastViews: ReadonlyMap<string, AppViews> = new Map();
/** What the views on screen show now, for the apps where a view said. The same map while none of it changed: the sidebar's whole list is built from it. */
export const appViewsNow = computed<ReadonlyMap<string, AppViews>>(() => {
  const next = new Map([...appViews(layout.value, focused.value?.id, viewRows.value)].filter(([, v]) => v.sure || v.by.size));
  if (next.size === lastViews.size && [...next].every(([k, v]) => sameViews(lastViews.get(k), v))) return lastViews;
  lastViews = next;
  return next;
});

const used = new Map<string, string>();
/** The same per view of an app, for an open that could go to several panes. */
const usedView = new Map<string, string>();
const viewKey = (i: { appId: string; viewId: string }) => `${i.appId}/${i.viewId}`;
let watching = false;
/** Remember the view of each app the person was in last, and answer which pane an open goes to. Called once by each window. */
export function watchUsedViews(): void {
  if (watching) return;
  watching = true;
  hooks.fitPane = (appId, viewId, params) => fittingPane(layout.peek().items, { appId, viewId }, params, viewRows.peek(), usedView.get(viewKey({ appId, viewId })));
  effect(() => { const f = focused.value; if (f && f.appId !== CORE) { used.set(f.appId, f.id); usedView.set(viewKey(f), f.id); } });
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
/** A file named in view params, or in what was sent with them. */
const pathIn = (params: unknown): unknown => { const p = rec(params); return p.path ?? rec(p.data).path; };
/**
 * Of several panes of one view, the one `params` are for: the pane that shows that very thing (the row it says it shows is named in
 * them, or it was opened with the same file), else the one used last. Undefined when nothing speaks for one. Pure.
 */
export function fittingPane(items: readonly ViewItem[], view: { appId: string; viewId: string }, params: unknown, rows: ReadonlyMap<string, string | null>, last: string | undefined): string | undefined {
  const mine = items.filter((i) => i.appId === view.appId && i.viewId === view.viewId);
  if (mine.length < 2) return undefined;
  const p = rec(params), named = new Set([...Object.values(p), ...Object.values(rec(p.data))].filter((v) => typeof v === "string"));
  const path = pathIn(params);
  const shows = mine.find((i) => { const row = rows.get(i.id); return typeof row === "string" && named.has(row); })
    ?? (typeof path === "string" && path ? mine.find((i) => pathIn(i.params) === path) : undefined);
  return (shows ?? mine.find((i) => i.id === last))?.id;
}

/**
 * The pane of `appId` the person is using: the focused one, else the one on screen used last, else the first on screen. Only
 * panes of its main view and the dock count: a side panel is part of the window. Undefined when none is on screen.
 */
export function paneInUse(appId: string, mainView: string | undefined): string | undefined {
  const l = layout.value;
  const mine = onScreen(l).filter((i) => i.appId === appId && i.slot !== "sidebar-panel" && (!mainView || i.viewId === mainView));
  return (mine.find((i) => i.id === focused.value?.id) ?? mine.find((i) => i.id === used.get(appId)) ?? mine[0])?.id;
}
