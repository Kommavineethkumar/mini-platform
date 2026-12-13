// Half-remembered, the shell's side (pure logic in state/layoutRecall.ts). Only while the lab switch `labRecall`
// (core setting labs.recall) is on: a layout that has stood for `RECALL_DWELL_MS` is noted in a dated record kept in
// this device's localStorage (90 days, capped), search reads it (frame/recallCommands.ts), and "Bring back this layout"
// applies it through the same path as a saved layout (`replaceLayout`, which records an undo step first). With the lab
// off nothing is recorded, read or searched, and the 20-step undo (state/layoutHistory.ts) is untouched either way.
import { effect, signal } from "@preact/signals";
import { api } from "../api/client";
import { coreLabsFrom, labRecall } from "./labs";
import type { ShellLayout, ViewItem } from "./layout";
import {
  NOT_IT_KEY, RECALL_DWELL_MS, RECALL_KEY, RECALL_TITLES_KEY, captureRecall, stripRecallTitles, emptyRecall, forgetRecallSig, markNotIt, unforgetRecall, noteRecall, parseNotIt, parseRecall, pruneRecall, recallApps, recallParams as recallParamsOf, recallToSaved,
  recallWhen, touchRecall, type NotItMark, type NotItMarks, type RecallEntry, type RecallRecord, type RecallView, type RecallWhere,
} from "./layoutRecall";
import { PREVIEW } from "./packPreview";
import { thingLabel } from "./recallBeside";
import { blocks, leftOutPhrase, listed, mayNeedCheck, presenceMessage, recallPresence, type Presence } from "./recallCheck";
import { recallSubset, viewsOf } from "./recallMatch";
import { forgetThing, keepsThing, sameThing, unforgetThing } from "./recallForgetThing";
import { THING_NOT_IT_KEY, keepThingMarksIn, parseThingNotIt, thingPrintOfKey } from "./recallThingNotIt";
import { withNotItMark } from "./recallTakeBack";
import { browsedOnScreen, clearBrowsedIn, type BrowsingCleared } from "./recallBrowsingCleared";
import { currentRoom } from "./roomsStore";
import { bundleEnv, savedLayoutFor } from "./savedLayouts";
import { activeWorkspaceId, appById, contexts, focusView, focusedId, isRuntimeWindow, itemTitle, layout, maxPanes, newItemId, openView, recordLayout, replaceLayout, titles, toast, undoLayout, undoLayoutStep } from "./store";
import { lockedPanes } from "./paneLocks";
import { orderedWorkspaces } from "./workspaceStepModel";

function read(): RecallRecord {
  try { const v = localStorage.getItem(RECALL_KEY); return v ? parseRecall(JSON.parse(v)) : emptyRecall; } catch { return emptyRecall; }
}
/** False when the store refused the write, so what was there before is still there. */
function write(r: RecallRecord): boolean {
  if (PREVIEW) return true; // a pack preview shares the person's origin and never writes what they did
  try {
    if (r.entries.length) localStorage.setItem(RECALL_KEY, JSON.stringify(r));
    else localStorage.removeItem(RECALL_KEY);
    return true;
  } catch { return false; /* private mode or full: kept for this session */ }
}
/**
 * Write a record that has just had its titles taken out. If the store refuses it (full), the copy on this device would
 * still hold them, so that copy is deleted: this window keeps the layouts until it closes, and no title stays behind.
 */
function writeBare(r: RecallRecord): void {
  if (write(r) || PREVIEW) return;
  try { localStorage.removeItem(RECALL_KEY); } catch { /* a store that refuses everything kept nothing */ }
}

/** The record, loaded the first time the lab is on (empty until then, so nothing is read with the lab off). */
export const layoutRecall = signal<RecallRecord>(emptyRecall);
let loaded = false;
function ensureLoaded(now: number) {
  if (loaded) return;
  loaded = true;
  const r = read();
  // Titles left in storage while "Keep titles too" is off (turned off in another window, or a hand-edited store) are dropped.
  const bare = keepRecallTitles() ? r : stripRecallTitles(r);
  const p = pruneRecall(bare, now);
  layoutRecall.value = p;
  if (bare !== r) writeBare(p); else if (p !== r) write(p);
}
function commit(r: RecallRecord) {
  if (r === layoutRecall.peek()) return;
  layoutRecall.value = r;
  write(r);
}

/** The record search may read: empty while the lab is off. */
export function recallRecord(now = Date.now()): RecallRecord {
  if (!labRecall.peek()) return emptyRecall;
  ensureLoaded(now);
  return layoutRecall.peek();
}

/** The name an app has now, else the one it had when the layout was recorded. */
export const recallAppName = (appId: string, recorded: string) => appById.peek().get(appId)?.manifest.name ?? recorded;

