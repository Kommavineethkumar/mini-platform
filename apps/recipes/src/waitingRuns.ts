// A run that stopped at a question (question.ts, asking.ts) and waits for the person. The call that ran it has ended: what is
// needed to go on is kept in Recipes' own storage, and the answer goes on from the next step in a call of its own.
//
//   kept       the recipe and the inputs exactly as they were, what each step gave, and where it stopped, under
//              `waiting-run:<run>`; a line about each under `waiting-runs`. Gone when the run is answered, stopped, a day old,
//              or when its recipe has changed. The run's own record (status "waiting") holds only what is shown.
//   who        only the person answers, from Mini itself or from Recipes' own view: never an agent, another app, a step of a
//              recipe or anything inside a task.
//   once       what is kept is taken away before the run goes on, so a step that is done is never done again, whatever happens
//              to the call. An answer names the question it is for, so a second press can't answer the next one.
//   the same   it goes on only while the recipe is as it was when the run began.
import type { WorkerCtx } from "@mini/sdk/worker";
import { definitionDigest } from "@mini/sdk/runs";
import { type Mode, type Recipe, type Routine, type RunOutput, type RunRecord, type StepResult, APP_ID, KEY, slimOutput, stepName } from "./core";
import { type Answer, type Asked, answerOf, answeredStep } from "./asking";
import type { Then } from "./chainStart";
import type { EventAnswers, Happened } from "./whenFire";
import { WAIT_MS, answerParams } from "./question";
import { pathsIn } from "./stepWords";
import { stepOfPath } from "./stepEach";

/** The most runs that wait at once: past it the oldest ends. */
export const MAX_WAITING = 20;
/** The host keeps at most 1 MB under one key; this leaves room. */
const MAX_STATE = 900_000;
/** What is kept of a step nothing after the question uses, when the whole is too much. */
const SLIM = 4000;

export const RUN_ANSWER = "recipes.run.answer.v1";
export const ONLY_YOU_ANSWER = "Only you can answer a recipe’s question, in Recipes.";
export const NOT_WAITING = "This run is not waiting for an answer any more.";
const SAID_NO = "you said no to it";
const LOCK = "answering-run:";
const LOCK_MS = 60_000;

/** How a run was started, as far as going on needs it. */
export interface KeptOpts { headless: boolean; tz: number; allow: string[]; via: RunRecord["via"]; routineId?: string; slot?: number; untrusted?: boolean; /** The person started it (privateReads.ts). */ mine?: boolean; /** The run is the person's own (teamSteps.ts). */ own?: boolean; /** Another app asked for it. */ forApp?: boolean; /** The names of the inputs that hold what teammates answered (teamAsks.ts). */ fromTeam?: string[]; confirmed?: number[]; /** The steps that waited for a yes and got it. */ yes?: number[]; /** Set when what waits for this recipe starts once it is done (chainStart.ts). */ then?: Then; /** What started it (whenFire.ts), for the steps and the agent part after the question. */ event?: Happened & { answers: EventAnswers } }
/** Where a run is between two steps: everything `runSteps` (worker.ts) holds. */
export interface RunState {
  runId: string;
  started: number;
  /** When this run itself began, when that is not `started`: one that goes on from an earlier run keeps its dates (retryRun.ts). */
  began?: number;
  /** How long it worked before it stopped to ask. */
  worked: number;
  steps: StepResult[];
  /** The steps with no result for a later step, and why (stepGate.ts). */
  passed: number[];
  quiet: number[];
  /** Skipped steps that gave a result all the same: they went through an empty list. */
  gave: Record<string, { output: unknown }>;
  reasons: [number, string][];
  idle?: string;
  changed: boolean;
}
export interface WaitingRun extends RunState { v: 1; recipe: Recipe; digest: string; values: Record<string, string>; opts: KeptOpts; asked: Asked }
/** The line about a run that waits, small enough to read before every run. */
export interface WaitingLine { runId: string; recipeId: string; routineId?: string; question: string; digest: string; at: number }

export interface WaitDeps {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
  del(key: string): Promise<unknown>;
  /** Change a list that other runs change too, from what it is now (kvChange.ts): two that end at once would take each other's line away. */
  change<T>(key: string, to: (now: T | null) => T | undefined): Promise<void>;
}

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

/** What a run goes on with only while it stays the same: what the recipe does and may do, not what it is called. */
export const runDigest = (r: Pick<Recipe, "inputs" | "steps" | "prompt" | "actions"> & { mode: Mode }): string => definitionDigest(JSON.stringify([r.inputs, r.steps, r.prompt, r.actions, r.mode]));

