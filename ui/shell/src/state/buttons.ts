// The buttons a person made in Recipes (apps/recipes/src/button.ts), as Mini's command bar has them: which there are, and the run
// that a press starts. A button is a recipe, so Recipes runs it (`recipes.run.v1`, as the person): each step goes through the host
// as it does from Recipes, with the same asks, and the run is kept there with its way back. Nothing here runs a step.
//
// Which step it is at comes from the recipe's own row in the sidebar, which Recipes sends as the steps go ("Step 2 of 4",
// apps/recipes/src/followRun.ts). A run belongs to the window, not to the bar: closed meanwhile, a notice says how it went.
import { effect, signal } from "@preact/signals";
import type { ActionInfo, MiniEvent } from "@mini/types";
import { api, explain } from "../api/client";
import type { BarUndo } from "../frame/palette/barUndo";
import { type ButtonRow, list, obj, readButtons, text } from "./buttonRows";
import { RECIPES_APP } from "./labs";
import { keepAppChange } from "./launcherUndo";
import { activeWorkspaceId, appById, eventTaps, openView, pendingRequests, refreshRequests, reviewRequestId, toast } from "./store";

export type { ButtonInput, ButtonRow, ButtonStep } from "./buttonRows";

export const buttons = signal<readonly ButtonRow[]>([]);
/** True once Recipes has answered in this workspace. */
export const buttonsRead = signal(false);
let turn = 0, stale = true, reading = false;
async function read(): Promise<void> {
  if (reading) { stale = true; return; }
  const mine = ++turn;
  reading = true; stale = false;
  try {
    const r = await api.invoke({ action: "recipes.buttons.list.v1", input: {} });
    if (mine === turn && r.status === "ok") { buttons.value = readButtons(r.output); buttonsRead.value = true; }
  } catch { if (mine === turn) stale = true; /* the ones read before stay */ } finally { reading = false; if (stale && mine !== turn) void read(); }
}

let following = false, here = false, later: ReturnType<typeof setTimeout> | undefined;
const soon = () => { stale = true; clearTimeout(later); later = setTimeout(() => void read(), 250); };
/** What in Recipes changes which buttons there are, or how one looks. */
const CHANGES = /^recipes\.(save|delete|restore|import|undo|change)/;
/** Read them once Recipes is here, and again when a recipe or the workspace changes. Called each time the bar opens: a read that failed is tried again. */
export function followButtons(): void {
  if (following) { if (here && stale) void read(); return; }
  following = true;
  eventTaps.add((ev: MiniEvent) => {
    if (ev.type === "sidebar.changed") { heard(ev); return; }
    if (ev.type === "events.lagged" || ev.type === "data.restored") { if (here) soon(); return; }
    if (ev.type === "activity.appended" && here && CHANGES.test(text(obj(ev.activity).action))) soon();
  });
  let was: string | undefined;
  effect(() => {
    const now = appById.value.get(RECIPES_APP)?.enabled === true, ws = activeWorkspaceId.value;
    if (now === here && ws === was) return;
    here = now; was = ws; turn++;
    if (now) void read(); else { buttons.value = []; buttonsRead.value = false; }
  });
}

// ---------------------------------------------------------------- a run

export type StepState = "ok" | "error" | "denied" | "skipped" | "waiting";
export interface RunStep { state: StepState; why?: string }
export interface ButtonEnd {
  status: "ok" | "partial" | "error" | "handoff" | "skipped" | "waiting";
  /** What happened, in a line. */ said: string;
  steps: RunStep[]; runId?: string;
  undo?: { action: string; input: unknown };
  handoff?: { app: string; view: string; params: Record<string, unknown> };
}
export interface ButtonRun {
  /** Its run's id in Recipes, chosen here. */ key: string;
  button: ButtonRow; workspace: string;
  /** The step it is at, from 0; null until Recipes says. */ at: number | null;
  stopping?: boolean; end?: ButtonEnd;
  undo?: "going" | "done"; undoSaid?: string;
}
/** The last run of each button in this window, by the button's id. */
export const buttonRuns = signal<Readonly<Record<string, ButtonRun>>>({});
const put = (id: string, change: Partial<ButtonRun>) => { const r = buttonRuns.peek()[id]; if (r) buttonRuns.value = { ...buttonRuns.peek(), [id]: { ...r, ...change } }; };
export const forgetRun = (id: string): void => { const { [id]: gone, ...rest } = buttonRuns.peek(); if (gone?.end) buttonRuns.value = rest; };

