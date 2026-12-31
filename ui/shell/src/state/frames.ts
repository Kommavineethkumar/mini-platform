// Live app frames: which iframes exist, which are parked (hidden but alive), and the discard policy
// (CONTRACT § 5, "Frame lifecycle"). The policy is pure (frameLru.ts); this file holds the signals and wires them
// to the store. The DOM side (placing frames over their slots) is frame/layer/.
import * as MINI from "@mini/types/appIds";
import { batch, computed, effect, signal } from "@preact/signals";
import type { Context } from "@mini/types";
import { api, type ShellApp } from "../api/client";
import { allFrames, callFrame, frameById, post } from "../frame/bridge";
import { CORE, type ViewItem } from "./layout";
import { DISCARD_GRACE_MS, DEFAULT_KEEP_ALIVE, checkpointDecision, clampLimit, park, planDiscard, removedItems, reusable, touch, type Parked } from "./frameLru";
import { activeContext, appById, contexts, eventTaps, flushSave, focusView, focusedId, hiddenFrames, hooks, layout, openView, readSetting, setLayout, titles, toast, windowMode } from "./store";
import { resolveContext, sameContext } from "./contextSwitch";
import { connectOtherWorkspace, otherFrames, type OtherFrame } from "./otherWorkspace";
import { innerIdOf, isOtherItem } from "./otherWorkspaceModel";
import { postDesktop } from "./occlusion";
import { setUnsaved, unsavedViews } from "./unsaved";
import { collabStatus } from "./collabScope";
import { bandDock, bandDockItem, type BandDock } from "./bandDock";

/** Views that left the layout but whose frames stay alive, hidden. */
export const parked = signal<Parked[]>([]);
/** Frames told `lifecycle {state:"discarding"}`, going away after the grace period. */
export const discarding = signal<ReadonlySet<string>>(new Set());
/** `core.frames.keepAlive`. */
export const keepAliveLimit = signal(DEFAULT_KEEP_ALIVE);
/** Frames on screen right now (written by the frame layer after each placement). */
export const visibleFrames = signal<ReadonlySet<string>>(new Set());

export type MountKind = "layout" | "parked" | "transient";
export interface Mounted { item: ViewItem; kind: MountKind; app?: ShellApp; context?: Context }

// Items built here are kept, so an unchanged frame keeps its item object: the docked view's for as long as the same view
// is docked (resizing or folding the strip is not a new item), a hidden frame's for as long as its entry lives.
let dockItem: ViewItem | null = null;
function dockedItem(v: BandDock): ViewItem {
  if (!dockItem || dockItem.appId !== v.appId || dockItem.viewId !== v.viewId || dockItem.params !== v.params) dockItem = bandDockItem(v);
  return dockItem;
}
const transientItems = new WeakMap<(typeof hiddenFrames.value)[number], ViewItem>();
function transientItem(h: (typeof hiddenFrames.value)[number]): ViewItem {
  let item = transientItems.get(h);
  if (!item) {
    item = { id: h.id, appId: h.appId, viewId: h.viewId, slot: "pane" };
    transientItems.set(h, item);
  }
  return item;
}

/** The same frames in the same order, each with the same item, kind, app, and context. */
function sameMounted(a: ReadonlyMap<string, Mounted>, b: ReadonlyMap<string, Mounted>): boolean {
  if (a.size !== b.size) return false;
  const before = a.entries();
  for (const [id, m] of b) {
    const [was, p] = before.next().value ?? [];
    if (was !== id || p?.item !== m.item || p?.kind !== m.kind || p?.app !== m.app || p?.context !== m.context) return false;
  }
  return true;
}
let lastMounted: ReadonlyMap<string, Mounted> = new Map();

/**
 * Every app frame that should exist: views in the layout, the view docked under the top bar (main window), parked views,
 * and hidden one-off frames (UI actions). The same map while nothing in it changed (the strip's height, say), so every
 * frame that reads it does not re-render.
 */
