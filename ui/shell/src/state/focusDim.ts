// Focus dims the world (labs.focusdim): the running block, its hold and its digest. The rules and words are in focusDimModel.ts;
// this module wires them to the store's toast gate (state/store.ts `setToastGate`, the same gate Quiet hour uses), the pending
// requests and the inbox (both passed through as a soft dot, never raised), the panes (the scrim, frame/focusDim.css) and the
// Focus app's timer (its entry in the island says when a block starts, pauses, resumes and ends). Session only: the digest is forgotten
// when Mini closes, and the prefs (how dark, one pane lit, the length) stay on this device. Nothing is sent to anyone: no status,
// no message, no "heads-down" sign. Nothing held is ever answered, approved or declined: a request stays pending where it was.
import { computed, effect, signal, untracked } from "@preact/signals";
import { appNotificationWords, isAppNotification, notificationWords } from "@mini/types";
import { api } from "../api/client";
import { labFocusDim } from "./labSignals";
import { activityState } from "./islandActivities";
import { focusedId, islands, itemTitle, layout, pendingRequests, setToastGate, tideActionLeft, type TideItem, type ToastGate, type ToastItem } from "./store";
import { appName } from "./sidebar";
import { inboxHeard, inboxItems } from "./inbox";
import { noteTitle } from "./inboxLogic";
import { noteWords } from "./itemDiscussions";
import { focusDimActive, focusDimmed, focusHeldRequests, focusLit, focusOnePane } from "./focusDimSignals";
import { visibleInterval } from "./visibleInterval";
import {
  addFocusEntry, clampScrim, dimmedIds, focusAppTimer, focusNoticeVerdict, FOCUS_APP, inboxOutcome, parsePrefs, pickLit, requestEntry,
  requestFrom, requestStateOf, type FocusDigest, type FocusEnd, type FocusEntry, type FocusPrefs, type FocusRun, type RequestState,
} from "./focusDimModel";

const PREFS_KEY = "mini.focusdim.v1";

function loadPrefs(): FocusPrefs {
  try { return parsePrefs(typeof localStorage === "undefined" ? null : localStorage.getItem(PREFS_KEY)); } catch { return parsePrefs(null); }
}

export const focusRun = signal<FocusRun | null>(null);
/** What the running block has taken in so far, oldest first. */
export const focusLog = signal<FocusEntry[]>([]);
/** The last block's digest, kept for this session so it can be opened again. */
export const focusDigest = signal<FocusDigest | null>(null);
export const focusDigestOpen = signal(false);
/** The digest as it is shown: a row of the inbox that is not there any more (its workspace was left, or it was taken back) is let go of. */
export const focusDigestShown = computed(() => {
  const d = focusDigest.value, there = new Set(inboxItems.value.map((i) => i.key));
  return d && { ...d, entries: d.entries.filter((e) => !e.inboxKey || there.has(e.inboxKey)) };
});
/** The start sheet (pane, length, how dark, one pane lit). */
export const focusSheetOpen = signal(false);
export const focusPrefs = signal<FocusPrefs>(loadPrefs());
/** The clock the chip reads; ticks while the window is visible. */
export const focusNow = signal(Date.now());

/** Save the prefs on this device (and use them at once: a running block's scrim follows the slider). */
export function setFocusPrefs(p: Partial<FocusPrefs>): void {
  const next = parsePrefs({ ...focusPrefs.peek(), ...p });
  focusPrefs.value = next;
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* private mode: kept for this session */ }
  const run = focusRun.peek();
  if (run && (p.scrim !== undefined || p.onePaneLit !== undefined)) focusRun.value = { ...run, scrim: next.scrim, onePaneLit: next.onePaneLit };
}

/** The soft dot: things that passed through for you and still wait (a request still pending, an inbox row still unread). */
export const focusWaiting = computed(() => {
  const pend = new Set(pendingRequests.value.map((r) => r.id));
  const unread = new Set(inboxHeard.value.filter((i) => i.note.readAt === null).map((i) => i.key));
  return focusLog.value.filter((e) => e.outcome === "dot" && (e.requestId ? pend.has(e.requestId) : e.inboxKey ? unread.has(e.inboxKey) : true));
});

let dropped = 0;
let lastInputAt: number | null = null;
let seen = new Set<string>();
let endSequence = 0;
let labVisit = 0;
let endTimer: ReturnType<typeof setTimeout> | null = null;

function push(e: FocusEntry): void {
  const r = addFocusEntry(focusLog.peek(), e, dropped);
  dropped = r.dropped;
  focusLog.value = r.list;
}