function where(): RecallWhere {
  const ws = activeWorkspaceId.peek();
  const name = orderedWorkspaces(contexts.peek()).find((w) => w.context.workspace === ws)?.label;
  const room = currentRoom.peek()?.name;
  return { workspace: ws, ...(name ? { workspaceName: name } : {}), ...(room ? { room } : {}) };
}
let seq = 0;
const newId = (now: number) => `rc_${now.toString(36)}${(++seq).toString(36)}`;
function capture(l: ShellLayout, now: number): RecallEntry | null {
  // Only the title the app itself reported for the view (never a page's text), and only with "Keep titles too" on.
  const title = keepRecallTitles() ? (i: ViewItem) => titles.peek()[i.id]?.title : undefined;
  return captureRecall(l, { maxCols: maxPanes.peek(), now, where: where(), name: (i) => itemTitle(i).app, id: newId(now), who: true, ...(title ? { title } : {}) });
}

// ------------------------------------------------------------------ "Keep titles too" (Settings › Privacy)

/**
 * Whether the layout record also keeps the title each view showed, so "the Atlas notes" can be found by its name. A choice
 * on this device, off until the person turns it on; it changes nothing while the lab is off.
 */
export const recallTitlesOn = signal(false);
let titlesRead = false;
export function keepRecallTitles(): boolean {
  if (!titlesRead) {
    titlesRead = true;
    try { recallTitlesOn.value = localStorage.getItem(RECALL_TITLES_KEY) === "1"; } catch { recallTitlesOn.value = false; }
  }
  return recallTitlesOn.peek();
}
/**
 * The person's press on "Keep titles too". On: titles are kept from the next layout that stands. Off: no more are kept
 * and every title already in the record on this device is taken out now (the apps, places and times stay).
 */
export function setKeepRecallTitles(on: boolean, now = Date.now()): void {
  titlesRead = true;
  recallTitlesOn.value = on;
  if (!PREVIEW) {
    try { if (on) localStorage.setItem(RECALL_TITLES_KEY, "1"); else localStorage.removeItem(RECALL_TITLES_KEY); } catch { /* kept for this session */ }
  }
  if (on) return;
  // Read the stored record even with the lab off, so turning this off always leaves no title behind.
  const r = loaded ? layoutRecall.peek() : pruneRecall(read(), now);
  const bare = stripRecallTitles(r);
  if (bare === r) return;
  if (loaded) layoutRecall.value = bare;
  writeBare(bare);
}

/** How many kept layouts hold at least one title, for the Privacy page. */
export const titledLayouts = (r: RecallRecord): number => r.entries.filter((e) => e.panes.some((p) => p.title) || !!e.dock?.title).length;

/**
 * How many layouts are kept on this device, for the data receipt (state/receiptSources.ts). Read even with the lab off: the
 * receipt says what is kept, and a record left from before the lab was turned off is still kept until it is forgotten. Read
 * only: with the lab off nothing is loaded, recorded or searched.
 */
export function keptLayouts(now = Date.now()): readonly RecallEntry[] {
  if (labRecall.peek()) return recallRecord(now).entries;
  return pruneRecall(read(), now).entries;
}


// ------------------------------------------------------------------ "Not it" (the clue form)

/** Layouts marked "Not it" in the clue form, by signature: they rank lower in later searches. Read only with the lab on. */
export const recallNotIt = signal<NotItMarks>({});
let notItLoaded = false;
function ensureNotIt() {
  if (notItLoaded) return;
  notItLoaded = true;
  try { const v = localStorage.getItem(NOT_IT_KEY); recallNotIt.value = v ? parseNotIt(JSON.parse(v), layoutRecall.peek()) : {}; } catch { recallNotIt.value = {}; }
}
/** The "Not it" marks search may read: none while the lab is off. */
export function notItMarks(now = Date.now()): NotItMarks {
  if (!labRecall.peek()) return {};
  ensureLoaded(now);
  ensureNotIt();
  return recallNotIt.peek();
}
/** "Not it" on a result of the clue form: remembered on this device so the layout ranks lower next time. */
export function noteNotIt(sig: string, now = Date.now()): void {
  if (!labRecall.peek()) return;
  const next = markNotIt(notItMarks(now), sig, now);
  recallNotIt.value = next;
  if (PREVIEW) return;
  try { localStorage.setItem(NOT_IT_KEY, JSON.stringify(next)); } catch { /* kept for this session */ }
}

// ------------------------------------------------------------------ "Not it" on a thing (state/recallThingNotIt.ts)