export const mountedFrames = computed<ReadonlyMap<string, Mounted>>(() => {
  const out = new Map<string, Mounted>();
  for (const i of layout.value.items) if (i.appId !== CORE) out.set(i.id, { item: i, kind: "layout" });
  // An app of another workspace in a pane of this one (D103): its frame is bound to that workspace.
  for (const [id, f] of otherFrames.value) out.set(id, { item: f.item, kind: "layout", app: f.app, context: f.context });
  const top = windowMode.kind === "main" ? bandDock.value : null;
  if (top) { const item = dockedItem(top); out.set(item.id, { item, kind: "layout" }); }
  for (const p of parked.value) if (!out.has(p.item.id)) out.set(p.item.id, { item: p.item, kind: "parked", app: p.app, context: p.context });
  for (const h of hiddenFrames.value) if (!out.has(h.id)) out.set(h.id, { item: transientItem(h), kind: "transient" });
  if (sameMounted(lastMounted, out)) return lastMounted;
  lastMounted = out;
  return out;
});

/** Live titles of parked views (the store forgets titles of views that leave the layout). */
const lastTitles = new Map<string, { title: string; subtitle?: string }>();
export function rememberTitle(id: string, t: { title: string; subtitle?: string }) { lastTitles.set(id, t); }

/** The title a view that waits hidden last said, or undefined. */
export const parkedTitle = (id: string): { title: string; subtitle?: string } | undefined => lastTitles.get(id);

const isKeepAlive = (item: ViewItem, app?: ShellApp) =>
  (app ?? appById.value.get(item.appId))?.manifest.views.find((v) => v.id === item.viewId)?.keepAlive === true;

/**
 * Hidden views that are at work, by their own sidebar row (`state.loading` with `ownerInstance`): an app being built, say. They are
 * not let go to save memory, or leaving a build for another app would end it. State/sidebar.ts fills it.
 */
export const busyViews = signal<ReadonlySet<string>>(new Set());

/**
 * A page says itself that it holds changes Mini has not stored (`unsaved`, CONTRACT § 5; state/unsaved.ts). Such a frame is the only place
 * they are in, so it is never let go to save memory, and closing it once hides it and says why.
 */
export { unsavedViews };
/** Closed by the person while something in them was not saved: they go once it is, or when they are closed again while out of sight. */
const closedUnsaved = new Set<string>();
export function markUnsaved(id: string, on: boolean, appId?: string): void {
  setUnsaved(id, on, appId);
  if (!on && closedUnsaved.delete(id) && parked.peek().some((p) => p.item.id === id)) discard([id]);
}
/** True when the view stays for now because of what is not saved in it. */
function keepsUnsaved(id: string, item: ViewItem): boolean {
  if (!unsavedViews.peek().has(id) || closedUnsaved.has(id)) return false;
  closedUnsaved.add(id);
  const other = isOtherItem(item);
  const name = other ? hooks.otherTitle(item).app : appById.peek().get(item.appId)?.manifest.name ?? "The app";
  toast(`${name} is still open, because your latest changes in it aren't saved.`, {
    icon: "warn", ttl: 10000, action: "Open", onAction: () => { if (other) putBack(item); else openView({ appId: item.appId, viewId: item.viewId, back: id }); },
    second: { label: "Close anyway", run: () => { if (parked.peek().some((p) => p.item.id === id)) drop(id); } },
  });
  return true;
}
/** A pane from another workspace comes back as itself, in place of the one in front: a new pane would be a new page of its app. */
function putBack(item: ViewItem): void {
  const l = layout.peek();
  if (l.items.some((i) => i.id === item.id)) { focusView(item.id); return; }
  const at = Math.max(0, l.items.findIndex((i) => i.id === focusedId.peek()));
  setLayout({ ...l, items: l.items.length ? l.items.map((i, n) => (n === at ? item : i)) : [item] });
  focusView(item.id);
}

