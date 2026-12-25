// Replay (labs, app setting `labsReplay`): "Take back this step" for a step with no kept file copy. The hub's Replay
// "needs one timeline and an inverse per action class" so that notes, mail and calendar return, not only files. Most
// changes in Mini's apps leave no file copy (a note moved to Trash, a note taken out of it, a version put back), but the
// app that made the change may have said how to take it back, in its answer: one of its own actions (`undo` in the
// answer, CONTRACT "Undo from the bar"). Replay keeps the step's answer, so it can offer that same way back later.
//
// Only the app's own action, as its answer named it: an action of another app, one that is not in the catalog any more,
// or one that sends data out of Mini is never offered. The app keeps it safe (Notes' undos carry `expectedUpdatedAt`
// and refuse a note changed since). Nothing runs without the person's press: `stepInverseScope` only reads, and
// `runInverse` runs once per press, through the host's usual path, so approvals apply. When the app's answer to the
// take-back names its own way back, that is the Undo.
import { replayTurns, type ReplayTurn } from "./replay";
import { appName, worldSteps, type WorldStep } from "./replay-world";
import { sameAppHint, type UndoHint } from "./undo-hint";
import type { ActionInfo, AgentPlatform, Conversation, InvokeResponse, KvStore, Run, RunContext, Step } from "./types";

/** What taking back one step through its app covers. */
export interface StepInverse {
  step: WorldStep;
  /** "Notes". */
  appName: string;
  /** The app's own action, as its catalog names it ("Restore a note"). */
  actionTitle: string;
  hint: UndoHint;
  /** The action deletes or overwrites: the panel says so before the press. */
  destructive: boolean;
}

export type StepInverseScope = { ok: true; scope: StepInverse } | { ok: false; reason: string };

/** What one press did: the app's answer, and its own way back from that, when it named one. */
export type InverseOutcome =
  | { status: "done"; again: UndoHint | null; unchanged: boolean }
  | { status: "pending" }
  | { status: "refused"; reason: string };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const ctxOf = (conv: Conversation): RunContext | undefined => (conv.projectId ? { workspace: conv.projectWorkspace, project: conv.projectId } : undefined);
const errText = (e: unknown) => (isObj(e) && typeof e.message === "string" ? e.message : e instanceof Error ? e.message : String(e));

/**
 * The step's kept answer: inline when it was short enough, else the full copy kept out of band (`outputRef`), read once.
 * Only `get` is used.
 */
export async function answerOf(store: Pick<KvStore, "get">, step: Step): Promise<unknown> {
  const out = step.output;
  if (!(isObj(out) && out._truncated === true)) return out;
  if (typeof step.outputRef !== "string" || !step.outputRef.startsWith("out:")) return undefined;
  const doc = await store.get<unknown>(step.outputRef).catch(() => undefined);
  const text = typeof doc === "string" ? doc : isObj(doc) && typeof doc.text === "string" && doc.truncated !== true ? doc.text : undefined;
  if (text === undefined) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

/** The run step behind a world step. */
const rawStep = (runs: Readonly<Record<string, Run | undefined>>, s: WorldStep): Step | undefined => runs[s.runId]?.steps.find((x) => x.id === s.stepId);

/** An answer that says it changed nothing (`{deleted: false}`, `{restored: false}`). */
function saidUnchanged(output: unknown): boolean {
  if (!isObj(output)) return false;
  const flags = ["deleted", "restored", "updated", "removed", "changed"].filter((k) => typeof output[k] === "boolean");
  return flags.length > 0 && flags.every((k) => output[k] === false);
}

/**
 * What taking back step `stepId` (`<runId>:<stepId>`) through its app would run: the app's own action from the step's
 * kept answer, checked against the catalog. Reads the kept answer and the action list; changes nothing.
 */
export async function stepInverseScope(
  p: Pick<AgentPlatform, "store" | "listTools">,
  conv: Conversation,
  runs: Readonly<Record<string, Run | undefined>>,
  stepId: string,
  turns: readonly ReplayTurn[] = replayTurns(conv),
): Promise<StepInverseScope> {
  const step = worldSteps(conv, runs, turns).find((s) => s.id === stepId);
  if (!step) return { ok: false, reason: "That step is no longer in this chat's turns." };
  if (step.outside) return { ok: false, reason: "It was done outside Mini, so it can't be taken back." };
  if (step.simulated) return { ok: false, reason: "It was a dry run and changed nothing." };
  if (step.files.length) return { ok: false, reason: "It changed files this chat kept copies of; take those back instead." };
  const raw = rawStep(runs, step);
  if (raw?.kind !== "tool" || raw.status !== "ok") return { ok: false, reason: "It did not finish, so there is nothing to take back." };
  const name = appName(step.app);
  const hint = sameAppHint(raw.action, await answerOf(p.store, raw));
  if (!hint) return { ok: false, reason: `${name} gave no way to take this step back.` };
  const back = await wayBack(p, raw.action ?? "", hint, name);
  if (!back.ok) return back;
  return { ok: true, scope: { step, appName: back.action.appName || name, actionTitle: back.action.title, hint, destructive: back.action.sideEffect === "destructive" } };
}

/**
 * A way back checked against the catalog: `hint.action` is listed, by the same app as `from`, and sends nothing out of
 * Mini. Reads the action list only.
 */
export async function wayBack(p: Pick<AgentPlatform, "listTools">, from: string, hint: UndoHint, name: string): Promise<{ ok: true; action: ActionInfo } | { ok: false; reason: string }> {
  let tools: ActionInfo[];
  try { tools = await p.listTools(); } catch (e) { return { ok: false, reason: `Mini could not read the list of actions: ${errText(e)}` }; }
  const own = tools.find((a) => a.id === from);
  const back = tools.find((a) => a.id === hint.action);
  if (!own || !back) return { ok: false, reason: `${name} no longer offers that way back.` };
  if (back.appId !== own.appId) return { ok: false, reason: "That way back belongs to another app, so it is not offered." };
  if (back.sideEffect === "external" || back.card?.cost?.dataOut) return { ok: false, reason: "That way back would send data out of Mini, so it is not offered." };
  return { ok: true, action: back };
}

/**
 * Run one of the app's own ways back, once, on the person's press: the take-back itself, or its Undo (`hint` from the
 * take-back's answer). The host's usual path applies, so a rule that asks still asks. Answers what the app said.
 */
export async function runInverse(
  p: Pick<AgentPlatform, "invoke">,
  conv: Conversation,
  scope: Pick<StepInverse, "step" | "appName">,
  hint: UndoHint,
  what: "take-back" | "undo",
): Promise<InverseOutcome> {
  let res: InvokeResponse;
  try {
    res = await p.invoke(hint.action, hint.input, `replay-${what}:${scope.step.id}`, undefined, ctxOf(conv));
  } catch (e) {
    return { status: "refused", reason: errText(e) };
  }
  if (res.status === "pending") return { status: "pending" };
  if (res.status === "denied") return { status: "refused", reason: res.error?.message || "Not allowed." };
  // Schedule and others answer a refusal instead of failing: it changed nothing, and says why.
  if (saidUnchanged(res.output) && isObj(res.output) && typeof res.output.message === "string" && res.output.message) return { status: "refused", reason: res.output.message };
  return { status: "done", again: sameAppHint(hint.action, res.output), unchanged: saidUnchanged(res.output) };
}
