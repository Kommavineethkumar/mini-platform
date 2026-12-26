// Does the steps of a command in order, in the window that has the workspace: the launcher in that window calls `runSteps`, and
// the floating one sends `{ kind: "steps" }` (`runStepsPayload`). Everything a step needs was asked in the launcher before the
// first one ran (launch.ts). It stops at the first that is refused, fails or waits for approval, and one notice says what was
// done and what was not. Started from the bar it is a `LiveRun`, drawn step by step (picker/StepsPlace.tsx): there it waits at a step
// that needs the person's yes and goes on by itself, and one that stopped can go on from its step. An action goes to the host as the person, under its ordinary rules, and is looked up again in its
// turn: one that sends or deletes and was not agreed to is not run.
import { effect, signal, untracked, type Signal } from "@preact/signals";
import type { ActionInfo } from "@mini/types";
import { api, explain, HostError } from "../../api/client";
import { protection, showsLock } from "../../state/lock";
import { openUrl } from "../../state/openUrl";
import { noteRecdoAction } from "../../state/recdoStore";
import { activeWorkspaceId, agentApp, appById, openView, pendingRequests, refreshRequests, reviewRequestId, toast } from "../../state/store";
import { recordAction } from "../../state/usage";
import { askAgent } from "../commands";
import { focusFrontView } from "../focusReturn";
import { isRisky } from "../palette/barRows";
import { undoOf } from "../palette/barUndo";
import { takesBack } from "../../state/launcherUndo";
import { fillFromSteps, typedInput } from "./ownFill";
import { allDoneWords, mayHaveHappened, readStepJob, stoppedWords, type ReadyStep, type StepJob } from "./steps";

type Went = { is: "done"; answered?: unknown; a?: ActionInfo } | { is: "out"; name: string; why: string; request?: string; /** Nothing says whether it happened. */ unsure?: boolean };
const DONE: Went = { is: "done" };
const nameOf = (appId: string): string => appById.peek().get(appId)?.manifest.name ?? appId;

/** Why nothing may be done now, or null: Mini was locked, or another workspace came to the front, while the ones before it ran. */
const stoppedNow = (ws: string): string | null => (showsLock(protection.value) ? "Mini was locked" : activeWorkspaceId.value !== ws ? "another workspace came to the front" : null);
const stopped = (ws: string): string | null => untracked(() => stoppedNow(ws));

/** Where a run is, for the screen that draws it. */
export interface RunView {
  state: "going" | "waits" | "done" | "stopped";
  /** The step it is at, from 0. */
  at: number;
  /** The question a step waits for (`waits`), or was left with when nobody answered. */
  request?: string;
  /** Stop was pressed; the step that is going ends first. */
  stopping?: true;
  /** How it ended, in the words its notice would have. */
  said?: string;
  /** The step it stopped at may have happened all the same. */
  unsure?: true;
  undo?: { word: string; run: () => void; state?: "going" | "gone" };
}
interface Run {
  job: StepJob; ws: string; open: Open;
  answered: unknown[]; made: Change[];
  live?: { view: Signal<RunView>; /** The person said stop. */ stop: Signal<boolean>; /** It is on screen, so its end needs no notice. */ watched: boolean };
}
export interface LiveRun {
  readonly job: StepJob;
  readonly view: Signal<RunView>;
  watch(on: boolean): void;
  stop(): void;
  /** Goes on from the step it stopped at, with what the steps before it gave. */
  goOn(): void;
}
const YOU = "you stopped it";
/** The longest the host holds a call for the person's answer. */
const ANSWER_MS = 10 * 60_000;

/** A held call that was let go before the person had answered. `unsure`: they may have said yes in the same moment. */
class LetGo extends Error { constructor(why: string, readonly unsure: boolean) { super(why); } }
/** The host closes the question when its caller goes away. Only when it says so is it certain that nothing ran. */
async function closedUnanswered(request: string): Promise<boolean> {
  for (let i = 0; i < 5; i++) {
    const r = await api.request(request).catch(() => null);
    if (r && r.status !== "pending") return r.status !== "allowed";
    await new Promise((ok) => setTimeout(ok, 150));
  }
  return false;
}
/**
 * One call, which the host holds while the person is asked and then runs once, or not at all: it is never sent a second time to
 * get past a question. Let go when they stop the run, Mini locks or another workspace comes to the front while it waits.
 */