/** Things said "Not it" in the sketch or on a typed "Open again" row, by fingerprint: they rank lower in later searches. */
export const recallThingNotIt = signal<NotItMarks>({});
let thingNotItLoaded = false;
function ensureThingNotIt() {
  if (thingNotItLoaded) return;
  thingNotItLoaded = true;
  try { const v = localStorage.getItem(THING_NOT_IT_KEY); recallThingNotIt.value = v ? parseThingNotIt(JSON.parse(v), layoutRecall.peek()) : {}; } catch { recallThingNotIt.value = {}; }
}
function writeThingNotIt(m: NotItMarks) {
  recallThingNotIt.value = m;
  if (PREVIEW) return;
  try {
    if (Object.keys(m).length) localStorage.setItem(THING_NOT_IT_KEY, JSON.stringify(m));
    else localStorage.removeItem(THING_NOT_IT_KEY);
  } catch { /* kept for this session */ }
}
/** The "Not it" marks on things search may read: none while the lab is off. */
export function thingNotItMarks(now = Date.now()): NotItMarks {
  if (!labRecall.peek()) return {};
  ensureLoaded(now);
  ensureThingNotIt();
  return recallThingNotIt.peek();
}
/**
 * "Not it" on a thing (`SketchHit.key`), the person's press in the sketch or on a typed "Open again" row: remembered on this
 * device by the thing's fingerprint, so it ranks lower next time. Only for a thing the record holds; nothing with the lab off.
 */
export function noteThingNotIt(key: string, now = Date.now()): void {
  if (!labRecall.peek()) return;
  const marks = thingNotItMarks(now);
  const next = keepThingMarksIn(markNotIt(marks, thingPrintOfKey(key), now), layoutRecall.peek());
  if (next !== marks) writeThingNotIt(next);
}
/** After a forget: drop the marks of things no record holds now. What was dropped, so Undo can put it back. */
function dropGoneThingMarks(now: number): NotItMarks | undefined {
  const marks = thingNotItMarks(now);
  const kept = keepThingMarksIn(marks, layoutRecall.peek());
  if (kept === marks) return undefined;
  writeThingNotIt(kept);
  return Object.fromEntries(Object.entries(marks).filter(([k]) => !(k in kept)));
}
/** Undo on a forget: the dropped marks come back for things the record holds again. */
function restoreThingMarks(gone: NotItMarks | undefined, now: number): void {
  if (!gone) return;
  const next = keepThingMarksIn({ ...thingNotItMarks(now), ...gone }, layoutRecall.peek());
  if (next !== recallThingNotIt.peek()) writeThingNotIt(next);
}

// ------------------------------------------------------------------ take back a "Not it" (state/recallTakeBack.ts)

/** The "Not it" mark on the layout with signature `sig`, if any (none with the lab off). */
export const layoutNotItMark = (sig: string, now = Date.now()): NotItMark | undefined => notItMarks(now)[sig];
/**
 * Set the layout's "Not it" mark to `mark`, or take it off with undefined: the person's Take back, or Undo on a Not it or a
 * Take back. Only for a layout the record still holds; nothing with the lab off. Only this device's mark changes.
 */
export function setLayoutNotItMark(sig: string, mark: NotItMark | undefined, now = Date.now()): void {
  if (!labRecall.peek()) return;
  const marks = notItMarks(now);
  if (mark && !layoutRecall.peek().entries.some((e) => e.sig === sig)) return;
  const next = withNotItMark(marks, sig, mark);
  if (next !== marks) writeNotIt(next);
}
/** The "Not it" mark on the thing with sketch key `key`, if any (none with the lab off). */
export const thingNotItMark = (key: string, now = Date.now()): NotItMark | undefined => thingNotItMarks(now)[thingPrintOfKey(key)];
/** The same for a thing (`SketchHit.key`), kept by its fingerprint, only while the record holds it. */
export function setThingNotItMark(key: string, mark: NotItMark | undefined, now = Date.now()): void {
  if (!labRecall.peek()) return;
  const marks = thingNotItMarks(now);
  const next = keepThingMarksIn(withNotItMark(marks, thingPrintOfKey(key), mark), layoutRecall.peek());
  if (next !== marks) writeThingNotIt(next);
}

/** Forget every recorded layout on this device (and every "Not it" mark, on layouts and on things). Cannot be undone. */
export function forgetLayoutHistory(): void {
  loaded = true;
  notItLoaded = true;
  thingNotItLoaded = true;
  layoutRecall.value = emptyRecall;
  recallNotIt.value = {};
  recallThingNotIt.value = {};
  try { localStorage.removeItem(RECALL_KEY); localStorage.removeItem(NOT_IT_KEY); localStorage.removeItem(THING_NOT_IT_KEY); } catch { /* nothing stored */ }
  standing = null;
  forgottenSig = null;
  forgottenThing = null;
  clearedOnScreen = [];
}

/** What one "Forget" took out, held only by the form that asked, so its Undo can put it back. */
export interface ForgottenLayout { sig: string; gone: readonly RecallEntry[]; mark?: NotItMark; /** Not it marks on things only this layout held. */ thingMarks?: NotItMarks }

