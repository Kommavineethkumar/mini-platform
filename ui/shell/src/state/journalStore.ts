// Journal, the shell's side: records what is on screen (room switches, arrangement changes, views opening, the titles the
// panes publish) while the Journal lab is on, and the actions an entry offers. The pure model is state/journal.ts.
//
// Storage: on this device only. `localStorage["mini.journal.v1." + workspace]` for the entries and the Not this rules,
// written 600 ms after the last change and followed across windows with the `storage` event; the device preferences
// (Keep my entries, how long kept entries last) in `localStorage["mini.journal.prefs.v1"]`. Nothing is sent anywhere.
import { batch, computed, effect, signal } from "@preact/signals";
import { announce } from "./announce";
import {
  KEEP_LADDER, asItWasPlan, clearJournal, entryColumns, dissolve, draft, draftAgain, emptyJournal, keepEntry, noteText, notThis, parseJournal, parsePrefs, redoPane, sameArrangement, serializeJournal,
  setKeepAll, setKeepFor, snapshotOf, tapeMomentFor, undoNotThis, unkeepEntry, type AsItWasPlan, type JournalEntry, type JournalPane, type JournalPrefs, type JournalState, type KeepDays,
} from "./journal";
import { addressLabel, momentToSaved, type TapeMoment } from "./deskTape";
import { tapeRecord } from "./deskTapeStore";
import { BROWSER_APP, labJournal } from "./labs";
import { CORE, columnSlots, type Mode, type ShellLayout } from "./layout";
import { openUrl } from "./openUrl";
import { pageTitle } from "./pages";
import { currentRoom, currentRoomId, enterRoom, leaveRoom, roomEntries, roomsState } from "./roomsStore";
import { bundleEnv, bundleLayout, savedLayoutFor } from "./savedLayouts";
import { appName } from "./sidebar";
import { activeWorkspaceId, appById, focusedId, isAuxiliaryWindow, itemTitle, layout, maxPanes, openCore, openView, replaceLayout, toast, undoLayoutStep } from "./store";

export const JOURNAL_KEY = "mini.journal.v1";
export const PREFS_KEY = "mini.journal.prefs.v1";
/** A moment is drafted once the screen has been still this long. */
export const SETTLE_MS = 1500;
export const SAVE_DELAY = 600;
export const UNDO_MS = 10_000;
export const NOTES_APP = "dev.mini.notes";
/** Notes' "Save to Notes" sheet (apps/notes/manifest.json view `capture`). */
export const CAPTURE_VIEW = "capture";

const local = typeof localStorage === "undefined" ? undefined : localStorage;
export const journalKey = (ws: string) => `${JOURNAL_KEY}.${ws || "default"}`;
const MINI = typeof window === "undefined" ? undefined : (window as unknown as { __MINI__?: { platform?: string } }).__MINI__;
/** "this Mac" on macOS, "this computer" elsewhere. */
export const deviceWord = () => (MINI?.platform === "macos" ? "this Mac" : "this computer");

/** A read let something go (drafts from before midnight, kept lines out of time): the stored copy still holds it. */
let droppedOnRead = false;
function read(ws: string): JournalState {
  try {
    const stored = parseJournal(local?.getItem(journalKey(ws)) ?? null);
    const kept = dissolve(stored, Date.now());
    if (kept !== stored) droppedOnRead = true;
    return kept;
  } catch { return emptyJournal(); }
}
function readPrefs(): JournalPrefs {
  try { return parsePrefs(local?.getItem(PREFS_KEY) ?? null); } catch { return parsePrefs(null); }
}

// ---------------------------------------------------------------- signals

let loadedWs = activeWorkspaceId.peek();
export const journal = signal<JournalState>(read(loadedWs));
export const journalPrefs = signal<JournalPrefs>(readPrefs());
/** Newest first. */
export const journalEntries = computed(() => journal.value.entries);
/** The entry last acted on, lit in the list. */
export const journalLit = signal<string | null>(null);

// ---------------------------------------------------------------- persistence

