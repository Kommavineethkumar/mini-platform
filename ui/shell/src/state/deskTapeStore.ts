// Desk Tape, the shell's side (pure logic in state/deskTape.ts). Only while the lab switch `labTape` (core setting
// labs.tape) is on: a desk that has stood for `TAPE_DWELL_MS` is noted as a moment in a dated record kept in this
// device's localStorage (30 days, capped), Rewind the desk (frame/DeskTape.tsx) scrubs it, Tape (frame/sidebar/Tape.tsx)
// shows it as a film, and "Put the desk back like this" applies a moment through the saved-layout path (`replaceLayout`,
// which records one undo step first). With the lab off nothing is recorded, shown or followed: the desk is not read at all.
// A film kept from before stays in localStorage (a switch is not a delete), is still pruned to its 30 days when Mini
// starts, and can be forgotten from Settings, Privacy and data.
//
// This is its own record, not Half-remembered's (labs.recall): Tape keeps each pane's address and has a shorter retention
// and a blank for private, locked and Presenting panes, so it cannot share that 90-day record. It reuses Half-remembered's
// capture, privacy rules and restore path (state/layoutRecall.ts), and the 20-step undo is untouched.
import { effect, signal } from "@preact/signals";
import { rowIsPrivate, sidebarRowsPrivate } from "@mini/types";
import { lockedNow, presenting } from "./audience";
import {
  TAPE_DWELL_MS, TAPE_KEY, captureMoment, emptyTape, forgetBetween, forgetSpan, momentApps, momentToSaved, momentWhen, noteMoment, parseTape, pruneTape, restorable, touchMoment,
  type PaneFacts, type TapeMoment, type TapeRecord,
} from "./deskTape";
import { labTape } from "./labs";
import type { RecallWhere } from "./layoutRecall";
import { recallAppName } from "./layoutRecallStore";
import { CORE, type ShellLayout, type ViewItem } from "./layout";
import { PREVIEW } from "./packPreview";
import { currentRoom } from "./roomsStore";
import { bundleEnv, savedLayoutFor } from "./savedLayouts";
import { entries, setSidebarLayout, sidebarLayout } from "./sidebar";
import type { SbEntry, SidebarLayout } from "./sidebarModel";
import { activeWorkspaceId, appById, contexts, isRuntimeWindow, itemTitle, layout, maxPanes, replaceLayout, toast, undoLayoutStep } from "./store";
import { orderedWorkspaces } from "./workspaceStepModel";

function read(): TapeRecord {
  try { const v = localStorage.getItem(TAPE_KEY); return v ? parseTape(JSON.parse(v)) : emptyTape; } catch { return emptyTape; }
}
/** False when the film could not be stored (private mode or a full disk): it then lives only in this session. */
function write(t: TapeRecord): boolean {
  if (PREVIEW) return true; // a pack preview shares the person's origin and never writes what they did
  try {
    if (t.moments.length) localStorage.setItem(TAPE_KEY, JSON.stringify(t));
    else localStorage.removeItem(TAPE_KEY);
    return true;
  } catch { return false; }
}
let saveWarned = false;

/** The tape, loaded the first time the lab is on (what is stored is not shown with the lab off: `tapeRecord` is empty then). */
export const deskTape = signal<TapeRecord>(emptyTape);
/** The moment the panes show as a diagram (Tape's hover or pressed frame); null shows the live desk. */
export const tapePreview = signal<string | null>(null);
/** Rewind the desk is open. */
export const rewindOpen = signal(false);
/** The moment Rewind the desk's scrubber is on while it is open; null on "The desk now" or while it is closed. */
export const rewindPick = signal<string | null>(null);

let loaded = false;
function ensureLoaded(now: number) {
  if (loaded) return;
  loaded = true;
  const t = read();
  const p = pruneTape(t, now);
  deskTape.value = p;
  if (p !== t) write(p);
}
function commit(t: TapeRecord) {
  if (t === deskTape.peek()) return;
  deskTape.value = t;
  if (write(t)) { saveWarned = false; return; }
  if (saveWarned) return;
  saveWarned = true;
  toast("Mini couldn't keep the desk history on this computer, so it will be gone when you close Mini.", { icon: "warn" });
}

/** Drop what is past its 30 days from what is stored, whether or not the lab is on. Nothing is written when nothing is dropped. */
function sweepStored(now: number): void {
  const t = read();
  const p = pruneTape(t, now);
  if (p !== t) write(p);
}
/** How many moments a film kept on this device holds (the lab on or off): what Settings says is kept. */
export function keptTapeCount(now = Date.now()): number {
  return pruneTape(read(), now).moments.length;
}

/** The tape the surfaces may read: empty while the lab is off. */
export function tapeRecord(now = Date.now()): TapeRecord {
  if (!labTape.peek()) return emptyTape;
  ensureLoaded(now);
  commit(pruneTape(deskTape.peek(), now)); // a long session or a lab switched back on: nothing past 30 days is shown
  return deskTape.peek();
}
/** What is kept on this device whatever the lab switch says (the data receipt counts the store, not the switch). Read only, nothing is loaded or written. */
export function keptTape(now = Date.now()): TapeRecord {
  return pruneTape(loaded ? deskTape.peek() : read(), now);
}
export const tapeMoment = (id: string | null | undefined): TapeMoment | undefined => (id ? tapeRecord().moments.find((m) => m.id === id) : undefined);

