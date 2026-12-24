// A pane from another workspace (D103), the store's side: which apps that workspace has, the frames to mount, and the calls
// that open one and change what it shows. The model is otherWorkspaceModel.ts, the pane frame/OtherWorkspacePane.tsx.
//
// The app runs exactly as it does in its own workspace: its token is bound to that workspace's address and the host checks
// every call against it. Nothing is carried across. The other workspace's apps are read, its layout is not touched, and the
// workspace in front stays the one the sidebar, the palette and agents work in.
import { computed, signal } from "@preact/signals";
import type { Context, MiniEvent } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import { sameContext, resolveContext } from "./contextSwitch";
import { placeOf, type Place } from "./placeWords";
import { CORE, columns, type ViewItem } from "./layout";
import { OTHER_PAGE, innerIdOf, innerItem, isOtherItem, otherPaneOf, parseOther, sameInner, type OtherView } from "./otherWorkspaceModel";
import { activeContext, contexts, deliverParams, eventTaps, focusView, hooks, isRuntimeWindow, layout, maxPanes, openView, refreshContexts, setLayout, titles, toast, type OpenRequest } from "./store";
import { orderedWorkspaces, type WorkspaceTarget } from "./workspaceStepModel";

export type OtherApps = { state: "loading" } | { state: "ready"; apps: ShellApp[] } | { state: "failed" };
const keyOf = (c: Context): string => `${c.account ?? ""}|${c.org ?? ""}|${c.workspace}|${c.project ?? ""}`;
const inventories = signal<Readonly<Record<string, OtherApps>>>({});
const asked = new Map<string, { context: Context; n: number }>();
const put = (key: string, v: OtherApps) => { inventories.value = { ...inventories.peek(), [key]: v }; };

/** The apps of a workspace that is not in front, as last read (`loadOtherApps` reads them). */
export const otherApps = (context: Context): OtherApps => inventories.value[keyOf(context)] ?? { state: "loading" };

/** Read a workspace's apps. The list on hand stays while it is read again; a later read wins over an earlier one. */
export async function loadOtherApps(context: Context): Promise<void> {
  wire();
  const key = keyOf(context);
  const n = (asked.get(key)?.n ?? 0) + 1;
  asked.set(key, { context, n });
  if (inventories.peek()[key]?.state !== "ready") put(key, { state: "loading" });
  const q = new URLSearchParams({ workspace: context.workspace });
  for (const k of ["account", "org", "project"] as const) { const v = context[k]; if (v) q.set(k, v); }
  try {
    const apps = await api.shellApps(q);
    if (asked.get(key)?.n === n) put(key, { state: "ready", apps });
  } catch {
    if (asked.get(key)?.n === n && inventories.peek()[key]?.state !== "ready") put(key, { state: "failed" });
  }
}
let wired = false;
function wire() {
  if (wired) return;
  wired = true;
  // An app installed, updated or turned off there: read again, for the workspaces a pane shows now.
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type !== "apps.changed") return;
    for (const o of shownOthers.peek()) if (asked.has(keyOf(o.context))) void loadOtherApps(o.context);
  });
}

/** What the panes on this layout show of other workspaces, with each address completed from the person's own list. */
const shownOthers = computed<{ item: ViewItem; other: OtherView; context: Context }[]>(() => layout.value.items.flatMap((item) => {
  if (!isOtherItem(item)) return [];
  const other = parseOther(item.params);
  const context = other && resolveContext(contexts.value, other.context);
  return other && context ? [{ item, other, context }] : [];
}));

export interface OtherFrame { item: ViewItem; app: ShellApp; context: Context }
let last: ReadonlyMap<string, OtherFrame> = new Map();
/**
 * The frames these panes host, by frame id. A workspace that is no longer the person's, an app that is not there or is turned
 * off: no frame. An unchanged frame keeps its object, so nothing that reads this draws again for a resize.
 */