const gate: ToastGate = {
  notice(item: ToastItem): boolean {
    if (!focusRun.peek()) return false;
    const now = Date.now();
    const v = focusNoticeVerdict(lastInputAt, now);
    const e: FocusEntry = { id: `n${item.id}`, kind: "notice", outcome: v.outcome, from: item.from ?? "Mini", text: item.text, at: now };
    if (v.why) e.why = v.why;
    if (item.icon) e.icon = item.icon;
    if (item.private || item.from) e.private = true;
    if (item.source) e.source = item.source;
    if (item.action) {
      e.action = item.action;
      if (item.onAction) e.onAction = item.onAction;
      // A held notice's action stays good for as long as it would have had on screen, not longer (Quiet hour's rule).
      e.actionUntil = now + (item.actionFor ?? item.ttl ?? 7000);
    }
    push(e);
    return v.outcome === "held";
  },
  missed(item: TideItem): boolean {
    if (!focusRun.peek()) return false;
    if (!focusLog.peek().some((x) => x.id === `n${item.id}`)) {
      const e: FocusEntry = { id: `m${item.id}`, kind: "missed", outcome: "held", from: item.from ?? "Mini", text: item.text, at: item.missedAt };
      if (item.from) e.private = true;
      if (item.icon) e.icon = item.icon;
      if (item.source) e.source = item.source;
      if (item.action && item.onAction) { const left = tideActionLeft(item); if (left > 0) { e.action = item.action; e.onAction = item.onAction; e.actionUntil = Date.now() + left; } }
      push(e);
    }
    return true;
  },
};

/** Requests that arrived since the last look: each a soft dot, held from the toasts and the island. Never answered. */
export function sortRequests(): void {
  if (!focusRun.peek()) return;
  const held = new Set(focusHeldRequests.peek());
  let changed = false;
  for (const r of pendingRequests.peek()) {
    const k = `r:${r.id}`;
    if (seen.has(k)) continue;
    seen.add(k);
    push(requestEntry(r, requestFrom(r, appName), Date.now()));
    held.add(r.id);
    changed = true;
  }
  if (changed) focusHeldRequests.value = held;
}

/** Inbox rows that arrived since the last look: mentions and reviews a soft dot, the rest held silently. */
export function sortInbox(): void {
  if (!focusRun.peek()) return;
  for (const it of inboxHeard.peek()) {
    const k = `i:${it.key}`;
    if (seen.has(k) || it.note.readAt !== null) continue;
    seen.add(k);
    const o = inboxOutcome(it.note);
    const w = isAppNotification(it.note) ? appNotificationWords(it.note) : notificationWords(it.note);
    const e: FocusEntry = { id: `i${it.key}`, kind: o.kind, outcome: o.outcome, from: w.who, text: `${w.action}${it.note.title ? ` ${noteTitle(it, noteWords)}` : ""}`, at: it.note.createdAt || Date.now(), inboxKey: it.key, private: true };
    if (o.why) e.why = o.why;
    push(e);
  }
}

function armEnd(endsAt: number | null): void {
  if (endTimer) { clearTimeout(endTimer); endTimer = null; }
  if (endsAt == null) return;
  endTimer = setTimeout(() => { void endFocus("time"); }, Math.max(0, endsAt - Date.now()));
}

function nameOf(id: string | null): string {
  const it = id ? layout.peek().items.find((i) => i.id === id) : null;
  if (!it) return "";
  const t = itemTitle(it);
  return t.title ? `${t.app} · ${t.title}` : t.app;
}

export interface StartFocus { minutes?: number; lit?: string | null; from?: FocusRun["from"] }

/** Start a block. The prefs give how dark and whether one pane is lit; `lit` (else the focused pane) stays bright. False when the
 *  lab is off or a block is already running. */
export function startFocus(o: StartFocus = {}): boolean {
  if (!labFocusDim.peek() || focusRun.peek()) return false;
  const p = focusPrefs.peek();
  const from = o.from ?? "shell";
  const minutes = Math.min(180, Math.max(1, Math.round(o.minutes ?? p.minutes)));
  const now = Date.now();
  const lit = pickLit(layout.peek().items, o.lit, focusedId.peek(), from === "focus-app" ? FOCUS_APP : undefined);
  const before = [...pendingRequests.peek().map((r) => `r:${r.id}`), ...inboxItems.peek().map((i) => `i:${i.key}`)];
  seen = new Set(before);
  dropped = 0;
  focusLog.value = [];
  focusDigestOpen.value = false;
  focusHeldRequests.value = new Set();
  const endsAt = now + minutes * 60_000;
  focusRun.value = { startedAt: now, endsAt, minutes, lit, litName: nameOf(lit), scrim: clampScrim(p.scrim), onePaneLit: p.onePaneLit, from, before };
  focusDimActive.value = true;
  focusNow.value = now;
  focusSheetOpen.value = false;
  setToastGate(gate, "focusdim");
  armEnd(endsAt);
  return true;
}

