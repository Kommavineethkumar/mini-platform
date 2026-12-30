// Cairn, the shell's side (Labs, `labs.cairn`; the pure model is state/cairn.ts). Watches which pane has focus and drafts a
// stone when you leave one: focus stayed on it for a while (DWELL_MS) and then stayed away (LEAVE_MS), or the pane closed,
// or the window went away (closed, hidden, the laptop shut). Nothing here asks the Agent for anything or sends anything: the
// stones stay in this Mac's storage, and kept stones are only kept, not sent (no channel to the companion carries them yet).
//
// Storage: `localStorage["mini.cairn.v1." + workspace]`, written shortly after a change and at once when the window goes,
// followed across windows with the `storage` event. "Keep my stones" is the core setting `cairn.keepStones`, off by default.
import { computed, effect, signal } from "@preact/signals";
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import {
  DWELL_MS, LEAVE_MS, cleanAddress, dissolveStone, draftStone, dueStones, editAbout, emptyCairn, forgetStone, keepStone, liveStones, markRung, notThis, parseCairn, prune, putBack,
  serializeCairn, setTrigger, timeFor, undoable,
  type CairnState, type LeftHow, type PaneInfo, type PaneKind, type Stone, type TimeChoice,
} from "./cairn";
import { labCairn } from "./labs";
import { CORE, findItem, type ShellLayout, type ViewItem } from "./layout";
import { PREVIEW } from "./packPreview";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { openUrl } from "./openUrl";
import { SharedState, mergeList } from "./twoWindows";
import { activeWorkspaceId, appById, eventTaps, focusView, focusedId, itemTitle, layout, openView, readSetting, toast } from "./store";
import { api } from "../api/client";

export const CAIRN_KEY = "mini.cairn.v1";
export const KEEP_SETTING = "cairn.keepStones";
export const SAVE_DELAY = 400;
/** How often kept stones with a time are checked. */
export const TICK_MS = 30_000;

const local = typeof localStorage === "undefined" ? undefined : localStorage;
export const cairnKey = (ws: string) => `${CAIRN_KEY}.${ws || "default"}`;
const shared = new SharedState<CairnState>((raw) => prune(parseCairn(raw), Date.now()), (was, mine, theirs) => ({
  v: 1, stones: mergeList(was.stones, mine.stones, theirs.stones, (s) => s.id), notThis: mergeList(was.notThis, mine.notThis, theirs.notThis, (n) => `${n.day} ${n.key}`),
}));
const read = (ws: string): CairnState => { try { return shared.read(local?.getItem(cairnKey(ws)) ?? null); } catch { return emptyCairn(); } };
/** Another window saved: what waits here is laid together with it. */
const takeInOther = (ws: string): void => { cairnState.value = shared.laid(local?.getItem(cairnKey(ws)) ?? null, cairnState.peek()); };

// ---------------------------------------------------------------- signals

let loadedWs = activeWorkspaceId.peek();
export const cairnState = signal<CairnState>(read(loadedWs));
/** Drafts and kept stones, newest first. */
export const stones = computed(() => liveStones(cairnState.value));
/** "Keep my stones": new drafts are kept at once. Off by default. */
export const keepMyStones = signal(false);
/** The stones list (frame/Cairn.tsx). */
export const stonesOpen = signal(false);
/** A clock for the list's "Put the stone back", refreshed while it is open. */
export const cairnNow = signal(Date.now());
export const undoStone = computed(() => undoable(cairnState.value, cairnNow.value));

// ---------------------------------------------------------------- persistence

let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writeWs = loadedWs;
export function flushCairn() {
  if (!writeTimer) return;
  clearTimeout(writeTimer);
  writeTimer = undefined;
  if (PREVIEW) return;
  try {
    takeInOther(writeWs);
    const raw = serializeCairn(cairnState.peek());
    local?.setItem(cairnKey(writeWs), raw);
    shared.wrote(raw, cairnState.peek());
  } catch { /* private mode or full: stones live in memory */ }
}
function commit(next: CairnState) {
  if (next === cairnState.peek()) return;
  cairnState.value = next;
  writeWs = loadedWs;
  if (!writeTimer) writeTimer = setTimeout(flushCairn, SAVE_DELAY);
}

// ---------------------------------------------------------------- what the shell knows of a pane

