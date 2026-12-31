// The open apps, live (state/openAppsModel.ts has the pure part; docs/design/open-apps.md says why). One list per workspace, kept
// on this device, so it is there again after a restart. An app joins when one of its views is shown in a pane or the dock and
// leaves only when the person closes it. Switching goes through `openApp`, which brings the app's own running frame back.
import { batch, computed, effect, signal } from "@preact/signals";
import { CORE, columnSlots, type ViewItem } from "./layout";
import { busyViews, closeParked, discarding, mountedFrames, parked, parkedTitle, unsavedViews } from "./frames";
import { openApp } from "./launcher";
import { lastApp, parseOpen, stepApp, touched, withOpen, withoutOpen, type OpenApp } from "./openAppsModel";
import { PREVIEW } from "./packPreview";
import { sameContext } from "./contextSwitch";
import { endedViews, onlyOpenRow, putAway, sidebarEntries } from "./sidebar";
import { keyOf } from "./sidebarModel";
import { activeContext, activeWorkspaceId, appById, badges, boot, closeView, closedTaps, focused, islands, isRuntimeWindow, layout, openView, titles, toast } from "./store";
import { announce } from "./announce";

const KEY = "mini.openApps.";
const ls = typeof localStorage === "undefined" ? undefined : localStorage;
function read(ws: string): readonly OpenApp[] {
  if (isRuntimeWindow || !ws) return [];
  try { return parseOpen(JSON.parse(ls?.getItem(KEY + ws) ?? "null")); } catch { return []; }
}
function write(ws: string, list: readonly OpenApp[]): void {
  if (isRuntimeWindow || PREVIEW || !ws) return; // a detached window's apps are its own, and a gallery preview keeps nothing
  try { ls?.setItem(KEY + ws, JSON.stringify(list)); } catch { /* private mode */ }
}

/** The apps open in this workspace, in the order they were opened. */
export const openList = signal<readonly OpenApp[]>([]);
let listWs = "";

function keep(next: readonly OpenApp[]): void {
  if (next === openList.peek()) return;
  openList.value = next;
  write(listWs, next);
}

const AWAY_KEY = "mini.openApps.away.";
/** More than any app keeps open; the rows put away longest ago go first, and are only listed again. */
const AWAY_MAX = 400;
function readAway(ws: string): ReadonlySet<string> {
  if (isRuntimeWindow || !ws) return new Set();
  try { const v: unknown = JSON.parse(ls?.getItem(AWAY_KEY + ws) ?? "null"); return new Set(Array.isArray(v) ? v.filter((k): k is string => typeof k === "string").slice(-AWAY_MAX) : []); } catch { return new Set(); }
}
function keepAway(next: readonly string[]): void {
  putAway.value = new Set(next.slice(-AWAY_MAX));
  if (isRuntimeWindow || PREVIEW || !listWs) return;
  try { if (next.length) ls?.setItem(AWAY_KEY + listWs, JSON.stringify([...putAway.peek()])); else ls?.removeItem(AWAY_KEY + listWs); } catch { /* private mode */ }
}
const ofApps = (key: string, appIds: ReadonlySet<string>): boolean => appIds.has(key.slice(0, key.indexOf("\u001f")));
/** The person closed these apps: what was only open in them goes from the sidebar too, until the app is open again. */
function putRowsAway(appIds: readonly string[]): void {
  const gone = new Set(appIds);
  const keys = sidebarEntries.peek().filter((e) => gone.has(e.appId) && onlyOpenRow(e)).map(keyOf);
  if (keys.length) keepAway([...new Set([...putAway.peek(), ...keys])]);
}
function bringRowsBack(appIds: Iterable<string>): void {
  const back = new Set(appIds), was = [...putAway.peek()], next = was.filter((k) => !ofApps(k, back));
  if (next.length < was.length) keepAway(next);
}

/** A view that makes its app open: one in a pane or the dock. A side panel is part of the window, not a place to switch to. */
const counts = (i: ViewItem): boolean => i.appId !== CORE && i.slot !== "sidebar-panel";

export interface OpenRow {
  appId: string;
  name: string;
  at: number;
  /** What the app is showing, when it said so. */
  title: string;
  /** On screen now, in any pane or the dock. */
  shown: boolean;
  /** The app the person is in. */
  front: boolean;
  /** It waits for the person or has something new: never folded away. */
  calls: boolean;
  /** It waits for the person's answer: the part of `calls` that is not only something new. */
  asks: boolean;
  /** It is busy with something, shown or not. */
  working: boolean;
}

/** The apps in a visible column or the dock. */
const onScreen = computed<ReadonlySet<string>>(() => {
  const l = layout.value;
  const ids = new Set<string>();
  for (const i of columnSlots(l, l.mode)) if (i && counts(i)) ids.add(i.appId);
  for (const i of l.items) if (i.slot === "dock") ids.add(i.appId);
  return ids;
});

/** The app of the focused view, or null on a page of Mini's own. */
const frontId = (): string | null => { const f = focused.value; return f && counts(f) ? f.appId : null; };

