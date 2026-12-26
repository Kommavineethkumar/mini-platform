// "Open now" (openNow.ts) in this window: what is open here and in Mini's other windows, going to it, and what else can be done
// with it. What an app keeps private is listed by the app's name alone: a private tab, an item in the Vault, a view whose own
// sidebar row is marked private.
import * as MINI from "@mini/types/appIds";
import { takesBack } from "../../state/launcherUndo";
import { computed, effect, signal } from "@preact/signals";
import { activeContext, activeWorkspaceId, appById, attachHere, closeViewGlided, closeView, focused, focusedId, focusView, isRuntimeWindow, itemTitle, layout, openView, peerWindows, replaceLayout, tearOff, titles, toast } from "../../state/store";
import { closeParked, discarding, parked, parkedTitle } from "../../state/frames";
import { CORE, columnSlots, columns, type ViewItem } from "../../state/layout";
import { frontLayout } from "../../state/glide";
import { sameContext } from "../../state/contextSwitch";
import { closeOpenApp, openRows, showApp } from "../../state/openApps";
import { isDesktop, showMainWindow } from "../../state/popWindows";
import { runtimeBus, type RuntimePeer } from "../../state/runtimeBus";
import { entries } from "../../state/sidebar";
import { splitRoom } from "../../state/splitAdd";
import { openOnStage } from "../../state/stageMode";
import { viewRows } from "../../state/viewRows";
import { activeTeamScope } from "../../state/itemDiscussions";
import { sharedViews } from "../../state/sharedItems";
import { BROWSER_APP } from "../../state/intentTile";
import type { PaletteItem } from "../../state/rank";
import { focusFrontView } from "../focusReturn";
import { arrange, arrangeOps } from "../Panes";
import type { RowAction } from "../picker/Actions";
import type { Place } from "../picker/Place";
import { sidebarCommand } from "../sidebar/commands";
import { openName, openOf, saysMore, type OpenView } from "./openNow";

const VAULT_APP = MINI.vault;
/** What the Browser calls a view that is on a private tab. */
const PRIVATE_TITLE = "Private tab";

/** When each view was last in front, from the first time the launcher's code is here. This window only, never saved. */
const seen = signal<ReadonlyMap<string, number>>(new Map());
const SEEN_MAX = 60;
effect(() => {
  const id = focused.value?.id;
  if (!id) return;
  const was = seen.peek(), now = Math.max(Date.now(), Math.max(0, ...was.values()) + 1);
  seen.value = new Map([...[...was].filter(([k]) => k !== id).slice(1 - SEEN_MAX), [id, now]]);
});

const nameOf = (appId: string): string => appById.value.get(appId)?.manifest.name ?? "";
/** The title a view may be listed by: what it shows, unless that is private. */
function titleFor(id: string, appId: string, app: string, ...said: (string | undefined)[]): string {
  const row = viewRows.value.get(id);
  const e = typeof row === "string" ? entries.value.find((x) => x.appId === appId && x.id === row) : undefined;
  if (appId === VAULT_APP || said.includes(PRIVATE_TITLE) || e?.private === true || e?.redacted) return "";
  return saysMore(app, ...said);
}

/** What `titleFor` answered, and whether it is the line under the app's own name (openNow.ts `line`). */
const titled = (title: string, under: string | undefined): Pick<OpenView, "title" | "line"> => ({ title, ...(title && title === under?.trim() ? { line: true } : {}) });

