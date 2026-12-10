// Tab for the desk, the shell's side (labs.desktab; the model is state/deskTab.ts). Keeps the session's short log of what the
// person just did, read from the shell's own record (Recipes by doing's action tap and desk watcher in state/recdoStore.ts, not a
// recorder of its own), works out the one next move, and does it on the person's press: exactly one move per press, then stops.
//
// What it never does: keep anything beyond this window's session (memory only; turning the lab off, locking Mini or presenting
// forgets it), work in a pop-out window, suggest or run a step that sends, posts, deletes or approves anything (state/deskTab.ts
// `refusal`, checked again just before each step runs), run anything without the person's own press, or carry a value on in a
// way the person did not (no model, no guessing). An action goes through the host's ordinary action path, so its rules and
// approvals apply; a page opens in the same Browser pane through the shell's own open path.
import { computed, effect, signal } from "@preact/signals";
import { rowIsPrivate, sidebarRowsPrivate, type InvokeRequest, type InvokeResponse } from "@mini/types";
import { api } from "../api/client";
import { announce } from "./announce";
import { lockedNow, presenting } from "./audience";
import { FRESH_MS, emptyLog, findMove, logStep, moveWords, refusal, type DeskLog, type DeskStep, type DeskSuggestion } from "./deskTab";
import { labDeskTab } from "./labs";
import type { ShellLayout } from "./layout";
import { isPrivateView } from "./layoutRecall";
import { reverseOfAction, reverseOfPage, tabToClose, undoOffer, undoWords, type Reverse, type UndoOffer } from "./deskTabUndo";
import { captureAction } from "./recdo";
import { createDeskWatch, noteRecdoAction, tapActionsSeen, type ActionTap } from "./recdoStore";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { sidebarCommand } from "../frame/sidebar/commands";
import { appById, focusedId, isRuntimeWindow, layout, openView, reviewRequestId, toast, type OpenRequest } from "./store";

/** How long "Done" shows where the ghost was before the next one may appear: each move is its own press, never a run. */
export const DONE_MS = 2_500;
/** How long "Done" shows when it offers Undo: long enough to read it and press Undo (or ⌘Z), still one move per press. */
export const UNDO_MS = 8_000;
/** How long a press that stopped short says why, where the ghost was (or until the person's next step). */
export const PROBLEM_MS = 8_000;

/** The session's log of steps, newest last. In memory only. */
export const deskTabLog = signal<DeskLog>(emptyLog());
/** The next move the person pressed Esc on (its id): not offered again. A new move is a new id. */
export const deskTabIgnored = signal<string | null>(null);
/** A move is being done now (one at a time). */
export const deskTabBusy = signal(false);
/** What the last press did, shown for DONE_MS in place of the ghost. */
export const deskTabDone = signal<string | null>(null);
/** Why the last press stopped short, in plain words. */
export const deskTabProblem = signal<string | null>(null);
/** What the Done line offers for the move just finished: Undo (every step has a known reverse), or why it can't be undone. */
export const deskTabUndo = signal<UndoOffer | null>(null);
/** The Done line is about an Undo that ran ("Undone: …"), not a move. */
export const deskTabUndone = signal(false);
/** The clock the log is judged against ("just done"); moved on whenever the log changes, and once more when it goes stale. */
export const deskTabClock = signal(Date.now());

interface Deps {
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  open: (r: OpenRequest) => string | null;
  /** Close a tab Tab opened, by its sidebar row (the app's own Close tab). Resolves once the app was asked. */
  closeTab: (e: SbEntry) => Promise<unknown>;
  /** Tell the shell's record what ran (Recipes by doing and this store both hear it through the same tap). */
  noteAction: typeof noteRecdoAction;
  announce: (text: string) => void;
  toast: typeof toast;
  now: () => number;
}
const defaults: Deps = {
  invoke: (r) => api.invoke(r),
  open: (r) => openView(r),
  closeTab: (e) => sidebarCommand(e, "close"),
  noteAction: (a, i, s) => noteRecdoAction(a, i, s),
  announce: (t) => announce(t),
  toast: (t, o) => toast(t, o),
  now: () => Date.now(),
};
let deps: Deps = defaults;
/** Tests: replace what the store talks to. */
export function setDeskTabDeps(d: Partial<Deps>): void { deps = { ...defaults, ...d }; }