/** The views at work, by the rows they publish: a view of this window whose row says it is loading. A page loading in a tab is not work. */
const atWork = computed<ReadonlyMap<string, string>>(() => {
  const out = new Map<string, string>();
  for (const e of sidebarEntries.value) if (e.kind !== "tab" && e.state?.loading && e.ownerInstance && mountedFrames.value.has(e.ownerInstance)) out.set(e.ownerInstance, e.appId);
  return out;
});

/** An app's view that waits out of sight (its newest, when it has several), if its page is still running. */
const waitingView = (appId: string) => parked.value.filter((p) => p.item.appId === appId && (!p.context || sameContext(p.context, activeContext.value))).sort((a, b) => b.lastActive - a.lastActive)[0];

const sameRow = (a: OpenRow, b: OpenRow | undefined): boolean =>
  !!b && a.appId === b.appId && a.name === b.name && a.at === b.at && a.title === b.title && a.shown === b.shown && a.front === b.front && a.calls === b.calls && a.asks === b.asks && a.working === b.working;
let lastRows: OpenRow[] = [];
/**
 * The rows the sidebar draws. An app that is not installed or is turned off here is left out, and is back when the app is.
 * While they say the same it is the same list: a badge, a step of an agent or a title elsewhere does not draw the sidebar again.
 */
export const openRows = computed<OpenRow[]>(() => {
  const front = frontId();
  const shown = onScreen.value;
  const working = new Set(atWork.value.values());
  const out: OpenRow[] = [];
  for (const o of openList.value) {
    const app = appById.value.get(o.appId);
    if (!app?.enabled) continue;
    const items = layout.value.items.filter((i) => i.appId === o.appId && counts(i));
    const item = items.find((i) => i.id === focused.value?.id) ?? items[0];
    // Hidden, it is what it last said it was showing (its newest view, when it has several).
    const waiting = item ? undefined : waitingView(o.appId);
    const said = item ? titles.value[item.id] : waiting && parkedTitle(waiting.item.id);
    const name = app.manifest.name;
    const title = [said?.title, said?.subtitle].find((t) => t && t !== name) ?? "";
    const kind = islands.value[o.appId]?.kind;
    out.push({ appId: o.appId, name, at: o.at, title, shown: shown.has(o.appId), front: o.appId === front, calls: kind === "needs" || !!badges.value[o.appId], asks: kind === "needs", working: kind === "working" || working.has(o.appId) });
  }
  if (out.length === lastRows.length && out.every((r, n) => sameRow(r, lastRows[n]))) return lastRows;
  lastRows = out;
  return out;
});

/** The open apps with no view in a pane or the dock, the one last in front first, each with the view that waits (when it still runs). */
export const awayApps = computed(() => {
  const here = new Set(layout.value.items.filter(counts).map((i) => i.appId));
  return openRows.value.filter((r) => !here.has(r.appId)).sort((a, b) => b.at - a.at).map((r) => ({ appId: r.appId, title: r.title, at: r.at, item: waitingView(r.appId)?.item }));
});

/** Is there anywhere to switch to? One open app that is already in front needs no list. */
export const canSwitch = computed(() => openRows.value.some((r) => !r.front) && openRows.value.length > 0);

/** Show an open app: its running view comes back as it was left, in the focused pane. */
export function showApp(appId: string): boolean {
  const app = appById.peek().get(appId);
  if (!app?.enabled) return false;
  openApp(app);
  return true;
}

/** Back to the app that was in front before this one; again, and you are back where you were. False with nowhere to go. */
export function goToLastApp(): boolean {
  const here = openRows.peek();
  const id = lastApp(here, here.find((r) => r.front)?.appId);
  return !!id && showApp(id);
}
/** The next or previous app in the sidebar's order. */
export function stepOpenApp(step: 1 | -1): boolean {
  const here = openRows.peek();
  const id = stepApp(here, here.find((r) => r.front)?.appId, step);
  return !!id && showApp(id);
}

const UNDO_MS = 10_000;
/** How many times the person closed an app from its row, or several at once, this session (state/moments.ts: they know how). */
export const appsClosedByRow = signal(0);
/**
 * Close an app from its row: every view of it here, shown or hidden. What the app is still doing in the background goes on (Close
 * and stop, in the pane's menu, ends that). When it was in front the app before it comes back, so closing never leaves a blank
 * pane. Undo opens it again where it was in the list.
 */
export function closeOpenApp(appId: string): void {
  const before = openList.peek();
  const row = openRows.peek().find((r) => r.appId === appId);
  const items = layout.peek().items.filter((i) => i.appId === appId && counts(i));
  const back = row?.front && layout.peek().mode === 1 ? lastApp(openRows.peek(), appId) : null;
  batch(() => {
    for (const i of items) closeView(i.id);
    ended(closeParked(appId));
    keep(withoutOpen(openList.peek(), [appId]));
  });
  if (back) showApp(back);
  // Something in it is not saved: it stays in the list, and the frame's own notice says so (frames.ts).
  if (parked.peek().some((p) => p.item.appId === appId && unsavedViews.peek().has(p.item.id))) { keep(before); return; }
  putRowsAway([appId]);
  appsClosedByRow.value++;
  const name = row?.name ?? appId;
  const said = `Closed ${name}.`;
  announce(said);
  const main = items[0];
  toast(said, {
    icon: "history", action: "Undo", undo: true, ttl: UNDO_MS,
    onAction: () => {
      const at = before.findIndex((o) => o.appId === appId);
      openView({ appId, ...(main ? { viewId: main.viewId } : {}) });
      // Back in its own place, not at the end.
      const now = openList.peek();
      const mine = now.find((o) => o.appId === appId);
      if (!mine || at < 0) return;
      const rest = now.filter((o) => o !== mine);
      keep([...rest.slice(0, at), mine, ...rest.slice(at)]);
    },
  });
}