const EDIT_APPS = /editor|notes|canvas|creative|moldable|builder|recipes/;
function kindOf(item: ViewItem, url: string | undefined, category: string | undefined): PaneKind {
  if (category === "agent" || /agent/.test(item.appId)) return "agent";
  if (/terminal/.test(item.appId)) return "terminal";
  if (/reader/.test(item.appId)) return "read";
  if (EDIT_APPS.test(item.appId)) return "edit";
  if (url) return "web";
  return "other";
}

/** The rows a pane owns, the active one first (as Rooms reads them). */
function paneRows(l: ShellLayout, item: ViewItem, rows: readonly SbEntry[]): SbEntry[] {
  const sameApp = l.items.filter((i) => i.appId === item.appId).length;
  const mine = rows.filter((e) => e.appId === item.appId && (e.ownerInstance ? e.ownerInstance === item.id : sameApp === 1));
  return [...mine].sort((a, b) => Number(!!b.state?.active) - Number(!!a.state?.active));
}

/** What a stone can say about a pane, or null when the pane is not one a stone is for (a shell page, the sidebar panel). */
export function paneInfo(item: ViewItem, l: ShellLayout = layout.peek(), rows: readonly SbEntry[] = entries.peek()): PaneInfo | null {
  if (item.appId === CORE || (item.slot !== "pane" && item.slot !== "dock")) return null;
  const app = appById.peek().get(item.appId);
  const appPrivate = sidebarRowsPrivate(app?.manifest);
  const list = paneRows(l, item, rows);
  const row = list.find((e) => e.state?.active) ?? list[0];
  // An app that calls all its rows private (Notes, the Editor, the Terminal, the Agent) means their titles: its pane is a pane you left
  // all the same, so it is named by the app alone, with no title, address or params. A row that is private itself (a private tab),
  // or hidden while locked or Presenting, drafts nothing.
  const priv = row ? !!row.redacted || rowIsPrivate(appPrivate, row) : appPrivate;
  const t = itemTitle(item);
  if (priv && !row?.redacted && row?.private !== true) {
    return { paneId: item.id, appId: item.appId, viewId: item.viewId, app: t.app, title: t.app, kind: kindOf(item, undefined, app?.manifest.category) };
  }
  const url = row?.url;
  return {
    paneId: item.id, appId: item.appId, viewId: item.viewId, app: t.app,
    title: (row?.title || t.title || t.app).trim(),
    kind: kindOf(item, url, app?.manifest.category),
    ...(url ? { url } : {}),
    ...(item.params !== undefined ? { params: item.params } : {}),
    ...(priv ? { private: true } : {}),
  };
}

// ---------------------------------------------------------------- drafting

/** Draft a stone for a pane now. Returns the stone, or null when none was drafted (lab off, private, not today). */
export function draftFor(info: PaneInfo, how: LeftHow, now = Date.now()): Stone | null {
  if (!labCairn.peek()) return null;
  const r = draftStone(cairnState.peek(), info, how, now, { keepAll: keepMyStones.peek() });
  commit(r.state);
  return r.stone;
}

/** The pane in focus and since when (only while the lab is on). */
let focus: { id: string; since: number } | null = null;
/** Panes left recently, waiting LEAVE_MS before a stone is drafted. */
const pending = new Map<string, { info: PaneInfo; timer: ReturnType<typeof setTimeout> }>();
/** The last thing known about each pane on screen, so a closed pane can still be named. */
const lastInfo = new Map<string, PaneInfo>();

function cancelPending(id: string) {
  const p = pending.get(id);
  if (p) { clearTimeout(p.timer); pending.delete(id); }
}
function cancelAll() { for (const id of [...pending.keys()]) cancelPending(id); focus = null; lastInfo.clear(); }

/** Focus moved from one pane to another (or to nothing). */
export function noteFocus(next: string | null, now = Date.now()) {
  const prev = focus;
  if (prev?.id === next) return;
  if (next) cancelPending(next);
  focus = next ? { id: next, since: now } : null;
  if (!prev || now - prev.since < DWELL_MS) return;
  const item = findItem(layout.peek(), prev.id);
  const info = item ? paneInfo(item) : lastInfo.get(prev.id);
  if (!info || info.private) return;
  cancelPending(prev.id);
  const timer = setTimeout(() => {
    pending.delete(prev.id);
    if (focus?.id === prev.id) return;
    const still = findItem(layout.peek(), prev.id);
    draftFor((still && paneInfo(still)) || info, still ? "left" : "closed");
  }, LEAVE_MS);
  pending.set(prev.id, { info, timer });
}

