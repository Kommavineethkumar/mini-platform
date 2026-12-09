// Recipes by doing, the shell's side (labs.recdo; the model is state/recdo.ts). Holds the one recording and the draft made from it,
// watches the desk only while a recording is on, and saves a draft through the Recipes app's own `recipes.save.v1`.
//
// What it never does: record before Record or after Stop; record in a pop-out window (the command is not offered there); keep
// anything from a private tab or view, Mini's own pages, or a password, card or code field; send, run or replay anything. A recording
// lives in memory only and is gone with the window. The one write is the save the person presses, and it goes through the host's
// ordinary action path, so its rules and approvals apply. A saved recipe runs only when the person runs it from Recipes.
import { effect, signal } from "@preact/signals";
import type { ActionInfo, InvokeRequest, InvokeResponse } from "@mini/types";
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
  BROWSER_APPS, PRIVATE_LEFT, RECIPES_APP, addEvent, captureAction, draftFrom, newRecording, noteLeft, recordableUrl, removeStep, saveProblem,
  toRecipe, toggleParam, type ActionSeen, type Draft, type Recording,
} from "./recdo";
import { entries } from "./sidebar";
import type { SbEntry } from "./sidebarModel";
import { appById, isRuntimeWindow, layout, openView, reviewRequestId, toast } from "./store";

/** The recording on now, or null. Only one at a time, in this window. */
export const recdoRecording = signal<Recording | null>(null);
/** The draft shown after Stop, until it is saved or thrown away. */
export const recdoDraft = signal<Draft | null>(null);
/** Whether the draft's review is on screen (closing it keeps the draft; "Review the recorded recipe" shows it again). */
export const recdoShown = signal(false);
/** The name the person gives the recipe (starts as the draft's own). */
export const recdoTitle = signal("");
export const recdoSaving = signal(false);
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

/** Views already on the desk (by item id), and each Browser pane's last address, so only what changes after Record counts. */
let seenItems = new Set<string>();
const addresses = new Map<string, string | null>();

function baseline(l: ShellLayout, rows: readonly SbEntry[]): void {
  seenItems = new Set(l.items.map((i) => i.id));
  addresses.clear();
  for (const i of l.items) if (BROWSER_APPS.includes(i.appId)) addresses.set(i.id, addressOf(i, l, rows));
}

/** A Browser pane's address as a recording may keep it; null for a private one or none. */
function addressOf(item: ShellLayout["items"][number], l: ShellLayout, rows: readonly SbEntry[]): string | null {
  const f = paneFacts(item, l, rows);
  return f.private ? "private" : (recordableUrl(f.address) ?? null);
}

/**
 * Compare the desk with what was seen: a new view is an app opened (a Browser view opened on an address is a page opened), and a
 * Browser pane whose address changed is a page opened. Exported for tests; the wiring calls it on every layout or sidebar change.
 */
export function observeDesk(l: ShellLayout, rows: readonly SbEntry[], now = deps.now()): void {
  let rec = recdoRecording.peek();
  if (!rec) return;
  for (const item of l.items) {
    if (item.appId === CORE || item.appId === RECIPES_APP) { seenItems.add(item.id); continue; }
    const isNew = !seenItems.has(item.id);
    seenItems.add(item.id);
    const browser = BROWSER_APPS.includes(item.appId);
    if (isNew && isPrivateView(item)) { rec = noteLeft(rec, PRIVATE_LEFT); if (browser) addresses.set(item.id, "private"); continue; }
    if (!browser) {
      if (isNew) rec = addEvent(rec, { kind: "open", at: now, appId: item.appId, appName: appName(item.appId), viewId: item.viewId });
      continue;
    }
    const opened = isNew && item.params && typeof item.params === "object" ? recordableUrl((item.params as Record<string, unknown>).url) : undefined;
    const now2 = addressOf(item, l, rows) ?? opened ?? null;
    const before = addresses.get(item.id);
    addresses.set(item.id, now2);
    if (now2 === "private") { if (before !== "private") rec = noteLeft(rec, PRIVATE_LEFT); continue; }
    if (now2 && now2 !== before) rec = addEvent(rec, { kind: "navigate", at: now, appId: item.appId, appName: appName(item.appId), pane: item.id, url: now2 });
    else if (isNew && !now2) rec = addEvent(rec, { kind: "open", at: now, appId: item.appId, appName: appName(item.appId), viewId: item.viewId });
  }
  const live = new Set(l.items.map((i) => i.id));
  for (const id of [...addresses.keys()]) if (!live.has(id)) addresses.delete(id);
  if (rec !== recdoRecording.peek()) recdoRecording.value = rec;
}