/**
 * The layout whose kept times were just forgotten. While it is still the layout on screen it is not noted again; it is
 * cleared once another layout has stood long enough to be noted, so having it again later is recorded as usual.
 */
let forgottenSig: string | null = null;

function writeNotIt(m: NotItMarks) {
  recallNotIt.value = m;
  if (PREVIEW) return;
  try {
    if (Object.keys(m).length) localStorage.setItem(NOT_IT_KEY, JSON.stringify(m));
    else localStorage.removeItem(NOT_IT_KEY);
  } catch { /* kept for this session */ }
}

/**
 * "Forget" on a result in Layouts I had (the person's press): take every kept time of the layout with signature `sig` out
 * of the record on this device, with its "Not it" mark. Null with the lab off or when nothing is kept for it. If the store
 * refuses the smaller record, the stored copy is deleted rather than left holding what was forgotten (as Keep titles too
 * does). Nothing is fetched or sent.
 */
export function forgetRecalledLayout(sig: string, now = Date.now()): ForgottenLayout | null {
  if (!labRecall.peek()) return null;
  ensureLoaded(now);
  const { record, gone } = forgetRecallSig(layoutRecall.peek(), sig);
  if (!gone.length) return null;
  const marks = notItMarks(now);
  const mark = marks[sig];
  layoutRecall.value = record;
  writeBare(record);
  if (mark) { const { [sig]: _m, ...rest } = marks; writeNotIt(rest); }
  const thingMarks = dropGoneThingMarks(now);
  forgottenSig = sig;
  return { sig, gone, ...(mark ? { mark } : {}), ...(thingMarks ? { thingMarks } : {}) };
}

/** Undo on a forget, while the form that forgot it is still open. False with the lab off or when nothing came back. */
export function unforgetRecalledLayout(f: ForgottenLayout, now = Date.now()): boolean {
  if (!labRecall.peek()) return false;
  ensureLoaded(now);
  const before = layoutRecall.peek();
  const next = unforgetRecall(before, f.gone, now);
  if (forgottenSig === f.sig) forgottenSig = null;
  if (next === before) return false;
  commit(next);
  if (f.mark) writeNotIt({ ...notItMarks(now), [f.sig]: f.mark });
  restoreThingMarks(f.thingMarks, now);
  return true;
}

// ------------------------------------------------------------------ a browsing-data clear (state/recallBrowsingCleared.ts)

/**
 * Browsed views on screen when browsing data was deleted: while a layout holding them stands, it is noted with only their
 * apps there, as a thing just forgotten is; cleared once a layout without them has been noted. Memory only.
 */
let clearedOnScreen: RecallView[] = [];

/**
 * Delete browsing data reached the host (Settings › Privacy, or the data receipt's Forget on browsing): take every web
 * address and page title kept in the layouts of that range out of the record on this device (`clearBrowsedIn`). It only takes
 * away, so it runs whether or not the lab is on, reading the stored record when this window has not loaded it, as turning Keep
 * titles too off does; a store that refuses the smaller record has its copy deleted. Answers how many views were stripped.
 * Nothing is fetched or sent, and nothing can be undone, like the clear itself.
 */
export function forgetBrowsedLayouts(c: BrowsingCleared, now = Date.now()): number {
  if (labRecall.peek()) ensureLoaded(now);
  const r = loaded ? layoutRecall.peek() : pruneRecall(read(), now);
  const { record, views } = clearBrowsedIn(r, c);
  if (views) {
    if (loaded) layoutRecall.value = record;
    writeBare(record);
    if (labRecall.peek()) dropGoneThingMarks(now);
  }
  // The layout standing now still shows what the clear covered: not noted again with it while it stays.
  if (standing && labRecall.peek()) {
    const held = browsedOnScreen(capture(standing.l, standing.since), c);
    if (held.length) clearedOnScreen = held;
  }
  return views;
}

// ------------------------------------------------------------------ forget this thing (round fifty-three)

/** What one "Forget" on a thing in the sketch took out, held only by the sketch that asked, so its Undo can put it back. */
export interface ForgottenThing { target: RecallView; before: readonly RecallEntry[]; views: number; /** Its Not it marks (and any other thing's the forget took). */ thingMarks?: NotItMarks }

/**
 * The thing just forgotten: while a layout holding it is still on screen, that layout is noted with the thing stripped to
 * its app; cleared once a layout without it has been noted, so opening it again later is recorded as usual. Memory only.
 */
let forgottenThing: RecallView | null = null;

/**
 * "Forget" on a result in the sketch (the person's press): view `index` of entry `id` is taken out of every layout kept on
 * this device that held the same thing (state/recallForgetThing.ts); those layouts stay, with only the app in its place.
 * Null with the lab off, when the entry is gone, or when the view kept nothing beyond its app. If the store refuses the
 * smaller record, the stored copy is deleted rather than left holding what was forgotten. Nothing is fetched or sent.
 */