export function checkAnswerCaller(actor: unknown, task: unknown): void {
  const a = actor as { kind?: unknown; appId?: unknown } | null;
  if (!task && (a?.kind === "user" || (a?.kind === "app" && a.appId === APP_ID))) return;
  throw fail("forbidden", ONLY_YOU_ANSWER);
}

// ---------------------------------------------------------------- the lines

const linesOf = (raw: unknown): WaitingLine[] => (Array.isArray(raw) ? raw : []).filter((x): x is WaitingLine => typeof x?.runId === "string" && typeof x.recipeId === "string" && typeof x.at === "number");
const waitingLines = async (d: WaitDeps): Promise<WaitingLine[]> => linesOf(await d.get<unknown>(KEY.waitingRuns));
/** Is there anything for `sweepWaiting` to do, going by what is kept under `waiting-runs`? */
export const dueToEnd = (raw: unknown, now: number): boolean => { const all = linesOf(raw); return all.length > MAX_WAITING || all.some((l) => now - l.at >= WAIT_MS); };
const keyOf = (l: Pick<WaitingLine, "recipeId" | "routineId">) => (l.routineId ? KEY.history + l.routineId : KEY.recent);

/** How a run that nobody answered ended. */
const ENDED = {
  late: "Nobody answered within a day, so it stopped at the question",
  many: "Too many runs were waiting for an answer, so this one stopped at the question",
  changed: "The recipe changed while this run waited, so it did not go on",
  cut: "It was cut off after your answer",
} as const;

/** The run's record as it ends without going on: what was done stays done. */
export function endedRecord(r: RunRecord, why: string, of?: number): RunRecord {
  const { waiting: _w, ...rest } = r;
  const ok = r.steps.filter((s) => s.status === "ok").length;
  return { ...rest, status: ok ? "partial" : "skipped", stopped: true, summary: `${why}. ${ok}${of ? ` of ${of}` : ""} ${(of ?? ok) === 1 ? "step" : "steps"} done.` };
}

async function endRecord(d: WaitDeps, key: string, runId: string, why: string): Promise<void> {
  let recipeId = "";
  const end = (all: RunRecord[] | null) => {
    const it = Array.isArray(all) ? all.find((r) => r?.id === runId && r.status === "waiting") : undefined;
    if (!all || !it) return undefined;
    recipeId = it.recipeId;
    return all.map((r) => (r === it ? endedRecord(it, why) : r));
  };
  await d.change<RunRecord[]>(key, end);
  // The same in its recipe's whole history (runLog.ts).
  if (recipeId) await d.change<RunRecord[]>(KEY.runLog + recipeId, end);
}

/** End runs that waited too long, or whose line `also` picks. Returns the ones that still wait. Never fails what called it. */
export async function sweepWaiting(d: WaitDeps, now: number, also?: (l: WaitingLine) => boolean): Promise<WaitingLine[]> {
  try {
    const all = await waitingLines(d);
    const over = new Map<string, string>();
    for (const l of all) if (now - l.at >= WAIT_MS) over.set(l.runId, ENDED.late); else if (also?.(l)) over.set(l.runId, ENDED.changed);
    const rest = all.filter((l) => !over.has(l.runId)).sort((a, b) => a.at - b.at);
    for (const l of rest.slice(0, Math.max(0, rest.length - MAX_WAITING))) over.set(l.runId, ENDED.many);
    if (!over.size) return rest;
    const keep = rest.filter((l) => !over.has(l.runId));
    await d.change<unknown>(KEY.waitingRuns, (now) => linesOf(now).filter((l) => !over.has(l.runId)));
    for (const l of all) {
      const why = over.get(l.runId);
      if (!why) continue;
      await d.del(KEY.waitingRun + l.runId);
      await endRecord(d, keyOf(l), l.runId, why);
    }
    return keep;
  } catch { return []; }
}

async function letGo(d: WaitDeps, runId: string): Promise<void> {
  await d.del(KEY.waitingRun + runId);
  await d.change<unknown>(KEY.waitingRuns, (now) => linesOf(now).filter((l) => l.runId !== runId));
}

// ---------------------------------------------------------------- keeping one

export const sizeOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** The steps (0-based) that the question or anything after it uses. */
export function usedLater(recipe: Recipe, from: number): Set<number> {
  const later = recipe.steps.slice(from).map((s) => [s.each, s.when?.value, s.input]);
  return new Set(pathsIn([later, recipe.prompt]).flatMap((p) => { const n = p === "steps" ? recipe.steps.map((_, i) => i) : [stepOfPath(p)]; return n.filter((x): x is number => x !== undefined); }));
}