// ------------------------------------------------------------------ what the shell knows of a pane

/** The pane's rows in the sidebar (as Rooms and Cairn read them), the active one first. */
function paneRows(l: ShellLayout, item: ViewItem, rows: readonly SbEntry[]): SbEntry[] {
  const sameApp = l.items.filter((i) => i.appId === item.appId).length;
  const mine = rows.filter((e) => e.appId === item.appId && (e.ownerInstance ? e.ownerInstance === item.id : sameApp === 1));
  return [...mine].sort((a, b) => Number(!!b.state?.active) - Number(!!a.state?.active));
}

/** A pane's address and privacy: from the row its app publishes. A redacted row (locked, Presenting) counts as private. */
export function paneFacts(item: ViewItem, l: ShellLayout = layout.peek(), rows: readonly SbEntry[] = entries.peek()): PaneFacts {
  if (item.appId === CORE) return {};
  const appPrivate = sidebarRowsPrivate(appById.peek().get(item.appId)?.manifest);
  const list = paneRows(l, item, rows);
  const row = list.find((e) => e.state?.active) ?? list[0];
  const priv = row ? !!row.redacted || rowIsPrivate(appPrivate, row) : appPrivate;
  return priv ? { private: true } : row?.url ? { address: row.url } : {};
}

/**
 * What the tape keeps of a pane. An app that calls all its rows private (Notes, Files, Terminal, the Agent) means their titles: which app
 * stood where is not one, so its pane stays on the tape, without an address. Only a row that is private itself (a private tab) or is
 * hidden from other eyes leaves a blank.
 */
function tapeFacts(item: ViewItem, l: ShellLayout, rows: readonly SbEntry[]): PaneFacts {
  const f = paneFacts(item, l, rows);
  if (!f.private) return f;
  const list = paneRows(l, item, rows);
  const row = list.find((e) => e.state?.active) ?? list[0];
  return row && (row.redacted || row.private === true) ? f : {};
}

function where(): RecallWhere {
  const ws = activeWorkspaceId.peek();
  const name = orderedWorkspaces(contexts.peek()).find((w) => w.context.workspace === ws)?.label;
  const room = currentRoom.peek()?.name;
  return { workspace: ws, ...(name ? { workspaceName: name } : {}), ...(room ? { room } : {}) };
}
let seq = 0;
const newId = (now: number) => `tp_${now.toString(36)}${(++seq).toString(36)}`;
function capture(l: ShellLayout, now: number, rows: readonly SbEntry[], id = newId(now)): TapeMoment | null {
  return captureMoment(l, {
    maxCols: maxPanes.peek(), now, where: where(), name: (i) => itemTitle(i).app, id,
    facts: (i) => tapeFacts(i, l, rows), blankAll: lockedNow.peek() || presenting.peek(),
  });
}

/** The desk on screen now as a moment (for the "now" end of the scrubber), or null for an empty desk. */
export function deskNow(now = Date.now()): TapeMoment | null {
  return capture(layout.peek(), now, entries.peek(), "now");
}

// ------------------------------------------------------------------ forgetting and restoring

/** "Forget this hour" (the last 60 minutes) or "Forget today" (since midnight). Cannot be undone. */
export function forgetTapeSpan(kind: "hour" | "today", now = Date.now()): number {
  const before = tapeRecord(now).moments.length;
  const [from, to] = forgetSpan(kind, now);
  commit(forgetBetween(deskTape.peek(), from, to));
  // The desk on screen now was part of that time: it is noted again only once it changes (a pending note is dropped too).
  stop();
  if (standing) standing.sig = null;
  tapePreview.value = null;
  const gone = before - deskTape.peek().moments.length;
  toast(gone ? `Deleted ${gone === 1 ? "one moment" : `${gone} moments`} from ${kind === "hour" ? "the last hour" : "today"}.` : `Nothing kept from ${kind === "hour" ? "the last hour" : "today"}.`, { icon: "check" });
  return gone;
}

/** Forget the whole tape on this device. Cannot be undone. */
export function forgetTape(): void {
  loaded = true;
  deskTape.value = emptyTape;
  try { localStorage.removeItem(TAPE_KEY); } catch { /* nothing stored */ }
  stop();
  if (standing) standing.sig = null;
  tapePreview.value = null;
}

/**
 * "Put the desk back like this": apply moment `id` the way a saved layout is applied (`savedLayoutFor`, then
 * `replaceLayout`, which records one undo step so Undo layout change returns to the desk before). Blanks stay empty;
 * views whose app is gone are skipped and said so. Pages are not reloaded. False when nothing of it can be put back.
 */