export const otherFrames = computed<ReadonlyMap<string, OtherFrame>>(() => {
  const out = new Map<string, OtherFrame>();
  let same = true;
  for (const { item, other, context } of shownOthers.value) {
    const inv = otherApps(context);
    const app = inv.state === "ready" ? inv.apps.find((a) => a.id === other.app && a.enabled) : undefined;
    const inner = app && innerItem(item, other);
    if (!app || !inner) continue;
    const was = last.get(inner.id);
    const keep = was && sameInner(was.item, inner) && was.app === app && sameContext(was.context, context);
    out.set(inner.id, keep ? was : { item: inner, app, context });
    if (!keep) same = false;
  }
  if (same && out.size === last.size) return last;
  last = out;
  return out;
});

/** The workspaces a pane can show beside this one: every one of the person's but the one in front. */
export const otherWorkspaces = computed<WorkspaceTarget[]>(() =>
  orderedWorkspaces(contexts.value).filter((w) => w.context.workspace !== activeContext.value?.workspace));
/** What to call the place at `context` on a pane that shows it, or null when it is not one of the person's. */
export const placeNameOf = (context: Context | null | undefined): Place | null => placeOf(contexts.value, context);
/** Whether `context` is where this window is now: a pane bound to it needs no mark. */
export const isHere = (context: Context | null | undefined): boolean => !!context && sameContext(resolveContext(contexts.value, context), activeContext.value);
/** There is another workspace, and room for a second pane. */
export const canSplitWorkspaces = computed(() => !isRuntimeWindow && maxPanes.value > 1 && otherWorkspaces.value.length > 0);

/**
 * Show something of another workspace in a pane beside what is in front. With no app the pane lists that workspace's apps;
 * with no context it asks which workspace. The pane that already shows that workspace is used again. For the workspace in
 * front it is an ordinary open. Returns the pane's id.
 */
export function openOtherWorkspace(o: { context?: Context; app?: string; view?: string; params?: unknown } = {}): string | null {
  const context = o.context && resolveContext(contexts.peek(), o.context);
  if (o.context && !context) return null;
  if (context && sameContext(context, activeContext.peek())) {
    return o.app ? openView({ appId: o.app, viewId: o.view, params: o.params, placement: "beside" }) : null;
  }
  const there = context && layout.peek().items.find((i) => { const x = isOtherItem(i) && parseOther(i.params); return x && sameContext(resolveContext(contexts.peek(), x.context), context); });
  if (there) return o.app ? showInOther(there.id, { app: o.app, view: o.view, params: o.params }) : openView({ appId: CORE, viewId: OTHER_PAGE, instance: there.id });
  return openView({ appId: CORE, viewId: OTHER_PAGE, slot: "pane", placement: "beside", newInstance: true, params: context ? { ...o, context } : {} });
}

/**
 * An app asked for `view` in another of the person's contexts while what this window shows must stay as it is (`another` with a
 * `context`, CONTRACT § 3.4): always a pane of its own, so nothing that is open gives its place up. The pane that shows just that
 * already comes to the front. Null when the context is not one of the person's or there is no room for one more pane.
 */
export function openBesideIn(want: Context, o: { app: string; view: string; params: unknown }): string | null {
  const context = resolveContext(contexts.peek(), want);
  if (!context || (want.project && !context.project)) return null;
  const l = layout.peek(), asked = JSON.stringify(o.params);
  const there = l.items.find((i) => {
    const x = isOtherItem(i) && parseOther(i.params);
    return x && x.app === o.app && x.view === o.view && JSON.stringify(x.params) === asked && sameContext(resolveContext(contexts.peek(), x.context), context);
  });
  if (there) { focusView(there.id); return there.id; }
  if (isRuntimeWindow || columns(l).length >= maxPanes.peek()) return null;
  return openView({ appId: CORE, viewId: OTHER_PAGE, slot: "pane", placement: "beside", newInstance: true, params: { context, ...o } });
}

/** Say that there is no room for one more pane, with the way that needs none: `go` opens it there, and the window goes along. */
export function sayNoRoomBeside(go: () => void): void {
  toast("There is no room to show that beside this.", { icon: "warn", action: "Go there instead", onAction: go });
}

