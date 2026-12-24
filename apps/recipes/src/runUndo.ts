// "Undo this run" (`recipes.run.undo.v1`): the ways back a run's steps answered with (runHints.ts), run newest first through
// the host's usual path, so its rules and questions apply to each as to any call.
//
//   who    the person only: Mini itself, or Recipes' own view on their press. Never an agent, another app, a run's own step
//          (worker.ts `runSteps` skips it) or anything started inside a task.
//   once   a step taken back is marked in the run's record at once and loses its way back, and one undo of a run goes at a time (undoLock.ts).
//   asks   a way back the host lists as deleting something runs only when `confirmed` names its step; else it is left, and says so.
//   lists  a step that went through a list has one way back for each thing it did: they go newest first too, each marked at
//          once, and one that is refused is left while the others go on.
//   inner  a step that ran another recipe is taken back by undoing that run, in the same way and with the same yes, at that step's
//          turn. What was taken back is marked in that run's own record, whichever run the undo began from, so nothing is undone twice.
//   safe   the app decides whether the thing is still as the run left it. One that refuses is reported and the others go on.
import { within } from "./clock";
import type { WorkerCtx } from "@mini/sdk/worker";
import { type RunRecord, APP_ID } from "./core";
import { changeKv } from "./kvChange";
import type { ListedAction } from "./practice";
import { DEEP, innerRunsOf, keysOf, ranBy } from "./innerRuns";
import { type LeftStep, type StepUndo, plainLine, tooOldToUndo, undoDeletes, undoProblem, waysBack } from "./runHints";
import { canUndo, didOf, undoneText, withUndone, withWays } from "./runDid";
import { refused } from "./stepFail";
import { lockUndo } from "./undoLock";

export interface RunUndoInput {
  runId: string;
  /** Where the run is kept: a run by hand by its recipe, a routine's run by its routine. */
  recipeId?: string;
  routineId?: string;
  /** Only these steps, by index. Absent: every step that can be taken back. */
  steps?: number[];
  /** The steps whose undo deletes something and that the person said yes to, by index. */
  confirmed?: number[];
}
export interface RunUndoOutput { undone: number[]; left: LeftStep[]; text: string }

export interface RunUndoDeps {
  /** The storage keys that may hold the run: one of them must, and it is marked wherever it is. */
  keys: readonly string[];
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
  del(key: string): Promise<unknown>;
  actions(): Promise<readonly ListedAction[]>;
}

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
export const ONLY_YOU = "Only you can undo a run, from Recipes.";
export const NEEDS_YES = "Undoing it deletes something, so it needs your yes first.";
export const BEING_UNDONE = "This run is being undone right now. Wait until that is done.";
const TAKEN_OVER = "The undo was started again, so this one stopped here.";
/** Left over, before the call's time is up, for keeping the record. */
const CLOSING_MS = 5_000;

export function checkUndoCaller(actor: unknown, task: unknown): void {
  const a = actor as { kind?: unknown; appId?: unknown } | null;
  if (!task && (a?.kind === "user" || (a?.kind === "app" && a.appId === APP_ID))) return;
  throw fail("forbidden", ONLY_YOU);
}

/** The record's id and the one place it is kept under, from the input. */
export function undoTarget(input: Partial<RunUndoInput> | undefined): { runId: string; recipeId?: string; routineId?: string } {
  const text = (v: unknown) => (typeof v === "string" && v.length > 0 && v.length <= 200 ? v : undefined);
  const runId = text(input?.runId), recipeId = text(input?.recipeId), routineId = text(input?.routineId);
  if (!runId) throw fail("invalid_input", '"runId" is required.');
  if (!recipeId === !routineId) throw fail("invalid_input", 'Give either "recipeId" or "routineId", for where the run is kept.');
  return { runId, ...(recipeId ? { recipeId } : {}), ...(routineId ? { routineId } : {}) };
}

const indexes = (v: unknown, name: string): Set<number> | undefined => {
  if (v === undefined || v === null) return undefined;
  if (!Array.isArray(v) || !v.every((n) => Number.isInteger(n) && n >= 0)) throw fail("invalid_input", `"${name}" must be a list of step indexes.`);
  return new Set(v as number[]);
};