/** Panes the person can see: columns and the dock. */
const shownPanes = (l: ShellLayout) => l.items.filter((i) => i.slot === "pane" || i.slot === "dock");

/**
 * The lists the shell already shows, each in its order, that a value may step along: every app's sidebar rows, by address and by
 * title. A private row, a redacted one and an app whose rows are private are left out.
 */
export function listsFrom(rows: readonly SbEntry[]): string[][] {
  const byApp = new Map<string, { urls: string[]; titles: string[] }>();
  for (const r of rows) {
    if (r.redacted || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(r.appId)?.manifest), r)) continue;
    const key = `${r.appId}\u0000${r.group?.id ?? ""}`;
    const l = byApp.get(key) ?? { urls: [], titles: [] };
    if (r.url) l.urls.push(r.url);
    if (r.title) l.titles.push(r.title);
    byApp.set(key, l);
  }
  return [...byApp.values()].flatMap((l) => [l.urls, l.titles]).filter((l) => l.length > 2);
}

/**
 * The pane the next move lands in, on the desk now, or null when it cannot be done here: a page needs its own Browser pane still
 * open (and not private), an action needs a pane of its app on the desk ("panes you already used").
 */
export function landingPane(sg: DeskSuggestion, l: ShellLayout, focus: string | null): string | null {
  const panes = shownPanes(l);
  for (const s of sg.steps) {
    if (s.kind === "navigate") {
      const p = panes.find((i) => i.id === s.pane && i.appId === s.appId);
      if (!p || isPrivateView(p)) return null;
    } else if (!panes.some((i) => i.appId === s.appId)) return null;
  }
  if (sg.landsIn.pane) return sg.landsIn.pane;
  const mine = panes.filter((i) => i.appId === sg.landsIn.appId);
  return (mine.find((i) => i.id === focus) ?? mine[0])?.id ?? null;
}

/** Whether a ghost may be shown at all now. */
const wanted = computed(() => labDeskTab.value && !isRuntimeWindow && !lockedNow.value && !presenting.value);

/** The next move and the pane it lands in, or null. The ghost and the command bar show exactly this. */
export const deskTabNext = computed<{ suggestion: DeskSuggestion; pane: string } | null>(() => {
  if (!wanted.value || deskTabDone.value) return null;
  const sg = findMove(deskTabLog.value, deskTabClock.value, listsFrom(entries.value));
  if (!sg || sg.id === deskTabIgnored.value) return null;
  const pane = landingPane(sg, layout.value, focusedId.value);
  return pane ? { suggestion: sg, pane } : null;
});

// ------------------------------------------------------------------ the log

let staleTimer: ReturnType<typeof setTimeout> | undefined;
function setLog(next: DeskLog): void {
  if (next === deskTabLog.peek()) return;
  deskTabLog.value = next;
  deskTabClock.value = deps.now();
  if (staleTimer) clearTimeout(staleTimer);
  staleTimer = undefined;
  // When "just done" runs out, look again so the ghost goes by itself.
  if (next.steps.length) staleTimer = setTimeout(() => { deskTabClock.value = deps.now(); }, FRESH_MS + 50);
  // The person moved on: why the last press stopped is no longer about what is on screen.
  if (next.steps.length) clearProblem();
}

let problemTimer: ReturnType<typeof setTimeout> | undefined;
function clearProblem(): void {
  if (problemTimer) clearTimeout(problemTimer);
  problemTimer = undefined;
  deskTabProblem.value = null;
}
/** Say why the press stopped, on screen for a while: a step that did not run takes the ghost with it, and the reason must not go too. */
function showProblem(why: string): void {
  clearProblem();
  deskTabProblem.value = why;
  problemTimer = setTimeout(() => { problemTimer = undefined; deskTabProblem.value = null; }, PROBLEM_MS);
}