export function forgetRecalledThing(id: string, index: number, now = Date.now()): ForgottenThing | null {
  if (!labRecall.peek()) return null;
  ensureLoaded(now);
  const e = layoutRecall.peek().entries.find((x) => x.id === id);
  const v = e ? viewsOf(e)[index] : undefined;
  if (!v || !keepsThing(v)) return null;
  const target: RecallView = { appId: v.appId, viewId: v.viewId, app: v.app, ...(v.params ? { params: { ...v.params } } : {}), ...(v.title ? { title: v.title } : {}) };
  const { record, before, views } = forgetThing(layoutRecall.peek(), target);
  if (!before.length) return null;
  layoutRecall.value = record;
  writeBare(record);
  const thingMarks = dropGoneThingMarks(now);
  forgottenThing = target;
  return { target, before, views, ...(thingMarks ? { thingMarks } : {}) };
}

/** Undo on a forgotten thing, while the sketch that forgot it is still open. False with the lab off or when nothing came back. */
export function unforgetRecalledThing(f: ForgottenThing, now = Date.now()): boolean {
  if (!labRecall.peek()) return false;
  ensureLoaded(now);
  if (forgottenThing && sameThing(forgottenThing, f.target)) forgottenThing = null;
  const before = layoutRecall.peek();
  const next = unforgetThing(before, f.before, now);
  if (next === before) return false;
  commit(next);
  restoreThingMarks(f.thingMarks, now);
  return true;
}

/**
 * "Bring back this layout": apply recorded entry `id` the way a saved layout is applied (`savedLayoutFor`, then
 * `replaceLayout`, which records an undo step so Undo layout change returns to what was on screen). Views whose app is
 * no longer installed are skipped and said so. False when the entry is gone or nothing of it can open here.
 *
 * `picks` ("Restore these" in the clue form) brings back only those views, numbered as `viewsOf` numbers them (columns left
 * to right, then the dock), closed up left to right at their remembered widths, through the same undoable path.
 */
export function restoreRecalled(id: string, now = Date.now(), picks?: readonly number[], presence?: readonly Presence[], why?: string): boolean {
  const whole = recallRecord(now).entries.find((x) => x.id === id);
  if (!whole) { toast("That layout is no longer in your layout history.", { icon: "warn" }); return false; }
  // Is it still there? (`withRecallPresence`): a pane whose note or file is gone, in Trash or kept in another workspace is
  // left out and named, never opened empty.
  const views = viewsOf(whole);
  const asked = picks ?? views.map((_, i) => i);
  const out = presence ? asked.filter((i) => blocks(presence[i])) : [];
  const gone = out.map((i) => leftOutPhrase(views[i] as (typeof views)[number], (presence as NonNullable<typeof presence>)[i] as NonNullable<typeof presence>[number], whole));
  const keep = out.length ? asked.filter((i) => !out.includes(i)) : picks;
  if (keep && !keep.length && out.length) { toast(`Nothing ${picks ? "you picked" : "in that layout"} can be opened again: ${listed(gone)}.`, { icon: "warn" }); return false; }
  const e = keep ? recallSubset(whole, keep) : whole;
  if (!e) { toast("Pick at least one pane to bring back.", { icon: "warn" }); return false; }
  const r = savedLayoutFor(layout.peek(), recallToSaved(e), bundleEnv());
  if (r.layout === layout.peek()) { toast("Nothing in that layout can be opened here.", { icon: "warn" }); return false; }
  replaceLayout(r.layout, r.closed, r.focus);
  const left = r.skipped.length ? ` ${r.skipped.length === 1 ? "One app is" : `${r.skipped.length} apps are`} not installed and ${r.skipped.length === 1 ? "was" : "were"} left out.` : "";
  const part = e !== whole ? ` (${e.panes.length + (e.dock ? 1 : 0)} of ${whole.panes.length + (whole.dock ? 1 : 0)} panes)` : "";
  const lost = gone.length ? ` Left out: ${listed(gone)}.` : "";
  // `why`: the sentence saying which clues it fit (state/recallWhy.ts), the same words its result showed.
  toast(`Brought back ${recallApps(e, recallAppName)}${part} from ${recallWhen(e.at, now).replace(/^(Today|Yesterday)/, (m) => m.toLowerCase())}.${why ? ` ${why}` : ""}${left}${lost}`, { icon: r.skipped.length || gone.length ? "warn" : "check", action: "Undo", onAction: () => { void undoLayoutStep(); } });
  return true;
}

/** Where a recalled thing opens: beside the pane you are in (a new column), or here, in that pane's place. */
export type RecallOpenWhere = "beside" | "here";