/** An answer that says it changed nothing (`{deleted: false}`, `{restored: false}`), as the Agent's Replay reads it. */
function unchanged(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  const flags = ["deleted", "restored", "updated", "removed", "changed"].map((k) => (output as Record<string, unknown>)[k]).filter((v) => typeof v === "boolean");
  return flags.length > 0 && flags.every((v) => v === false);
}

/** What an app's own undo of many things left as it was (`leftCount`, `left`: Files' ways back), or undefined when that was nothing. */
function stayed(output: unknown): Omit<LeftStep, "step"> | undefined {
  const o = (typeof output === "object" && output !== null ? output : {}) as { leftCount?: unknown; left?: unknown; putAway?: unknown; putBack?: unknown };
  if (typeof o.leftCount !== "number" || !(o.leftCount > 0)) return undefined;
  const first = (Array.isArray(o.left) ? o.left[0] : undefined) as { name?: unknown; reason?: unknown } | undefined;
  const name = plainLine(first?.name, 60), reason = plainLine(first?.reason, 200)?.replace(/[.\s]+$/, "");
  const some = [o.putAway, o.putBack].some((n) => typeof n === "number" && n > 0);
  return { why: `${o.leftCount} ${o.leftCount === 1 ? "file" : "files"} stayed${name ? `, ${o.leftCount === 1 ? "" : "first "}“${name}”` : ""}${reason ? `: ${reason}` : ""}.`, ...(some ? { partly: true as const } : {}) };
}

/** Why an undo did not go through, in words, and whether another try could help. */
function whyLeft(e: unknown): Omit<LeftStep, "step"> {
  const err = e as { code?: unknown; message?: unknown; detail?: Record<string, unknown> | null } | null;
  const code = typeof err?.code === "string" ? err.code : "";
  const detail = err?.detail ?? {};
  if (code === "request_expired" || (code === "timeout" && detail.request !== undefined)) return { why: "Nobody answered when Mini asked about it." };
  if (code === "timeout") return { why: "Its app took too long to answer. Look at it before you try again." };
  if (refused(code, detail)) return { why: "It was not allowed." };
  const said = plainLine(err?.message, 200)?.replace(/^Error:\s*/, "") || "Its app could not undo it.";
  return { why: /[.!?…]$/.test(said) ? said : `${said}.`, ...(code === "conflict" || code === "not_found" || code === "invalid_input" ? { final: true as const } : {}) };
}

/** One caller at a time for `key` (an answer to a waiting run, waitingRuns.ts). False while another has it. */
export async function claim(ctx: Pick<WorkerCtx, "cap">, d: { get<T>(key: string): Promise<T | null>; set(key: string, value: unknown): Promise<unknown> }, key: string, now: number, forMs: number): Promise<boolean> {
  const held = await d.get<number>(key);
  if (held !== null && within(held, now, forMs)) return false;
  try {
    const cas = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: held === null ? { present: false } : { present: true, value: held }, replacement: { present: true, value: now } });
    if (typeof cas?.swapped === "boolean") return cas.swapped;
  } catch { /* a host without it: kept the plain way */ }
  await d.set(key, now);
  return true;
}

const find = (list: readonly RunRecord[] | null, t: { runId: string; recipeId?: string }): RunRecord | undefined =>
  list?.find((r) => r.id === t.runId && (t.recipeId === undefined || r.recipeId === t.recipeId));