/** Views the person closed (⌘W, Close view, Close and stop): their frames go at once. */
const closing = new Set<string>();
const closingApps = new Set<string>();
/**
 * Closed by the person with a shared room open, where a change can still be on its way to the team: such a view goes out of sight
 * at once, is told to save and gets the grace a parked one gets, so that change is kept if it does not arrive.
 */
const closingRooms = new Set<string>();
function hasRoom(id: string): boolean {
  const room = collabStatus.peek()[id], ctx = frameById(id);
  // The Editor saves through its own checkpoint, and a view with unsaved work is asked about before this.
  return !!room && room.status !== "closed" && !room.readOnly && !!ctx?.ready && ctx.appId !== MINI.editor;
}

const timers = new Map<string, ReturnType<typeof setTimeout>>();
// Only the Editor participates in the pilot. Keep failed checkpoints reusable. Retry after
// the view returns to the layout, never in a loop while the host store is unavailable.
const retained = new Set<string>();
const checks = new Map<string, symbol>();
function forgetCheck(id: string) {
  retained.delete(id);
  if (!checks.delete(id)) return;
  const d = new Set(discarding.peek()); d.delete(id); discarding.value = d;
}
function discard(ids: readonly string[]) {
  if (!ids.length) return;
  const next = new Set(discarding.value);
  for (const id of ids) {
    if (next.has(id)) continue;
    next.add(id);
    const ctx = frameById(id);
    if (ctx?.ready && ctx.appId === MINI.editor) {
      const ticket = Symbol();
      checks.set(id, ticket);
      void callFrame(ctx, "view.checkpoint.v1", {}, 2500).catch(() => ({ error: { code: "unavailable" } })).then((reply) => {
        if (checks.get(id) !== ticket) return;
        if (!parked.peek().some((p) => p.item.id === id) || frameById(id) !== ctx) { forgetCheck(id); return; }
        const decision = checkpointDecision(reply);
        if (decision === "keep") {
          retained.add(id);
          checks.delete(id);
          const d = new Set(discarding.peek()); d.delete(id); discarding.value = d;
          toast("Editor is still open. Reopen it and save your changes before closing Mini.", { ttl: 10000 });
          return;
        }
        post(ctx, { type: "lifecycle", state: "discarding" });
        if (decision === "legacy") {
          timers.set(id, setTimeout(() => { if (checks.get(id) === ticket) drop(id); }, DISCARD_GRACE_MS));
        } else drop(id);
      });
      continue;
    }
    // Give the app a moment to save; a frame that never said hello has nothing to save.
    if (ctx?.ready) post(ctx, { type: "lifecycle", state: "discarding" });
    timers.set(id, setTimeout(() => letGo(id), ctx?.ready ? DISCARD_GRACE_MS : 0));
  }
  discarding.value = next;
}
/** The grace period is over. What was not saved in it either keeps the view, as something to come back to. */
function letGo(id: string) {
  if (!unsavedViews.peek().has(id)) { drop(id); return; }
  timers.delete(id);
  const d = new Set(discarding.peek()); d.delete(id); discarding.value = d;
}
function drop(id: string) {
  timers.delete(id); checks.delete(id); retained.delete(id); closedUnsaved.delete(id);
  // Its frame goes, so its native pages go too: nothing would show them again, and they would keep running unseen.
  if (parked.peek().some((p) => p.item.id === id)) postDesktop({ type: "view.closed", viewInstance: id });
  batch(() => {
    parked.value = parked.value.filter((p) => p.item.id !== id);
    const d = new Set(discarding.value); d.delete(id); discarding.value = d;
  });
  lastTitles.delete(id);
}

function enforce() {
  const parkedNow = parked.value;
  const ids = new Set(parkedNow.map((p) => p.item.id));
  for (const id of [...retained, ...checks.keys()]) if (!ids.has(id)) forgetCheck(id);
  const byId = new Map(parkedNow.map((p) => [p.item.id, p.app]));
  discard(planDiscard(parkedNow, keepAliveLimit.value, (item) => busyViews.peek().has(item.id) || isKeepAlive(item, byId.get(item.id)), new Set([...discarding.value, ...retained, ...unsavedViews.value.keys()])));
}

