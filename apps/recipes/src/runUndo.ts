// "Undo this run" (`recipes.run.undo.v1`): the ways back a run's steps answered with (runHints.ts), run newest first through
// the host's usual path, so its rules and questions apply to each as to any call.
//
//   who    the person only: Mini itself, or Recipes' own view on their press. Never an agent, another app, a run's own step
//          (worker.ts `runSteps` skips it) or anything started inside a task.
//   once   a step taken back is marked in the run's record at once and loses its way back, and one undo of a run goes at a time.
//   asks   a way back the host lists as deleting something runs only when `confirmed` names its step; else it is left, and says so.
//   safe   the app decides whether the thing is still as the run left it. One that refuses is reported and the others go on.
import type { WorkerCtx } from "@mini/sdk/worker";
import { type RunRecord, APP_ID } from "./core";
import type { ListedAction } from "./practice";
import { type LeftStep, type StepUndo, plainLine, tooOldToUndo, undoDeletes, undoProblem } from "./runHints";
import { undoneText, withUndone } from "./runDid";
import { refused } from "./stepFail";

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
  /** The storage keys that hold the run: the first must, the others are marked where they have it too. */
  keys: readonly string[];
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
  del(key: string): Promise<unknown>;
  actions(): Promise<readonly ListedAction[]>;
}

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });
export const ONLY_YOU = "Only you can undo a run, from Recipes.";
export const NEEDS_YES = "Undoing it deletes something, so it needs your yes first.";
const CLAIM = "undoing-run:";
/** An undo cut off by the host leaves its claim behind: past this it no longer counts. */
const CLAIM_MS = 11 * 60_000;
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

/** One undo of a run at a time. False when another is going. */
async function claim(ctx: WorkerCtx, d: RunUndoDeps, key: string, now: number): Promise<boolean> {
  const held = await d.get<number>(key);
  if (held !== null && now - held < CLAIM_MS) return false;
  try {
    const cas = await ctx.cap<{ swapped?: boolean }>("storage.kv", "compareExchange", { key, expected: held === null ? { present: false } : { present: true, value: held }, replacement: { present: true, value: now } });
    if (typeof cas?.swapped === "boolean") return cas.swapped;
  } catch { /* a host without it: kept the plain way */ }
  await d.set(key, now);
  return true;
}

const find = (list: readonly RunRecord[] | null, t: { runId: string; recipeId?: string }): RunRecord | undefined =>
  list?.find((r) => r.id === t.runId && (t.recipeId === undefined || r.recipeId === t.recipeId));

export async function undoRun(input: RunUndoInput, ctx: WorkerCtx, d: RunUndoDeps): Promise<RunUndoOutput> {
  checkUndoCaller(ctx.actor, ctx.task);
  const target = undoTarget(input);
  const only = indexes(input.steps, "steps");
  const yes = indexes(input.confirmed, "confirmed") ?? new Set<number>();
  const home = d.keys[0] ?? "";
  const started = Date.now();
  if (!find(await d.get<RunRecord[]>(home), target)) throw fail("not_found", "This run is no longer kept, so it can't be undone.");
  const lock = CLAIM + target.runId;
  if (!(await claim(ctx, d, lock, started))) throw fail("conflict", "This run is being undone already.");
  try {
    // Read once more, now that no other undo of it can be going.
    let run = find(await d.get<RunRecord[]>(home), target);
    if (!run) throw fail("not_found", "This run is no longer kept, so it can't be undone.");
    if (tooOldToUndo(run, started)) throw fail("conflict", "This run is more than 30 days old, so it can't be undone any more.");
    /** Mark it wherever it is kept, on the list as it is now: a run that ended meanwhile stays. */
    const mark = async (undone: number[], left: LeftStep[]) => {
      if (run) run = withUndone(run, undone, left, Date.now());
      for (const key of d.keys) {
        const list = await d.get<RunRecord[]>(key);
        if (list?.some((r) => r.id === target.runId)) await d.set(key, list.map((r) => (r.id === target.runId ? withUndone(r, undone, left, Date.now()) : r)));
      }
    };
    const todo = run.steps.flatMap((s, step): { step: number; action: string; undo?: StepUndo }[] => {
      if (run?.undone?.steps.includes(step) || (only && !only.has(step))) return [];
      if (!only && (!s.undo || run?.undone?.left?.some((l) => l.step === step && l.final))) return [];
      return [{ step, action: s.action, ...(s.undo ? { undo: s.undo } : {}) }];
    }).reverse();
    const actions = todo.some((t) => t.undo) ? await d.actions() : [];
    const undone: number[] = [];
    const left: LeftStep[] = [];
    /** What the record says was left. A step that only waits for a yes is not: the person is asked in the view. */
    const told: LeftStep[] = [];
    for (const { step, action, undo } of todo) {
      const problem = undo ? undoProblem(action, undo, actions) : "There is no way to undo it.";
      if (problem || !undo) { left.push({ step, why: problem ?? "" }); continue; }
      if (undoDeletes(undo, actions) && !yes.has(step)) { left.push({ step, why: NEEDS_YES }); continue; }
      if (ctx.deadlineAt !== undefined && Date.now() + CLOSING_MS > ctx.deadlineAt) { const l = { step, why: "There was no time left for it. Try again." }; left.push(l); told.push(l); continue; }
      let l: LeftStep | undefined;
      try {
        if (unchanged(await ctx.invoke(undo.action, undo.input))) l = { step, why: "There was nothing left to undo.", final: true };
      } catch (e) { l = { step, ...whyLeft(e) }; }
      if (l) { left.push(l); told.push(l); continue; }
      undone.push(step);
      // Kept after each one: an undo cut off halfway never runs the same way back again.
      await mark([step], []).catch((e: unknown) => ctx.log("undo not marked", String((e as Error)?.message ?? e)));
    }
    if (told.length || undone.length) await mark(undone, told);
    return { undone, left, text: undoneText(run, undone, left) };
  } finally {
    await d.del(lock).catch(() => undefined);
  }
}
