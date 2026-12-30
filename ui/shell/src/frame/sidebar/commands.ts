// What the person does in the sidebar reaches the app as a `command` (CONTRACT § 3.4 / § 5):
// `sidebar.activate {id}`, `sidebar.close {id}`, `sidebar.snooze {id, until}`, `sidebar.move {id, groupId?, order?}`,
// `sidebar.action {id, action}`. Frames are tried best-first (state/uiFrames.ts: main view first, sidebar-panel last);
// a frame that answers `not_found` (or does not answer) passes it on. `activate` opens the app's main view first; a row whose own
// view waits hidden brings that view back, and an app at work on something else may ask for another view (`openAnother`).
// With two panes of one app side by side a row opens in the pane that shows it already, else in the pane the person is using
// (state/viewRows.ts); a tab whose page another pane holds without showing it is moved over, page and all.
// `sidebar.create {}` comes from the plus on an open app's row.
import { AGAIN_MS, framesOf, frameById, callFrame, starting, waitReady, type FrameCtx } from "../bridge";
import type { Context } from "@mini/types";
import { resolveContext, sameContext } from "../../state/contextSwitch";
import { openBesideIn } from "../../state/otherWorkspace";
import { activeContext, appById, contexts, focusView, focused, hiddenFrames, layout, deliverParams, openView, toast } from "../../state/store";
import { columns, type ViewItem } from "../../state/layout";
import { discarding, mountedFrames, parked } from "../../state/frames";
import { isNoHandler, orderFrames, saysNoHandler } from "../../state/uiFrames";
import { appName, hideOptimistically, isSynthetic, showKept, snoozeOptimistically } from "../../state/sidebar";
import type { SbEntry } from "../../state/sidebarModel";
import { opensPlace as goesToPlace, placeOf } from "../../state/places";
import { labGravity } from "../../state/labSignals";
import { paneForPlace } from "../../state/gravityPlacePane";
import { putPeekAway } from "../../state/sidebarPeek";
import { BROWSER_APP } from "../../state/intentTile";
import { tabAdoptParams } from "../../state/tabDrop";
import { paneInUse, viewRows } from "../../state/viewRows";
import { windowOfTab } from "../../state/tabWindow";
import { findPopInstance } from "../../state/popWindows";
import { runtimeBus } from "../../state/runtimeBus";
import { announce } from "../../state/announce";

export type SidebarCmd = "activate" | "close" | "snooze" | "move" | "action";

/** The app's open frames with the view and slot each one shows; one out of the layout (parked, say) keeps its own view. */
function locate(appId: string) {
  // Only frames of the workspace in front: one kept warm from another, or shown beside it (D103), has other rows and other data.
  return framesOf(appId).filter((ctx) => !ctx.context || !activeContext.value || sameContext(ctx.context, activeContext.value)).map((ctx) => {
    const item = layout.value.items.find((i) => i.id === ctx.itemId);
    if (item) return { ctx, instance: ctx.itemId, viewId: item.viewId, slot: item.slot as string, ready: ctx.ready };
    return { ctx, instance: ctx.itemId, viewId: mountedFrames.value.get(ctx.itemId)?.item.viewId ?? "", slot: "hidden", ready: ctx.ready };
  });
}

async function frameFor(itemId: string, ms = 6000): Promise<FrameCtx | null> {
  for (let i = 0; i < ms / 50; i++) {
    const c = frameById(itemId);
    if (c) return (await waitReady(c, ms)) ? c : null;
    await new Promise((r) => setTimeout(r, 50));
  }
  return null;
}

/** The pane a place with no owning pane opens in (state/gravityPlacePane.ts), or undefined to keep the old choice. */
function placePaneOf(e: SbEntry, mainView: string | undefined) {
  const l = layout.value;
  const shown = new Set(columns(l).slice(0, l.mode).map((c) => c.id));
  const panes = l.items.map((i) => ({ id: i.id, appId: i.appId, viewId: i.viewId, onScreen: (i.slot === "dock" || shown.has(i.id)) && !!frameById(i.id) }));
  const id = paneForPlace(e, panes, focused.value?.id, mainView);
  return id ? l.items.find((i) => i.id === id) : undefined;
}

