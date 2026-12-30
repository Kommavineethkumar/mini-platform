// One `change_together` call, from the list to its end (core/together.ts has the rules): plan the order, ask once, make the changes one
// by one through the loop's own `execTool` (so every rule, wall and question a single call meets still holds), and put back what was
// made when one can't be.
import { afterCut } from "./after-restart";
import { invokeKey } from "./invoke-key";
import { byThePerson, type UndoPlatform } from "./going-back";
import {
  changeCallId, keptChange, notAllMade, parseTogether, planTogether, putGroupBack, saysNotDone, takesFrom, withValues,
  type MadeChange, type PlannedChange, type Together, type TogetherChange,
} from "./together";
import { fileRecord } from "./files";
import { snapshotRefs, type SnapshotRecorder } from "./snapshots";
import { stepTitle } from "./prompt";
import type { ActionInfo, AgentPlatform, ContentBlock, Mode, Run, RunContext, Step, UnsureStep, WaitResult } from "./types";

type Result = Extract<ContentBlock, { type: "tool_result" }>;
interface ToolUse { id: string; name: string; input: unknown }

/** What the run gives a group. */
export interface GroupRun {
  p: AgentPlatform;
  run: Run;
  action: string;
  mode: () => Mode;
  ctx: RunContext | undefined;
  recorder: SnapshotRecorder;
  signal?: AbortSignal;
  now: () => number;
  newId: (prefix: string) => string;
  /** The tool of that name; `loaded`: it exists and was not offered yet, and is from now on; or what to tell the model. */
  find: (name: string) => { tool: string; action: ActionInfo } | { loaded: string } | { error: string };
  /** The person's rules for one change: the mode it goes in, and why it may not be made at all. */
  rules: (action: ActionInfo, input: unknown) => Promise<{ mode: Mode; denied?: string }>;
  /** The input as the call will carry it, so that the list and the call are the same to the host. */
  scoped: (action: ActionInfo, input: Record<string, unknown>) => unknown;
  /** Whether so many more steps still fit in this run. */
  fits: (steps: number) => boolean;
  /** Why the run may change nothing yet: a plan the person has not started. `unseen`: nobody is asked about this list, so a big one needs one. */
  held: (changes: readonly PlannedChange[], unseen: boolean) => string | undefined;
  /** Whether a change may already have been made, in a step Mini was closed in (`mayRepeat`): the person is asked about that one by itself. */
  maybeMade: (change: PlannedChange) => boolean;
  /** One that Mini was closed in, and nobody can say whether it was made: it is not made again without asking. */
  unsure: (step: UnsureStep) => void;
  /** Every change asks for itself anyway: no list to say yes to. */
  asksEach: boolean;
  dryRun: boolean;
  make: (use: ToolUse) => Promise<ContentBlock>;
  /** What a call that went through answered. */
  answer: (callId: string) => unknown;
  add: (step: Step) => void;
  save: () => Promise<void>;
  /** The run waits for the person, or goes on. */
  waits: (waiting: boolean) => Promise<void>;
}