/** `deep`: how many runs it is inside. */
export async function undoRun(input: RunUndoInput, ctx: WorkerCtx, d: RunUndoDeps, deep = 0): Promise<RunUndoOutput> {
  checkUndoCaller(ctx.actor, ctx.task);
  const target = undoTarget(input);
  const only = indexes(input.steps, "steps");
  const yes = indexes(input.confirmed, "confirmed") ?? new Set<number>();
  /** The run as it is kept now, from the first place that has it. */
  const kept = async (): Promise<RunRecord | undefined> => {
    for (const key of d.keys) { const run = find(await d.get<RunRecord[]>(key), target); if (run) return run; }
    return undefined;
  };
  const started = Date.now();
  if (!(await kept())) throw fail("not_found", "This run is no longer kept, so it can't be undone.");
  const lock = await lockUndo(ctx, d, target.runId, started);
  if (!lock) throw fail("conflict", BEING_UNDONE);
  try {
    // Read once more, now that no other undo of it can be going.
    let run = await kept();
    if (!run) throw fail("not_found", "This run is no longer kept, so it can't be undone.");
    if (run.status === "waiting") throw fail("conflict", "This run still waits for your answer. Answer it or stop it first.");
    if (tooOldToUndo(run, started)) throw fail("conflict", "This run is more than 30 days old, so it can't be undone any more.");
    /** Mark it wherever it is kept, on the list as it is now: a run that ended meanwhile stays. */
    const change = async (to: (r: RunRecord) => RunRecord) => {
      if (run) run = to(run);
      for (const key of d.keys) {
        await changeKv<RunRecord[]>(ctx, key, (list) => (list?.some((r) => r.id === target.runId) ? list.map((r) => (r.id === target.runId ? to(r) : r)) : undefined));
      }
    };
    const mark = (undone: number[], left: LeftStep[]) => { const at = Date.now(); return change((r) => withUndone(r, undone, left, at)); };
    const unmarked = (e: unknown) => ctx.log("undo not marked", String((e as Error)?.message ?? e));
    const outOfTime = () => ctx.deadlineAt !== undefined && Date.now() + CLOSING_MS > ctx.deadlineAt;
    /** Do one way back. Why it did not go through, or undefined when it did. */
    const back = async (undo: StepUndo): Promise<Omit<LeftStep, "step"> | undefined> => {
      if (!(await lock.mine())) throw fail("conflict", TAKEN_OVER);
      try {
        const said = await ctx.invoke(undo.action, undo.input);
        return unchanged(said) ? { why: "There was nothing left to undo.", final: true } : stayed(said);
      } catch (e) { return whyLeft(e); }
    };
    /** Take back what a step did for each thing in a list, the last one first. Undefined when all of it was. */
    const backEach = async (step: number, action: string, ways: readonly StepUndo[], actions: readonly ListedAction[]): Promise<LeftStep | undefined> => {
      const s = run?.steps[step];
      const all = s?.times?.done ?? ways.length;
      let taken = s?.takenBack ?? 0, why = "", late = false;
      const lost = Math.max(0, all - taken - ways.length);
      const keep = [...ways];
      for (const undo of [...ways].reverse()) {
        if (outOfTime()) { late = true; break; }
        const at = keep.indexOf(undo);
        const problem = undoProblem(action, undo, actions);
        const no = problem ? { why: problem } : await back(undo);
        if (no) {
          why ||= no.why;
          if ("final" in no && no.final) { keep.splice(at, 1); await change((r) => withWays(r, step, keep, 0)).catch(unmarked); }
          continue;
        }
        taken++;
        keep.splice(at, 1);
        // Kept after each one, as below.
        await change((r) => withWays(r, step, keep, 1)).catch(unmarked);
      }
      const stay = all - taken;
      if (!stay) return undefined;
      const says = [
        `${taken} of ${all} things were undone.`,
        ...(lost ? [`${lost} had no way back.`] : []),
        ...(why ? [`${why}`] : []),
        ...(late ? ["There was no time left for the rest. Try again."] : []),
      ];
      return { step, why: taken ? says.join(" ") : says.slice(1).join(" "), ...(taken ? { partly: true as const } : {}), ...(keep.length ? {} : { final: true as const }) };
    };
    /** What each inner run did, as it is kept now. */
    const insides = await innerRunsOf([run], (key) => d.get(key));
    /** Take back the runs of other recipes that a step asked for, the last one first. Undefined when all that can be was. */
    const backInner = async (step: number, actions: readonly ListedAction[]): Promise<{ said: string; did: boolean; left?: LeftStep }> => {
      const says: string[] = [], why: string[] = [];
      let did = false, asks = false, again = false, before = false;
      for (const ref of [...ranBy(run?.steps[step] as RunRecord["steps"][number])].reverse()) {
        const inner = insides.get(ref.runId), can = inner && didOf(inner, actions, Date.now(), insides);
        if (!inner || !can) { why.push("The run of the other recipe is no longer kept."); continue; }
        const back = canUndo(can);
        if (!back.length) {
          if (can.changed.some((c) => !c.undone)) why.push("What it changed has no way back.");
          else if (can.changed.length) before = true;
          continue;
        }
        if (back.some((c) => c.deletes) && !yes.has(step)) { asks = true; continue; }
        if (outOfTime()) { why.push("There was no time left for it. Try again."); again = true; continue; }
        try {
          const o = await undoRun({ runId: ref.runId, ...(ref.routineId ? { routineId: ref.routineId } : { recipeId: ref.recipeId }), ...(yes.has(step) ? { confirmed: back.map((c) => c.step) } : {}) }, ctx, { ...d, keys: keysOf(ref) }, deep + 1);
          did ||= o.undone.length > 0 || o.left.some((l) => l.partly);
          says.push(o.text);
          if (o.left.length) { why.push(...o.left.map((l) => l.why)); again ||= o.left.some((l) => !l.final); }
        } catch (e) { const no = whyLeft(e); why.push(no.why); again ||= !no.final; }
      }
      const reason = [...new Set(why)].join(" ");
      if (asks) return { said: says.join(" "), did, left: { step, why: NEEDS_YES, ...(did ? { partly: true as const } : {}) } };
      if (before && !did && !reason) await mark([step], []).catch(unmarked); // it was undone from its own history
      return { said: says.join(" "), did, ...(reason ? { left: { step, why: reason, ...(did ? { partly: true as const } : {}), ...(again ? {} : { final: true as const }) } } : {}) };
    };
    const todo = run.steps.flatMap((s, step): { step: number; action: string; undo?: StepUndo; ways?: readonly StepUndo[]; inner?: true }[] => {
      if (run?.undone?.steps.includes(step) || (only && !only.has(step))) return [];
      if (deep < DEEP && ranBy(s).length) return !only && run?.undone?.left?.some((l) => l.step === step && l.final) ? [] : [{ step, action: s.action, inner: true }];
      if (!only && (!waysBack(s).length || run?.undone?.left?.some((l) => l.step === step && l.final))) return [];
      return [{ step, action: s.action, ...(s.undo ? { undo: s.undo } : {}), ...(s.undos?.length ? { ways: s.undos } : {}) }];
    }).reverse();
    const actions = todo.some((t) => t.undo || t.ways || t.inner) ? await d.actions() : [];
    const undone: number[] = [];
    const left: LeftStep[] = [];
    /** What the record says was left. A step that only waits for a yes is not: the person is asked in the view. */
    const told: LeftStep[] = [];
    const inside: string[] = [];
    for (const { step, action, undo, ways, inner } of todo) {
      if (inner) {
        if (!(await lock.mine())) throw fail("conflict", TAKEN_OVER);
        const r = await backInner(step, actions);
        if (r.said) inside.push(r.said);
        if (r.left) { left.push(r.left); if (r.left.why !== NEEDS_YES) told.push(r.left); } else if (r.did) { undone.push(step); await mark([step], []).catch(unmarked); }
        continue;
      }
      if (ways) {
        if (ways.some((u) => undoDeletes(u, actions)) && !yes.has(step)) { left.push({ step, why: NEEDS_YES }); continue; }
        const l = await backEach(step, action, ways, actions);
        if (l) { left.push(l); told.push(l); continue; }
        undone.push(step);
        await mark([step], []).catch(unmarked);
        continue;
      }
      const problem = undo ? undoProblem(action, undo, actions) : "There is no way to undo it.";
      if (problem || !undo) { left.push({ step, why: problem ?? "" }); continue; }
      if (undoDeletes(undo, actions) && !yes.has(step)) { left.push({ step, why: NEEDS_YES }); continue; }
      if (outOfTime()) { const l = { step, why: "There was no time left for it. Try again." }; left.push(l); told.push(l); continue; }
      const no = await back(undo);
      if (no) { const l = { step, ...no }; left.push(l); told.push(l); continue; }
      undone.push(step);
      // Kept after each one: an undo cut off halfway never runs the same way back again.
      await mark([step], []).catch(unmarked);
    }
    if (told.length || undone.length) await mark(undone, told);
    return { undone, left, text: undoneText(run, undone, left, inside) };
  } finally {
    await lock.release();
  }
}
