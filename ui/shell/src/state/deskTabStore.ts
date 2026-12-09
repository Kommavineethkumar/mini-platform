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
import { captureAction } from "./recdo";
import { createDeskWatch, noteRecdoAction, tapActionsSeen, type ActionTap } from "./recdoStore";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, focusedId, isRuntimeWindow, layout, openView, reviewRequestId, toast, type OpenRequest } from "./store";

/** How long "Done" shows where the ghost was before the next one may appear: each move is its own press, never a run. */
export const DONE_MS = 2_500;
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
/** The clock the log is judged against ("just done"); moved on whenever the log changes, and once more when it goes stale. */
export const deskTabClock = signal(Date.now());

interface Deps {
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  open: (r: OpenRequest) => string | null;
  /** Tell the shell's record what ran (Recipes by doing and this store both hear it through the same tap). */
  noteAction: typeof noteRecdoAction;
  announce: (text: string) => void;
  toast: typeof toast;
  now: () => number;
}
const defaults: Deps = {
  invoke: (r) => api.invoke(r),
  open: (r) => openView(r),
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
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = undefined;
  deskTabDone.value = null;
  clearProblem();
}

/** An action the person ran, as the shell's record hands it over. A step that did not run, or that held a secret, breaks the move. */
export const onActionSeen: ActionTap = (a, input, status, at) => {
  if (!wanted.peek()) return;
  if (status !== "ok") { setLog(emptyLog()); return; }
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
function showDone(words: string): void {
  deskTabDone.value = words;
  if (doneTimer) clearTimeout(doneTimer);
  doneTimer = setTimeout(() => { deskTabDone.value = null; }, DONE_MS);
}

/** Run one step. Returns null when it was done, else why it stopped. */
async function runStep(s: DeskStep): Promise<string | null> {
  const no = refusal(s);
  if (no) return `Mini does not repeat that step: ${no}.`;
  if (s.kind === "navigate") {
    const pane = shownPanes(layout.peek()).find((i) => i.id === s.pane && i.appId === s.appId);
    if (!pane || isPrivateView(pane)) return "The pane it went into is no longer on the desk.";
    const id = deps.open({ appId: s.appId, viewId: pane.viewId, instance: pane.id, params: { url: s.url } });
    if (!id) return `${s.appName} could not open the page.`;
    // Logged now, in order; the desk watcher is told so it does not log the same page again when the Browser reports it.
    watch.expect(pane.id, s.url);
    setLog(logStep(deskTabLog.peek(), { ...s, at: deps.now() }));
    return null;
  }
  if (!shownPanes(layout.peek()).some((i) => i.appId === s.appId)) return `${s.appName} is no longer on the desk.`;
  let r: InvokeResponse;
  try { r = await deps.invoke({ action: s.action, input: s.input }); }
  catch (e) { await deps.noteAction({ appId: s.appId, appName: s.appName, id: s.action, title: s.title, sideEffect: s.sideEffect }, s.input, "error"); return (e as { message?: string })?.message ?? `${s.title} did not run.`; }
  // The shell's record hears it the way it hears a run from the command bar; this store's own tap logs it from there.
  await deps.noteAction({ appId: s.appId, appName: s.appName, id: s.action, title: s.title, sideEffect: s.sideEffect }, s.input, r.status);
  if (r.status === "ok") return null;
  if (r.status === "pending") {
    const request = r.request;
    deps.toast(`${s.title} is waiting for your approval.`, { icon: "shield", private: true, action: "Review", onAction: () => { reviewRequestId.value = request; } });
    return `${s.title} waits for your approval, so Mini stopped there.`;
  }
  return r.error?.message ?? `${s.title} was denied.`;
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
    for (const s of sg.steps) {
      // The lab went off, Mini locked or presenting began while a step ran: stop there, and say nothing more.
      if (!wanted.peek()) return false;
      const why = await runStep(s);
      if (!wanted.peek()) return false;
      if (why) {
        showProblem(why);
        deps.announce(why);
        return false;
      }
    }
    const words = moveWords(sg);
    showDone(words);
    deps.announce(`Done: ${words}. Tab for the desk stopped there.`);
    return true;
  } finally {
    deskTabBusy.value = false;
  }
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
  deskTabProblem.value = null;
  deps = defaults;
  deskTabClock.value = Date.now();
}