const STEP = /^Step (\d+) of \d+$/;
/** A row of Recipes in the sidebar moved: how far the run it stands for is. */
function heard(ev: MiniEvent): void {
  if (ev.appId !== RECIPES_APP || ev.op !== "upsert") return;
  for (const e of list(ev.entries)) {
    const id = /^recipe:(.+)$/.exec(text(obj(e).id))?.[1], run = id ? buttonRuns.peek()[id] : undefined, n = STEP.exec(text(obj(e).subtitle));
    if (id && run && !run.end && n) put(id, { at: Number(n[1]) - 1 });
  }
}

const STATES: ReadonlySet<string> = new Set(["ok", "error", "denied", "skipped", "waiting"]);
const ENDS: ReadonlySet<string> = new Set(["ok", "partial", "error", "handoff", "skipped", "waiting"]);
/** How a run went, from Recipes' answer. */
export function endOf(out: unknown, title: string): ButtonEnd {
  const o = obj(out), undo = obj(o.undo), handoff = obj(o.handoff);
  const status = ENDS.has(text(o.status)) ? (text(o.status) as ButtonEnd["status"]) : "error";
  return {
    status, said: text(o.message) || text(o.summary) || (status === "ok" ? `“${title}” is done.` : `“${title}” did not finish.`),
    steps: list(o.steps).map((s) => { const x = obj(s), why = text(x.error); return { state: STATES.has(text(x.status)) ? (text(x.status) as StepState) : "skipped", ...(why ? { why } : {}) }; }),
    ...(text(o.id) ? { runId: text(o.id) } : {}),
    ...(text(undo.action) ? { undo: { action: text(undo.action), input: undo.input } } : {}),
    ...(text(handoff.app) && text(handoff.view) ? { handoff: { app: text(handoff.app), view: text(handoff.view), params: obj(handoff.params) } } : {}),
  };
}

/** Runs the person is looking at: their end is on screen, so no notice says it too. */
const watched = new Map<string, number>();
export function watchRun(id: string): () => void {
  watched.set(id, (watched.get(id) ?? 0) + 1);
  return () => { const n = (watched.get(id) ?? 1) - 1; if (n > 0) watched.set(id, n); else watched.delete(id); };
}