/** Forget the whole session's log (a step that did not finish, a secret, the lab off, a lock). */
export function forgetDeskTab(): void {
  setLog(emptyLog());
  deskTabIgnored.value = null;
  endDone();
  clearProblem();
}

/** An action the person ran, as the shell's record hands it over. A step that did not run, or that held a secret, breaks the move. */
export const onActionSeen: ActionTap = (a, input, status, at, how) => {
  if (!wanted.peek()) return;
  // Undo is for the move just finished: once the person runs something else, it has gone, and so has its Done line (Tab's own
  // steps, and an Undo's, are heard while busy).
  if (!deskTabBusy.peek() && deskTabUndo.peek()?.ok) endDone();
  // A press that asked first (the top bar's confirm step, the command bar's second press) is not one Tab may repeat without that
  // step: it breaks the move.
  if (status !== "ok" || how?.asked) { setLog(emptyLog()); return; }
  const r = captureAction(a, input, at);
  if ("left" in r) { setLog(emptyLog()); return; }
  setLog(logStep(deskTabLog.peek(), r.event));
};

const watch = createDeskWatch();
/** Compare the desk with what was seen (a page opened in a Browser pane is a step). Exported for tests; the wiring calls it. */
export function observeDeskTab(l: ShellLayout, rows: readonly SbEntry[], now = deps.now()): void {
  if (!wanted.peek()) return;
  let log = deskTabLog.peek();
  for (const ev of watch.observe(l, rows, now)) if (ev !== "private") log = logStep(log, ev);
  setLog(log);
}

// ------------------------------------------------------------------ the press

let doneTimer: ReturnType<typeof setTimeout> | undefined;
function endDone(): void {
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = undefined;
  deskTabDone.value = null;
  deskTabUndo.value = null;
  deskTabUndone.value = false;
}
function showDone(words: string, undo: UndoOffer | null, undone = false): void {
  deskTabDone.value = words;
  deskTabUndo.value = undo;
  deskTabUndone.value = undone;
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = setTimeout(endDone, undo?.ok ? UNDO_MS : DONE_MS);
}

/** What a step that ran left behind: its reverse, or why it has none. */
type Ran = { ok: true; reverse: Reverse | string } | { ok: false; why: string };

/** Run one step. Returns what it left behind when it was done, else why it stopped. */
async function runStep(s: DeskStep): Promise<Ran> {
  const no = refusal(s);
  if (no) return { ok: false, why: `Mini does not repeat that step: ${no}.` };
  if (s.kind === "navigate") {
    const pane = shownPanes(layout.peek()).find((i) => i.id === s.pane && i.appId === s.appId);
    if (!pane || isPrivateView(pane)) return { ok: false, why: "The pane it went into is no longer on the desk." };
    // Which of the app's tabs were there before, so Undo closes only the one this step opens (none, when one already showed it).
    const mine = entries.peek().filter((e) => e.appId === s.appId);
    const before = mine.some((e) => e.url === s.url) ? null : mine.map((e) => e.id);
    const id = deps.open({ appId: s.appId, viewId: pane.viewId, instance: pane.id, params: { url: s.url } });
    if (!id) return { ok: false, why: `${s.appName} could not open the page.` };
    // Logged now, in order; the desk watcher is told so it does not log the same page again when the Browser reports it.
    watch.expect(pane.id, s.url);
    setLog(logStep(deskTabLog.peek(), { ...s, at: deps.now() }));
    return { ok: true, reverse: reverseOfPage(s, before) };
  }
  // Inline rather than through runAction, so a move takes no more turns of the event loop than it did before Undo.
  if (!shownPanes(layout.peek()).some((i) => i.appId === s.appId)) return { ok: false, why: `${s.appName} is no longer on the desk.` };
  let r: InvokeResponse;
  try { r = await deps.invoke({ action: s.action, input: s.input }); }
  catch (e) { await deps.noteAction(seenOf(s), s.input, "error"); return { ok: false, why: (e as { message?: string })?.message ?? `${s.title} did not run.` }; }
  // The shell's record hears it the way it hears a run from the command bar; this store's own tap logs it from there.
  await deps.noteAction(seenOf(s), s.input, r.status);
  const out = answerOf(s, r);
  return out.ok ? { ok: true, reverse: reverseOfAction(s, out.output, appById.peek().get(s.appId)?.manifest.actions) } : out;
}

