// Back and Forward between the places you have been in this window (state/trailModel.ts; docs/design/app-switcher.md). One trail per
// workspace, in this window's memory only: nothing of it is stored, sent or synced, and it is gone when the window is.
//
// Going back shows the views as they were left: a view that still runs comes back as itself (state/frames.ts), one that was let go is
// opened again, and the app is asked for the item it showed the way a press on that item's row asks (frame/sidebar/commands.ts).
import { batch, computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import { parked } from "./frames";
import { CORE, columnSlots, columns, type Mode, type ShellLayout, type ViewItem, weights } from "./layout";
import { entries } from "./sidebar";
import { activeWorkspaceId, appById, boot, focused, isRuntimeWindow, itemTitle, layout, maxPanes, replaceLayout } from "./store";
import { emptyTrail, nextStop, placesBeen, stopKey, stopWords, visit, withStop, type Stop, type StopPane, type Trail } from "./trailModel";
import { layoutForStop } from "./trailLayout";
import { viewRows } from "./viewRows";

const trails = signal<ReadonlyMap<string, Trail>>(new Map());
/** The trail of the workspace in front. */
export const trail = computed<Trail>(() => trails.value.get(activeWorkspaceId.value) ?? emptyTrail);
const put = (ws: string, t: Trail): void => { if ((trails.peek().get(ws) ?? emptyTrail) !== t) trails.value = new Map(trails.peek()).set(ws, t); };

const paneOf = (i: ViewItem): StopPane => {
  const t = itemTitle(i);
  const sub = i.appId === CORE && i.params && typeof i.params === "object" ? (i.params as { sub?: unknown }).sub : undefined;
  return { appId: i.appId, viewId: i.viewId, item: i.id, row: viewRows.value.get(i.id) ?? null, app: t.app, title: t.title, ...(typeof sub === "string" && sub ? { sub } : {}) };
};

/** What the stage shows, as a stop. Null while it is empty. */
export function stopOf(l: ShellLayout, frontId: string | null | undefined, now: number): Stop | null {
  const n = Math.min(l.mode, maxPanes.value) as Mode;
  const shown = columnSlots(l, n).filter((c): c is ViewItem => c !== null);
  if (!shown.length) return null;
  const all = columns(l), ws = weights(all);
  const mine = shown.map((c) => ws[all.indexOf(c)] ?? 1), sum = mine.reduce((a, b) => a + b, 0) || 1;
  return { panes: shown.map(paneOf), front: Math.max(0, shown.findIndex((c) => c.id === frontId)), shares: mine.map((w) => w / sum), at: now };
}

const available = (p: StopPane): boolean => p.appId === CORE || appById.value.get(p.appId)?.enabled === true;
/** A stop with nothing left to show (its apps are gone) is passed over. */
const canShow = (s: Stop): boolean => s.panes.some(available);
const backTo = computed(() => nextStop(trail.value, -1, canShow));
const forwardTo = computed(() => nextStop(trail.value, 1, canShow));
export const canGoBack = computed(() => backTo.value !== null);
export const canGoForward = computed(() => forwardTo.value !== null);
const wordsAt = (k: number | null): string => { const s = k === null ? undefined : trail.value.stops[k]; return s ? stopWords(s) : ""; };
/** Where Back and Forward go, in words. */
export const backWords = computed(() => wordsAt(backTo.value));
export const forwardWords = computed(() => wordsAt(forwardTo.value));
/** The places to go to from here, the newest first, each once. */
export const beenTo = (max: number) => placesBeen(trail.value, canShow, max);

// ---------------------------------------------------------------- going

/** Set by frame/trailItem.ts: shows an app's item in one of its panes, as a press on the item's row does. */
export const trailHooks: { showRow?: (appId: string, row: string, into: string) => void } = {};
/** How long a place may take to look as it did before what is on screen counts as a place of its own. */
const LAND_MS = 2000;
let landing: { key: string; until: number } | null = null;

/** Show stop `k` of the trail. False when it is gone. */
export function goToStop(k: number): boolean {
  const ws = activeWorkspaceId.peek(), t = trail.peek(), s = t.stops[k];
  if (!s || !canShow(s)) return false;
  const l = layout.peek(), open = new Set(l.items.map((i) => i.id));
  const r = layoutForStop(l, s, { maxCols: maxPanes.peek(), available, hidden: (p) => hiddenView(p, open) });
  batch(() => {
    landing = { key: stopKey(s), until: Date.now() + LAND_MS };
    put(ws, { stops: t.stops, i: k });
    replaceLayout(r.layout, r.closed, r.focus);
  });
  const rows = viewRows.peek();
  for (const { pane, id } of r.placed) if (pane.row !== null && rows.get(id) !== pane.row) trailHooks.showRow?.(pane.appId, pane.row, id);
  announce(`${stopWords(s)}.`);
  return true;
}
/** The view that waits out of sight for `p`: the very one, else the app's newest of the same kind. */
function hiddenView(p: StopPane, open: ReadonlySet<string>): string | undefined {
  const mine = parked.peek().filter((x) => x.item.appId === p.appId && x.item.viewId === p.viewId && !open.has(x.item.id));
  return (mine.find((x) => x.item.id === p.item) ?? [...mine].sort((a, b) => b.lastActive - a.lastActive)[0])?.item.id;
}

const step = (k: number | null, none: string): boolean => { if (k === null) { announce(none); return false; } return goToStop(k); };
export const goBack = (): boolean => step(backTo.peek(), "There is nothing to go back to.");
export const goForward = (): boolean => step(forwardTo.peek(), "There is nothing to go forward to.");

// ---------------------------------------------------------------- keeping it

/** A place has to stand this long to be a stop, so what a switch passes through leaves nothing. */
export const DWELL_MS = 450;
let stop: (() => void) | null = null;

/** Follow where the person is. The main window's only: a window of its own holds what was put in it. Idempotent. */
export function wireTrail(): void {
  if (stop || isRuntimeWindow) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const settle = (): void => {
    if (boot.peek().state === "error") return;
    const now = Date.now(), s = stopOf(layout.peek(), focused.peek()?.id, now);
    if (!s) return;
    const ws = activeWorkspaceId.peek(), t = trail.peek();
    if (landing) {
      // On the way to a place of the trail: the app may still show what it showed before.
      if (stopKey(s) !== landing.key && now < landing.until) { timer = setTimeout(settle, Math.min(DWELL_MS, landing.until - now + 1)); return; }
      landing = null;
      put(ws, withStop(t, s));
      return;
    }
    put(ws, visit(t, s));
  };
  const off = effect(() => {
    activeWorkspaceId.value;
    const s = stopOf(layout.value, focused.value?.id, 0);
    for (const p of s?.panes ?? []) p.title; // a title that comes later is kept on the stop too
    if (timer) clearTimeout(timer);
    timer = setTimeout(settle, DWELL_MS);
  });
  stop = () => { off(); if (timer) clearTimeout(timer); stop = null; };
}

/** The row of `row` in `appId`'s list, when the app still lists it. */
export const rowOf = (appId: string, row: string) => entries.peek().find((e) => e.appId === appId && e.id === row);

/** Test hook. */
export function resetTrailForTest(): void { stop?.(); trails.value = new Map(); landing = null; }