const PLACE = ["on the left", "in the middle", "on the right"] as const;
/** The key of the team's item a view shows, for one of the workspace or project on screen. */
const sharedKey = (id: string): { shared?: string } => { const v = sharedViews.value.get(id); return v && v.scope.key === activeTeamScope.value?.key ? { shared: v.key } : {}; };
/** Everything open, unsorted. */
export const openViews = computed<OpenView[]>(() => {
  const l = layout.value, ctx = activeContext.value, here = focused.value, used = seen.value;
  const at = new Map(openRows.value.map((r) => [r.appId, r.at]));
  const slots = columnSlots(l, l.mode), shown = slots.filter((s): s is ViewItem => !!s);
  const cover = shown.find((s) => s.id === here?.id) ?? shown[0];
  const behind = shown.length === 1 && cover ? `Behind ${itemTitle(cover).app}` : "Behind what is on screen";
  const out: OpenView[] = [];
  for (const i of l.items) {
    const t = itemTitle(i), k = slots.indexOf(i);
    const where = i.id === here?.id ? "You are here" : i.slot === "dock" ? "At the bottom" : i.slot === "sidebar-panel" ? "In the side panel"
      : k < 0 ? behind : shown.length > 1 ? `On screen, ${l.mode === 2 && k === 1 ? PLACE[2] : PLACE[k]}` : "On screen";
    out.push({
      at: "view", id: i.id, appId: i.appId, viewId: i.viewId, app: t.app, ...titled(titleFor(i.id, i.appId, t.app, t.title, titles.value[i.id]?.subtitle), titles.value[i.id]?.subtitle), where,
      used: used.get(i.id) ?? at.get(i.appId) ?? 0, front: i.id === here?.id, row: viewRows.value.get(i.id), ...sharedKey(i.id), ...(i.appId === CORE ? { icon: t.icon } : {}),
    });
  }
  for (const p of parked.value) {
    const app = nameOf(p.item.appId);
    if (!app || discarding.value.has(p.item.id) || (p.context && !sameContext(p.context, ctx)) || !appById.value.get(p.item.appId)?.enabled) continue;
    const said = parkedTitle(p.item.id), named = itemTitle(p.item).title;
    out.push({
      at: "hidden", id: p.item.id, appId: p.item.appId, viewId: p.item.viewId, app, ...titled(titleFor(p.item.id, p.item.appId, app, said?.title, said?.subtitle, named), said?.subtitle), where: behind,
      used: used.get(p.item.id) ?? p.lastActive, row: viewRows.value.get(p.item.id), ...sharedKey(p.item.id),
    });
  }
  const live = new Set(out.map((v) => v.appId));
  for (const r of openRows.value) if (!live.has(r.appId)) out.push({ at: "resting", id: r.appId, appId: r.appId, app: r.name, title: "", where: behind, used: r.at });
  const peers = peerWindows.value;
  for (const p of peers) {
    const where = p.main ? "In the main window" : peers.length === 1 ? "In the other window" : `In the window “${p.title}”`;
    if (!p.views.length && p.main) out.push({ at: "window", id: p.windowId, appId: "", app: "Main window", title: "", where: "Mini's own window", used: p.focusedAt, icon: "window" });
    p.views.forEach((v, n) => {
      const app = v.appId === CORE ? itemTitle({ id: "", appId: CORE, viewId: v.viewId, slot: "pane" }).app : nameOf(v.appId);
      if (!app) return;
      out.push({ at: "window", id: `${p.windowId}/${n}`, appId: v.appId, viewId: v.viewId, app, title: !p.main && p.views.length === 1 && p.title !== v.appId ? titleFor(v.id ?? "", v.appId, app, p.title) : "", where, used: p.focusedAt, row: v.id ? viewRows.value.get(v.id) : undefined, ...(v.appId === CORE ? { icon: "window" } : {}) });
    });
  }
  // Tabs and running terminals that no view is showing now: found by name after "go to", never in the whole list.
  const showing = new Set(out.flatMap((v) => (typeof v.row === "string" ? [`${v.appId} ${v.row}`] : [])));
  for (const e of entries.value) {
    if ((e.kind !== "tab" && e.kind !== "session") || e.private === true || e.redacted || showing.has(`${e.appId} ${e.id}`)) continue;
    const app = nameOf(e.appId);
    if (app && e.title) out.push({ at: "row", id: e.id, appId: e.appId, app, title: e.title, where: e.kind === "tab" ? "An open tab" : "A running session", used: e.lastActiveAt ?? e.openedAt ?? 0, row: e.id });
  }
  return out;
});

const peerOf = (v: OpenView): RuntimePeer | undefined => peerWindows.peek().find((p) => v.id === p.windowId || v.id.startsWith(`${p.windowId}/`));
const gone = () => { toast("That is not open any more.", { icon: "warn" }); };

/** Bring it to the front, as it was left. Nothing new is opened. */
export function goTo(v: OpenView): void {
  if (v.at === "window") {
    const p = peerOf(v);
    if (!p) { gone(); return; }
    if (p.main && p.hidden) showMainWindow(); else runtimeBus().focus(p.windowId);
    // A browser may keep the other window where it is.
    if (!isDesktop()) toast(`If ${p.title} did not come forward, switch to it from your window list.`, { icon: "window" });
    return;
  }
  if (v.at === "row") {
    const e = entries.peek().find((x) => x.appId === v.appId && x.id === v.id);
    if (!e) { gone(); return; }
    void sidebarCommand(e, "activate");
  } else if (v.at === "resting") showApp(v.appId);
  else openOnStage(() => {
    if (v.at === "hidden" && !layout.peek().items.some((i) => i.id === v.id)) { openView({ appId: v.appId, viewId: v.viewId, back: v.id }); return; }
    if (!layout.peek().items.some((i) => i.id === v.id)) { gone(); return; }
    const next = frontLayout(layout.peek(), focusedId.peek(), v.id);
    if (next) replaceLayout(next, [], v.id); else focusView(v.id);
  });
  focusFrontView();
}