let seq = 0;
const newKey = (): string => `press_${Date.now().toString(36)}_${(++seq).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

/** Press it. Returns at once; `buttonRuns` says how it goes. One that is going is not started a second time. */
export function startButton(button: ButtonRow, inputs: Record<string, string>, confirmed: number[]): void {
  if (buttonRuns.peek()[button.id] && !buttonRuns.peek()[button.id].end) return;
  followButtons();
  const key = newKey(), workspace = activeWorkspaceId.peek();
  buttonRuns.value = { ...buttonRuns.peek(), [button.id]: { key, button, workspace, at: null } };
  const ended = (end: ButtonEnd) => {
    if (buttonRuns.peek()[button.id]?.key !== key) return;
    put(button.id, { end });
    if (end.undo) keepAppChange(`Ran “${button.title}”`, undoOf(button, end.undo, workspace, key));
    if (!watched.has(button.id)) sayEnd(button.id);
  };
  void api.invoke({ action: "recipes.run.v1", input: { id: button.id, inputs, confirmed, runKey: key, tzOffsetMinutes: -new Date().getTimezoneOffset() } }).then(
    (r) => {
      if (r.status === "ok") ended(endOf(r.output, button.title));
      else if (r.status === "pending") { void refreshRequests(); ended({ status: "waiting", said: `“${button.title}” waits for your OK before it starts.`, steps: [] }); }
      else ended({ status: "error", said: r.error?.message ?? `“${button.title}” did not start.`, steps: [] });
    },
    (e: unknown) => ended({ status: "error", said: explain(e), steps: [] }),
  );
}

const undoOf = (b: ButtonRow, undo: NonNullable<ButtonEnd["undo"]>, workspace: string, id: string): BarUndo =>
  ({ id, appId: RECIPES_APP, appName: "Recipes", workspace, from: b.title, action: undo.action, input: undo.input as Record<string, unknown>, at: Date.now() }) as BarUndo;

/** The rest of the run is not done: the step that is going ends first. */
export function stopButton(id: string): void {
  const run = buttonRuns.peek()[id];
  if (!run || run.end || run.stopping) return;
  put(id, { stopping: true });
  api.invoke({ action: "recipes.run.stop.v1", input: { runId: run.key } }).then((r) => { if (r.status !== "ok" || obj(r.output).stopping !== true) put(id, { stopping: false }); }, () => put(id, { stopping: false }));
}

/** Take back what the run did, through Recipes, which says what it could not. */
export async function undoButton(id: string): Promise<void> {
  const run = buttonRuns.peek()[id], undo = run?.end?.undo;
  if (!run || !undo || run.undo) return;
  put(id, { undo: "going" });
  try {
    const r = await api.invoke({ action: undo.action, input: undo.input });
    if (r.status === "denied") throw new Error(r.error?.message ?? "It could not be taken back.");
    if (r.status === "pending") { void refreshRequests(); put(id, { undo: undefined, undoSaid: "Taking it back waits for your OK." }); return; }
    const said = text(obj(r.output).message) || text(obj(r.output).text) || `Took back what “${run.button.title}” did.`;
    put(id, { undo: "done", undoSaid: said });
    if (!watched.has(id)) toast(said, { icon: "undo" });
  } catch (e) {
    put(id, { undo: undefined, undoSaid: explain(e) });
    if (!watched.has(id)) toast(explain(e), { icon: "warn" });
  }
}

/** Where a run that stopped to ask, or went to the agent, goes on; or the recipe with its runs. */
export function openRun(id: string): void {
  const run = buttonRuns.peek()[id], end = run?.end;
  if (end?.handoff) { openView({ appId: end.handoff.app, viewId: end.handoff.view, params: end.handoff.params }); return; }
  openView({ appId: RECIPES_APP, viewId: "main", params: end?.status === "waiting" && end.runId ? { answer: true, runId: end.runId } : { recipeId: id } });
}

/** The bar is closed: a notice says how it went, with what comes next. */
function sayEnd(id: string): void {
  const end = buttonRuns.peek()[id]?.end;
  if (!end) return;
  if (end.handoff) { toast(end.said, { icon: "agent", action: "Go on", onAction: () => openRun(id) }); return; }
  if (end.status === "waiting") { toast(end.said, { icon: "warn", action: end.runId ? "Answer it" : "Look", onAction: () => (end.runId ? openRun(id) : reviewWaiting()) }); return; }
  if (end.status === "ok") { toast(end.said, { icon: "check", ...(end.undo ? { action: "Undo", onAction: () => void undoButton(id) } : {}) }); return; }
  toast(end.said, { icon: "warn", action: "See the run", onAction: () => openRun(id) });
}

/** The request Recipes waits on now: a step that needs the person's OK stops there until it is answered. */
export const waitingOn = () => pendingRequests.value.find((r) => r.appId === RECIPES_APP || (r.actor.kind === "app" && r.actor.appId === RECIPES_APP));
export const reviewWaiting = (): void => { const r = waitingOn(); if (r) reviewRequestId.value = r.id; };

/** The button's action is offered here now (Recipes is on, and new enough to have buttons). */
export const canRunButtons = (actions: readonly Pick<ActionInfo, "id">[]): boolean => actions.some((a) => a.id === "recipes.run.v1");

/** Test hook. */
export function resetButtonsForTest(): void { buttons.value = []; buttonRuns.value = {}; buttonsRead.value = false; watched.clear(); stale = true; }