/**
 * "Things I had" (state/recallBeside.ts): open one recorded view again, the thing found by what stood beside it. It opens
 * as a new view beside the pane you are in (its kept site, note or file path; never page text), after an undo step, so
 * "Undo" on the toast puts the panes back as they were. The same thing already on screen is only focused. False when the
 * entry or its app is gone.
 *
 * `where` "here" (the hub's "the answer reopens in the pane you are in"; Open here, or Shift+Return): it takes the place of
 * the focused column instead, at that column's width. The view it replaces is closed like any replaced view (its frame is
 * kept alive for a while) and Undo on the toast brings it back. A pane lent to you view only, the dock, or no focused
 * column at all is never replaced: the thing opens beside, and the toast says why when you asked for here.
 */
export function openRecalledThing(id: string, index: number, now = Date.now(), presence?: readonly Presence[], where: RecallOpenWhere = "beside", fit?: string): boolean {
  const e = recallRecord(now).entries.find((x) => x.id === id);
  const v = e ? viewsOf(e)[index] : undefined;
  if (!e || !v) { toast("That is no longer in your layout history.", { icon: "warn" }); return false; }
  const stale = presence?.[index];
  const why = stale ? presenceMessage(v, stale, e, recallAppName(v.appId, v.app)) : null;
  if (why) { toast(why, { icon: "warn" }); return false; }
  const label = thingLabel(v, recallAppName);
  if (!appById.peek().get(v.appId)?.enabled) { toast(`${label} can't be opened here: its app is not installed.`, { icon: "warn" }); return false; }
  const same = JSON.stringify(v.params ?? {});
  const open = layout.peek().items.find((i) => i.appId === v.appId && i.viewId === v.viewId && JSON.stringify(recallParamsOf(i) ?? {}) === same);
  if (open) { focusView(open.id); toast(`${label} is already open.`, { icon: "check" }); return true; }
  const when = recallWhen(e.until, now).replace(/^(Today|Yesterday)/, (m) => m.toLowerCase());
  let instead = "";
  if (where === "here") {
    const r = replaceFocused(v);
    if (r.ok) {
      toast(`Opened ${label} here, in place of ${r.replaced}, from ${when}.${fit ? ` ${fit}` : ""}`, { icon: "check", action: "Undo", onAction: () => { void undoLayoutStep(); } });
      return true;
    }
    instead = ` ${r.why}`;
  }
  const before = layout.peek();
  recordLayout();
  const opened = openView({ appId: v.appId, viewId: v.viewId, ...(v.params ? { params: { ...v.params } } : {}), placement: "beside", newInstance: true });
  // Nothing changed on screen (it opened in a window of its own, or not at all): take back the undo step just added.
  if (layout.peek() === before) { undoLayout(); return !!opened; }
  // `fit`: the sentence saying which clues it fit (state/recallWhy.ts), the same words its result showed.
  toast(`Opened ${label}, from ${when}.${fit ? ` ${fit}` : ""}${instead}`, { icon: "check", action: "Undo", onAction: () => { void undoLayoutStep(); } });
  return true;
}

/**
 * Put view `v` in the focused column's place, through `replaceLayout` (an undo step first; the replaced view is closed like
 * any replaced view, so its frame is parked and Undo brings it back). Refused, with the reason the toast gives, when no
 * column has the focus, the focus is in the dock, the column is lent to you view only, or the app has no such view.
 */
function replaceFocused(v: RecallView): { ok: true; replaced: string } | { ok: false; why: string } {
  const l = layout.peek();
  const target = l.items.find((i) => i.id === focusedId.peek() && i.slot === "pane");
  if (!target) return { ok: false, why: "No pane had the focus, so it opened beside." };
  if (lockedPanes.peek().has(target.id)) return { ok: false, why: "The pane you are in is lent to you view only, so it opened beside it." };
  const app = appById.peek().get(v.appId);
  if (!app?.manifest.views.some((x) => x.id === v.viewId)) return { ok: false, why: "That view can't take a pane's place, so it opened beside." };
  const item: ViewItem = {
    id: newItemId(), appId: v.appId, viewId: v.viewId, slot: "pane",
    ...(target.col !== undefined ? { col: target.col } : {}), ...(target.size !== undefined ? { size: target.size } : {}),
    ...(v.params ? { params: { ...v.params } } : {}),
  };
  const replaced = itemTitle(target).app || target.appId;
  replaceLayout({ ...l, items: l.items.map((i) => (i === target ? item : i)) }, [target], item.id);
  return { ok: true, replaced };
}

// ------------------------------------------------------------------ is it still there?

/**
 * Before a recalled layout or thing opens: look up each kept note, Editor file and Files folder of entry `id` (only the views
 * numbered `indexes`, else all) through its own app's read-only action in the workspace in front (state/recallCheck.ts), then
 * call `run` with where each stands, numbered as `viewsOf` numbers them. A layout with nothing to check runs at once, as
 * before. When the lab was switched off or the workspace changed while the apps answered, nothing opens and the toast says so.
 * A check that cannot run leaves that view "unknown", and it opens as before.
 */