// ------------------------------------------------------------------ Record, Stop, the draft

/** Start recording, if it can be offered now. Returns whether it started. */
export function startRecording(): boolean {
  if (!recdoAvailable() || recdoRecording.peek()) return false;
  if (lockedNow.peek()) return false;
  recdoDraft.value = null;
  recdoError.value = null;
  baseline(layout.peek(), entries.peek());
  recdoRecording.value = newRecording(deps.now());
  deps.announce("Recording a recipe. Do the task as usual, then press Stop.");
  return true;
}

/** Stop recording and show what Mini understood. Nothing runs. */
export function stopRecording(why?: string): void {
  const rec = recdoRecording.peek();
  if (!rec) return;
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
  recdoRecording.value = null;
  deps.announce("Recording cancelled. Nothing was kept.");
}

export function discardDraft(): void {
  recdoDraft.value = null;
  recdoShown.value = false;
  recdoError.value = null;
}

/** Start over from the draft: drop it and record again. */
export function recordAgain(): void {
  discardDraft();
  startRecording();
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
 * An app action the person ran (from the command bar), with its result. Recorded only while recording, and only when it ran or
 * waits for the person's approval; one that was denied or failed is said to be left out.
 */
export async function noteRecdoAction(a: ActionSeen, input: Record<string, unknown>, status: InvokeResponse["status"] | "error"): Promise<void> {
  if (!recdoRecording.peek()) return;
  const at = deps.now();
  let seen = a;
  if (seen.schema === undefined || !seen.appId) {
    // The standalone command bar hands over only the id: look the action up for its app and its input's schema.
    try {
      const info = (await deps.actions()).find((x) => x.id === a.id);
      if (info) seen = { appId: info.appId, appName: info.appName, id: info.id, title: info.title, sideEffect: info.sideEffect, schema: info.input };
    } catch { /* the lookup failed: the key names still keep secrets out */ }
  }
  let rec = recdoRecording.peek();
  if (!rec) return;
  if (status !== "ok" && status !== "pending") {
    rec = noteLeft(rec, `“${(seen.title ?? seen.id).slice(0, 80)}” did not run, so it was left out.`);
  } else {
    const r = captureAction(seen, input, at);
    rec = "event" in r ? addEvent(rec, r.event) : noteLeft(rec, r.left);
  }
  recdoRecording.value = rec;
}

/** The person's Save: an ordinary recipe through Recipes' own save action. Returns whether it was saved (or waits for a yes). */
export async function saveDraft(): Promise<boolean> {
  const d = recdoDraft.peek();
  if (!d || recdoSaving.peek()) return false;
  const title = recdoTitle.peek().trim();
  const problem = saveProblem(d, title);
  if (problem) { recdoError.value = problem; return false; }
  const recipe = toRecipe(d, title, deps.now());
  recdoSaving.value = true;
  recdoError.value = null;
  try {
    const r = await deps.invoke({ action: "recipes.save.v1", input: { recipe } });
    if (r.status === "ok") {
      const out = r.output as { recipe?: { id?: unknown } } | undefined;
      const id = typeof out?.recipe?.id === "string" ? out.recipe.id : String(recipe.id);
      recdoDraft.value = null;
      recdoShown.value = false;
      deps.toast(`Saved “${title}” in Recipes. Nothing has run; run it from Recipes when you want.`, { icon: "wand", action: "Open", onAction: () => deps.openRecipe(id) });
      return true;
    }
    if (r.status === "pending") {
      recdoDraft.value = null;
      recdoShown.value = false;
      deps.toast(`Saving “${title}” waits for your approval.`, { icon: "shield", action: "Review", onAction: () => { reviewRequestId.value = r.request; } });
      return true;
    }
    recdoError.value = r.error?.message ?? "Recipes did not save it.";
    return false;
  } catch (e) {
    recdoError.value = (e as { message?: string })?.message ?? "Recipes did not save it.";
    return false;
  } finally {
    recdoSaving.value = false;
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
  recdoRecording.value = null;
  recdoDraft.value = null;
  recdoShown.value = false;
  recdoTitle.value = "";
  recdoSaving.value = false;
  recdoError.value = null;
  seenItems = new Set();
  addresses.clear();
  deps = defaults;
}
