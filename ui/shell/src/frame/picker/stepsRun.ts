// Does the steps of a command in order, in the window that has the workspace: the launcher in that window calls `runSteps`, and
// the floating one sends `{ kind: "steps" }` (`runStepsPayload`). Everything a step needs was asked in the launcher before the
// first one ran (launch.ts). It stops at the first that is refused, fails or waits for approval, and one notice says what was
// done and what was not. An action goes to the host as the person, under its ordinary rules, and is looked up again in its
// turn: one that sends or deletes and was not agreed to is not run.
import type { ActionInfo } from "@mini/types";
import { api, explain } from "../../api/client";
import { protection, showsLock } from "../../state/lock";
import { openUrl } from "../../state/openUrl";
import { noteRecdoAction } from "../../state/recdoStore";
import { activeWorkspaceId, agentApp, appById, openView, refreshRequests, reviewRequestId, toast } from "../../state/store";
import { recordAction } from "../../state/usage";
import { askAgent } from "../commands";
import { focusFrontView } from "../focusReturn";
import { isRisky } from "../palette/barRows";
import { undoOf } from "../palette/barUndo";
import { takesBack } from "../../state/launcherUndo";
import { fillFromSteps, typedInput } from "./ownFill";
import { readStepJob, stoppedWords, type ReadyStep, type StepJob } from "./steps";

type Went = { is: "done"; answered?: unknown; a?: ActionInfo } | { is: "out"; name: string; why: string; request?: string };
const DONE: Went = { is: "done" };
const nameOf = (appId: string): string => appById.peek().get(appId)?.manifest.name ?? appId;

/** Why nothing may be done now, or null: Mini was locked, or another workspace came to the front, while the ones before it ran. */
const stopped = (ws: string): string | null => (showsLock(protection.peek()) ? "Mini was locked" : activeWorkspaceId.peek() !== ws ? "another workspace came to the front" : null);

async function runOne(s: Extract<ReadyStep, { do: "run" }>, ws: string): Promise<Went> {
  let a: ActionInfo | undefined;
  const out = (why: string, request?: string): Went => ({ is: "out", name: a ? `“${a.title}”` : "an action", why, ...(request ? { request } : {}) });
  try {
    a = (await api.actions()).find((x) => x.appId === s.appId && x.id === s.action);
    if (!a) return out("no app in Mini offers it any more");
    if (isRisky(a) && !s.asked) return out("it sends or deletes something, and you were not asked about that. Run the command again");
    const no = stopped(ws);
    if (no) return out(no);
    const input = typedInput(a.input, s.input);
    const r = await api.invoke({ action: a.id, input });
    recordAction(a.appId, a.id);
    void noteRecdoAction({ appId: a.appId, appName: a.appName, id: a.id, title: a.title, sideEffect: a.sideEffect, schema: a.input }, input, r.status, s.asked);
    return r.status === "ok" ? { is: "done", answered: r.output, a } : r.status === "pending" ? out("it needs your approval first", r.request) : out(r.error?.message ?? "it was not allowed");
  } catch (e) { return out(explain(e)); }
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

/** `open`: how the launcher's own window opens a view. */
export async function runSteps(job: StepJob, open: Open = openHere): Promise<void> {
  const ws = activeWorkspaceId.peek();
  const answered: unknown[] = [], made: Change[] = [];
  /** What was done can be taken back as one, also when it stopped half-way. */
  const undo = (said: string) => (made.length ? { action: made.length > 1 ? "Undo all" : "Undo", undo: true, onAction: takesBack(said, () => takeBack(job.title, made), { workspace: ws, done: `“${job.title}” is taken back.` }) } : {});
  for (const [i, before] of job.steps.entries()) {
    const no = stopped(ws), filled = fillFromSteps(before, answered);
    const r: Went = no ? { is: "out", name: "the next one", why: no }
      : "missing" in filled ? { is: "out", name: await calledNow(before), why: `step ${filled.missing} did not give what it needs` }
      : filled.step.do === "run" ? await runOne(filled.step, ws) : doOne(filled.step, open);
    if (r.is === "done") {
      answered.push(r.answered);
      const back = r.a && undoOf(r.answered);
      if (back) made.push({ app: r.a!.appId, title: r.a!.title, action: back.action, input: back.input });
      continue;
    }
    const request = r.request;
    if (request) void refreshRequests().catch(() => {});
    toast(stoppedWords(job, i, r.name, r.why, !!request), { icon: request ? "shield" : "warn", private: true, ttl: 12_000, ...(request ? { action: "Review", onAction: () => { reviewRequestId.value = request; } } : undo(`Did part of “${job.title}”`)) });
    return;
  }
  // What only opened or asked is on screen; what ran an action may show nothing.
  if (job.steps.some((s) => s.do === "run")) toast(`“${job.title}”: ${job.steps.length === 2 ? "both" : `all ${job.steps.length}`} steps are done.`, { icon: "check", private: true, ...undo(`Ran “${job.title}”`) });
}

/** The floating launcher's pick, in the main window. */
export async function runStepsPayload(payload: Record<string, unknown>): Promise<void> {
  const job = readStepJob(payload);
  if (job) await runSteps(job);
}
