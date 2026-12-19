// Recipes by doing, the shell's side (labs.recdo; the model is state/recdo.ts). Holds the one recording and the draft made from it,
// watches the desk only while a recording is on, and saves a draft through the Recipes app's own `recipes.save.v1`.
//
// What it never does: record before Record or after Stop; record in a pop-out window (the command is not offered there); keep
// anything from a private tab or view, Mini's own pages, or a password, card or code field; send, run or replay anything. A recording
// lives in memory only and is gone with the window. The one write is the save the person presses, and it goes through the host's
// ordinary action path, so its rules and approvals apply. A saved recipe runs only when the person runs it from Recipes.
import { computed, effect, signal } from "@preact/signals";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
import { checkActionInput } from "@mini/types/actionDid";
import { api } from "../api/client";
import { announce } from "./announce";
import { lockedNow } from "./audience";
import { paneFacts } from "./deskTapeStore";
import { shellStageMode } from "./stageMode";
import { packFrame } from "./themePack";
import { labRecdo } from "./labs";
import { CORE, type ShellLayout } from "./layout";
import { isPrivateView } from "./layoutRecall";
import {
  BROWSER_APPS, PRIVATE_LEFT, RECIPES_APP, addEvent, appStepAsks, captureAction, draftFrom, newRecording, noteLeft, recordableUrl, removeStep, saveProblem,
  toRecipe, toggleParam, type ActionSeen, type Draft, type RecEvent, type Recording,
} from "./recdo";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, isRuntimeWindow, layout, openView, reviewRequestId, toast } from "./store";

/** The recording on now, or null. Only one at a time, in this window. */
export const recdoRecording = signal<Recording | null>(null);
/** The same recording keeps its identity even as each observation replaces its state. */
let recordingSession: symbol | undefined;
/** The draft shown after Stop, until it is saved or thrown away. */
export const recdoDraft = signal<Draft | null>(null);
/** Whether the draft's review is on screen (closing it keeps the draft; "Review the recorded recipe" shows it again). */
export const recdoShown = signal(false);
/** The name the person gives the recipe (starts as the draft's own). */
export const recdoTitle = signal("");
/** Pending Save for this draft, not an earlier one the person has replaced or discarded. */
const draftSave = signal<symbol | undefined>(undefined);
export const recdoSaving = computed(() => draftSave.value !== undefined);
/** Why the last save did not happen, in plain words. */
export const recdoError = signal<string | null>(null);

interface Deps {
  invoke: (r: InvokeRequest) => Promise<InvokeResponse>;
  actions: () => Promise<ActionInfo[]>;
  announce: (text: string) => void;
  toast: typeof toast;
  openRecipe: (id: string) => void;
  now: () => number;
}
const defaults: Deps = {
  invoke: (r) => api.invoke(r),
  actions: () => api.actions(),
  announce: (t) => announce(t),
  toast: (t, o) => toast(t, o),
  openRecipe: (id) => { openView({ appId: RECIPES_APP, params: { recipeId: id } }); },
  now: () => Date.now(),
};
let deps: Deps = defaults;
/** Tests: replace what the store talks to. */
export function setRecdoDeps(d: Partial<Deps>): void { deps = { ...defaults, ...d }; }

const appName = (id: string) => appById.peek().get(id)?.manifest.name ?? id;
export const recipesInstalled = (): boolean => !!appById.value.get(RECIPES_APP)?.enabled;
/** Whether the classic top bar, which carries the recording pill and which no page covers, is on screen: not under a frame style
 *  (it draws its own chrome), full skin or the launcher strip (both hide the bar). */
export const topBarShown = (): boolean => packFrame.value === "classic" && shellStageMode.value === "full-shell";
/** Whether Record can be offered here and now. */
export const recdoAvailable = (): boolean => labRecdo.value && !isRuntimeWindow && recipesInstalled() && topBarShown();

// ------------------------------------------------------------------ what was on the desk when Record was pressed