/** Tells the running frames, of one app or all of them, to save now. Whether there was one to tell. */
function saveNow(appId?: string): boolean {
  let told = false;
  for (const ctx of allFrames()) {
    if (!ctx.ready || (appId !== undefined && ctx.appId !== appId)) continue;
    if (ctx.appId === MINI.editor) void callFrame(ctx, "view.checkpoint.v1", {}, DISCARD_GRACE_MS).catch(() => undefined);
    post(ctx, { type: "lifecycle", state: "discarding" });
    told = true;
  }
  return told;
}

/**
 * Mini is quitting: tell every running frame, shown or parked, `lifecycle {state:"discarding"}` so it saves (the
 * Editor is asked for its checkpoint too, which saves its open documents), then resolve after the same grace a parked
 * frame gets. Nothing is dropped and no toast is shown: the process ends either way. The desktop calls this through
 * `window.__MINI_SHELL__.quitPrep` and waits a bounded time; it never waits on the answer alone.
 */
export function quitPrep(): Promise<void> {
  flushSave();
  saveNow();
  return new Promise((resolve) => { setTimeout(resolve, DISCARD_GRACE_MS); });
}

/**
 * The person closed an app from the sidebar while its views wait hidden: each is told to save and then goes, as a view that is
 * let go to save memory does (an Editor that cannot save stays, and says so; so does a view with something unsaved in it, once). Views in the layout are the store's to close.
 * Returns the ones told to go. `only`: that one view, not every hidden view of the app.
 */
export function closeParked(appId: string, only?: string): string[] {
  const ctx = activeContext.peek();
  const items = parked.peek().filter((p) => p.item.appId === appId && (!only || p.item.id === only) && (!p.context || sameContext(p.context, ctx))).map((p) => p.item);
  const go = items.filter((i) => !keepsUnsaved(i.id, i)).map((i) => i.id);
  for (const id of go) if (unsavedViews.peek().has(id)) drop(id);
  discard(go.filter((id) => !unsavedViews.peek().has(id)));
  return go;
}

/** Note that a frame was on screen (LRU order). */
export function markShown(id: string, now = Date.now()) {
  if (parked.value.some((p) => p.item.id === id)) parked.value = touch(parked.value, id, now);
}