/** Close it. A hidden view saves first, as when the app lets it go; the toast opens a shown one again. */
function close(v: OpenView): void {
  if (v.at === "resting") { closeOpenApp(v.appId); return; }
  if (v.at === "hidden") {
    const more = openViews.peek().some((x) => x.id !== v.id && x.appId === v.appId && (x.at === "view" || x.at === "hidden"));
    if (!more) { closeOpenApp(v.appId); return; }
    closeParked(v.appId, v.id);
    toast(`Closed ${openName(v)}.`, { icon: "check", private: true });
    return;
  }
  const it = layout.peek().items.find((i) => i.id === v.id);
  if (!it) { gone(); return; }
  closeViewGlided(v.id);
  const ws = activeWorkspaceId.peek();
  // The Browser's own params can hand a live tab over: never replayed.
  const params = it.appId === BROWSER_APP ? undefined : it.params;
  toast(`Closed ${openName(v)}.`, { icon: "check", private: true, action: "Undo", undo: true, onAction: takesBack(`Closed ${openName(v)}.`, () => {
    if (activeWorkspaceId.peek() !== ws) { toast("That can no longer be undone from here.", { icon: "warn" }); return false; }
    openView({ appId: it.appId, viewId: it.viewId, slot: it.slot, ...(it.slot === "pane" ? { placement: "beside" as const } : {}), ...(params !== undefined ? { params } : {}) });
  }) });
}

/** The others of this window: its panes, the one at the bottom and what runs hidden. The side panel is part of the window. */
const others = (v: OpenView): OpenView[] => openViews.peek().filter((x) => x.id !== v.id && (x.at === "hidden" || (x.at === "view" && layout.peek().items.some((i) => i.id === x.id && i.slot !== "sidebar-panel"))));
function closeOthers(v: OpenView): void {
  const away = others(v);
  goTo(v);
  for (const x of away) if (x.at === "view") closeView(x.id);
  for (const x of away) if (x.at === "hidden") closeParked(x.appId, x.id);
  toast(`Closed ${away.length} other ${away.length === 1 ? "view" : "views"}.`, { icon: "check" });
}

/** What can be done with an open row, the way out last. `after`: rows of the thing it shows, from its own app. */
export function openRowActions(it: PaletteItem, d: { close: () => void; push: (p: Place) => void }, after: readonly RowAction[] = []): RowAction[] | null {
  const v = openOf(it);
  if (!v) return null;
  const then = (go: () => void) => () => { d.close(); go(); focusFrontView(); };
  const item = v.at === "view" ? layout.peek().items.find((i) => i.id === v.id) : undefined;
  const room = splitRoom().ok, out: RowAction[] = [{ id: "main", title: "Go to it", icon: "right", run: () => { d.close(); goTo(v); } }];
  const beside = (run: () => void) => out.push({ id: "beside", title: "Open it beside", icon: "beside", run: then(run) });
  if (v.at === "hidden" && room) beside(() => { openView({ appId: v.appId, viewId: v.viewId, back: v.id, placement: "beside" }); });
  if (v.at === "resting" && room) beside(() => { openView({ appId: v.appId, placement: "beside" }); });
  if (item && item.slot !== "pane") {
    const a = { kind: "moveTo", target: { slot: "pane", index: columns(layout.peek()).length } } as const;
    if (arrangeOps.can(a, item.id).ok) beside(() => { arrange(a, item.id); focusView(item.id); });
  }
  const peer = v.at === "window" ? peerOf(v) : undefined;
  if (peer && room && !peer.main && peer.views.length === 1) out.push({ id: "beside", title: "Bring it here, beside this", icon: "beside", run: then(() => attachHere(peer.windowId, "right")) });
  if (item && arrangeOps.can({ kind: "detach" }, item.id).ok && !(isRuntimeWindow && layout.peek().items.length < 2)) out.push({ id: "window", title: "Move it to a new window", icon: "popout", run: () => { d.close(); tearOff([item.id]); } });
  out.push(...after.filter((a) => !a.danger));
  out.push(...after.filter((a) => a.danger));
  const rest = v.at === "view" || v.at === "hidden" ? others(v).length : 0;
  if (rest) out.push({
    id: "close-others", section: "close", title: "Close all others", icon: "x", danger: true,
    run: () => d.push({ kind: "ask", title: "Close all others", icon: "x", danger: true, submit: rest === 1 ? "Close it" : `Close ${rest} views`, sentence: `${rest === 1 ? "One other view closes" : `The other ${rest} views close`} in this window. ${openName(v)} stays. Nothing saved in them is deleted.`, done: () => { d.close(); closeOthers(v); } }),
  });
  if (v.at !== "window" && v.at !== "row") out.push({ id: "close", section: "close", title: "Close it", icon: "x", danger: true, run: then(() => close(v)) });
  return out;
}