export function withRecallPresence(id: string, indexes: readonly number[] | undefined, run: (presence?: readonly Presence[]) => void, now = Date.now()): void {
  const e = recallRecord(now).entries.find((x) => x.id === id);
  const views = e ? viewsOf(e) : [];
  const want = new Set(indexes ?? views.map((_, i) => i));
  if (!e || !views.some((v, i) => want.has(i) && mayNeedCheck(v))) { run(); return; }
  const ctx = contexts.peek()?.active;
  const ws = ctx?.workspace ?? "";
  void (async () => {
    let presence: Presence[];
    try {
      const actions = await api.actions();
      const asked = views.filter((v, i) => want.has(i) && mayNeedCheck(v));
      const found = await recallPresence(asked, e.workspace, { actions, invoke: api.invoke, ...(ctx ? { context: ctx } : {}) });
      presence = views.map((v) => { const k = asked.indexOf(v); return k >= 0 ? (found[k] ?? "unknown") : "unknown"; });
    } catch { presence = views.map(() => "unknown"); }
    if (!labRecall.peek()) return;
    if ((contexts.peek()?.active?.workspace ?? "") !== ws) { toast("The workspace changed before that opened. Ask again here.", { icon: "warn" }); return; }
    run(presence);
  })();
}

// ------------------------------------------------------------------ recording

/** The layout on screen now and since when, while the lab is on (main window only). */
let standing: { l: ShellLayout; since: number; sig: string | null } | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

function stop() { if (timer !== undefined) clearTimeout(timer); timer = undefined; }

/** The layout `l` came on screen at `now` (or the lab was switched on). */
function onLayout(on: boolean, l: ShellLayout, now: number) {
  stop();
  if (!on) { standing = null; return; }
  ensureLoaded(now);
  // The layout that just left: if it was recorded, its entry now ends here.
  if (standing?.sig) commit(touchRecall(layoutRecall.peek(), standing.sig, now));
  const cur = { l, since: now, sig: null as string | null };
  standing = cur;
  timer = setTimeout(() => {
    timer = undefined;
    if (standing !== cur || !labRecall.peek()) return;
    const t = Date.now();
    const e = capture(cur.l, cur.since);
    if (!e) return;
    // Just forgotten and still on screen: not noted again. Another layout noted clears it.
    if (e.sig === forgottenSig) return;
    forgottenSig = null;
    // A thing just forgotten and still on screen: this layout is noted with only its app there. A layout without it clears that.
    let noted = e;
    if (forgottenThing) {
      const f = forgetThing({ entries: [e] }, forgottenThing);
      if (f.before.length) noted = f.record.entries[0] ?? e;
      else forgottenThing = null;
    }
    // Browsing data deleted while this layout stood: noted without the sites it showed then, until a layout without them stands.
    if (clearedOnScreen.length) {
      let r: RecallRecord = { entries: [noted] };
      for (const v of clearedOnScreen) r = forgetThing(r, v).record;
      const stripped = r.entries[0] ?? noted;
      if (stripped === noted) clearedOnScreen = [];
      noted = stripped;
    }
    cur.sig = noted.sig;
    commit(noteRecall(layoutRecall.peek(), noted, t));
  }, RECALL_DWELL_MS);
}

let dispose: (() => void) | null = null;
/**
 * Follow the layout while the lab is on. Idempotent; returns a function that stops following (tests). Runtime windows
 * (one pane torn off into its own window) are not recorded: the main window's layout is the one people remember.
 */
export function wireLayoutRecall(): () => void {
  if (dispose) return dispose;
  if (isRuntimeWindow) return () => {};
  const off = effect(() => {
    const on = labRecall.value;
    const l = layout.value;
    void activeWorkspaceId.value; // a workspace switch is a new place even when the arrangement matches
    onLayout(on, l, Date.now());
  });
  const onStorage = (e: StorageEvent) => {
    // A key of null is the whole storage cleared (or forgotten) in another window: everything is re-read from scratch.
    const all = e.key === null;
    // "Keep titles too" changed in another window: read again when next needed.
    if (all || e.key === RECALL_TITLES_KEY) titlesRead = false;
    if (!labRecall.peek()) {
      // Lab off: read nothing now; whatever this window held is dropped so it is read afresh if the lab is turned back on.
      if (loaded && (all || e.key === RECALL_KEY)) { loaded = false; layoutRecall.value = emptyRecall; }
      if (notItLoaded && (all || e.key === NOT_IT_KEY)) { notItLoaded = false; recallNotIt.value = {}; }
      if (thingNotItLoaded && (all || e.key === THING_NOT_IT_KEY)) { thingNotItLoaded = false; recallThingNotIt.value = {}; }
      return;
    }
    if ((all || e.key === RECALL_KEY) && loaded) {
      const prev = layoutRecall.peek();
      const next = keepRecallTitles() ? read() : stripRecallTitles(read());
      layoutRecall.value = next;
      heedForgetElsewhere(prev, next);
    }
    // "Not it" said in the floating palette (a window of its own on the same device) ranks lower here too.
    if ((all || e.key === NOT_IT_KEY) && notItLoaded) { notItLoaded = false; ensureNotIt(); }
    // A thing said Not it in the floating palette, or a forget that dropped its mark there, reads afresh here too.
    if ((all || e.key === THING_NOT_IT_KEY || e.key === RECALL_KEY) && thingNotItLoaded) { thingNotItLoaded = false; ensureThingNotIt(); }
  };
  if (typeof window !== "undefined") window.addEventListener("storage", onStorage);
  dispose = () => {
    off();
    stop();
    standing = null;
    if (typeof window !== "undefined") window.removeEventListener("storage", onStorage);
    dispose = null;
  };
  return dispose;
}