/** Keep a run that stopped to ask. Why it can't be kept, in words, or undefined. */
export async function keepWaiting(d: WaitDeps, w: WaitingRun): Promise<string | undefined> {
  let kept = w;
  if (sizeOf(kept) > MAX_STATE) {
    const used = usedLater(w.recipe, w.asked.step);
    kept = { ...w, steps: w.steps.map((s, i) => (s.output === undefined || used.has(i) ? s : { ...s, output: slimOutput(s.output, SLIM) })) };
    if (sizeOf(kept) > MAX_STATE) return "The steps before this question found more than a run can keep while it waits. Ask earlier, or have them find less.";
  }
  await d.set(KEY.waitingRun + w.runId, kept);
  const line: WaitingLine = { runId: w.runId, recipeId: w.recipe.id, ...(w.opts.routineId ? { routineId: w.opts.routineId } : {}), question: w.asked.question.slice(0, 160), digest: w.digest, at: w.asked.at };
  await d.change<unknown>(KEY.waitingRuns, (now) => [...linesOf(now).filter((l) => l.runId !== w.runId), line]);
  return undefined;
}

/** The run as it is given back and kept in the history while it waits. */
export function waitingOutput(w: Pick<WaitingRun, "runId" | "started" | "began" | "worked" | "steps" | "asked" | "opts">, recipeId: string): RunOutput {
  return {
    id: w.runId, recipeId, ...(w.opts.routineId ? { routineId: w.opts.routineId } : {}), at: w.began ?? w.started, durationMs: w.worked, via: w.opts.via,
    status: "waiting", summary: `Waiting for your answer: ${w.asked.question}`, steps: w.steps, waiting: w.asked,
  };
}

// ---------------------------------------------------------------- answering

export interface RunAnswerInput extends Answer {
  runId: string;
  /** The question's step, from 0: the answer counts only for the question that is asked now. */
  step: number;
  /** End the run here instead. */
  stop?: boolean;
}

export interface AnswerDeps extends WaitDeps {
  recipe(id: string): Promise<Recipe | undefined>;
  /** One caller at a time for this run. False: another has it. */
  claim(key: string, now: number, forMs: number): Promise<boolean>;
  /** Go on after the question. */
  goOn(w: WaitingRun): Promise<RunOutput>;
}

function readWaiting(raw: unknown): WaitingRun | null {
  const w = raw as Partial<WaitingRun> | null;
  return w?.v === 1 && typeof w.runId === "string" && Array.isArray(w.steps) && w.recipe && Array.isArray(w.recipe.steps) && w.asked && Number.isInteger(w.asked.step) && w.recipe.steps[w.asked.step] !== undefined && w.opts && w.values ? w as WaitingRun : null;
}

/** What the steps after `w` can use, as `runSteps` holds it. */
export const resultsOf = (w: Pick<RunState, "steps" | "gave">): { output?: unknown; error?: string }[] => w.steps.map((s, i) => w.gave[i] ?? (s.status === "ok" ? { output: s.output } : { error: s.passedOver ? "failed" : "skipped" }));

/** The person's answer, or their Stop. `out`: the run as it is now; `went`: it went on (and has to be kept and told as a run is); `was`: what was kept of it. */
export async function answerRun(ctx: Pick<WorkerCtx, "actor" | "task">, input: Partial<RunAnswerInput> | undefined, d: AnswerDeps): Promise<{ out: RunOutput; went: boolean; was: WaitingRun }> {
  checkAnswerCaller(ctx.actor, ctx.task);
  const runId = typeof input?.runId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.runId) ? input.runId : "";
  if (!runId) throw fail("invalid_input", '"runId" is required.');
  const now = Date.now();
  await sweepWaiting(d, now);
  const read = async () => { const w = readWaiting(await d.get(KEY.waitingRun + runId)); if (!w) throw fail("not_found", NOT_WAITING); return w; };
  const check = (w: WaitingRun) => { if (input?.step !== w.asked.step) throw fail("conflict", "That question was answered already."); };
  let w = await read();
  let from: Pick<RunRecord, "event" | "after" | "why" | "retryOf"> = {}; // what started it, which only its record says
  check(w);
  const stepAt = w.recipe.steps[w.asked.step] as Recipe["steps"][number];
  const t0 = Date.now();
  const answer = input?.stop === true ? null : answerOf(stepAt, w.asked, input as Answer, { steps: resultsOf(w) });
  if (typeof answer === "string") throw fail("invalid_input", answer);

  if (!(await d.claim(LOCK + runId, now, LOCK_MS))) throw fail("conflict", "That question was answered already.");
  try {
    w = await read(); // once more, now that nobody else can be answering it
    check(w);
    const key = keyOf({ recipeId: w.recipe.id, ...w.opts });
    const record = (await d.get<RunRecord[]>(key))?.find((r) => r.id === runId) ?? waitingOutput(w, w.recipe.id);
    from = { ...(record.event ? { event: record.event } : {}), ...(record.after ? { after: record.after } : {}), ...(record.why ? { why: record.why } : {}), ...(record.retryOf ? { retryOf: record.retryOf } : {}) };
    if (answer === null) {
      await letGo(d, runId);
      const over = endedRecord(record, `Stopped at “${stepName(stepAt)}”`, w.recipe.steps.length);
      await d.change<RunRecord[]>(key, (now) => replaceRun(now, over));
      return { out: over, went: false, was: w };
    }
    const today = await d.recipe(w.recipe.id);
    if (!today || runDigest(today) !== w.digest) {
      await letGo(d, runId);
      await endRecord(d, key, runId, ENDED.changed);
      throw fail("conflict", today ? "This recipe changed since the run stopped to ask, so it did not go on. The steps already done stay done. Run it again to use the recipe as it is now." : "This recipe was deleted while the run waited, so it did not go on. The steps already done stay done.");
    }
    await letGo(d, runId);
    await endRecord(d, key, runId, ENDED.cut); // what the history says if this call never comes back
  } finally { await d.del(LOCK + runId).catch(() => undefined); }
  // A step that waited for a yes is still to run, and does now; without one it is left out and the rest goes on.
  const next = !w.asked.goAhead ? { ...w, steps: [...w.steps, answeredStep(w.asked, answer, Math.max(0, Date.now() - t0))] }
    : answer.yes ? { ...w, opts: { ...w.opts, yes: [...(w.opts.yes ?? []), w.asked.step] } }
      : { ...w, steps: [...w.steps, { action: stepAt.action, ...(stepAt.label ? { label: stepAt.label } : {}), status: "skipped" as const, error: SAID_NO, ms: 0 }] };
  const out = await d.goOn(next);
  return { out: { ...out, ...from }, went: true, was: w };
}