/** Keep a different pane lit for the rest of the block (the focused one, by default). */
export function lightPane(id: string | null = focusedId.peek()): void {
  const run = focusRun.peek();
  if (!run || !id || !layout.peek().items.some((i) => i.id === id)) return;
  focusRun.value = { ...run, lit: id, litName: nameOf(id) };
}

/** Finish the Focus app's own timer along with an early end, so there is one block, not two. Returns a note when it could not. */
async function finishFocusApp(): Promise<string | undefined> {
  try {
    const r = await api.invoke({ action: "focus.session.complete.v1", input: {} });
    if (r.status === "ok") return undefined;
  } catch { /* falls through to the note */ }
  return "The Focus app's timer could not be finished from here, so it may still be running there.";
}

/** End the running block and open its digest. Held requests are released: still pending, they show again where they did. */
export async function endFocus(by: FocusEnd): Promise<FocusDigest | null> {
  const run = focusRun.peek();
  if (!run) return null;
  const turn = ++endSequence;
  const visit = labVisit;
  if (endTimer) { clearTimeout(endTimer); endTimer = null; }
  const now = Date.now();
  const entries = focusLog.peek();
  const lost = dropped;
  // The log belongs to the block that just ended: clear it now, so a block started while the awaits below settle keeps its own.
  focusLog.value = [];
  focusRun.value = null;
  focusDimActive.value = false;
  focusHeldRequests.value = new Set();
  setToastGate(null, "focusdim");
  const note = by === "you" && run.from === "focus-app" ? finishFocusApp() : Promise.resolve(undefined);

  const requestState: Record<string, RequestState> = {};
  const ids = entries.filter((e) => e.requestId).map((e) => e.requestId as string);
  const pendingIds = new Set(pendingRequests.peek().map((r) => r.id));
  let all: Awaited<ReturnType<typeof api.requests>> | null = null;
  if (ids.some((id) => !pendingIds.has(id))) all = await api.requests("all").catch(() => null);
  for (const id of ids) requestState[id] = requestStateOf(all?.find((r) => r.id === id), pendingIds.has(id));

  const digest: FocusDigest = { startedAt: run.startedAt, endedAt: now, plannedEnd: run.endsAt, endedBy: by, litName: run.litName, entries, dropped: lost, requestState };
  const focusAppNote = await note;
  if (focusAppNote) digest.focusAppNote = focusAppNote;
  // An older completion may arrive after another block ended. Do not replace or reopen its newer digest.
  if (turn !== endSequence) return digest;
  focusDigest.value = digest;
  // Keep the digest for an explicit reopen, but a retired Lab visit may not present it automatically.
  if (by !== "lab-off" && visit === labVisit && !focusRun.peek() && labFocusDim.peek()) focusDigestOpen.value = true;
  return digest;
}

export const showFocusDigest = () => { if (focusDigest.peek()) focusDigestOpen.value = true; };
export const openFocusSheet = () => { if (labFocusDim.peek() && !focusRun.peek()) focusSheetOpen.value = true; };

/** Run a held notice's action once; the digest row then drops the button. */
export function runDigestAction(e: FocusEntry): void {
  const d = focusDigest.peek();
  if (!d || !e.onAction || e.actionUntil == null || Date.now() >= e.actionUntil) return;
  e.onAction();
  focusDigest.value = { ...d, entries: d.entries.map((x) => { if (x !== e) return x; const { action: _a, onAction: _o, actionUntil: _u, ...rest } = x; return rest; }) };
}

// ------------------------------------------------------------------ following the Focus app

/** A line from the Focus app's island counts only when it is new (a restored old line must not start a block). */
const FRESH_MS = 60_000;
let lastIsland = "";

/**
 * What Focus says about its timer, as the one line this has always read: from its live entry (`block`, apps/focus/src/blockActivity.ts),
 * or, from an older Focus, the line itself.
 */
function focusAppLine(): { kind: string; text: string; at: number } | undefined {
  const a = activityState.value.items[`${FOCUS_APP}/block`], line = islands.value[FOCUS_APP];
  if (!a) return line;
  if (a.endedAt !== undefined) return { kind: "done", text: "", at: a.updatedAt };
  return { kind: "working", at: a.updatedAt, text: a.endsAt === undefined ? "Focus · paused" : `Focus · ${Math.max(1, Math.ceil((a.endsAt - a.updatedAt) / 60_000))}m left` };
}