/**
 * The desk watcher: what the shell sees of the person's work on the desk (an app opened, a page opened in a Browser pane), as
 * recording events. It keeps only the views it has seen and each Browser pane's last address, so only what changes after its
 * baseline counts. Recipes by doing keeps one for a recording; Tab for the desk (labs.desktab, state/deskTabStore.ts) keeps one
 * while its lab is on and reads the same events, so there is one recorder of the desk, not two.
 */
export interface DeskWatch {
  /** Start from this desk: what is on it now is not news. */
  baseline(l: ShellLayout, rows: readonly SbEntry[]): void;
  /** What changed since the last look, in desk order: events, and "private" where a private tab or view was seen (not kept). */
  observe(l: ShellLayout, rows: readonly SbEntry[], now: number): (RecEvent | "private")[];
  /** A page this shell itself just opened in a Browser pane (Tab for the desk's own step): already known, not news when it shows. */
  expect(pane: string, url: string): void;
  /** Forget everything. */
  clear(): void;
}

/** A Browser pane's address as a recording may keep it; null for a private one or none. */
function addressOf(item: ShellLayout["items"][number], l: ShellLayout, rows: readonly SbEntry[]): string | null {
  const f = paneFacts(item, l, rows);
  return f.private ? "private" : (recordableUrl(f.address) ?? null);
}

export function createDeskWatch(): DeskWatch {
  /** Views already on the desk (by item id), and each Browser pane's last address. */
  let seenItems = new Set<string>();
  const addresses = new Map<string, string | null>();
  return {
    baseline(l, rows) {
      seenItems = new Set(l.items.map((i) => i.id));
      addresses.clear();
      for (const i of l.items) if (BROWSER_APPS.includes(i.appId)) addresses.set(i.id, addressOf(i, l, rows));
    },
    observe(l, rows, now) {
      const out: (RecEvent | "private")[] = [];
      for (const item of l.items) {
        if (item.appId === CORE || item.appId === RECIPES_APP) { seenItems.add(item.id); continue; }
        const isNew = !seenItems.has(item.id);
        seenItems.add(item.id);
        const browser = BROWSER_APPS.includes(item.appId);
        if (isNew && isPrivateView(item)) { out.push("private"); if (browser) addresses.set(item.id, "private"); continue; }
        if (!browser) {
          if (isNew) out.push({ kind: "open", at: now, appId: item.appId, appName: appName(item.appId), viewId: item.viewId });
          continue;
        }
        const opened = isNew && item.params && typeof item.params === "object" ? recordableUrl((item.params as Record<string, unknown>).url) : undefined;
        const now2 = addressOf(item, l, rows) ?? opened ?? null;
        const before = addresses.get(item.id);
        addresses.set(item.id, now2);
        if (now2 === "private") { if (before !== "private") out.push("private"); continue; }
        if (now2 && now2 !== before) out.push({ kind: "navigate", at: now, appId: item.appId, appName: appName(item.appId), pane: item.id, url: now2 });
        else if (isNew && !now2) out.push({ kind: "open", at: now, appId: item.appId, appName: appName(item.appId), viewId: item.viewId });
      }
      const live = new Set(l.items.map((i) => i.id));
      for (const id of [...addresses.keys()]) if (!live.has(id)) addresses.delete(id);
      return out;
    },
    expect(pane, url) { seenItems.add(pane); addresses.set(pane, url); },
    clear() { seenItems = new Set(); addresses.clear(); },
  };
}

/** The recording's own watcher. */
const recWatch = createDeskWatch();
function baseline(l: ShellLayout, rows: readonly SbEntry[]): void { recWatch.baseline(l, rows); }

/**
 * Compare the desk with what was seen: a new view is an app opened (a Browser view opened on an address is a page opened), and a
 * Browser pane whose address changed is a page opened. Exported for tests; the wiring calls it on every layout or sidebar change.
 */
export function observeDesk(l: ShellLayout, rows: readonly SbEntry[], now = deps.now()): void {
  let rec = recdoRecording.peek();
  if (!rec) return;
  for (const ev of recWatch.observe(l, rows, now)) rec = ev === "private" ? noteLeft(rec, PRIVATE_LEFT) : addEvent(rec, ev);
  if (rec !== recdoRecording.peek()) recdoRecording.value = rec;
}