/** A list of runs with this one in the place it had, or first. */
export function replaceRun(list: readonly RunRecord[] | null | undefined, run: RunRecord): RunRecord[] {
  const all = Array.isArray(list) ? list : [];
  return all.some((r) => r.id === run.id) ? all.map((r) => (r.id === run.id ? run : r)) : [run, ...all];
}

// ---------------------------------------------------------------- routines

/** The run of this routine that waits for an answer, if any. One that is over, or whose recipe is not what it was, ends here. */
export async function routineWaits(d: WaitDeps, routineId: string, now: number, recipe: () => Promise<Recipe | undefined>): Promise<WaitingLine | undefined> {
  const mine = (l: WaitingLine) => l.routineId === routineId;
  if (!(await waitingLines(d)).some(mine)) return undefined;
  const is = await recipe();
  return (await sweepWaiting(d, now, (l) => mine(l) && (!is || l.digest !== runDigest(is)))).find(mine);
}

const EARLIER = "An earlier run still waits for your answer";
/** Why a run did not start, while the one before it still waits. */
export const skippedWaiting = (l: Pick<WaitingLine, "question">): string => `${EARLIER}: ${l.question}`;
export const isSkippedWaiting = (r: RunRecord | undefined): boolean => r?.status === "skipped" && r.summary.startsWith(EARLIER);

/** The history with a run that was left out for the one that waits. Several in a row keep one line, but one that can run again on what it was for (whenAgain.ts) keeps its own. The run that waits never falls off the end. */
export function withSkipped(past: readonly RunRecord[], rec: RunRecord, waits: string, max: number): RunRecord[] {
  const all = [rec, ...(isSkippedWaiting(past[0]) && !past[0]?.again ? past.slice(1) : past)];
  while (all.length > max) all.splice(all[all.length - 1]?.id === waits ? all.length - 2 : all.length - 1, 1);
  return all;
}
/** The latest `n` runs, with the one that waits among them however many came since. */
export function latestRuns(history: readonly RunRecord[], n: number): RunRecord[] {
  const first = history.slice(0, n), waits = history.slice(n).find((r) => r.status === "waiting");
  return waits ? [...first.slice(0, n - 1), waits] : first;
}

/** Tell the person that a run waits. Pressing it opens the question. */
export async function tellWaiting(ctx: Pick<WorkerCtx, "cap">, how: Routine["notify"], run: RunRecord, name: string): Promise<void> {
  if (how === "none" || !run.waiting) return;
  try {
    await ctx.cap("notify", "toast", {
      text: `${name} is waiting for your answer: ${run.waiting.question}`.slice(0, 300), action: "Answer",
      view: { viewId: "main", params: answerParams(run) },
    });
    if (how === "island") await ctx.cap("notify", "island", { state: "needs", text: `${name}: waiting for your answer`.slice(0, 80) });
  } catch { /* a missing notify grant must not fail the run */ }
}