async function heldCall(run: Run, live: NonNullable<Run["live"]>, a: ActionInfo, input: Record<string, unknown>) {
  const before = new Set(pendingRequests.peek().map((r) => r.id)), ctl = new AbortController();
  let mine: string | undefined, gone: string | undefined;
  const off = effect(() => {
    const r = pendingRequests.value.find((x) => (mine ? x.id === mine : !before.has(x.id) && x.kind === "action" && x.action === a.id && x.actor.kind === "user"));
    const no = live.stop.value ? YOU : stoppedNow(run.ws);
    untracked(() => {
      if (gone) return;
      if (r) mine = r.id;
      if (r && no) { gone = no; ctl.abort(); return; }
      const v = live.view.peek();
      if (r && v.state !== "waits") live.view.value = { ...v, state: "waits", request: r.id };
      else if (!r && v.state === "waits") live.view.value = { state: "going", at: v.at };
    });
  });
  try {
    return await api.invoke({ action: a.id, input, waitMs: ANSWER_MS }, { signal: ctl.signal });
  } catch (e) {
    if (gone && mine) throw new LetGo(gone, !(await closedUnanswered(mine)));
    throw e;
  } finally { off(); }
}

async function runOne(s: Extract<ReadyStep, { do: "run" }>, run: Run): Promise<Went> {
  const { ws, live } = run;
  let a: ActionInfo | undefined, sent = false;
  const out = (why: string, more?: { request?: string; unsure?: boolean }): Went => ({ is: "out", name: a ? `“${a.title}”` : "an action", why, ...more });
  const unsure = (code?: string) => (sent && a?.sideEffect !== "none" && mayHaveHappened(code) ? { unsure: true } : {});
  try {
    a = (await api.actions()).find((x) => x.appId === s.appId && x.id === s.action);
    if (!a) return out("no app in Mini offers it any more");
    if (isRisky(a) && !s.asked) return out("it sends or deletes something, and you were not asked about that. Run the command again");
    const no = stopped(ws);
    if (no) return out(no);
    const input = typedInput(a.input, s.input);
    sent = true;
    const r = live ? await heldCall(run, live, a, input) : await api.invoke({ action: a.id, input });
    recordAction(a.appId, a.id);
    void noteRecdoAction({ appId: a.appId, appName: a.appName, id: a.id, title: a.title, sideEffect: a.sideEffect, schema: a.input }, input, r.status, s.asked);
    return r.status === "ok" ? { is: "done", answered: r.output, a } : r.status === "pending" ? out("it needs your approval first", { request: r.request }) : out(r.error?.message ?? "it was not allowed", unsure(r.error?.code ?? "forbidden"));
  } catch (e) {
    if (e instanceof LetGo) return out(e.message, e.unsure ? unsure() : {});
    return out(explain(e), unsure(e instanceof HostError ? e.code : undefined));
  }
}

/** What a step is called in a notice, when it was not begun. */
const calledNow = async (s: ReadyStep): Promise<string> => {
  const a = s.do === "run" ? (await api.actions().catch(() => [])).find((x) => x.appId === s.appId && x.id === s.action) : undefined;
  return a ? `“${a.title}”` : "the next one";
};

type Open = (appId: string, view: string, params?: Record<string, unknown>) => void;
const openHere: Open = (appId, viewId, params) => { openView({ appId, viewId, ...(params ? { params } : {}) }); focusFrontView(); };

function doOne(s: Exclude<ReadyStep, { do: "run" }>, open: Open): Went {
  switch (s.do) {
    case "open": {
      const name = `opening ${nameOf(s.app)}`, app = appById.peek().get(s.app), view = s.view ?? app?.manifest.views[0]?.id;
      if (!app?.enabled || !view) return { is: "out", name, why: "that app is not in Mini any more" };
      open(s.app, view, s.params);
      return DONE;
    }
    case "link": return openUrl(s.url) ? DONE : { is: "out", name: "opening an address", why: "Mini cannot open it" };
    case "ask":
      if (!agentApp.peek()) return { is: "out", name: "asking the agent", why: "there is no agent app in Mini" };
      askAgent(s.prompt);
      return DONE;
  }
}

/** A change one of the steps made, with its app's own action that takes it back. */
interface Change { app: string; title: string; action: string; input: Record<string, unknown> }
/** Takes back what the steps made, the last one first. Stops at the first that cannot be, and says what is left. */
async function takeBack(title: string, made: Change[]): Promise<boolean> {
  while (made.length) {
    const c = made.at(-1)!;
    try {
      const a = (await api.actions()).find((x) => x.appId === c.app && x.id === c.action);
      const r = a ? await api.invoke({ action: a.id, input: c.input }) : null;
      if (r?.status !== "ok") throw new Error(!r ? "its app cannot take it back any more" : r.status === "pending" ? "it needs your approval first" : r.error?.message ?? "it was not allowed");
      made.pop();
    } catch (e) {
      toast(`Mini could not take back “${c.title}”: ${explain(e).replace(/\.$/, "")}. ${made.length > 1 ? `${made.length} changes of “${title}” stay.` : "It stays as it is."}`, { icon: "warn", private: true, ttl: 12_000 });
      return false;
    }
  }
  return true;
}