export function restoreMoment(id: string, now = Date.now()): boolean {
  const m = tapeRecord(now).moments.find((x) => x.id === id);
  if (!m) { toast("That moment is no longer kept.", { icon: "warn" }); return false; }
  if (!restorable(m)) { toast("Every pane in that moment was private, so there is nothing to put back.", { icon: "info" }); return false; }
  const r = savedLayoutFor(layout.peek(), momentToSaved(m), bundleEnv());
  if (r.layout === layout.peek()) { toast("Nothing in that moment can be opened here.", { icon: "warn" }); return false; }
  replaceLayout(r.layout, r.closed, r.focus);
  tapePreview.value = null;
  const left = r.skipped.length ? ` ${r.skipped.length === 1 ? "One app is" : `${r.skipped.length} apps are`} not installed and ${r.skipped.length === 1 ? "was" : "were"} left out.` : "";
  const when = momentWhen(m.at, now).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase());
  toast(`Put the desk back like ${when}: ${momentApps(m, recallAppName)}.${left}`, { icon: r.skipped.length ? "warn" : "check", action: "Undo last layout change", onAction: () => { void undoLayoutStep(); } });
  return true;
}

// ------------------------------------------------------------------ Tape in the sidebar, and its folded form

/** The sidebar layout Tape was opened from, so Fold to ribbon goes back to it. */
let beforeTape: SidebarLayout = "thread";
/** Unfold the ribbon: show Tape in the sidebar. */
export function openTape(): void {
  if (!labTape.peek()) return;
  const cur = sidebarLayout.peek();
  if (cur !== "tape") { beforeTape = cur; setSidebarLayout("tape", "window"); }
}
/** Fold Tape back into the time ribbon: the sidebar goes back to the layout it had. */
export function foldTape(): void {
  tapePreview.value = null;
  if (sidebarLayout.peek() === "tape") setSidebarLayout(beforeTape === "tape" ? "thread" : beforeTape, "window");
}

// ------------------------------------------------------------------ recording

/** The desk on screen now and since when, while the lab is on (main window only). `sig` is set once it is a moment. */
let standing: { draft: string; since: number; sig: string | null } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
function stop() { if (timer !== undefined) clearTimeout(timer); timer = undefined; }

/** Something on the desk may have changed (layout, an address, the workspace, locked or Presenting). */
function onDesk(on: boolean, l: ShellLayout, rows: readonly SbEntry[], now: number) {
  if (!on) { stop(); standing = null; return; }
  ensureLoaded(now);
  commit(pruneTape(deskTape.peek(), now));
  const draft = capture(l, now, rows, "draft");
  const draftSig = draft?.sig ?? "";
  if (standing && standing.draft === draftSig) return; // a title or a badge changed, not the desk
  stop();
  // The moment that just left: if it was recorded, it now ends here.
  if (standing?.sig) commit(touchMoment(deskTape.peek(), standing.sig, now));
  const cur = { draft: draftSig, since: now, sig: null as string | null };
  standing = cur;
  if (!draft) return;
  timer = setTimeout(() => {
    timer = undefined;
    if (standing !== cur || !labTape.peek()) return;
    const m = capture(layout.peek(), cur.since, entries.peek());
    if (!m || m.sig !== cur.draft) return;
    cur.sig = m.sig;
    commit(noteMoment(deskTape.peek(), m, Date.now()));
  }, TAPE_DWELL_MS);
}

let dispose: (() => void) | null = null;
/**
 * Follow the desk while the lab is on. Idempotent; returns a function that stops following (tests). Runtime windows
 * (one pane torn off into its own window) are not recorded: the main window's desk is the one on the tape.
 */
export function wireDeskTape(): () => void {
  if (dispose) return dispose;
  if (isRuntimeWindow) return () => {};
  // A film kept from before is still held to its 30 days with the lab off.
  sweepStored(Date.now());
  // With the lab off this reads nothing of the desk: only `labTape` is subscribed to, and what was running stops.
  const off = effect(() => {
    if (!labTape.value) { stop(); standing = null; return; }
    const l = layout.value;
    const rows = entries.value;
    void activeWorkspaceId.value; void presenting.value; void lockedNow.value; void currentRoom.value;
    onDesk(true, l, rows, Date.now());
  });
  const offLab = effect(() => { if (!labTape.value) { tapePreview.value = null; rewindOpen.value = false; rewindPick.value = null; } });
  // Another window's changes matter only while the lab is on; on switching it back on the film is read afresh.
  let wasOff = !labTape.peek();
  const offStorage = effect(() => {
    if (!labTape.value) { wasOff = true; return; }
    if (wasOff && loaded) { loaded = false; ensureLoaded(Date.now()); }
    wasOff = false;
    if (typeof window === "undefined") return;
    const onStorage = (e: StorageEvent) => { if (e.key === TAPE_KEY && loaded) deskTape.value = read(); };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  });
  dispose = () => {
    off(); offLab(); offStorage();
    stop();
    standing = null;
    dispose = null;
  };
  return dispose;
}

/** Tests: forget what this module holds in memory (not localStorage). */
export function __resetTapeForTests(): void {
  dispose?.();
  stop();
  standing = null;
  loaded = false;
  saveWarned = false;
  deskTape.value = emptyTape;
  tapePreview.value = null;
  rewindOpen.value = false;
  rewindPick.value = null;
  beforeTape = "thread";
}