/** The open apps that can go together: not on screen, not at work, nothing new in them and nothing unsaved. */
export const idleApps = computed<readonly string[]>(() => {
  const unsaved = new Set(parked.value.filter((p) => unsavedViews.value.has(p.item.id)).map((p) => p.item.appId));
  return openRows.value.filter((r) => !r.shown && !r.calls && !r.working && !unsaved.has(r.appId)).map((r) => r.appId);
});

/**
 * Close several apps nobody is looking at, as closing each from its row does, with one Undo for all of them: their rows come back
 * where they were, and a press opens the app again.
 */
export function closeOpenApps(appIds: readonly string[]): number {
  const before = openList.peek();
  const gone = openRows.peek().filter((r) => appIds.includes(r.appId) && !r.shown && !r.calls && !r.working).map((r) => r.appId);
  if (!gone.length) return 0;
  batch(() => {
    for (const i of layout.peek().items.filter((x) => counts(x) && gone.includes(x.appId))) closeView(i.id); // a pane kept out of sight
    for (const id of gone) ended(closeParked(id));
    keep(withoutOpen(before, gone));
  });
  appsClosedByRow.value++;
  const said = `Closed ${gone.length} ${gone.length === 1 ? "app" : "apps"}.`;
  announce(said);
  toast(said, {
    icon: "history", action: "Undo", undo: true, ttl: UNDO_MS,
    onAction: () => {
      // As they were, and any app opened since stays, after them.
      const now = openList.peek();
      keep([...before.map((o) => now.find((n) => n.appId === o.appId) ?? o).filter((o) => gone.includes(o.appId) || now.includes(o)), ...now.filter((n) => !before.some((o) => o.appId === n.appId))]);
    },
  });
  return gone.length;
}

/** Only the ones closed last matter: a row is soon published again, or belongs to a view that is long gone. */
const ENDED_MAX = 50;
const ended = (ids: Iterable<string>): void => { endedViews.value = new Set([...endedViews.peek(), ...ids].slice(-ENDED_MAX)); };

let stop: (() => void) | null = null;
/** Follow what is open. Idempotent. */
export function wireOpenApps(): void {
  if (stop) return;
  const offs = [
    // A hidden view at work is not let go to save memory (frames.ts).
    effect(() => {
      const now = new Set(atWork.value.keys()), was = busyViews.peek();
      if (now.size !== was.size || [...now].some((id) => !was.has(id))) busyViews.value = now;
    }),
    // Another workspace has its own list. Read before its layout is looked at below, so no app of the last one joins it.
    effect(() => {
      const ws = activeWorkspaceId.value;
      if (ws === listWs) return;
      listWs = ws;
      openList.value = read(ws);
      putAway.value = readAway(ws);
    }),
    effect(() => {
      if (activeWorkspaceId.value !== listWs || boot.value.state === "error") return;
      const ids = layout.value.items.filter(counts).map((i) => i.appId);
      keep(withOpen(openList.peek(), ids, Date.now()));
      bringRowsBack(ids);
    }),
    effect(() => {
      const id = frontId();
      if (id && activeWorkspaceId.value === listWs) keep(touched(openList.peek(), id, Date.now()));
    }),
  ];
  // Closing one of an app's views leaves the app open while another is there, shown or hidden.
  const closed = (items: readonly ViewItem[], stopped?: string) => {
    const gone = new Set(items.map((i) => i.id));
    ended(gone);
    const ctx = activeContext.peek();
    const left = (appId: string) => layout.peek().items.some((i) => i.appId === appId && counts(i) && !gone.has(i.id))
      || parked.peek().some((p) => p.item.appId === appId && !gone.has(p.item.id) && !discarding.peek().has(p.item.id) && (!p.context || sameContext(p.context, ctx)));
    const ids = [...new Set(items.filter(counts).map((i) => i.appId))].filter((id) => id !== stopped && !left(id));
    putRowsAway(ids.filter((id) => !items.some((i) => i.appId === id && unsavedViews.peek().has(i.id))));
    if (stopped) ids.push(stopped);
    keep(withoutOpen(openList.peek(), ids));
  };
  closedTaps.add(closed);
  stop = () => { for (const off of offs) off(); closedTaps.delete(closed); stop = null; };
}

/** Test hook. */
export function resetOpenAppsForTest(): void {
  stop?.();
  openList.value = [];
  putAway.value = new Set();
  listWs = "";
}