/** The view a row belongs to while it waits hidden: another view of the app may be in front, so it has to be asked for by name. */
const hiddenOwner = (e: SbEntry): ViewItem | undefined =>
  parked.value.find((p) => p.item.id === e.ownerInstance && p.item.appId === e.appId && !discarding.value.has(p.item.id) && frameById(p.item.id))?.item;

/** The pane on screen that says it shows this row now: the focused one when several do. */
function showing(e: SbEntry): ViewItem | undefined {
  const l = layout.value, said = viewRows.value;
  const mine = l.items.filter((i) => i.appId === e.appId && said.get(i.id) === e.id && !!frameById(i.id)
    && (i.slot === "dock" || (i.slot === "pane" && columns(l).slice(0, l.mode).some((c) => c.id === i.id))));
  return mine.find((i) => i.id === focused.value?.id) ?? mine[0];
}

/**
 * The view of this window that holds a Browser tab's page without showing it: a pane that is on another tab now, or one that was
 * closed and waits hidden. Its page can move to the pane in use. An agent's tab stays with the view its run began in.
 */
function idleHolder(e: SbEntry): string | undefined {
  if (e.appId !== BROWSER_APP || e.kind !== "tab" || !e.ownerInstance || e.state?.agent || !frameById(e.ownerInstance)) return undefined;
  const id = e.ownerInstance;
  if (parked.value.some((p) => p.item.id === id)) return id;
  const row = viewRows.value.get(id);
  return row !== undefined && row !== e.id && layout.value.items.some((i) => i.id === id) ? id : undefined;
}

/**
 * An app that cannot show something in the view it was asked in, because that view is at work on something else, answers
 * `{another: params}` (CONTRACT § 3.4): another view of it opens on `params` in the same place, and the one at work goes on hidden.
 * With a `context` as well (a task on another project's board) it opens there, in a pane beside, and this window stays where it is.
 */
function openAnother(appId: string, viewId: string | undefined, answer: unknown): boolean {
  const { another: params, context } = (answer && typeof answer === "object" ? answer : {}) as { another?: unknown; context?: Context };
  if (!params || typeof params !== "object" || Array.isArray(params)) return false;
  if (context && typeof context === "object" && !sameContext(resolveContext(contexts.peek(), context), activeContext.peek())) {
    if (viewId && openBesideIn(context, { app: appId, view: viewId, params })) return true;
    toast("There is no room to show that beside this. Finish or close what you have open here first.", { icon: "warn" });
    return false;
  }
  openView({ appId, viewId, params, newInstance: true, placement: "replace" });
  return true;
}

/** A view of the workspace in front, or one that has not said which it works in. */
const inFront = (c: FrameCtx | undefined): boolean => !c?.context || !activeContext.value || sameContext(c.context, activeContext.value);

/** The view of `appId` in use comes to the front (its main view opens when there is none), and answers its frame once it is ready. */
async function bringForward(appId: string): Promise<{ ctx: FrameCtx; mainView: string } | null> {
  const app = appById.value.get(appId);
  const mainView = app?.manifest.views[0]?.id;
  if (!app?.enabled || !mainView) return null;
  // The view of it in use, else one on screen, else a hidden one or a new one. One that works in another workspace (D103) is not asked.
  const views = layout.value.items.filter((i) => i.appId === appId && i.slot !== "sidebar-panel" && inFront(frameById(i.id)));
  const here = views.find((i) => i.id === focused.value?.id) ?? views[0];
  if (here) focusView(here.id);
  const id = here?.id ?? openView({ appId, viewId: mainView });
  const ctx = id ? await frameFor(id, 8000) : null;
  return ctx ? { ctx, mainView } : null;
}

/** "New …" on an open app's row (the `create` words of its `shell.sidebar` capability): the app comes to the front and makes one. */
export async function sidebarCreate(appId: string): Promise<void> {
  const front = await bringForward(appId);
  if (!front) return;
  const res = await callFrame(front.ctx, "sidebar.create", {}, 5000);
  if (res.error) { if (!isNoHandler(res.error)) toast(res.error.message ?? `${appName(appId)} could not do that.`, { private: true, icon: "warn" }); return; }
  openAnother(appId, front.mainView, res.output);
}

