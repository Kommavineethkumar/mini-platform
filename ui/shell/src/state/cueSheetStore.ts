// Cue sheet (labs.cuesheet), the shell's side; the model is state/cueSheet.ts. One sheet per Room, kept on this device
// (`localStorage["mini.cuesheet.v1." + workspace]`, keyed by room id), for the person's own desk.
//
// What a press does, and nothing more:
//   - Next cue / Previous cue set the desk to that cue's arrangement through the shell's own one undo step (`replaceLayout`,
//     as Mise en place does), then hand the cue's objects to the views of their apps that the desk shows (`view.params`).
//     The first cue remembers the desk you had, for "Put my desk back".
//   - The scrub only shows an earlier cue (its desk as a miniature, its brief, its minutes): it never moves the live desk.
//   - Looking ahead shows which panes a cue would open, keep and park before you go to it: it never moves the desk either.
//   - The cue sheet's own key (⌘⇧G, Ctrl+Shift+G elsewhere; frame/Frame.tsx) opens the sheet, then steps to the next cue.
//   - "Hand the brief to the Agent" opens the Agent with the brief as a draft in its message box; nothing is sent.
//   - "Draft minutes with the Agent" asks Mini's agent (`agent.ask.v1`) in read mode, review, dry run: it may read, it
//     changes nothing, and its lines wait as drafts to keep, edit or drop. Never minutes on their own, never without a press.
// Following someone else's cue sheet is not built: it would need a cue broadcast to other people's Minis, which sends data
// off this device (see SHELL-IDEAS-BUILT.md).
import { batch, computed, effect, signal } from "@preact/signals";
import type { InvokeRequest, InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import {
  addCue, addDrafts, addMinute, addObject, bookKey, briefPrompt, closeSheet, cuePreview, draftLines, draftPrompt, dropDraft, dropMinute, editCue, editDraft,
  editMinute, emptySheet, forgetBefore, keepDraft, moveCue, nextIndex, objectParams, objectsOnDesk, parseBook, prevIndex, reachCue, removeCue,
  removeObject, viewShows, type Book, type Cue, type CueObject, type CuePreview, type Sheet,
} from "./cueSheet";
import { labCueSheet } from "./labs";
import { CORE, columnSlots, dockOf, type ViewItem } from "./layout";
import { pageTitle } from "./pages";
import { currentRoom } from "./roomsStore";
import { bundleLayout, bundleEnv, captureLayout, type SavedLayout } from "./savedLayouts";
import { activeWorkspaceId, appById, itemTitle, layout, layoutHistory, maxPanes, openView, replaceLayout, toast, undoLayout } from "./store";

export const AGENT_APP = "dev.mini.agent";
export const AGENT_ASK = "agent.ask.v1";
/** How long a draft from the Agent may take before the sheet stops waiting for it. */
export const DRAFT_TIMEOUT_MS = 120_000;

export interface CueDeps {
  invoke(r: InvokeRequest): Promise<InvokeResponse>;
  now(): number;
  makeId(): string;
  timeoutMs: number;
}
let seq = 0;
const realDeps: CueDeps = {
  invoke: (r) => api.invoke(r),
  now: () => Date.now(),
  makeId: () => `c${Date.now().toString(36)}${(++seq).toString(36)}${Math.random().toString(36).slice(2, 6)}`,
  timeoutMs: DRAFT_TIMEOUT_MS,
};
let deps: CueDeps = realDeps;
/** Test hook: swap the Agent call, the clock and the ids. */
export function setCueDepsForTest(d: Partial<CueDeps> | null): void { deps = d ? { ...realDeps, ...d } : realDeps; }

// ---------------------------------------------------------------- storage

const local = (): Storage | undefined => { try { return typeof localStorage === "undefined" ? undefined : localStorage; } catch { return undefined; } };
const readBook = (ws: string): Book => { try { return parseBook(local()?.getItem(bookKey(ws)) ?? null); } catch { return {}; } };

let loadedWs = activeWorkspaceId.peek();
/** Whether `cueBook` holds what is stored for `loadedWs`. Nothing is read from this device until the lab is on. */
let loaded = false;
/** The active workspace's sheets, by room id. Empty until the lab is on (wireCueSheet reads it then). */
export const cueBook = signal<Book>({});

function load(ws: string) {
  loadedWs = ws;
  loaded = true;
  cueBook.value = readBook(ws);
}

/** Said once per window: a sheet that could not be stored is only here until the window closes. */
let saidUnsaved = false;
function writeBook(b: Book) {
  try {
    local()?.setItem(bookKey(loadedWs), JSON.stringify(b));
    saidUnsaved = false;
  } catch {
    // Private mode or full: the sheet stays for this window, and the person is told it was not kept.
    if (saidUnsaved) return;
    saidUnsaved = true;
    toast("The meeting plan could not be saved on this device. It stays here until you close this window.", { icon: "warn" });
  }
}

/** Another window changed the sheets. Listened for only while the lab is on. */
const onStorage = (e: StorageEvent) => { if (e.key === bookKey(loadedWs)) cueBook.value = readBook(loadedWs); };
let listening = false;
function listen(on: boolean) {
  if (on === listening || typeof window === "undefined") return;
  listening = on;
  if (on) window.addEventListener("storage", onStorage); else window.removeEventListener("storage", onStorage);
}

// ---------------------------------------------------------------- signals

/** The panel is open (the sidebar chip, or the palette's "Open the cue sheet"). */
export const cueOpen = signal(false);
/** The stop the scrub shows, or null for live. */
export const cueScrub = signal<number | null>(null);
/** The cue the look-ahead shows (which panes it would open, before you go to it), or null. Never moves the desk. */
export const cueAhead = signal<number | null>(null);
/** The cue the panel is editing (its title, brief, desk, objects and minutes). */
export const cueSelected = signal<string | null>(null);
/** The cue whose minutes the Agent is drafting, while it does. */
export const cueDrafting = signal<string | null>(null);
/** What the last draft from the Agent came to, and the cue it was asked for: said under that cue only. */
export const cueDraftNote = signal<{ cue: string; text: string } | null>(null);

/** The room this window is in, when the lab is on and Mini is not locked. Sheets belong to rooms. */
export const cueRoom = computed(() => (labCueSheet.value && !lockedNow.value ? currentRoom.value : null));
/** That room's sheet, or null. */
export const cueSheet = computed<Sheet | null>(() => { const r = cueRoom.value; return r ? cueBook.value[r.id] ?? null : null; });
/** The cue the panel shows: the one picked, else the live one, else the first. */
export const cueShown = computed<Cue | null>(() => {
  const s = cueSheet.value;
  if (!s) return null;
  const pick = cueSelected.value;
  return s.cues.find((c) => c.id === pick) ?? (s.live !== null ? s.cues[s.live] : undefined) ?? s.cues[0] ?? null;
});

function commit(roomId: string, next: Sheet | null) {
  if (!loaded) load(loadedWs); // never write over stored sheets that were not read yet
  const cur = cueBook.peek();
  if (next === (cur[roomId] ?? null)) return;
  const b: Book = { ...cur };
  if (next) b[roomId] = next; else delete b[roomId];
  cueBook.value = b;
  writeBook(b);
}
/** Change the current room's sheet (none when the lab is off, Mini is locked or there is no room). */
function change(f: (s: Sheet, now: number) => Sheet): Sheet | null {
  const room = cueRoom.peek();
  const s = cueSheet.peek();
  if (!room || !s) return null;
  const next = f(s, deps.now());
  commit(room.id, next);
  return next;
}

// ---------------------------------------------------------------- the sheet

/** Start a sheet for the room you are in. False when there is no room (or the lab is off). */
export function startCueSheet(): boolean {
  const room = cueRoom.peek();
  if (!room) { announce("Enter a Room first: a meeting plan belongs to a Room."); return false; }
  if (!cueBook.peek()[room.id]) commit(room.id, emptySheet(room.name, deps.now()));
  return true;
}

const deskNow = (name: string): SavedLayout => captureLayout(layout.peek(), maxPanes.peek(), { id: `cue_${deps.makeId()}`.slice(0, 64), name, kind: "bundle", pinned: false, now: deps.now() });
const hasViews = (d: SavedLayout) => (d.panes?.length ?? 0) > 0 || !!d.dock?.appId;
const viewLabel = (i: Parameters<typeof itemTitle>[0]) => { const t = itemTitle(i); return t.title ? `${t.app}: ${t.title}` : t.app; };

/** A new cue at the end, arranged as the desk is now (its panes, and the objects they show). */
export function addCueFromDesk(title?: string): Cue | null {
  const s = startCueSheet() ? cueSheet.peek() : null;
  if (!s) return null;
  const name = (title ?? "").trim() || `Step ${s.cues.length + 1}`;
  const desk = deskNow(name);
  if (!hasViews(desk)) { toast("Open the panes this step needs first; the step keeps the desk as it is now.", { icon: "info" }); return null; }
  const id = deps.makeId();
  const next = change((x, now) => addCue(x, { id, title: name, desk, objects: objectsOnDesk(layout.peek().items, viewLabel) }, now));
  const cue = next?.cues.find((c) => c.id === id) ?? null;
  if (!cue) { toast("This meeting plan is full.", { icon: "warn" }); return null; }
  cueSelected.value = cue.id;
  announce(`Added ${cue.title}, arranged as your desk is now.`);
  return cue;
}

/** Keep the desk as it is now as this cue's arrangement (objects the desk shows are added). */
export function setCueDesk(id: string): boolean {
  const c = cueSheet.peek()?.cues.find((x) => x.id === id);
  if (!c) return false;
  const desk = deskNow(c.title);
  if (!hasViews(desk)) { toast("There is nothing on the desk to keep for this step.", { icon: "info" }); return false; }
  const seen = objectsOnDesk(layout.peek().items, viewLabel);
  const objects = [...c.objects, ...seen.filter((o) => !c.objects.some((x) => x.kind === o.kind && x.ref === o.ref))];
  change((s, now) => editCue(s, id, { desk, objects }, now));
  announce(`${c.title} now arranges the desk as it is.`);
  return true;
}

export const renameCue = (id: string, title: string) => { change((s, now) => editCue(s, id, { title }, now)); };
export const setCueBrief = (id: string, brief: string) => { change((s, now) => editCue(s, id, { brief }, now)); };
export const addCueObject = (id: string, o: CueObject) => { change((s, now) => addObject(s, id, o, now)); };
export const removeCueObject = (id: string, o: CueObject) => { change((s, now) => removeObject(s, id, o, now)); };
export const moveCueBy = (id: string, by: -1 | 1) => { change((s, now) => moveCue(s, id, by, now)); };

/** Take a cue out, with an Undo while nothing else changed. Its minutes stay in the list. */
export function removeCueWithUndo(id: string): boolean {
  const room = cueRoom.peek();
  const before = cueSheet.peek();
  const c = before?.cues.find((x) => x.id === id);
  if (!room || !before || !c) return false;
  const after = change((s, now) => removeCue(s, id, now));
  if (cueSelected.peek() === id) cueSelected.value = null;
  toast(`Removed ${c.title}. Its minutes stay.`, { icon: "info", action: "Undo", onAction: () => { if (cueBook.peek()[room.id] === after) commit(room.id, before); } });
  return true;
}

// ---------------------------------------------------------------- moving the meeting

/** Set the desk to a cue's arrangement, in one undo step. The number of apps left out (not installed), or null when nothing could open. */
function arrange(desk: SavedLayout): number | null {
  const now = layout.peek();
  const r = bundleLayout(now, desk, bundleEnv());
  if (r.layout === now) return null;
  replaceLayout(r.layout, [], r.focus);
  return r.skipped.length;
}

/** Hand each object to a view of its app on the desk that does not show it yet. Objects whose app is not on the desk wait in the list. */
function showObjects(objects: readonly CueObject[]): void {
  for (const o of objects) {
    const params = objectParams(o);
    if (!params) continue;
    const items = layout.peek().items;
    if (items.some((i) => viewShows(i, o))) continue;
    const view = items.find((i) => i.appId === o.app);
    if (view) openView({ appId: view.appId, viewId: view.viewId, instance: view.id, params });
  }
}

/** Make cue `i` live: arrange the desk, show its objects, keep a stop for the scrub. False when the cue cannot be set. */
export function goToCue(i: number): boolean {
  const s = cueSheet.peek();
  const room = cueRoom.peek();
  const c = s?.cues[i];
  if (!s || !room || !c) return false;
  const before = s.live === null ? deskNow("Before the meeting") : undefined;
  const skipped = arrange(c.desk);
  if (skipped === null) { toast(`Nothing on the desk for ${c.title} can open here.`, { icon: "warn" }); return false; }
  showObjects(c.objects);
  const arranged = layoutHistory.peek();
  let after: Sheet | null = null;
  batch(() => {
    after = change((x, now) => reachCue(x, i, now, before && hasViews(before) ? before : undefined));
    cueScrub.value = null;
    cueAhead.value = null;
    cueSelected.value = c.id;
  });
  const left = skipped ? ` ${skipped === 1 ? "One app is" : `${skipped} apps are`} not installed and left out.` : "";
  // Undo puts the panes and the plan back as they were, for as long as neither was moved again.
  const back = () => {
    if (layoutHistory.peek() !== arranged || cueBook.peek()[room.id] !== after) return;
    if (undoLayout()) commit(room.id, s);
  };
  const plain = `Step ${i + 1}`, said = c.title === plain ? plain : `${plain}: ${c.title}`;
  toast(`${said}${/[.?!]$/.test(said) ? "" : "."}${left}`, { icon: skipped ? "warn" : "check", action: "Undo", onAction: back });
  announce(`Step ${i + 1} of ${s.cues.length}: ${c.title}. The desk is arranged for it.${c.brief ? " Its brief for the Agent is in the meeting plan." : ""}`);
  return true;
}

/** Next cue, or close the sheet after the last one. */
export function nextCue(): boolean {
  const s = cueSheet.peek();
  if (!s || cueScrub.peek() !== null) return false;
  const n = nextIndex(s);
  if (n !== null) return goToCue(n);
  if (s.live === null) return false;
  return closeCueSheet();
}

export function prevCue(): boolean {
  const s = cueSheet.peek();
  const p = s ? prevIndex(s) : null;
  if (p === null || cueScrub.peek() !== null) return false;
  return goToCue(p);
}

/** Close the sheet: no live cue. The minutes stay; Put my desk back is offered when the desk from before is known. */
export function closeCueSheet(): boolean {
  const s = cueSheet.peek();
  if (!s || s.live === null) return false;
  change((x, now) => closeSheet(x, now));
  cueScrub.value = null;
  const back = !!cueSheet.peek()?.before;
  toast("Meeting plan closed. The minutes stay here, each line still pointing at its source.", back ? { icon: "check", action: "Put my desk back", onAction: () => { putDeskBack(); } } : { icon: "check" });
  return true;
}

/** Set the desk you had before the meeting started, in one undo step. */
export function putDeskBack(): boolean {
  const s = cueSheet.peek();
  if (!s?.before || s.live !== null) return false;
  const skipped = arrange(s.before);
  if (skipped === null) { toast("The desk from before the meeting can no longer open here.", { icon: "warn" }); return false; }
  change((x, now) => forgetBefore(x, now));
  announce("Your desk is as it was before the meeting.");
  return true;
}

/** Show stop `k` (the desk, brief and minutes as they were then), or go back to live with null. Never moves the live desk. */
export function scrubTo(k: number | null): void {
  const s = cueSheet.peek();
  if (k === null || !s || !s.stops[k]) { cueScrub.value = null; return; }
  const lastLive = s.live !== null && k === s.stops.length - 1;
  batch(() => { cueScrub.value = lastLive ? null : k; if (!lastLive) cueAhead.value = null; });
}
export const backToLive = () => { cueScrub.value = null; };

// ---------------------------------------------------------------- looking ahead

const viewName = (appId: string, viewId: string) => (appId === CORE ? pageTitle(viewId) : appById.value.get(appId)?.manifest.name ?? appId.split(".").pop() ?? appId);

/** What going to cue `i` would do to the desk as it is now: the panes it opens, keeps and parks. Null when there is no such cue. */
export function previewCue(i: number): CuePreview | null {
  const c = cueSheet.value?.cues[i];
  if (!c) return null;
  const l = layout.value;
  const dock = dockOf(l);
  const onScreen = [...columnSlots(l).filter((x): x is ViewItem => !!x), ...(dock ? [dock] : [])];
  return cuePreview(c.desk, onScreen, { available: bundleEnv().available, name: viewName, maxCols: maxPanes.value, core: CORE });
}

/** Look ahead at cue `k` (which panes it would open), or stop looking with null. Shows only; the desk does not move. */
export function lookAhead(k: number | null): void {
  const s = cueSheet.peek();
  if (k === null || !s?.cues[k]) { cueAhead.value = null; return; }
  batch(() => { cueScrub.value = null; cueAhead.value = k; });
}

/**
 * The cue sheet's key: open the sheet, and once it is open step to the next cue (after the last one, close it, as Next cue
 * does). False when nothing happened: no Room (said), a replay showing (said), or nothing to step to.
 */
export function cueKey(): boolean {
  if (!cueRoom.peek()) { startCueSheet(); return false; }
  if (!cueOpen.peek()) { if (!startCueSheet()) return false; cueOpen.value = true; return true; }
  if (cueScrub.peek() !== null) { announce("Showing an earlier step. Go back to live first."); return false; }
  const s = cueSheet.peek();
  if (!s?.cues.length) { announce("No steps yet. Arrange the desk for the first part, then add it as a step."); return false; }
  cueAhead.value = null;
  return nextCue();
}

// ---------------------------------------------------------------- minutes

export function writeMinute(cue: string, text: string, source?: CueObject | null): boolean {
  const id = deps.makeId();
  const next = change((s, now) => addMinute(s, { id, cue, text, source: source ?? null }, now));
  return !!next?.minutes.some((m) => m.id === id);
}
export const editMinuteText = (id: string, text: string) => { change((s, now) => editMinute(s, id, { text }, now)); };
export const linkMinute = (id: string, source: CueObject | null) => { change((s, now) => editMinute(s, id, { source }, now)); };
export const dropMinuteById = (id: string) => { change((s, now) => dropMinute(s, id, now)); };
export const keepDraftById = (id: string) => { change((s, now) => keepDraft(s, id, now)); };
export const editDraftById = (id: string, text: string) => { change((s, now) => editDraft(s, id, text, now)); };
export const dropDraftById = (id: string) => { change((s, now) => dropDraft(s, id, now)); };

/** Open what a minute or a cue points at: its app, at the card, sticky or note, beside what you have. */
export function openSource(o: CueObject): boolean {
  const a = appById.peek().get(o.app);
  if (!a || a.enabled === false) { toast(`${o.label} is in an app that is not installed here.`, { icon: "warn" }); return false; }
  const params = objectParams(o);
  const view = layout.peek().items.find((i) => i.appId === o.app);
  const id = view
    ? openView({ appId: o.app, viewId: view.viewId, instance: view.id, ...(params ? { params } : {}) })
    : openView({ appId: o.app, placement: "beside", ...(params ? { params } : {}) });
  if (id) announce(`Opened the source: ${o.label}.`);
  return !!id;
}

// ---------------------------------------------------------------- the Agent

const agentReady = () => { const a = appById.peek().get(AGENT_APP); return !!a && a.enabled !== false; };
const numberOf = (s: Sheet, c: Cue) => s.cues.findIndex((x) => x.id === c.id) + 1;

/** Open the Agent with this cue's brief as a draft in its message box. Nothing is sent: the person reads it and sends it, or not. */
export function handBrief(id: string): boolean {
  const s = cueSheet.peek();
  const c = s?.cues.find((x) => x.id === id);
  if (!s || !c) return false;
  if (!agentReady()) { toast("The Agent app is not installed, so there is nobody to brief.", { icon: "warn" }); return false; }
  const ok = !!openView({ appId: AGENT_APP, viewId: "panel", slot: "sidebar-panel", params: { prompt: briefPrompt(s, c, numberOf(s, c)), send: false, source: "cuesheet" } });
  if (ok) announce(`The brief for ${c.title} is in the Agent's message box. Nothing was sent.`);
  return ok;
}

const afterMs = (p: Promise<unknown>, ms: number): Promise<"timeout"> => new Promise((res) => { const t = setTimeout(() => res("timeout"), ms); void p.finally(() => clearTimeout(t)).catch(() => {}); });

/**
 * On the person's press: ask Mini's agent to draft this cue's minutes. Read mode, review, dry run: it may read what it is
 * pointed at and changes nothing. Its lines become drafts (Keep, Edit, Drop), never minutes on their own.
 */
export async function draftWithAgent(id: string): Promise<boolean> {
  const room = cueRoom.peek();
  const s = cueSheet.peek();
  const c = s?.cues.find((x) => x.id === id);
  if (!room || !s || !c || cueDrafting.peek()) return false;
  if (!agentReady()) { cueDraftNote.value = { cue: id, text: "The Agent app is not installed, so there is nobody to draft minutes." }; return false; }
  const ws = loadedWs;
  cueDrafting.value = id;
  cueDraftNote.value = null;
  // Still this workspace, the lab still on and Mini unlocked: otherwise the answer is dropped, unsaid and unkept.
  const still = () => labCueSheet.peek() && !lockedNow.peek() && loaded && loadedWs === ws;
  const say = (t: string) => { if (!still()) return; cueDraftNote.value = { cue: id, text: t }; announce(t); };
  try {
    const call = deps.invoke({ action: AGENT_ASK, input: { prompt: draftPrompt(s, c, numberOf(s, c), s.minutes), mode: "read", interactionMode: "review", dryRun: true } });
    const r = await Promise.race([call, afterMs(call, deps.timeoutMs)]);
    if (!still()) return false;
    if (r === "timeout") { say("The Agent is taking too long. Try again, or write the minutes yourself."); return false; }
    if (r.status === "pending") { say("The Agent is waiting for your approval in Requests."); return false; }
    if (r.status !== "ok") { say(r.error?.message ?? "The Agent could not draft minutes."); return false; }
    const out = (r.output ?? {}) as { text?: unknown; status?: unknown };
    const text = typeof out.text === "string" ? out.text : "";
    // The sheet may have changed (or the person left the room) while the Agent read: the drafts go to the cue it was asked about.
    const cur = cueBook.peek()[room.id];
    const lines = cur && out.status !== "error" ? draftLines(text, cur.cues.find((x) => x.id === id)?.objects ?? []) : [];
    if (!cur || !lines.length) { say(out.status === "error" ? (text.trim() || "The Agent could not draft minutes.") : "The Agent gave no lines to keep."); return false; }
    commit(room.id, addDrafts(cur, id, lines, deps.now(), deps.makeId));
    say(`The Agent drafted ${lines.length === 1 ? "one line" : `${lines.length} lines`} for ${c.title}. Keep, edit or drop each one.`);
    return true;
  } catch (e) {
    say(e instanceof Error && e.message ? e.message : "The Agent could not draft minutes.");
    return false;
  } finally {
    cueDrafting.value = null;
  }
}

// ---------------------------------------------------------------- wiring

let wired = false;
let wiredRoom: string | null = null;
let stops: (() => void)[] = [];
/** Follow the workspace (its sheets) and the lab (off or locked closes the panel and the scrub). Idempotent. */
export function wireCueSheet(): void {
  if (wired) return;
  wired = true;
  stops = [
    // Off: nothing is read from this device and nothing listens. The stored sheets stay where they are, for when it is on again.
    effect(() => {
      const ws = activeWorkspaceId.value;
      const on = labCueSheet.value;
      listen(on);
      if (!on) {
        loaded = false;
        batch(() => { cueDraftNote.value = null; cueSelected.value = null; cueAhead.value = null; });
        return;
      }
      if (loaded && ws === loadedWs) return;
      batch(() => { load(ws); cueScrub.value = null; cueAhead.value = null; cueSelected.value = null; cueDraftNote.value = null; });
    }),
    // The panel, the scrub and the picked cue belong to one room: leaving it (or the lab off, or a lock) lets go of them.
    effect(() => {
      const id = cueRoom.value?.id ?? null;
      if (id === wiredRoom) return;
      wiredRoom = id;
      batch(() => { if (!id) cueOpen.value = false; cueScrub.value = null; cueAhead.value = null; cueSelected.value = null; });
    }),
    // A stop that is no longer there (another window began a new meeting) is not shown: back to live.
    effect(() => {
      const k = cueScrub.value;
      if (k !== null && !cueSheet.value?.stops[k]) cueScrub.value = null;
    }),
  ];
}

/** Test hook. */
export function __resetCueSheetForTests(ws = activeWorkspaceId.peek()): void {
  for (const s of stops) s();
  stops = [];
  wired = false;
  wiredRoom = null;
  listen(false);
  saidUnsaved = false;
  deps = realDeps;
  batch(() => {
    load(ws);
    cueOpen.value = false;
    cueScrub.value = null;
    cueAhead.value = null;
    cueSelected.value = null;
    cueDrafting.value = null;
    cueDraftNote.value = null;
  });
}