let started = false;
/** Wire the lifecycle to the store. Idempotent; the frame layer calls it once. */
export function startFrameLifecycle() {
  if (started) return;
  started = true;
  connectOtherWorkspace();
  // Reloading the page, or closing its tab, ends it as quitting does. Once the page is going (`pagehide`) nothing an app sends is
  // heard any more; here there is still a moment, so what was typed in the last second is stored.
  window.addEventListener("beforeunload", () => { void quitPrep(); });
  hooks.saveNow = saveNow;
  hooks.framesClosed = (items, appId) => {
    for (const i of items) {
      const id = isOtherItem(i) ? innerIdOf(i.id) : i.id;
      if (!appId && keepsUnsaved(id, i)) continue;
      if (hasRoom(id)) { closingRooms.add(id); continue; }
      closing.add(id);
      postDesktop({ type: "view.closed", viewInstance: id });
    }
    if (appId) {
      closingApps.add(appId);
      // Parked frames of a stopped app go now, even when no view of it is in the layout.
      const now = parked.peek().filter((p) => p.item.appId === appId);
      const rooms = now.filter((p) => hasRoom(p.item.id)), rest = now.filter((p) => !rooms.includes(p));
      for (const p of rest) postDesktop({ type: "view.closed", viewInstance: p.item.id });
      if (rest.length) parked.value = parked.peek().filter((p) => !rest.includes(p));
      discard(rooms.map((p) => p.item.id));
    }
  };
  hooks.reuseFrame = (appId, viewId, want) => reusable(parked.value, appId, viewId, discarding.value, want);

  // The frames in the layout: its app panes, and the app inside each pane from another workspace.
  const framed = (items: readonly ViewItem[], others: ReadonlyMap<string, OtherFrame>) => (others.size ? [...items, ...[...others.values()].map((f) => f.item)] : items);
  let prevOthers = otherFrames.peek();
  let prev: readonly ViewItem[] = framed(layout.peek().items, prevOthers);
  let prevApps: ReadonlyMap<string, ShellApp> = appById.peek();
  let prevContext: Context | undefined = activeContext.peek();
  effect(() => {
    const others = otherFrames.value;
    const leftOthers = prevOthers;
    prevOthers = others;
    const next = framed(layout.value.items, others);
    const left = removedItems(prev, next, CORE);
    const leftApps = prevApps;
    const leftContext = prevContext;
    prev = next;
    prevApps = appById.peek();
    prevContext = activeContext.peek();
    const inLayout = new Set(next.map((i) => i.id));
    // Back on screen, a view is open like any other: closing it with something unsaved is said again.
    for (const id of closedUnsaved) if (inLayout.has(id)) closedUnsaved.delete(id);
    const cur = parked.peek();
    // A workspace that is no longer the person's is not kept warm behind their back.
    const lost = (id: string) => { const f = leftOthers.get(id); return !!f && !resolveContext(contexts.peek(), f.context); };
    const closedNow = new Set([...closing, ...left.filter((i) => lost(i.id)).map((i) => i.id)]);
    for (const p of cur) if (closingApps.has(p.item.appId) && !discarding.peek().has(p.item.id)) closedNow.add(p.item.id);
    const saveFirst = [...closingRooms].filter((id) => !closedNow.has(id));
    closing.clear(); closingApps.clear(); closingRooms.clear();
    if (!left.length && !cur.some((p) => inLayout.has(p.item.id) || closedNow.has(p.item.id))) return;
    batch(() => {
      parked.value = park(cur, left, inLayout, closedNow, Date.now(), (it) => leftOthers.get(it.id) ?? { app: leftApps.get(it.appId), context: leftContext });
      // A view that came back gets its live title again (the store dropped it when the view left).
      const back = cur.filter((p) => inLayout.has(p.item.id) && lastTitles.has(p.item.id) && !titles.peek()[p.item.id]);
      if (back.length) titles.value = { ...titles.peek(), ...Object.fromEntries(back.map((p) => [p.item.id, lastTitles.get(p.item.id)!])) };
    });
    for (const id of closedNow) lastTitles.delete(id);
    discard(saveFirst.filter((id) => parked.peek().some((p) => p.item.id === id)));
    enforce();
  });
  // Apps that went away (uninstalled, disabled) in their own workspace take their parked frames with them.
  // Frames parked from *other* workspaces stay warm across workspace switches (zero reload / zero flicker).
  effect(() => {
    const apps = appById.value;
    const ctx = activeContext.peek();
    const gone = parked.peek().filter((p) => (!p.context || sameContext(p.context, ctx)) && !apps.get(p.item.appId)?.enabled);
    if (!gone.length) return;
    for (const p of gone) postDesktop({ type: "view.closed", viewInstance: p.item.id });
    parked.value = parked.peek().filter((p) => !gone.includes(p));
  });
  effect(() => { keepAliveLimit.value; busyViews.value; unsavedViews.value; enforce(); });

  const loadLimit = () => api.coreSettings().then((s) => {
    const v = readSetting<unknown>(s as Record<string, unknown>, "frames.keepAlive", readSetting<unknown>(s as Record<string, unknown>, "core.frames.keepAlive", DEFAULT_KEEP_ALIVE));
    keepAliveLimit.value = clampLimit(v);
  }).catch(() => {});
  void loadLimit();
  eventTaps.add((ev) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => k === "frames.keepAlive" || k === "core.frames.keepAlive" || k === "frames" || k === "core")) void loadLimit();
  });
}