/**
 * Hand one view of an app something the person just pressed for, in front of them. `args` is asked for once that view is ready, and null
 * then means that it may not be said any more: nothing is sent. Answers the app's own answer, or null.
 */
export async function handToView(appId: string, name: string, args: (ctx: FrameCtx) => unknown): Promise<unknown> {
  const ctx = (await bringForward(appId))?.ctx;
  if (!ctx || !inFront(ctx)) return null;
  for (;;) {
    const say = args(ctx);
    if (!say) return null;
    const res = await callFrame(ctx, name, say);
    if (saysNoHandler(res.error) && starting(ctx)) { await new Promise((r) => setTimeout(r, AGAIN_MS)); continue; }
    if (res.error) { toast(saysNoHandler(res.error) ? `${appName(appId)} needs an update to do that.` : res.error.message ?? `${appName(appId)} could not do that.`, { private: true, icon: "warn" }); return null; }
    return res.output ?? null;
  }
}

// The rows pressed last, so a press that still waits for its app gives way to a later one. Rows opened together count as one press.
let press = 0, pressing = false;
function newPress(): number {
  if (!pressing) { press++; pressing = true; queueMicrotask(() => { pressing = false; }); }
  return press;
}

let hn = 0;
/**
 * Send a sidebar command for `e`. Resolves with the app's answer, or null when nobody answered. `into` (activate only) names a
 * pane of the row's app to show it in (Kin's "Open beside" with two rows of one app): only that pane's frame is asked, so the
 * row never lands in the other pane of the app instead; a row whose own view is on screen still goes there. `refused` is told why
 * the app did not do it, in place of a notice, for a caller that says it in one of its own (palette/groupRun.ts).
 */