/**
 * Another window (the floating palette, or a second main window) forgot a layout or a thing, or undid that: the record this
 * window re-read from storage says so. A layout still on screen here that was forgotten there is not noted again while it
 * stays, and a forgotten thing still on screen is noted with only its app, as if the Forget had been pressed here. An Undo
 * there (the layout or thing is kept again) lifts that. Only the two records are compared; nothing is fetched or sent.
 */
function heedForgetElsewhere(prev: RecallRecord, next: RecallRecord): void {
  const has = (r: RecallRecord, sig: string) => r.entries.some((x) => x.sig === sig);
  if (forgottenSig && has(next, forgottenSig)) forgottenSig = null;
  if (standing) {
    // The layout on screen: its noted signature, or the one it will be noted under once it has stood long enough.
    const sig = standing.sig ?? capture(standing.l, standing.since)?.sig ?? null;
    if (sig && has(prev, sig) && !has(next, sig)) forgottenSig = sig;
  }
  if (forgottenThing) {
    const t = forgottenThing;
    if (next.entries.some((x) => viewsOf(x).some((v) => sameThing(v, t)))) forgottenThing = null;
  }
  const before = new Map(prev.entries.map((x) => [x.id, x]));
  for (const x of next.entries) {
    const was = before.get(x.id);
    if (!was) continue;
    const now = viewsOf(x);
    const lost = viewsOf(was).find((v, k) => keepsThing(v) && now[k] && now[k].appId === v.appId && !keepsThing(now[k]));
    if (lost) { forgottenThing = { appId: lost.appId, viewId: lost.viewId, app: lost.app, ...(lost.params ? { params: { ...lost.params } } : {}), ...(lost.title ? { title: lost.title } : {}) }; break; }
  }
}

/**
 * Read the record again from this device's storage, for a window that does not record (the floating palette) just before
 * it forgets or puts back, so it never writes over layouts the main window noted since it was shown. Lab off: nothing.
 */
export function rereadRecall(now = Date.now()): void {
  if (!labRecall.peek()) return;
  loaded = false;
  notItLoaded = false;
  thingNotItLoaded = false;
  ensureLoaded(now);
  ensureNotIt();
  ensureThingNotIt();
}

// ------------------------------------------------------------------ the floating palette

/**
 * The floating palette (`?palette=1`, a window of its own that stays alive while hidden) neither records nor follows
 * every lab: each time it is shown it reads the `labs.recall` switch from the core settings and the record and "Not it"
 * marks again from this device's storage, which the main window keeps current. Resolves once read; a failed read leaves
 * the switch as it was (off at start).
 */
let refreshSeq = 0;
export async function refreshRecallForFloating(now = Date.now()): Promise<void> {
  const mine = ++refreshSeq;
  try {
    const on = coreLabsFrom((await api.coreSettings()) as Record<string, unknown>).recall === true;
    // A newer refresh started while this one waited (shown, hidden, shown again): its answer is the fresh one.
    if (mine !== refreshSeq) return;
    labRecall.value = on;
  }
  catch { /* offline or an older host: the switch stays as it is */ }
  if (mine !== refreshSeq) return;
  loaded = false;
  notItLoaded = false;
  thingNotItLoaded = false;
  titlesRead = false;
  if (labRecall.peek()) { ensureLoaded(now); ensureNotIt(); ensureThingNotIt(); }
}

/** Tests: forget what this module holds in memory (not localStorage). */
export function __resetRecallForTests(): void {
  titlesRead = false;
  recallTitlesOn.value = false;
  dispose?.();
  stop();
  standing = null;
  forgottenSig = null;
  forgottenThing = null;
  clearedOnScreen = [];
  loaded = false;
  notItLoaded = false;
  thingNotItLoaded = false;
  layoutRecall.value = emptyRecall;
  recallNotIt.value = {};
  recallThingNotIt.value = {};
}