/** The Focus app's island line changed: start, pause, resume or end the block with its timer. Only while the person has
 *  "Dim when the Focus app starts a block" on (the default), and never over a block they started themselves. */
export function followFocusApp(): void {
  const e = untracked(focusAppLine);
  const key = e ? `${e.kind}\u0000${e.text}\u0000${e.at}` : "";
  if (key === lastIsland) return;
  lastIsland = key;
  if (!labFocusDim.peek() || !focusPrefs.peek().followFocusApp) return;
  const run = focusRun.peek();
  const timer = e && e.kind === "working" ? focusAppTimer(e.text) : null;
  if (!e || e.kind === "done" || e.kind === "rest") {
    if (run?.from === "focus-app") void endFocus("focus-app");
    return;
  }
  if (!timer) return;
  if (timer.state === "running") {
    if (!run) {
      if (Date.now() - e.at > FRESH_MS) return;
      startFocus({ minutes: timer.minutes, from: "focus-app" });
    } else if (run.from === "focus-app") {
      const endsAt = Date.now() + timer.minutes * 60_000;
      focusRun.value = { ...run, endsAt };
      armEnd(endsAt);
    }
  } else if (run?.from === "focus-app") {
    focusRun.value = { ...run, endsAt: null };
    armEnd(null);
  }
}

// ------------------------------------------------------------------ the scrim

/** The root's attributes the scrim reads (frame/focusDim.css): on, one pane lit, and how dark. */
export function applyScrim(run: FocusRun | null, root: HTMLElement | undefined = typeof document === "undefined" ? undefined : document.documentElement): void {
  if (!root) return;
  if (!run) { delete root.dataset.focusdim; root.style.removeProperty("--focusdim"); return; }
  root.dataset.focusdim = run.onePaneLit ? "one" : "on";
  root.style.setProperty("--focusdim", String(clampScrim(run.scrim) / 100));
}

let wired = false;
let unwire: (() => void)[] = [];
/** Follow input, requests, the inbox, the panes, the Focus app and the lab switch. Idempotent. */
export function wireFocusDim(): void {
  if (wired) return;
  wired = true;
  const onInput = () => { lastInputAt = Date.now(); };
  if (typeof window !== "undefined") {
    window.addEventListener("pointerdown", onInput, true);
    window.addEventListener("keydown", onInput, true);
    unwire.push(() => { window.removeEventListener("pointerdown", onInput, true); window.removeEventListener("keydown", onInput, true); });
  }
  unwire.push(effect(() => { pendingRequests.value; if (focusRun.value) sortRequests(); }));
  unwire.push(effect(() => { inboxHeard.value; if (focusRun.value) sortInbox(); }));
  unwire.push(effect(() => {
    const run = focusRun.value;
    const items = layout.value.items;
    // Keep the block running, but lift the sidebar and frame scrims too if the lit pane closed.
    const visible = run?.lit && items.some((i) => i.id === run.lit) ? run : null;
    applyScrim(visible);
    focusLit.value = visible?.lit ?? null;
    focusOnePane.value = !!visible?.onePaneLit;
    focusDimmed.value = visible ? dimmedIds(items, visible.lit) : new Set();
  }));
  unwire.push(effect(() => { islands.value; activityState.value; labFocusDim.value; followFocusApp(); }));
  unwire.push(effect(() => {
    if (labFocusDim.value) return;
    labVisit++;
    // Off: nothing of it stays open, so turning it back on does not bring an old sheet or digest back.
    focusSheetOpen.value = false;
    focusDigestOpen.value = false;
    if (focusRun.peek()) void endFocus("lab-off");
  }));
  unwire.push(visibleInterval(() => {
    focusNow.value = Date.now();
    const run = focusRun.peek();
    if (run?.endsAt != null && Date.now() >= run.endsAt) void endFocus("time");
  }, 15_000));
}

/** Test hook: end everything without a digest and forget the last one. */
export function resetFocusDimForTest(): void {
  endSequence++;
  for (const u of unwire) u();
  unwire = [];
  wired = false;
  if (endTimer) clearTimeout(endTimer);
  endTimer = null;
  setToastGate(null, "focusdim");
  focusRun.value = null;
  focusDimActive.value = false;
  focusHeldRequests.value = new Set();
  focusLit.value = null;
  focusOnePane.value = false;
  focusDimmed.value = new Set();
  focusLog.value = [];
  focusDigest.value = null;
  focusDigestOpen.value = false;
  focusSheetOpen.value = false;
  focusPrefs.value = parsePrefs(null);
  dropped = 0; lastInputAt = null; seen = new Set(); lastIsland = "";
  applyScrim(null);
}