export async function sidebarCommand(e: SbEntry, cmd: SidebarCmd, extra: Record<string, unknown> = {}, into?: string, refused?: (why: string) => void): Promise<unknown> {
  const no = (why: string, o: { private?: boolean } = {}): null => { if (refused) refused(why); else toast(why, { ...o, icon: "warn" }); return null; };
  const app = appById.value.get(e.appId);
  if (!app || !app.enabled) return no("That app is not available in this workspace.");
  const mainView = app.manifest.views[0]?.id;
  const mine = cmd === "activate" ? newPress() : 0;
  // An open page that repeats is not gone when it is closed: it waits under Later until its next time, so its row is not hidden.
  if (cmd === "close" && !(e.snoozeRepeat && !e.snoozedUntil)) hideOptimistically(e);
  if (cmd === "snooze" && typeof extra.until === "number") snoozeOptimistically(e, extra.until);

  // A tab another window holds stays there: that window comes forward, on that tab (tabFromWindow.ts is its side).
  const away = cmd === "activate" && !into ? windowOfTab(e) : null;
  if (away && e.ownerInstance) {
    putPeekAway();
    if (findPopInstance(e.ownerInstance, e.appId, mainView ?? "")) openView({ appId: e.appId, viewId: mainView, instance: e.ownerInstance, params: { tabId: e.id } });
    else { runtimeBus().focus(away); runtimeBus().pressTab?.(away, e.id); }
    announce(`${e.title} is in another window. That window is in front now.`);
    return { ok: true };
  }
  // Going back to a place from a row's menu ("Back to …", "Back to where you were") shows it too, so the place opens where the
  // person can see it and never in a hidden frame (a pinned note's place is in Notes' main view). Another place on a pinned page
  // ("Back to Bulk API, halfway down") is one too.
  const opensPlace = cmd === "action" && goesToPlace(extra.action);
  // Showing a row: the pane that shows it, else the pane of its app in use. A tab whose page waits in another view moves there.
  // Going back to a place in an item (a pinned PDF) finds its view the same way; a tab's place keeps to the view it is asked of.
  const toShow = !into && (cmd === "activate" || (opensPlace && e.kind === "item"));
  const shown = toShow ? showing(e) : undefined;
  const inUse = toShow && !shown ? layout.value.items.find((i) => i.id === paneInUse(e.appId, mainView)) : undefined;
  const holder = inUse ? idleHolder(e) : undefined;
  if (inUse && holder && holder !== inUse.id) {
    putPeekAway();
    focusView(inUse.id);
    const ctx = await frameFor(inUse.id, 8000);
    if (ctx) deliverParams(inUse.id, tabAdoptParams({ tabId: e.id, sourceInstance: holder }));
    return ctx ? { ok: true } : null;
  }

  const owner = shown ?? layout.value.items.find((i) => i.id === e.ownerInstance && i.appId === e.appId
    && (i.slot === "dock" || columns(layout.value).slice(0, layout.value.mode).some((c) => c.id === i.id)) && frameById(i.id));
  const hiddenHome = !owner && (toShow || (cmd === "close" && !into)) ? hiddenOwner(e) : undefined;
  const target = !owner && cmd === "activate" && into ? layout.value.items.find((i) => i.id === into && i.appId === e.appId) : undefined;
  // Activating, and going back to a place: show the app's main view (open it if needed, focus it otherwise).
  if (cmd === "activate" || opensPlace) {
    // Picking a row in a sidebar the pointer revealed (flow TAB-27) puts it away, as opening something does.
    putPeekAway();
    // Gravity, with Pins as places: a place with no owning pane opens in the pane that already shows it, else the focused pane
    // when it is the app's (state/gravityPlacePane.ts), not always the app's first pane.
    const placed = !owner && labGravity.value && placeOf(e) ? placePaneOf(e, mainView) : undefined;
    const main = owner ?? target ?? placed ?? inUse ?? layout.value.items.find((i) => i.appId === e.appId && i.viewId === mainView && i.slot !== "sidebar-panel")
      ?? layout.value.items.find((i) => i.appId === e.appId && i.slot !== "sidebar-panel");
    // A view that waits hidden comes back in its app's own pane, never over another app the person is in.
    if (hiddenHome && inUse) focusView(inUse.id);
    if (hiddenHome) openView({ appId: e.appId, viewId: hiddenHome.viewId, back: hiddenHome.id });
    else if (main) focusView(main.id);
    else {
      const id = openView({ appId: e.appId, viewId: mainView });
      if (id) await frameFor(id, 8000);
    }
    // A running session the app did not publish (GET /sessions): opening the app is all we can do.
    if (isSynthetic(e)) return null;
  }

  const args = { id: e.id, ...extra };
  const tried = new Set<string>();
  const again = new Set<string>();
  // A row pressed since, or another app in front by now: showing this one would take the person away from it.
  const overtaken = () => mine !== 0 && (mine !== press || (!!focused.value && focused.value.appId !== e.appId));
  for (;;) {
    const frames = orderFrames(locate(e.appId), { mainView: owner?.viewId ?? mainView, preferredInstance: owner?.id ?? hiddenHome?.id ?? (focused.value?.appId === e.appId ? focused.value.id : undefined) });
    const untried = frames.filter((f) => !tried.has(f.ctx.itemId) && (!target || f.ctx.itemId === target.id));
    // Closing does not bring a hidden view to the front first, so the order would ask the one on screen.
    const next = untried.find((f) => f.ctx.itemId === hiddenHome?.id) ?? untried[0];
    if (!next) {
      if (!again.size) break;
      await new Promise((r) => setTimeout(r, AGAIN_MS));
      if (overtaken()) return null;
      for (const id of again) tried.delete(id);
      again.clear();
      continue;
    }
    tried.add(next.ctx.itemId);
    const wasReady = next.ctx.ready;
    if (!(await waitReady(next.ctx, 8000))) continue;
    if (!wasReady && overtaken()) return null;
    const res = await callFrame(next.ctx, `sidebar.${cmd}`, args, 5000);
    if (saysNoHandler(res.error) && starting(next.ctx)) again.add(next.ctx.itemId);
    if (isNoHandler(res.error) || res.error?.code === "timeout") continue;
    if (res.error) return no(res.error.message ?? `${app.manifest.name} could not do that.`, { private: true });
    if (cmd === "activate" || opensPlace) openAnother(e.appId, mainView, res.output);
    // A hidden view that keeps its row ("Discard your changes?") is asking something: it comes to the front, so the person can answer.
    // Not every row names its view (a Terminal session is the app's, whichever view shows it), so it goes by the one that answered.
    if (cmd === "close" && (res.output as { closed?: unknown } | null | undefined)?.closed === false) {
      showKept(e);
      const asks = parked.value.find((p) => p.item.id === next.ctx.itemId)?.item;
      if (asks) openView({ appId: e.appId, viewId: asks.viewId, back: asks.id });
    }
    return res.output ?? null;
  }
  if (cmd === "activate" || tried.size) return null;
  // No frame at all (close, snooze, move, action with the app not open): mount its main view hidden for this one call.
  if (!mainView || !app.manifest.entry?.ui) return null;
  const id = `hs_${Date.now().toString(36)}${++hn}`;
  hiddenFrames.value = [...hiddenFrames.value, { id, appId: e.appId, viewId: mainView }];
  try {
    const ctx = await frameFor(id, 8000);
    if (!ctx) return null;
    let res = await callFrame(ctx, `sidebar.${cmd}`, args, 5000);
    while (saysNoHandler(res.error) && starting(ctx)) {
      await new Promise((r) => setTimeout(r, AGAIN_MS));
      res = await callFrame(ctx, `sidebar.${cmd}`, args, 5000);
    }
    // The app's refusal is said here too: with the app not open, this is the only place its words can reach the person.
    if (res.error && !isNoHandler(res.error) && res.error.code !== "timeout") return no(res.error.message ?? `${app.manifest.name} could not do that.`);
    return res.output ?? null;
  } finally {
    setTimeout(() => { hiddenFrames.value = hiddenFrames.value.filter((h) => h.id !== id); }, 3000);
  }
}