/** What was done, to be taken back as one, also when it stopped half-way. */
function undoFor(run: Run, said: string): RunView["undo"] {
  const { job, made, ws, live } = run;
  if (!made.length) return undefined;
  const mark = (state?: "going" | "gone") => { const v = live?.view.peek(); if (v?.undo) live!.view.value = { ...v, undo: { word: v.undo.word, run: v.undo.run, ...(state ? { state } : {}) } }; };
  const back = async () => {
    mark("going");
    const all = await takeBack(job.title, made);
    mark(all ? "gone" : undefined);
    return all;
  };
  return { word: made.length > 1 ? "Undo all" : "Undo", run: takesBack(said, back, { workspace: ws, done: `“${job.title}” is taken back.` }) };
}

/** Says how it ended: on the screen that shows the run, or in one notice when nobody sees that. */
function end(run: Run, v: RunView, icon: string, long: boolean): void {
  if (run.live) run.live.view.value = v;
  if (run.live?.watched && !showsLock(protection.peek())) return;
  const { undo, request } = v;
  toast(v.said!, { icon, private: true, ...(long ? { ttl: 12_000 } : {}), ...(request ? { action: "Review", onAction: () => { reviewRequestId.value = request; } } : undo ? { action: undo.word, undo: true, onAction: undo.run } : {}) });
}

async function go(run: Run, from: number): Promise<void> {
  const { job, ws, live, answered, made } = run;
  for (const [i, before] of job.steps.entries()) {
    if (i < from) continue;
    if (live) live.view.value = { state: "going", at: i, ...(live.stop.peek() ? { stopping: true } : {}) };
    const no = live?.stop.peek() ? YOU : stopped(ws), filled = fillFromSteps(before, answered);
    const r: Went = no ? { is: "out", name: "the next one", why: no }
      : "missing" in filled ? { is: "out", name: await calledNow(before), why: `step ${filled.missing} did not give what it needs` }
      : filled.step.do === "run" ? await runOne(filled.step, run) : doOne(filled.step, run.open);
    if (r.is === "done") {
      answered[i] = r.answered;
      const back = r.a && undoOf(r.answered);
      if (back) made.push({ app: r.a!.appId, title: r.a!.title, action: back.action, input: back.input });
      continue;
    }
    if (r.request) void refreshRequests().catch(() => {});
    const undo = undoFor(run, `Did part of “${job.title}”`);
    end(run, { state: "stopped", at: i, said: stoppedWords(job, i, r.name, r.why, !!r.request, r.unsure), ...(r.request ? { request: r.request } : {}), ...(r.unsure ? { unsure: true } : {}), ...(undo ? { undo } : {}) }, r.request ? "shield" : "warn", true);
    return;
  }
  // What only opened or asked is on screen; what ran an action may show nothing.
  if (!job.steps.some((s) => s.do === "run")) return;
  const undo = undoFor(run, `Ran “${job.title}”`);
  end(run, { state: "done", at: job.steps.length, said: allDoneWords(job), ...(undo ? { undo } : {}) }, "check", false);
}

const begin = (job: StepJob, open: Open): Run => ({ job, open, ws: activeWorkspaceId.peek(), answered: [], made: [] });

/** `open`: how the launcher's own window opens a view. */
export const runSteps = (job: StepJob, open: Open = openHere): Promise<void> => go(begin(job, open), 0);

/** The same with a screen that follows it: it waits where the person is asked, can be stopped, and can go on from where it stopped. */
export function startLiveRun(job: StepJob, open: Open): LiveRun {
  const live = { view: signal<RunView>({ state: "going", at: 0 }), stop: signal(false), watched: true };
  const run: Run = { ...begin(job, open), live };
  void go(run, 0);
  return {
    job, view: live.view,
    watch: (on) => { live.watched = on; },
    stop: () => {
      const v = live.view.peek();
      if (v.state !== "going" && v.state !== "waits") return;
      live.view.value = { ...v, stopping: true };
      live.stop.value = true;
    },
    goOn: () => {
      const v = live.view.peek();
      // What was taken back is no longer there for the steps after it.
      if (v.state !== "stopped" || v.undo?.state) return;
      live.stop.value = false;
      void go(run, v.at);
    },
  };
}

/** The floating launcher's pick, in the main window. */
export async function runStepsPayload(payload: Record<string, unknown>): Promise<void> {
  const job = readStepJob(payload);
  if (job) await runSteps(job);
}