/** Panes went off screen: a pane you were working in, or one waiting to be drafted, is drafted now as closed. */
export function noteClosed(gone: readonly string[], now = Date.now()) {
  for (const id of gone) {
    const p = pending.get(id);
    const wasFocus = focus?.id === id && now - focus.since >= DWELL_MS;
    const info = p?.info ?? (wasFocus ? lastInfo.get(id) : undefined);
    cancelPending(id);
    lastInfo.delete(id);
    if (focus?.id === id) focus = null;
    if (info && !info.private) draftFor(info, "closed", now);
  }
}

/** The window is going (closed, hidden, the laptop shut): draft the pane in focus and anything waiting, then write. */
export function noteWindowAway(now = Date.now()) {
  if (labCairn.peek()) {
    for (const [id, p] of [...pending.entries()]) { cancelPending(id); if (!p.info.private) draftFor(p.info, "window", now); }
    if (focus && now - focus.since >= DWELL_MS) {
      const item = findItem(layout.peek(), focus.id);
      const info = item ? paneInfo(item) : null;
      if (info && !info.private) draftFor(info, "window", now);
      focus = { id: focus.id, since: now };
    }
  }
  flushCairn();
}

// ---------------------------------------------------------------- acting on a stone

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
export { clock as stoneClock };

export function keep(id: string) { commit(keepStone(cairnState.peek(), id, Date.now())); }
export function editStone(id: string, text: string) { commit(editAbout(cairnState.peek(), id, text)); }
export function setStoneTime(id: string, choice: TimeChoice | null) {
  const now = Date.now();
  commit(setTrigger(cairnState.peek(), id, choice ? { kind: "time", at: timeFor(choice, now) } : undefined, now));
  scheduleTick();
}
export function forget(id: string) { commit(forgetStone(cairnState.peek(), id)); }

/**
 * Forget every stone in this workspace (drafts, kept stones, ones waiting to be put back) and the "Not what I was doing"
 * rules: the data receipt's Forget (state/receiptSources.ts). Returns how to put them all back, or null when there was
 * nothing to forget.
 */
export function forgetAllStones(): (() => void) | null {
  const before = cairnState.peek();
  if (!before.stones.length && !before.notThis.length) return null;
  commit(emptyCairn());
  flushCairn();
  return () => { commit(before); flushCairn(); scheduleTick(); };
}

/** "Put the stone back": restores the stone that dissolved last, within ten minutes. */
export function putStoneBack(id?: string): Stone | null {
  const now = Date.now();
  const r = putBack(cairnState.peek(), now, id);
  commit(r.state);
  cairnNow.value = now;
  if (r.stone) scheduleTick();
  return r.stone;
}

/** "Not what I was doing": the stone goes, and nothing more is drafted for that app and address today. */
export function notWhatIWasDoing(id: string) {
  const now = Date.now();
  commit(notThis(cairnState.peek(), id, now));
  cairnNow.value = now;
  toast("Note removed. Mini will not draft one for that again today.", { icon: "check", action: "Put the note back", onAction: () => { putStoneBack(id); } });
}

/** "Take this stone down" (a kept stone): it dissolves without reopening, and can be put back for ten minutes. */
export function takeDown(id: string) {
  const now = Date.now();
  commit(dissolveStone(cairnState.peek(), id, now));
  cairnNow.value = now;
  toast("Note removed.", { icon: "check", action: "Put the note back", onAction: () => { putStoneBack(id); } });
}

/** Reopen where the stone says you were, then let it dissolve. Opening uses the shell's ordinary open: nothing more. */
export function reopenStone(id: string): boolean {
  const s = cairnState.peek().stones.find((x) => x.id === id && x.state !== "dissolved");
  if (!s) return false;
  const l = layout.peek();
  const here = findItem(l, s.paneId);
  let ok: boolean;
  // The pane is still open and still where the stone says (or the stone has no address): give it focus.
  const moved = !!here && !!s.where.url && cleanAddress(paneInfo(here, l)?.url) !== s.where.url;
  if (here && here.appId === s.appId && !moved) { focusView(here.id); ok = true; }
  else if (s.kind === "web" && s.where.url) ok = openUrl(s.where.url, s.appId);
  else ok = openView({ appId: s.appId, viewId: s.viewId, ...(s.where.params !== undefined ? { params: s.where.params } : {}) }) !== null;
  if (!ok) return false;
  const now = Date.now();
  commit(dissolveStone(cairnState.peek(), id, now));
  cairnNow.value = now;
  stonesOpen.value = false;
  toast(`Picked up ${s.title}. The note is gone.`, { private: true, icon: "check", action: "Put the note back", onAction: () => { putStoneBack(id); } });
  return true;
}