let writeTimer: ReturnType<typeof setTimeout> | undefined;
let writeWs = loadedWs;
export function flushJournal() {
  if (!writeTimer) return;
  clearTimeout(writeTimer);
  writeTimer = undefined;
  try { local?.setItem(journalKey(writeWs), serializeJournal(journal.peek())); } catch { /* private mode or full: the journal keeps working in memory */ }
}
function commit(next: JournalState) {
  if (next === journal.peek()) return;
  journal.value = next;
  writeWs = loadedWs;
  if (!writeTimer) writeTimer = setTimeout(flushJournal, SAVE_DELAY);
}
/** Drafts dissolve at midnight on the device too, even when the app was closed over midnight or the lab is off: write back what a read let go. */
function persistDropped() {
  if (!droppedOnRead) return;
  droppedOnRead = false;
  writeWs = loadedWs;
  if (!writeTimer) writeTimer = setTimeout(flushJournal, SAVE_DELAY);
}
persistDropped();
function savePrefs(next: JournalPrefs) {
  journalPrefs.value = next;
  try { local?.setItem(PREFS_KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (e) => {
    if (e.key === journalKey(loadedWs)) journal.value = read(loadedWs);
    else if (e.key === PREFS_KEY) journalPrefs.value = readPrefs();
  });
  window.addEventListener("pagehide", flushJournal);
}

effect(() => {
  const ws = activeWorkspaceId.value;
  if (ws === loadedWs) return;
  flushJournal();
  loadedWs = ws;
  batch(() => { journal.value = read(ws); journalLit.value = null; });
  persistDropped();
});

// ---------------------------------------------------------------- recording

/** The name a pane's app or core page goes by. */
const paneAppName = (appId: string, viewId: string) => (appId === CORE ? pageTitle(viewId) : appName(appId));
let settleTimer: ReturnType<typeof setTimeout> | undefined;

/** Draft from what is on screen now. Only the window in front writes, like Rooms, so two windows do not interleave. */
export function settleJournal(now = Date.now()) {
  settleTimer = undefined;
  if (!labJournal.peek()) return;
  if (typeof document !== "undefined" && (document.visibilityState === "hidden" || !document.hasFocus())) return;
  const room = currentRoom.peek();
  const snap = snapshotOf(layout.peek(), roomEntries.peek(), {
    maxCols: maxPanes.peek() as Mode, now, appName: paneAppName, paneTitle: (i) => itemTitle(i).title, focusedId: focusedId.peek(),
    room: room ? { id: room.id, name: room.name } : null,
  });
  commit(draft(dissolve(journal.peek(), now), snap, journalPrefs.peek()));
}
/** Let drafts go at midnight and kept lines when their time is up, even when nothing on screen changes. */
export function tidyJournal(now = Date.now()) { commit(dissolve(journal.peek(), now)); }

let stopRecording: (() => void) | null = null;
function startRecording(): () => void {
  const stop = effect(() => {
    // Any change to the arrangement, the focus, the room or what the panes show (titles, addresses).
    void layout.value; void focusedId.value; void roomEntries.value; void currentRoomId.value;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(settleJournal, SETTLE_MS);
  });
  const tick = typeof window === "undefined" ? undefined : setInterval(() => tidyJournal(), 60_000);
  return () => { stop(); clearInterval(tick); clearTimeout(settleTimer); settleTimer = undefined; };
}
// Records only while the lab is on, and never in the palette, menu bar or island windows.
effect(() => {
  const on = labJournal.value && !isAuxiliaryWindow;
  if (on && !stopRecording) stopRecording = startRecording();
  else if (!on && stopRecording) { stopRecording(); stopRecording = null; }
});

// ---------------------------------------------------------------- actions

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const entryOf = (id: string): JournalEntry | undefined => journal.peek().entries.find((e) => e.id === id);
const what = (e: JournalEntry) => e.roomName || e.sentence;

/**
 * Reopen: put that moment back. A room comes back through Rooms (its arrangement, panes and tabs as the room keeps them);
 * a loose arrangement is rebuilt from the apps it had, the views already open moved rather than reopened, and a new
 * Browser pane given the address it showed. One undo step.
 */
export function reopenEntry(id: string): boolean {
  const e = entryOf(id);
  if (!e || e.kind === "gap") return false;
  journalLit.value = id;
  if (e.roomId && roomsState.peek().rooms.some((r) => r.id === e.roomId)) {
    const ok = enterRoom(e.roomId);
    // Entering a room shows it as it is now, not as the entry saw it (a room keeps one arrangement). Say so when the two
    // differ, rather than claiming the past layout came back.
    if (ok) announce(`Reopened ${e.roomName || "the room"}${sameViews(e) ? "" : `, as it is now. It has changed since ${clock(e.at)}`}`);
    return ok;
  }
  if (!e.layout) return false;
  const before = layout.peek();
  const r = bundleLayout(before, e.layout, bundleEnv());
  if (r.layout === before) { toast("Nothing from that moment can be opened here.", { icon: "warn" }); return false; }
  replaceLayout(withAddresses(before, r.layout, e), [], r.focus);
  const n = e.panes.filter((p) => !p.dock).length;
  announce(`Reopened the ${clock(e.at)} entry, ${n} ${n === 1 ? "pane" : "panes"}`);
  if (r.skipped.length) toast(`${r.skipped.map(appName).join(", ")} ${r.skipped.length === 1 ? "isn't" : "aren't"} installed here. Opened the rest.`, { icon: "warn" });
  return true;
}
/** Whether the screen shows the same views, in the same columns, as the entry recorded (titles and sizes aside). */
function sameViews(e: JournalEntry): boolean {
  const l = layout.peek();
  const now = columnSlots(l).filter(Boolean).map((i) => `${i!.appId}/${i!.viewId}`);
  const then = e.panes.filter((p) => !p.dock).map((p) => `${p.app}/${p.view}`);
  return now.length === then.length && now.every((k, i) => k === then[i]);
}
/** A Browser pane the reopen had to open fresh is given the address it showed (matched by the column it stood in). */
function withAddresses(before: ShellLayout, next: ShellLayout, e: JournalEntry): ShellLayout {
  const had = new Set(before.items.map((i) => i.id));
  const slots = columnSlots(next);
  const fresh = new Map<string, string>();
  for (const { pane: p, col } of entryColumns(e)) {
    const it = col === null ? null : slots[col];
    if (it && !had.has(it.id) && p.address && it.appId === p.app && it.appId === BROWSER_APP) fresh.set(it.id, p.address);
  }
  if (!fresh.size) return next;
  return { ...next, items: next.items.map((i) => (fresh.has(i.id) ? { ...i, params: { url: fresh.get(i.id) } } : i)) };
}

// ---------------------------------------------------------------- reopen as it was

/** What Reopen as it was would draw on for an entry: its room now, and the Tape's moment for that time (only while Tape is on). */
function asItWasSources(e: JournalEntry): { moment: TapeMoment | null; room: AsItWasRoom } {
  const moment = tapeMomentFor(e, tapeRecord().moments, activeWorkspaceId.peek());
  if (!e.roomName) return { moment, room: null };
  const r = e.roomId ? roomsState.peek().rooms.find((x) => x.id === e.roomId) : undefined;
  return { moment, room: r ? { name: r.name, state: e.layout && sameArrangement(r.layout, e.layout) ? "same" : "changed", id: r.id } : { name: e.roomName, state: "gone" } };
}
type AsItWasRoom = { name: string; state: "same" | "changed" | "gone"; id?: string } | null;

/**
 * The plain line Reopen as it was shows before anything happens: what opens and what cannot be restored. Null for a gap or
 * an entry that no longer exists. Reading it changes nothing.
 */
export function asItWasFor(id: string): AsItWasPlan | null {
  const e = entryOf(id);
  if (!e || e.kind === "gap") return null;
  const { moment, room } = asItWasSources(e);
  const env = bundleEnv();
  const items = layout.peek().items;
  return asItWasPlan(e, {
    fromTape: !!moment,
    blankCols: moment?.panes.filter((p) => p.blank).map((p) => p.col) ?? [],
    blankDock: !!moment?.dock?.blank,
    installed: (app, view) => app === CORE || env.available(app, view),
    onScreen: (app, view) => items.some((i) => i.appId === app && i.viewId === view),
    room, clock, addressLabel,
  });
}

/**
 * Reopen as it was, on the person's press: the desk as it stood at that entry, in one undo step. A room that still keeps
 * that arrangement is entered. Otherwise the arrangement goes back through Desk Tape's restore path (`savedLayoutFor`, then
 * `replaceLayout`, which records the undo step): from the Tape's moment when Tape kept one, else from the entry, with a
 * Browser pane that opens fresh given the address it showed. The room on screen is left first so its autosave keeps it as it
 * was, and no room is rewritten. Private panes stay empty and private tabs are never reopened: neither the entry nor the
 * tape holds them. Views already open are moved, not reloaded; the views it does not use are parked, not closed.
 */
export function reopenAsItWas(id: string): boolean {
  const e = entryOf(id);
  const plan = asItWasFor(id);
  if (!e || !plan) return false;
  journalLit.value = id;
  if (!plan.ok) { toast(plan.opens, { icon: "warn" }); return false; }
  const { moment, room } = asItWasSources(e);
  if (plan.via === "room" && room?.id) {
    const was = layout.peek();
    const ok = enterRoom(room.id);
    if (ok && layout.peek() === was) { announce(`${room.name} is already as it was at ${clock(e.at)}`); return true; }
    if (ok) toast(`Reopened ${room.name} as it was at ${clock(e.at)}.`, { icon: "check", action: "Undo", ttl: UNDO_MS, onAction: () => { void undoLayoutStep(); } });
    return ok;
  }
  const saved = moment ? momentToSaved(moment) : e.layout;
  if (!saved) { toast(`Nothing from the ${clock(e.at)} desk can be opened here.`, { icon: "warn" }); return false; }
  const before = layout.peek();
  const r = savedLayoutFor(before, saved, bundleEnv());
  if (r.layout === before) { toast(`Nothing from the ${clock(e.at)} desk can be opened here.`, { icon: "warn" }); return false; }
  if (currentRoomId.peek()) leaveRoom();
  replaceLayout(withAddresses(before, r.layout, e), [], r.focus);
  const left = r.skipped.length ? ` ${r.skipped.map(appName).join(", ")} ${r.skipped.length === 1 ? "isn't" : "aren't"} installed here.` : "";
  toast(`Reopened the desk as it was at ${clock(e.at)}.${left}`, { icon: r.skipped.length ? "warn" : "check", action: "Undo", ttl: UNDO_MS, onAction: () => { void undoLayoutStep(); } });
  return true;
}

/** Redo: repeat the step. The pane's address opens again (in the Browser), or its app's view when it had none. */
export function redoEntry(id: string): boolean {
  const e = entryOf(id);
  const p = e && e.kind !== "gap" ? redoPane(e) : null;
  if (!e || !p) return false;
  journalLit.value = id;
  if (p.address) {
    if (!openUrl(p.address, p.app === BROWSER_APP ? p.app : undefined)) return false;
    toast(`Opened “${p.title || p.address}” again.`, { private: true, icon: "check" });
    return true;
  }
  const ok = p.app === CORE ? (openCore(p.view), true) : openView({ appId: p.app, viewId: p.view }) !== null;
  if (ok) toast(`Opened ${p.appName} again.`, { icon: "check" });
  return ok;
}

/** Everything: open one plain row, its address when it has one (the Browser for a Browser pane), else its app's view. */
export function openJournalPane(p: JournalPane): boolean {
  if (p.address) return openUrl(p.address, p.app === BROWSER_APP ? p.app : undefined);
  if (p.app !== CORE) return openView({ appId: p.app, viewId: p.view }) !== null;
  openCore(p.view);
  return true;
}

async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
/**
 * Into a note: the entry quoted with its links. Into the Notes app when it is installed: its "Save to Notes" sheet opens with
 * the entry (view `capture`), where the person picks a new or existing note and presses Save, as with every other "Save to
 * Notes"; nothing is saved before that. Otherwise copied as text to paste anywhere.
 */
export async function entryIntoNote(id: string): Promise<"note" | "pending" | "copied" | "failed"> {
  const e = entryOf(id);
  if (!e || e.kind === "gap") return "failed";
  journalLit.value = id;
  const text = noteText(e, clock);
  const notes = appById.peek().get(NOTES_APP);
  if (notes && notes.enabled !== false) {
    // `quoted`: the entry is already a quote with its links under it, kept as it is.
    const capture = { title: `What was on screen at ${clock(e.at)}`, selection: text, quoted: true, app: "Journal" };
    if (openView({ appId: NOTES_APP, viewId: CAPTURE_VIEW, slot: "pane", params: { capture } }) !== null) return "note";
  }
  if (await copy(text)) { toast(`Copied the ${clock(e.at)} entry with its links. Paste it into a note.`, { icon: "copy" }); return "copied"; }
  toast("Mini could not copy that entry.", { icon: "warn" });
  return "failed";
}

/** Toast actions can outlive the workspace that created them. */
function journalUndo(action: () => void): () => void {
  const ws = loadedWs;
  return () => {
    if (ws !== loadedWs || ws !== activeWorkspaceId.peek()) {
      toast("That Undo belongs to a different workspace.", { icon: "warn" });
      return;
    }
    action();
  };
}

/** Keep: on this device for the chosen time, with an Undo. */
export function keepJournalEntry(id: string): boolean {
  const before = journal.peek();
  const keptAt = Date.now();
  commit(keepEntry(before, id, journalPrefs.peek(), keptAt));
  if (journal.peek() === before) return false;
  journalLit.value = id;
  const days = journalPrefs.peek().keepFor;
  toast(`Kept on ${deviceWord()} for ${daysWord(days)}. Nothing in the Journal leaves ${deviceWord()}.`, {
    action: "Undo", ttl: UNDO_MS, icon: "check", onAction: journalUndo(() => {
      const current = entryOf(id);
      if (current?.state !== "kept" || current.keptBy !== "you" || current.keptAt !== keptAt) {
        toast("That entry has changed since. Mini left it as it is.", { icon: "warn" });
        return;
      }
      commit(unkeepEntry(journal.peek(), id));
      announce("Back to a draft. It dissolves at midnight");
    }),
  });
  return true;
}

/** Not this: the entry goes and Mini stops drafting about its room, with an Undo for ten seconds. */
export function notThisEntry(id: string): boolean {
  const r = notThis(journal.peek(), id, Date.now());
  if (!r.removed) return false;
  commit(r.state);
  if (journalLit.peek() === id) journalLit.value = null;
  const name = r.rule?.name ?? r.removed.roomName;
  toast(name ? `Removed. Mini won't draft about ${name} until you press Draft again.` : "Removed.", { private: true,
    action: "Undo", ttl: UNDO_MS, icon: "trash",
    onAction: journalUndo(() => { commit(undoNotThis(journal.peek(), r.removed!, r.index, r.rule)); announce(name ? `The entry is back and Mini may draft about ${name} again` : "The entry is back"); }),
  });
  return true;
}

/** Draft again about a room or arrangement. */
export function draftAgainAbout(key: string) {
  const q = journal.peek().quiet.find((x) => x.key === key);
  commit(draftAgain(journal.peek(), key));
  if (q) announce(`Mini may draft about ${q.name} again`);
}

/** Keep my entries (off by default). */
export function setKeepMyEntries(on: boolean) {
  const prefs = { ...journalPrefs.peek(), keepAll: on };
  savePrefs(prefs);
  commit(setKeepAll(journal.peek(), on, prefs, Date.now()));
  announce(on ? `Keep my entries is on. Every draft is kept for ${daysWord(prefs.keepFor)}. Private windows still record nothing` : "Keep my entries is off. Drafts dissolve at midnight unless you press Keep");
}

/** How long kept entries last: 1, 7 or 30 days. */
export function setKeptFor(days: KeepDays) {
  if (!KEEP_LADDER.includes(days)) return;
  savePrefs({ ...journalPrefs.peek(), keepFor: days });
  commit(setKeepFor(journal.peek(), days));
  announce(`Kept entries now last ${daysWord(days)} on ${deviceWord()}`);
}

/** Forget the whole journal of this workspace (drafts, kept lines and rules), with an Undo. */
export function forgetJournal(): boolean {
  const before = journal.peek();
  if (!before.entries.length && !before.quiet.length) return false;
  const cleared = clearJournal();
  commit(cleared);
  flushJournal();
  toast("Forgot the journal.", { action: "Undo", ttl: UNDO_MS, icon: "trash", onAction: journalUndo(() => {
    if (journal.peek() !== cleared) {
      toast("The journal has changed since. Mini left it as it is.", { icon: "warn" });
      return;
    }
    commit(before);
  }) });
  return true;
}

export const daysWord = (d: KeepDays) => (d === 1 ? "1 day" : `${d} days`);

/** Tests only. */
export function __resetJournalForTests(ws = activeWorkspaceId.peek()) {
  clearTimeout(writeTimer); writeTimer = undefined;
  clearTimeout(settleTimer); settleTimer = undefined;
  loadedWs = ws;
  batch(() => { journal.value = read(ws); journalPrefs.value = readPrefs(); journalLit.value = null; });
  droppedOnRead = false;
}