const seenOf = (s: Extract<DeskStep, { kind: "action" }>) => ({ appId: s.appId, appName: s.appName, id: s.action, title: s.title, sideEffect: s.sideEffect });

/** What an action's answer means for the press: it ran (with its output), or why it stopped (an approval waits: Review). */
function answerOf(s: Extract<DeskStep, { kind: "action" }>, r: InvokeResponse): { ok: true; output: unknown } | { ok: false; why: string } {
  if (r.status === "ok") return { ok: true, output: r.output };
  if (r.status === "pending") {
    const request = r.request;
    deps.toast(`${s.title} is waiting for your approval.`, { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = request; } });
    return { ok: false, why: `${s.title} waits for your approval, so Mini stopped there.` };
  }
  return { ok: false, why: r.error?.message ?? `${s.title} was denied.` };
}

/** Run an app action through the host's ordinary path, and tell the shell's record. Its answer when it ran, else why not. */
async function runAction(s: Extract<DeskStep, { kind: "action" }>): Promise<{ ok: true; output: unknown } | { ok: false; why: string }> {
  if (!shownPanes(layout.peek()).some((i) => i.appId === s.appId)) return { ok: false, why: `${s.appName} is no longer on the desk.` };
  let r: InvokeResponse;
  try { r = await deps.invoke({ action: s.action, input: s.input }); }
  catch (e) { await deps.noteAction(seenOf(s), s.input, "error"); return { ok: false, why: (e as { message?: string })?.message ?? `${s.title} did not run.` }; }
  await deps.noteAction(seenOf(s), s.input, r.status);
  return answerOf(s, r);
}

/**
 * The person's press (Tab, Finish, or the command bar): do the next move exactly once, step by step, and stop. Returns whether it
 * was done. A second press while one runs does nothing.
 */