/**
 * An app asked for a view in another of the person's places, beside what is open (`openView` with `beside`, CONTRACT § 5). It opens as
 * a sidebar answer does (`openBesideIn`): in a pane of its own, never in the place of an open one. A place that is not the person's
 * opens nothing; with no room Mini says so and offers what an open without `beside` does, which is what a one-pane window does at once.
 */
export async function openAppBeside(req: OpenRequest & { context: Context }): Promise<string | null> {
  const place = () => { const c = resolveContext(contexts.peek(), req.context); return c && (!req.context.project || c.project) ? c : null; };
  if (!place()) await refreshContexts().catch(() => { /* judged by the list on hand */ });
  const context = place();
  if (!context) { toast(`That ${req.context.project ? "project" : "workspace"} is not one of yours.`, { icon: "warn" }); return null; }
  const { beside: _beside, ...plain } = req;
  // The window went there meanwhile: an ordinary open.
  if (sameContext(context, activeContext.peek()) || !req.viewId) return openView(plain);
  // A window that only ever has one pane has no beside: it goes there, as an open without `beside` does.
  if (maxPanes.peek() <= 1) return openView(plain);
  const id = openBesideIn(context, { app: req.appId, view: req.viewId, params: req.params });
  if (!id) sayNoRoomBeside(() => { openView(plain); });
  return id;
}

/** Change what a pane shows: another app of its workspace, or (with `context`) another workspace. */
export function showInOther(paneId: string, next: Partial<OtherView>): string | null {
  const l = layout.peek();
  const item = l.items.find((i) => i.id === paneId && isOtherItem(i));
  const context = next.context ?? (item && parseOther(item.params)?.context);
  if (!item || !context) return null;
  const params: OtherView = { context, ...(next.app ? { app: next.app, ...(next.view ? { view: next.view } : {}), ...(next.params !== undefined ? { params: next.params } : {}) } : {}) };
  const before = parseOther(item.params);
  setLayout({ ...l, items: l.items.map((i) => (i === item ? { ...i, params } : i)) });
  // The view is open already: its page read its params once, so it is handed the new ones.
  if (before?.app === params.app && before?.view === params.view && params.params !== undefined && sameContext(before?.context, context)) deliverParams(innerIdOf(item.id), params.params);
  return item.id;
}

/**
 * An app in such a pane opens something: in its own workspace, never by moving the window there. Its own app takes the new
 * view in place; another app opens in a pane of its own while there is room, else in place. Returns the pane's id.
 */
export function openFromOther(frameId: string, req: { appId: string; viewId?: string; params?: unknown }): string | null {
  const from = otherPaneOf(layout.peek(), frameId);
  if (!from) return null;
  const inv = otherApps(from.other.context);
  const view = req.viewId ?? (inv.state === "ready" ? inv.apps.find((a) => a.id === req.appId)?.manifest.views[0]?.id : undefined);
  const next: OtherView = { context: from.other.context, app: req.appId, ...(view ? { view } : {}), ...(req.params !== undefined ? { params: req.params } : {}) };
  if (req.appId === from.other.app || columns(layout.peek()).length >= maxPanes.peek()) return showInOther(from.item.id, next);
  return openView({ appId: CORE, viewId: OTHER_PAGE, slot: "pane", placement: "beside", newInstance: true, params: next });
}

/** Tell the store how such panes open things and what they are called. Called once, with the frames (`startFrameLifecycle`). */
export function connectOtherWorkspace() {
  hooks.openFromOther = openFromOther;
  hooks.openBeside = openAppBeside;
  // Named wherever panes are listed: "Notes in Design team", then what the app calls the thing it shows.
  hooks.otherTitle = (item) => {
    const other = parseOther(item.params);
    const where = placeNameOf(other?.context)?.name;
    const inv = other && otherApps(other.context);
    const app = inv?.state === "ready" ? inv.apps.find((a) => a.id === other?.app)?.manifest.name : undefined;
    return { app: app && isHere(other?.context) ? app : app && where ? `${app} in ${where}` : where ?? "Another workspace", title: titles.value[innerIdOf(item.id)]?.title ?? "", icon: "layers" };
  };
}

/** Tests only. */
export function resetOtherWorkspaceForTests() { inventories.value = {}; asked.clear(); last = new Map(); }