/** The change in words. One that only has a text ("Create a note") is named by its first line. */
function named(action: ActionInfo, input: Record<string, unknown>, answers: ReadonlyMap<number, unknown> = new Map()): string {
  const title = stepTitle(action, action.id, input);
  if (title !== action.title) return title;
  const first = typeof input.text === "string" ? input.text.split("\n", 1)[0]?.replace(/^#+\s*/, "").trim() ?? "" : "";
  const held = ["deck", "list", "board", "category", "label", "id"].map((k) => input[k]).find((v): v is string => typeof v === "string" && !!v.trim() && !v.startsWith("{{")) ?? "";
  const name = first && !first.startsWith("{{") ? first : calledIn(answers, held) || (held === input.id || ID.test(held) ? "" : held);
  return name ? stepTitle(action, action.id, { title: name }) : title;
}
/** Take what a change had made, and is there no more, off the run's record of what it wrote. */
export function leaveOff(run: Pick<Run, "files">, back: MadeChange): void {
  const made: { path?: string; id?: string }[] = back.files.filter((f) => !f.existed);
  // One that an app keeps, such as an event, has no copy: its answer names it.
  const item = fileRecord({ id: back.action, appId: "", title: "" }, undefined, back.output, [], 0);
  if (item && !item.existed) made.push(item);
  if (made.length) run.files = run.files?.filter((r) => !made.some((f) => (f.path ? f.path === r.path : !!f.id && f.id === r.id)));
}
/** What an answer calls the thing one of its values names: "Portugal" for the id of that deck. */
function calledIn(answers: ReadonlyMap<number, unknown>, id: string): string {
  const find = (v: unknown, deep: number): string => {
    if (!v || typeof v !== "object" || deep > 4) return "";
    const o = v as Record<string, unknown>;
    if (o.id === id) for (const k of ["name", "title"]) if (typeof o[k] === "string" && (o[k] as string).trim()) return o[k] as string;
    for (const x of Object.values(o)) { const name = find(x, deep + 1); if (name) return name; }
    return "";
  };
  for (const v of answers.values()) { const name = find(v, 0); if (name) return name; }
  return "";
}
/** Letters and digits nobody can read: `d_my20k2cg4uptb`, or a uuid. */
const ID = /^(?:[a-z]+[_:-])?(?=[^ ]*\d)[a-z0-9-]{8,}$/i;
/** Why one was not made, as its row tells the person themselves. */
const toPerson = (why: string) => why.replace(/^The person denied it(?=[.:])/, "You said no").replace(/^The request expired before anyone answered\.$/, "Nobody answered in time.");
/** What a host's answer to `cancelRequest` must say to prove a pending request's action never ran and never will. */
export const REQUEST_WITHDRAWN = new Set<string | undefined>(["cancelled", "denied", "expired"]);
const UNANSWERED = "It still waited for a yes when Mini was closed.";
const MAX_WAIT_ROUNDS = 1000;
const codeOf = (e: unknown) => (e as { code?: unknown } | undefined)?.code;
const words = (e: unknown) => (e instanceof Error ? e.message : typeof (e as { message?: unknown } | undefined)?.message === "string" ? (e as { message: string }).message : String(e));
const textOf = (b: ContentBlock): string => (b.type !== "tool_result" ? "" : typeof b.content === "string" ? b.content : b.content.flatMap((c) => (c.type === "text" ? [c.text] : [])).join("\n"));
const many = (n: number) => `${n} change${n === 1 ? "" : "s"}`;

/** The platform that puts things back: the app's own call, for no task, as when the person presses Undo. After a Stop it waits for nobody. */
function undoing(g: GroupRun): UndoPlatform {
  if (!g.signal?.aborted) return byThePerson(g.p);
  return { store: g.p.store, listTools: () => g.p.listTools(), invoke: (a, i, _t, _m, c) => g.p.invoke(a, i, undefined, undefined, c) };
}

/** Put back what a group made so far and note it on its steps, the run's list of files and its checkpoint. */
async function takeBack(g: GroupRun, step: Step, load: (i: number) => Promise<MadeChange | undefined>): Promise<void> {
  const together = step.together as Together;
  const loaded = new Map<number, MadeChange>();
  await putGroupBack({
    p: undoing(g), together, ctx: g.ctx, task: `together:${step.id}`,
    load: async (i) => {
      const made = await load(i);
      if (made) loaded.set(i, made);
      return made;
    },
    onBack: async (i) => {
      const child = g.run.steps.find((s) => s.id === together.changes[i]?.stepId);
      if (child) child.takenBack = true;
      const back = loaded.get(i), files = back?.files ?? [];
      if (back) leaveOff(g.run, back);
      await g.recorder.forget(files);
      await g.save();
    },
  });
}

export async function changeTogether(tu: ToolUse, g: GroupRun): Promise<Result> {
  const res = (content: string, isError = false): Result => ({ type: "tool_result", toolUseId: tu.id, content, ...(isError ? { isError } : {}) });
  const before = g.run.steps.find((s) => s.toolUseId === tu.id && s.together && GOING.has(s.together.status));
  if (before) return res(await cutShort(g, before), true);

  // ---- the list, whole and right before anything is asked or done
  const parsed = parseTogether(tu.input);
  if ("error" in parsed) return res(`Nothing was changed. ${parsed.error}`, true);
  const found = [], loaded: string[] = [];
  for (const [i, c] of parsed.changes.entries()) {
    const t = g.find(c.tool);
    if ("error" in t) return res(`Nothing was changed. Change ${i + 1}: ${t.error}`, true);
    if ("loaded" in t) loaded.push(t.loaded);
    else found.push({ tool: t.tool, action: t.action, input: c.input });
  }
  // The model guessed their inputs: it sees all of the schemas at once, and sends the list one more time.
  if (loaded.length) return res(`Nothing was changed: ${[...new Set(loaded)].map((n) => `"${n}"`).join(", ")} ${loaded.length === 1 ? "was" : "were"} not loaded. ${loaded.length === 1 ? "It is" : "They are"} now: send the list again with input that fits.`, true);
  const planned = planTogether(found);
  if ("error" in planned) return res(`Nothing was changed. ${planned.error}`, true);
  const { changes } = planned;
  const twice = changes.find((c) => g.maybeMade(c));
  if (twice) return res(`Nothing was changed. Change ${twice.asked} (${twice.tool}) may already have happened: Mini was closed while it was being made. Look in the app first. If it is not there, call ${twice.tool} by itself, and Mini asks the person. Send the others in a list without it.`, true);
  let mode = g.mode();
  for (const c of changes) {
    const r = await g.rules(c.action, c.input);
    if (r.denied) return res(`Nothing was changed. Change ${c.asked}: ${r.denied}`, true);
    if (r.mode === "ask" || r.mode === "read") mode = r.mode;
  }
  if (!g.fits(changes.length)) return res(`Nothing was changed: too few steps are left in this run for ${many(changes.length)}. Tell the person what is left to do.`, true);
  const held = g.held(changes, false);
  if (held) return res(held, true);

  const together: Together = {
    title: parsed.title, status: "asking",
    changes: changes.map((c): TogetherChange => {
      const from = [...new Set(takesFrom(c.input).map((r) => r.n - 1))];
      return { action: c.action.id, title: named(c.action, c.input), app: c.action.appName ?? c.action.appId, state: "waiting", ...(c.stays ? { stays: true as const } : {}), ...(from.length ? { builtOn: from } : {}) };
    }),
  };
  const step: Step = { id: g.newId("step"), kind: "tool", action: g.action, virtual: "together", toolUseId: tu.id, title: parsed.title, together, status: "running", countsTowardLimit: false, startedAt: g.now(), ...(g.dryRun ? { simulated: true } : {}) };
  const end = async (status: Step["status"], said: string, error?: string): Promise<Result> => {
    step.status = status;
    step.endedAt = g.now();
    if (error) step.error = error;
    else step.summary = said;
    await g.save();
    return res(said, status !== "ok");
  };
  const none = (why: string, error: string, status: Step["status"] = "error") => {
    together.status = "none";
    for (const c of together.changes) c.state = "not-made";
    return end(status, `Nothing was changed. ${why}`, error);
  };

  // ---- one yes for the list
  let listed: Awaited<ReturnType<NonNullable<AgentPlatform["changeTogether"]>>> | undefined;
  if (!g.dryRun && !g.asksEach && g.p.changeTogether) {
    try {
      listed = await g.p.changeTogether(g.run.id, { mode, changes: changes.map((c) => ({ action: c.action.id, input: g.scoped(c.action, c.input), ...(c.stays ? { stays: true as const } : {}) })) }, g.ctx);
    } catch (e) {
      const n = (e as { detail?: { change?: unknown } } | undefined)?.detail?.change;
      const wrong = typeof n === "number" ? changes[n - 1] : undefined;
      // A host from before this op: each change asks for itself, as it did.
      if (wrong || codeOf(e) !== "not_found") return res(`Nothing was changed. ${wrong ? `Change ${wrong.asked}: ` : ""}${words(e).replace(/^Change \d+: /, "")}`, true);
    }
  }
  if (!listed?.request) {
    const held = g.held(changes, true);
    if (held) return res(held, true);
  }
  g.add(step);
  if (listed?.request) {
    const w = await answered(g, step, listed.request, listed.expiresAt);
    if (g.signal?.aborted) return none("The person stopped the run before they answered.", "Stopped before you answered.", "stopped");
    if (w.status === "denied") return none(`The person said no to the list${w.note ? `: ${w.note}` : "."} Do not send it again as it is. Ask what they want instead, or go on without it.`, w.note ? `You said no: ${w.note}` : "You said no.", "denied");
    if (w.status !== "allowed") return none("Nobody answered in time. Say what you were about to do and stop.", "Nobody answered in time.");
  }

  // ---- make them, one after the other
  together.status = "making";
  const answers = new Map<number, unknown>();
  const made = new Map<number, MadeChange>();
  const said: string[] = [];
  let stopped: { at: number; why: string } | undefined;
  for (const [i, c] of changes.entries()) {
    const shown = together.changes[i];
    const fail = (state: "failed" | "unknown", why: string) => { shown.state = state; shown.reason = toPerson(why); stopped = { at: i, why }; };
    if (g.signal?.aborted) { fail("failed", "The run was stopped."); break; }
    const filled = g.dryRun ? { input: c.input } : withValues(c.input, answers);
    if ("missing" in filled) { fail("failed", `The answer it needs has no "${filled.missing}".`); break; }
    shown.state = "making";
    await g.save();
    const kept = g.recorder.list.length;
    const callId = changeCallId(step.id, i + 1);
    const result = await g.make({ id: callId, name: c.tool, input: filled.input });
    const child = g.run.steps.find((s) => s.toolUseId === callId);
    if (child) { shown.stepId = child.id; shown.title = named(c.action, filled.input, answers); }
    const text = textOf(result), output = g.answer(callId), not = saysNotDone(c.action.id, filled.input, output);
    if (child?.status !== "ok" || child.blocked || child.customs || child.unsettled || not) {
      // Sent, and then no word back: it may have been done all the same.
      const unsure = !!child?.unsettled || (child?.status === "stopped" && !child.error) || UNSURE.test(text);
      fail(unsure ? "unknown" : "failed", not ?? child?.error ?? (text || "It was not done."));
      said.push(text);
      break;
    }
    const files = g.recorder.list.slice(kept).filter((f) => f.action === c.action.id);
    shown.state = "made";
    if (files.length) shown.copies = files.flatMap(snapshotRefs);
    answers.set(i + 1, output);
    made.set(i, { action: c.action.id, app: shown.app, output, files });
    said.push(`${c.asked}. ${c.tool}: ${text}`);
    await g.save();
  }

  if (!stopped) {
    together.status = "made";
    const all = g.dryRun ? `Dry run: all ${many(changes.length)} would be made together.` : `All ${many(changes.length)} were made together.`;
    await end("ok", all);
    return res(`${all}\n${said.join("\n")}`);
  }

  // ---- one could not be made
  const { at, why } = stopped as { at: number; why: string };
  for (const c of together.changes.slice(at + 1)) c.state = "not-made";
  // Somebody has already been told: what they were told about is not taken away under them.
  const told = changes.some((c, i) => i < at && c.action.sideEffect === "external");
  if (told) together.status = "partly";
  else {
    await g.save();
    await takeBack(g, step, async (i) => made.get(i));
  }
  const failed = changes[at];
  const lead = g.signal?.aborted ? "The person stopped it." : `Change ${failed.asked} (${together.changes[at].title}) was not made: ${said[at] ?? why}`;
  const content = `${notAllMade(together, lead)}${told ? " Something had already gone out of Mini, so the changes before it were left as they are." : ""}`;
  await end(g.signal?.aborted ? "stopped" : "error", content, `${together.changes[at].title}: ${why}`);
  return res(content, true);
}

/** What the loop says of a call that may have been done although no answer came. */
const UNSURE = /^Error \((?:timeout|upstream_error|approval_outcome_unknown|unavailable)\)|unknown outcome|it may have/;
const GOING: ReadonlySet<string> = new Set(["asking", "making", "putting-back"]);

/** Wait for the person's answer to the list. */
async function answered(g: GroupRun, step: Step, request: string, expiresAt: number | undefined): Promise<WaitResult> {
  step.status = "waiting";
  step.request = request;
  if (expiresAt) step.requestExpiresAt = expiresAt;
  step.waits = [{ from: g.now() }];
  await g.waits(true);
  let w: WaitResult = { status: "pending" };
  try {
    for (let round = 0; w.status === "pending" && round < MAX_WAIT_ROUNDS && !g.signal?.aborted; round++) w = await g.p.waitRequest(request, g.signal);
  } finally {
    step.waits[0].to = g.now();
    step.status = "running";
    if (w.decidedBy && w.status !== "expired") step.resolvedBy = w.decidedBy;
    if (w.status === "pending") await g.p.cancelRequest?.(request).catch(() => undefined);
    await g.waits(false);
  }
  return w;
}

/** What became of the change Mini was closed in: the host knows, by the call's own key, and a question nobody answered is taken back. */
async function settleCut(g: GroupRun, c: TogetherChange, child: Step, callId: string): Promise<void> {
  const withdrawn = !!child.request && REQUEST_WITHDRAWN.has((await g.p.cancelRequest?.(child.request).catch(() => undefined))?.status);
  const key = invokeKey(g.run.id, 0, callId);
  const ask = async () => afterCut(key ? await g.p.callOutcome?.(g.run.id, key).catch(() => undefined) : undefined, { dispatchedAt: child.startedAt, action: c.action }, g.now());
  let went = withdrawn ? { is: "not_started" as const } : await ask();
  for (let tries = 0; went.is === "running" && tries < 15 && !g.signal?.aborted; tries++) { await new Promise((r) => setTimeout(r, 2_000)); went = await ask(); }
  if (went.is === "not_started") {
    c.state = "not-made";
    c.reason = child.error = child.request ? UNANSWERED : "Mini was closed before it.";
    child.status = "error";
  } else if (went.is === "failed") {
    c.state = "failed";
    c.reason = child.error = "It failed before Mini was closed.";
    child.status = "error";
  } else if (went.is === "done") {
    // Its answer is lost, and with it the app's way back, unless Mini kept a copy of what it changed.
    c.state = "made";
    c.stepId = child.id;
    c.copies = g.recorder.list.filter((f) => f.action === c.action && f.at >= child.startedAt).flatMap(snapshotRefs);
    child.status = "ok";
    child.summary = "Done before Mini closed";
    delete child.error;
  } else {
    c.state = "unknown";
    g.unsure({ action: c.action, title: c.title, input: child.input, at: child.startedAt });
  }
}

/** The app was closed while a group was being made: put back what was, instead of leaving half of it or making it twice. */
async function cutShort(g: GroupRun, step: Step): Promise<string> {
  const together = step.together as Together;
  if (together.status === "asking" && step.request) await g.p.cancelRequest?.(step.request).catch(() => undefined);
  for (const [i, c] of together.changes.entries()) {
    const child = g.run.steps.find((s) => s.toolUseId === changeCallId(step.id, i + 1));
    if (c.state === "making" && child?.status === "ok") {
      c.state = "made";
      c.stepId = child.id;
      c.copies = g.recorder.list.filter((f) => f.action === c.action && f.at >= child.startedAt).flatMap(snapshotRefs);
    } else if (c.state === "making" && child) await settleCut(g, c, child, changeCallId(step.id, i + 1));
    else if (c.state === "making") c.state = "not-made";
    else if (c.state === "waiting") c.state = "not-made";
  }
  if (together.changes.some((c) => c.state === "made" || c.state === "unknown")) await takeBack(g, step, (i) => keptChange(g.p.store, together.changes[i], g.run.steps, g.recorder.list));
  else together.status = "none";
  step.status = "stopped";
  step.error = "Mini was closed before all of it was made.";
  step.endedAt = g.now();
  await g.save();
  return notAllMade(together, "Mini was closed before all of it was made.");
}