export async function finishDeskTab(): Promise<boolean> {
  if (deskTabBusy.peek()) return false;
  // "Just done" is judged at the press, not at the last tick of a timer the machine may have slept through.
  deskTabClock.value = deps.now();
  const next = deskTabNext.peek();
  if (!next) return false;
  const sg = next.suggestion;
  deskTabBusy.value = true;
  clearProblem();
  try {
    const reverses: (Reverse | string)[] = [];
    for (const s of sg.steps) {
      // The lab went off, Mini locked or presenting began while a step ran: stop there, and say nothing more.
      if (!wanted.peek()) return false;
      const r = await runStep(s);
      if (!wanted.peek()) return false;
      if (!r.ok) {
        showProblem(r.why);
        deps.announce(r.why);
        return false;
      }
      reverses.push(r.reverse);
    }
    const words = moveWords(sg);
    const undo = undoOffer(reverses);
    showDone(words, undo);
    deps.announce(`Done: ${words}. Tab for the desk stopped there. ${undo.ok ? `Undo is on screen: ${undoWords(undo)}.` : `It can't be undone: ${undo.why}.`}`);
    return true;
  } finally {
    deskTabBusy.value = false;
  }
}

/**
 * The person's Undo (the Done line's button, ⌘Z while it shows, or the command bar): take the move just finished back, step by
 * step from the last, and stop. Only while the Done line offers it; each reverse is checked again just before it runs, and an
 * action's goes through the host's ordinary path, so rules and approvals apply. Returns whether all of it was taken back.
 */
export async function undoDeskTab(): Promise<boolean> {
  const offer = deskTabUndo.peek();
  if (deskTabBusy.peek() || !deskTabDone.peek() || deskTabUndone.peek() || !offer?.ok) return false;
  deskTabBusy.value = true;
  deskTabUndo.value = null;
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = undefined;
  clearProblem();
  const words = undoWords(offer);
  try {
    for (const r of offer.reverses) {
      if (!wanted.peek()) return false;
      const why = await runReverse(r);
      if (!wanted.peek()) return false;
      if (why) {
        deskTabDone.value = null;
        showProblem(`${why} Undo stopped there.`);
        deps.announce(`${why} Undo stopped there.`);
        return false;
      }
    }
    // The move was not wanted: start the log afresh, so the same move is not offered again from the steps just taken back.
    setLog(emptyLog());
    showDone(words, null, true);
    deps.announce(`Undone: ${words}.`);
    return true;
  } finally {
    deskTabBusy.value = false;
  }
}

/** Run one reverse. Null when it was done, else why it stopped. */
async function runReverse(r: Reverse): Promise<string | null> {
  if (r.kind === "action") {
    const no = refusal(r.step);
    if (no) return `Mini does not run that undo: ${no}.`;
    const ran = await runAction(r.step);
    return ran.ok ? null : ran.why;
  }
  const pane = shownPanes(layout.peek()).find((i) => i.id === r.pane && i.appId === r.appId);
  if (!pane) return "The pane the page opened in is no longer on the desk.";
  const tab = tabToClose(r, entries.peek());
  if (!tab || rowIsPrivate(sidebarRowsPrivate(appById.peek().get(r.appId)?.manifest), tab)) return `Mini could not find the tab it opened for ${r.url}, so it left it open.`;
  try { await deps.closeTab(tab); } catch (e) { return (e as { message?: string })?.message ?? `${r.appName} did not close the tab.`; }
  return null;
}

/** Esc: not this one. It is not offered again; the next new move is. */
export function ignoreDeskTab(): boolean {
  const next = deskTabNext.peek();
  if (!next) return false;
  deskTabIgnored.value = next.suggestion.id;
  deps.announce("Ignored. Mini will not offer that one again.");
  return true;
}

// ------------------------------------------------------------------ wiring

let dispose: (() => void) | null = null;
/** Listen while the lab is on (and only then); forget everything when it goes off, Mini locks or presenting starts. Idempotent. */
export function wireDeskTab(): () => void {
  if (dispose) return dispose;
  if (isRuntimeWindow) return () => {};
  let offTap: (() => void) | null = null;
  // A ghost changes what Tab does, so its arrival is said aloud, once per move.
  let said: string | null = null;
  const offSay = effect(() => {
    const sg = deskTabNext.value?.suggestion ?? null;
    if (sg && sg.id !== said) deps.announce(`Tab for the desk can do the next one: ${moveWords(sg)}. Finish and Ignore are on screen; outside a pane or a field, Tab finishes it and Escape ignores it.`);
    said = sg?.id ?? null;
  });
  const offGuard = effect(() => {
    const on = wanted.value;
    if (on && !offTap) {
      watch.baseline(layout.peek(), entries.peek());
      offTap = tapActionsSeen(onActionSeen);
    } else if (!on && offTap) {
      offTap();
      offTap = null;
      watch.clear();
      forgetDeskTab();
    }
  });
  const offDesk = effect(() => {
    // Off: the desk is not watched at all.
    if (!wanted.value) return;
    const l = layout.value;
    const rows = entries.value;
    if (offTap) observeDeskTab(l, rows);
  });
  dispose = () => { offDesk(); offGuard(); offSay(); offTap?.(); offTap = null; dispose = null; };
  return dispose;
}

/** Tests: forget everything this module holds. */
export function resetDeskTabForTests(): void {
  dispose?.();
  if (staleTimer) clearTimeout(staleTimer);
  if (doneTimer) clearTimeout(doneTimer);
  if (problemTimer) clearTimeout(problemTimer);
  staleTimer = undefined;
  doneTimer = undefined;
  problemTimer = undefined;
  watch.clear();
  deskTabLog.value = emptyLog();
  deskTabIgnored.value = null;
  deskTabBusy.value = false;
  deskTabDone.value = null;
  deskTabUndo.value = null;
  deskTabUndone.value = false;
  deskTabProblem.value = null;
  deps = defaults;
  deskTabClock.value = Date.now();
}