// ------------------------------------------------------------------ Record, Stop, the draft

/** Start recording, if it can be offered now. Returns whether it started. */
export function startRecording(): boolean {
  if (!recdoAvailable() || recdoRecording.peek()) return false;
  if (lockedNow.peek()) return false;
  draftSave.value = undefined;
  recdoDraft.value = null;
  recdoError.value = null;
  baseline(layout.peek(), entries.peek());
  recordingSession = Symbol();
  recdoRecording.value = newRecording(deps.now());
  deps.announce("Recording a recipe. Do the task as usual, then press Stop.");
  return true;
}

/** Stop recording and show what Mini understood. Nothing runs. */
export function stopRecording(why?: string): void {
  const rec = recdoRecording.peek();
  if (!rec) return;
  recordingSession = undefined;
  recdoRecording.value = null;
  const d = draftFrom(rec);
  recdoDraft.value = d;
  recdoTitle.value = d.title;
  recdoShown.value = true;
  recdoError.value = null;
  deps.announce(`${why ? `${why} ` : ""}Recording stopped. ${d.steps.length ? `Here is what Mini understood: ${d.steps.length} card${d.steps.length === 1 ? "" : "s"}.` : "Nothing was recorded."}`);
}

/** Throw the recording away without a draft. */
export function cancelRecording(): void {
  if (!recdoRecording.peek()) return;
  recordingSession = undefined;
  recdoRecording.value = null;
  deps.announce("Recording cancelled. Nothing was kept.");
}

export function discardDraft(): void {
  draftSave.value = undefined;
  recdoDraft.value = null;
  recdoShown.value = false;
  recdoError.value = null;
}

/** Only a successful start replaces the draft. Hiding the top bar can itself have opened this review. */
export function recordAgain(): void {
  if (startRecording()) {
    recdoShown.value = false;
  } else if (recdoDraft.peek()) {
    recdoError.value = !topBarShown()
      ? "Show the classic top bar to record again. Your draft is still here."
      : "Recording is unavailable right now. Your draft is still here.";
  }
}

export function toggleDraftParam(id: string): void {
  const d = recdoDraft.peek();
  if (d) recdoDraft.value = toggleParam(d, id);
}
export function removeDraftStep(id: string): void {
  const d = recdoDraft.peek();
  if (d) recdoDraft.value = removeStep(d, id);
}

/**
 * Where an action the person ran came from: the command bar (`bar`) or a top-bar action button (`topbar`). `asked`: the press
 * waited for the person's own yes in a confirm step first (the bar's second press, the strip's confirm), so it is not one to
 * repeat without that step.
 */