/**
 * Ask an app's sidebar a question that changes nothing (Kin's `kin:kept`, kinReopen.ts): only frames of `appId` that are open
 * and ready already are tried, best-first, each for at most `ms`. It never waits for a frame to get ready, never opens, focuses
 * or mounts a view (not even a hidden one) and never toasts: when nobody can answer, the question was not worth showing the
 * app for. Resolves with the first real answer, or null on any error, a timeout, `not_found` from every frame, or no frame.
 */
export async function sidebarQuery(appId: string, cmd: SidebarCmd, args: Record<string, unknown>, ms = 1500): Promise<unknown> {
  const owner = activeContext.value;
  // A passive question belongs to the context that asked it, not whichever context is in front when a frame answers.
  const current = () => {
    const now = activeContext.value;
    return owner ? sameContext(owner, now) : !now;
  };
  const app = appById.value.get(appId);
  if (!app?.enabled) return null;
  const mainView = app.manifest.views[0]?.id;
  const tried = new Set<string>();
  for (;;) {
    const next = orderFrames(locate(appId), { mainView, preferredInstance: focused.value?.appId === appId ? focused.value.id : undefined })
      .find((f) => f.ctx.ready && !tried.has(f.ctx.itemId));
    if (!next) return null;
    tried.add(next.ctx.itemId);
    if (!current()) return null;
    const res = await callFrame(next.ctx, `sidebar.${cmd}`, args, ms).catch(() => null);
    if (!current()) return null;
    if (!res || isNoHandler(res.error) || res.error?.code === "timeout") continue;
    return res.error ? null : res.output ?? null;
  }
}

/** Ask every open view of an app, for what each view knows about its own pages. Views that don't answer are left out. */
export async function sidebarQueryEach(appId: string, args: Record<string, unknown>, only?: string, ms = 1500): Promise<{ view: string; out: unknown }[]> {
  if (!appById.value.get(appId)?.enabled) return [];
  const views = locate(appId).filter((f) => f.ctx.ready && (!only || f.instance === only));
  const got = await Promise.all(views.map(async (f) => {
    const res = await callFrame(f.ctx, "sidebar.action", args, ms).catch(() => null);
    return res && !res.error ? [{ view: f.instance, out: res.output as unknown }] : [];
  }));
  return got.flat();
}