// ---------------------------------------------------------------- times

let tick: ReturnType<typeof setTimeout> | undefined;
/** Ring stones whose time has come. */
export function ringDue(now = Date.now()) {
  if (!labCairn.peek()) return;
  const pruned = prune(cairnState.peek(), now);
  commit(pruned);
  const due = dueStones(pruned, now);
  if (!due.length) return;
  commit(markRung(cairnState.peek(), due.map((x) => x.id), now));
  for (const x of due) toast(`Pane note: ${x.title}. ${x.about}`, { private: true, icon: "bookmark", action: "Reopen", onAction: () => { reopenStone(x.id); }, ttl: 15_000 });
}
function scheduleTick() {
  if (tick || !labCairn.peek()) return;
  const waiting = cairnState.peek().stones.some((x) => x.state === "kept" && x.trigger && x.rungAt === undefined);
  if (!waiting) return;
  tick = setTimeout(() => { tick = undefined; ringDue(); scheduleTick(); }, TICK_MS);
}

// ---------------------------------------------------------------- wiring

async function pullKeep() {
  try { keepMyStones.value = readSetting<unknown>((await api.coreSettings()) as Record<string, unknown>, KEEP_SETTING, false) === true; }
  catch { /* offline or an older host: stays as it was (off at start) */ }
}

let wired = false;
const stops: (() => void)[] = [];
/** Follow focus, closes, the window going away, the workspace and "Keep my stones". Idempotent. Main window only. */
export function wireCairn(): void {
  if (wired) return;
  wired = true;
  let prevIds = new Set(layout.peek().items.map((i) => i.id));
  stops.push(effect(() => {
    const on = labCairn.value;
    const id = focusedId.value;
    const l = layout.value;
    if (!on) { cancelAll(); stonesOpen.value = false; prevIds = new Set(l.items.map((i) => i.id)); return; }
    const ids = new Set(l.items.map((i) => i.id));
    const gone = [...prevIds].filter((x) => !ids.has(x));
    prevIds = ids;
    if (gone.length) noteClosed(gone);
    const f = id ? findItem(l, id) : undefined;
    noteFocus(f ? f.id : null);
    // Remember what the focused pane is now, for when it closes (cheap: one pane, read without subscribing to rows).
    if (f) { const info = paneInfo(f, l); if (info) lastInfo.set(f.id, info); }
    scheduleTick();
  }));
  stops.push(effect(() => {
    const ws = activeWorkspaceId.value;
    if (ws === loadedWs) return;
    flushCairn();
    cancelAll();
    loadedWs = ws;
    cairnState.value = read(ws);
  }));
  void pullKeep();
  const tap = (ev: { type: string; keys?: unknown }) => {
    if (ev.type !== "settings.changed") return;
    const keys = Array.isArray(ev.keys) ? (ev.keys as unknown[]) : [];
    if (!keys.length || keys.some((k) => typeof k === "string" && (k === "cairn" || k.startsWith("cairn.")))) void pullKeep();
  };
  eventTaps.add(tap as never);
  stops.push(() => eventTaps.delete(tap as never));
  if (typeof window !== "undefined") {
    const away = () => noteWindowAway();
    const vis = () => { if (document.visibilityState === "hidden") noteWindowAway(); else ringDue(); };
    const storage = (e: StorageEvent) => {
      if (e.key !== cairnKey(loadedWs)) return;
      if (writeTimer) takeInOther(loadedWs); else cairnState.value = read(loadedWs);
    };
    window.addEventListener("pagehide", away);
    document.addEventListener("visibilitychange", vis);
    window.addEventListener("storage", storage);
    stops.push(() => { window.removeEventListener("pagehide", away); document.removeEventListener("visibilitychange", vis); window.removeEventListener("storage", storage); });
  }
  ringDue();
}

/** Turn "Keep my stones" on or off (Settings › Hand-off). */
export async function setKeepMyStones(on: boolean, saveCore: (key: string, value: unknown) => Promise<void>) {
  await saveCore(KEEP_SETTING, on);
  keepMyStones.value = on;
}

/** Test hook: unwire, forget timers and start empty. */
export function resetCairnForTest(state: CairnState = emptyCairn()) {
  for (const s of stops.splice(0)) s();
  wired = false;
  cancelAll();
  if (tick) { clearTimeout(tick); tick = undefined; }
  if (writeTimer) { clearTimeout(writeTimer); writeTimer = undefined; }
  cairnState.value = state;
  keepMyStones.value = false;
  stonesOpen.value = false;
}