export interface ActionHow { from: "bar" | "topbar"; asked?: boolean }
/** Something else that reads the actions the person runs from the command bar, as this store sees them (Tab for the desk). */
export type ActionTap = (a: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error", at: number, how: ActionHow) => void;
const actionTaps = new Set<ActionTap>();
/**
 * Hear every action the person runs from the command bar, with its input and result, through the same hook this store records
 * from, so the shell keeps one record of what was done, not two. Returns a function that stops. A tap keeps what it is given
 * only as long as it says it does; this store hands it over and forgets it.
 */
export function tapActionsSeen(tap: ActionTap): () => void {
  actionTaps.add(tap);
  return () => { actionTaps.delete(tap); };
}

/**
 * An app action the person ran (from the command bar), with its result. Recorded only while recording, and only when it ran or
 * waits for the person's approval; one that was denied or failed is said to be left out. Taps (tapActionsSeen) hear it either way.
 * `asked`: the run went through the bar's own confirm step first (its second press, for an action that sends out or deletes, or
 * a pasted line), so it is recorded as a step that asks again at every run of the recipe, as a confirmed top-bar press is.
 */
export async function noteRecdoAction(a: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error", asked = false): Promise<void> {
  const session = recordingSession;
  if (!session && !actionTaps.size) return;
  const at = deps.now();
  let seen = a;
  if (seen.schema === undefined || !seen.appId) {
    // The standalone command bar hands over only the id: look the action up for its app and its input's schema.
    try {
      const info = (await deps.actions()).find((x) => x.id === a.id);
      if (info) seen = seenFrom(info);
    } catch { /* the lookup failed: the key names still keep secrets out */ }
  }
  tellTaps(seen, input, status, at, { from: "bar", ...(asked ? { asked: true } : {}) });
  recordAction(session, seen, input, status, at, asked);
}

const seenFrom = (info: ActionInfo): ActionSeen => ({ appId: info.appId, appName: info.appName, id: info.id, title: info.title, sideEffect: info.sideEffect, schema: info.input });

function tellTaps(seen: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error", at: number, how: ActionHow): void {
  for (const tap of actionTaps) { try { tap(seen, input, status, at, how); } catch (e) { console.warn("[mini] action tap failed", e); } }
}

/**
 * An action the person ran from a top-bar action button (state/topbarActions.ts), with its result. The taps hear it (Tab for the
 * desk), and a recording keeps it with the same rules as a command-bar step: only when it ran or waits for approval, and never a
 * password, card or code field. `asked`: the press went through the strip's own confirm step first, so it is recorded as a step
 * that asks again at every run of the recipe, never as one that skips the question.
 */
export async function noteTopbarAction(a: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error", asked: boolean): Promise<void> {
  const session = recordingSession;
  if (!session && !actionTaps.size) return;
  const at = deps.now();
  let seen = a;
  if (seen.schema === undefined || !seen.appId) {
    // An app the shell knows too little about: look the action up, as for the command bar.
    try {
      const info = (await deps.actions()).find((x) => x.id === a.id && x.appId === a.appId);
      if (info) seen = seenFrom(info);
    } catch { /* the key names still keep secrets out */ }
  }
  tellTaps(seen, input, status, at, { from: "topbar", ...(asked ? { asked: true } : {}) });
  recordAction(session, seen, input, status, at, asked);
}

/** Keep the observed result only in the recording that heard it, even if catalog enrichment took time. */
function recordAction(session: symbol | undefined, seen: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error", at: number, ask: boolean): void {
  if (!session || session !== recordingSession) return;
  let rec = recdoRecording.peek();
  if (!rec) return;
  if (status !== "ok" && status !== "pending") {
    rec = noteLeft(rec, `“${(seen.title ?? seen.id).slice(0, 80)}” did not run, so it was left out.`);
  } else {
    const r = captureAction(seen, input, at, { ask });
    rec = "event" in r ? addEvent(rec, r.event) : noteLeft(rec, r.left);
  }
  recdoRecording.value = rec;
}

/** What became of an app's `action.did`: kept as a step, said to be left out (a password field), or dropped (and why, for tests). */
export type AppDidOutcome = "recorded" | "left" | "not-recording" | "locked" | "unknown-action" | "bad-input";

/**
 * An app says the person just ran one of its own declared actions from its own screen (`mini.actions.did`, app → shell
 * `action.did`; frame/AppFrame.tsx hands it over only from that app's own frame, and only while the frame is on screen). Kept
 * only while a recording is on in this window (the lab on, Mini not locked), only for an action that app itself declares, and
 * only when the input passes that action's own schema; anything else is dropped without a word. Then it is recorded like a
 * command-bar step: never a password, card or code field, never Recipes' own actions, and, since the shell cannot see whether
 * the app's screen asked first, a step that sends, deletes, pays, submits or approves, or whose top-bar entry declares a
 * confirm, is kept as one that asks again at every run (`appStepAsks`). Nothing runs; Tab for the desk does not hear it.
 */
export function noteAppDid(appId: string, actionId: string, input: Record<string, unknown>): AppDidOutcome {
  let rec = recdoRecording.peek();
  if (!rec || !labRecdo.peek() || isRuntimeWindow) return "not-recording";
  if (lockedNow.peek()) return "locked";
  const app = appById.peek().get(appId);
  if (!app?.enabled || appId === CORE) return "unknown-action";
  const def = app.manifest.actions.find((x) => x.id === actionId);
  if (!def) return "unknown-action";
  if (checkActionInput(def.input, input) !== null) return "bad-input";
  const confirm = (app.manifest.topbar?.actions ?? []).some((t) => t.action === def.id && typeof t.confirm === "string" && !!t.confirm);
  const seen: ActionSeen = { appId, appName: app.manifest.name, id: def.id, title: def.title, sideEffect: def.sideEffect, schema: def.input ?? {} };
  const r = captureAction(seen, input, deps.now(), { ask: appStepAsks(def, confirm) });
  rec = "event" in r ? addEvent(rec, r.event) : noteLeft(rec, r.left);
  recdoRecording.value = rec;
  return "event" in r ? "recorded" : "left";
}

/** The person's Save: an ordinary recipe through Recipes' own save action. Returns whether it was saved (or waits for a yes). */
export async function saveDraft(): Promise<boolean> {
  const d = recdoDraft.peek();
  if (!d || draftSave.peek()) return false;
  const title = recdoTitle.peek().trim();
  const problem = saveProblem(d, title);
  if (problem) { recdoError.value = problem; return false; }
  const recipe = toRecipe(d, title, deps.now());
  // Recording again or editing the review while Save waits must not let its reply clear the newer work.
  const save = Symbol();
  const stillCurrent = () => draftSave.peek() === save && recdoDraft.peek() === d && recdoTitle.peek().trim() === title;
  draftSave.value = save;
  recdoError.value = null;
  try {
    const r = await deps.invoke({ action: "recipes.save.v1", input: { recipe } });
    if (r.status === "ok") {
      const out = r.output as { recipe?: { id?: unknown } } | undefined;
      const id = typeof out?.recipe?.id === "string" ? out.recipe.id : String(recipe.id);
      if (stillCurrent()) discardDraft();
      deps.toast(`Saved “${title}” in Recipes. Nothing has run; run it from Recipes when you want.`, { icon: "wand", action: "Open", onAction: () => deps.openRecipe(id) });
      return true;
    }
    if (r.status === "pending") {
      if (stillCurrent()) discardDraft();
      deps.toast(`Saving “${title}” waits for your approval.`, { icon: "shield", action: "Review", onAction: () => { reviewRequestId.value = r.request; } });
      return true;
    }
    if (stillCurrent()) recdoError.value = r.error?.message ?? "Recipes did not save it.";
    return false;
  } catch (e) {
    if (stillCurrent()) recdoError.value = (e as { message?: string })?.message ?? "Recipes did not save it.";
    return false;
  } finally {
    if (draftSave.peek() === save) draftSave.value = undefined;
  }
}

// ------------------------------------------------------------------ wiring

let dispose: (() => void) | null = null;
/** Follow the desk while recording, and stop when the lab goes off, Mini locks or the top bar goes. Idempotent; nothing in a pop-out window. */
export function wireRecdo(): () => void {
  if (dispose) return dispose;
  if (isRuntimeWindow) return () => {};
  const offDesk = effect(() => {
    const l = layout.value;
    const rows = entries.value;
    if (recdoRecording.value) observeDesk(l, rows);
  });
  const offGuard = effect(() => {
    const on = labRecdo.value;
    const locked = lockedNow.value;
    const bar = topBarShown();
    if (!on) { if (recdoRecording.peek()) cancelRecording(); if (recdoDraft.peek()) discardDraft(); return; }
    if (locked && recdoRecording.peek()) stopRecording("Mini locked.");
    else if (!bar && recdoRecording.peek()) stopRecording("The top bar, which shows that Mini is recording, was hidden.");
  });
  dispose = () => { offDesk(); offGuard(); dispose = null; };
  return dispose;
}

/** Tests: forget everything this module holds. */
export function resetRecdoForTests(): void {
  dispose?.();
  recordingSession = undefined;
  recdoRecording.value = null;
  recdoDraft.value = null;
  recdoShown.value = false;
  recdoTitle.value = "";
  draftSave.value = undefined;
  recdoError.value = null;
  recWatch.clear();
  deps = defaults;
}
