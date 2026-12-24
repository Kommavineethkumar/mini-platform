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
//   inside     a recipe whose step runs another one waits with it (innerRuns.ts): both are kept, the outer one's line says which run
//              it waits `on`. They are one thing: one answer, given to either, goes on with the inner run and then with every one
//              around it, a Stop ends them all, and when one of them can't go on, none does.
import type { WorkerCtx } from "@mini/sdk/worker";
import { definitionDigest } from "@mini/sdk/runs";
import { type Mode, type Recipe, type Routine, type RunOutput, type RunRecord, type StepResult, APP_ID, KEY, slimOutput, stepName } from "./core";
import { type Answer, type Asked, answerOf, answeredStep } from "./asking";
import type { Then } from "./chainStart";
import type { EventAnswers, Happened } from "./whenFire";
import { WAIT_MS, answerParams } from "./question";
import { endedInside } from "./innerRuns";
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
const LOCK = "answering-run:";
const LOCK_MS = 60_000;

/** How a run was started, as far as going on needs it. */
export interface KeptOpts { headless: boolean; tz: number; allow: string[]; via: RunRecord["via"]; routineId?: string; slot?: number; untrusted?: boolean; /** The person started it (privateReads.ts). */ mine?: boolean; /** The names of the inputs that hold what teammates answered (teamAsks.ts). */ fromTeam?: string[]; confirmed?: number[]; /** Set when what waits for this recipe starts once it is done (chainStart.ts). */ then?: Then; /** What started it (whenFire.ts), for the steps and the agent part after the question. */ event?: Happened & { answers: EventAnswers }; /** The recipes around it, when a step of another one asked for it (innerRuns.ts). */ above?: string[]; inside?: { title: string } }
/** Where a run is between two steps: everything `runSteps` (worker.ts) holds. */
export interface RunState {
  runId: string;
  started: number;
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
  /** Only while it goes on, never kept: how the run that the step it stopped at asked for ended, or that it asks again. */
  inner?: RunOutput;
}
export interface WaitingRun extends RunState { v: 1; recipe: Recipe; digest: string; values: Record<string, string>; opts: KeptOpts; asked: Asked }
/** The line about a run that waits, small enough to read before every run. */
export interface WaitingLine { runId: string; recipeId: string; routineId?: string; question: string; digest: string; at: number; /** The run inside it whose question it is. */ on?: string }

export interface WaitDeps {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown): Promise<unknown>;
  del(key: string): Promise<unknown>;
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
  with: "The run it waited with ended, so it did not go on",
  cut: "It was cut off after your answer",
} as const;

/** The run's record as it ends without going on: what was done stays done. */
export function endedRecord(r: RunRecord, why: string, of?: number): RunRecord {
  const { waiting: _w, ...rest } = r;
  const ok = r.steps.filter((s) => s.status === "ok").length;
  return { ...rest, steps: [...r.steps, ...endedInside(r.waiting)], status: ok ? "partial" : "skipped", stopped: true, summary: `${why}. ${ok}${of ? ` of ${of}` : ""} ${(of ?? ok) === 1 ? "step" : "steps"} done.` };
}

async function endRecord(d: WaitDeps, key: string, runId: string, why: string): Promise<void> {
  const list = await d.get<RunRecord[]>(key);
  if (!Array.isArray(list) || !list.some((r) => r?.id === runId && r.status === "waiting")) return;
  await d.set(key, list.map((r) => (r.id === runId && r.status === "waiting" ? endedRecord(r, why) : r)));
  await keepInner(d, list.flatMap((r) => (r?.id === runId ? [endedRecord(r, why)] : [])));
}
/** One that a recipe's step asked for is kept for as long as that recipe's run can be undone (innerRuns.ts). */
const keepInner = async (d: WaitDeps, [r]: RunRecord[]): Promise<void> => { if (r?.inside) await d.set(KEY.innerRun + r.id, [r]); };

/** End runs that waited too long, or whose line `also` picks. Returns the ones that still wait. Never fails what called it. */
export async function sweepWaiting(d: WaitDeps, now: number, also?: (l: WaitingLine) => boolean): Promise<WaitingLine[]> {
  try {
    const all = await waitingLines(d);
    const over = new Map<string, string>();
    for (const l of all) if (now - l.at >= WAIT_MS) over.set(l.runId, ENDED.late); else if (also?.(l)) over.set(l.runId, ENDED.changed);
    const rest = all.filter((l) => !over.has(l.runId)).sort((a, b) => a.at - b.at);
    for (const l of rest.slice(0, Math.max(0, rest.length - MAX_WAITING))) over.set(l.runId, ENDED.many);
    // Runs inside one another end together, and one whose inner run waits no more has nobody left to ask.
    for (let more = true; more;) {
      more = false;
      for (const l of all) {
        if (l.on === undefined) continue;
        const inner = all.some((x) => x.runId === l.on);
        if (!over.has(l.runId) && (!inner || over.has(l.on))) { over.set(l.runId, over.get(l.on) === ENDED.late ? ENDED.late : ENDED.with); more = true; }
        else if (over.has(l.runId) && inner && !over.has(l.on)) { over.set(l.on, over.get(l.runId) === ENDED.late ? ENDED.late : ENDED.with); more = true; }
      }
    }
    if (!over.size) return rest;
    const keep = rest.filter((l) => !over.has(l.runId));
    await d.set(KEY.waitingRuns, keep);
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
  await d.set(KEY.waitingRuns, (await waitingLines(d)).filter((l) => l.runId !== runId));
}

// ---------------------------------------------------------------- keeping one

const sizeOf = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** The steps (0-based) that the question or anything after it uses. */
function usedLater(recipe: Recipe, from: number): Set<number> {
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
  const line: WaitingLine = { runId: w.runId, recipeId: w.recipe.id, ...(w.opts.routineId ? { routineId: w.opts.routineId } : {}), question: w.asked.question.slice(0, 160), digest: w.digest, at: w.asked.at, ...(w.asked.inside ? { on: w.asked.inside.runId } : {}) };
  await d.set(KEY.waitingRuns, [...(await waitingLines(d)).filter((l) => l.runId !== w.runId), line]);
  return undefined;
}

/** The run `runId` waits, but the one around it can't be kept: it ends too, for nobody would go on after it. */
export async function endWaiting(d: WaitDeps, runId: string): Promise<void> {
  const l = (await waitingLines(d)).find((x) => x.runId === runId);
  if (!l) return;
  if (l.on !== undefined) await endWaiting(d, l.on);
  await letGo(d, runId);
  await endRecord(d, keyOf(l), runId, ENDED.with);
}

/** The run as it is given back and kept in the history while it waits. */
export function waitingOutput(w: Pick<WaitingRun, "runId" | "started" | "worked" | "steps" | "asked" | "opts">, recipeId: string): RunOutput {
  return {
    id: w.runId, recipeId, ...(w.opts.routineId ? { routineId: w.opts.routineId } : {}), at: w.started, durationMs: w.worked, via: w.opts.via,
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
  /** When the question was asked (`waiting.at`). Needed for one that a recipe inside the run asks: that step may ask more than once. */
  at?: number;
}

export interface AnswerDeps extends WaitDeps {
  recipe(id: string): Promise<Recipe | undefined>;
  /** One caller at a time for this run. False: another has it. */
  claim(key: string, now: number, forMs: number): Promise<boolean>;
  /** Go on after the question. */
  goOn(w: WaitingRun): Promise<RunOutput>;
  /** Keep the run as it went on, with all that a run's end does, and give it back as it is kept. */
  keep(out: RunOutput, was: WaitingRun): Promise<RunOutput>;
}

function readWaiting(raw: unknown): WaitingRun | null {
  const w = raw as Partial<WaitingRun> | null;
  return w?.v === 1 && typeof w.runId === "string" && Array.isArray(w.steps) && w.recipe && Array.isArray(w.recipe.steps) && w.asked && Number.isInteger(w.asked.step) && w.recipe.steps[w.asked.step] !== undefined && w.opts && w.values ? w as WaitingRun : null;
}

/** What the steps after `w` can use, as `runSteps` holds it. */
export const resultsOf = (w: Pick<RunState, "steps" | "gave">): { output?: unknown; error?: string }[] => w.steps.map((s, i) => w.gave[i] ?? (s.status === "ok" ? { output: s.output } : { error: s.passedOver ? "failed" : "skipped" }));

const CHANGED = " changed since the run stopped to ask, so it did not go on. The steps already done stay done. Run it again to use the recipe as it is now.";
const DELETED = " was deleted while the run waited, so it did not go on. The steps already done stay done.";

/**
 * The runs that wait together with this one, the one whose question it is first and the outermost last. Most often it is alone.
 * A run inside it that waits no more: nobody can answer, so what waited for it ends.
 */
async function togetherWith(d: WaitDeps, runId: string): Promise<WaitingRun[]> {
  const read = async (id: string) => readWaiting(await d.get(KEY.waitingRun + id));
  const mine = await read(runId);
  if (!mine) throw fail("not_found", NOT_WAITING);
  const all = [mine];
  for (let { inside } = mine.asked; inside && all.length <= MAX_WAITING;) {
    const inner = await read(inside.runId);
    if (!inner) { await endWaiting(d, runId); throw fail("not_found", NOT_WAITING); }
    all.unshift(inner);
    ({ inside } = inner.asked);
  }
  const lines = await waitingLines(d);
  for (let last = runId; all.length <= MAX_WAITING;) {
    const line = lines.find((l) => l.on === last), outer = line && await read(line.runId);
    if (!outer) break;
    all.push(outer);
    last = outer.runId;
  }
  return all;
}

/**
 * The person's answer, or their Stop. `out`: the run as it is now; `went`: it went on. A run that waits with others, inside one
 * another, goes on with them: from the question outward, each one after the one inside it is done, or all wait at the next question.
 */
export async function answerRun(ctx: Pick<WorkerCtx, "actor" | "task">, input: Partial<RunAnswerInput> | undefined, d: AnswerDeps): Promise<{ out: RunOutput; went: boolean }> {
  checkAnswerCaller(ctx.actor, ctx.task);
  const runId = typeof input?.runId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.runId) ? input.runId : "";
  if (!runId) throw fail("invalid_input", '"runId" is required.');
  const now = Date.now();
  await sweepWaiting(d, now);
  const check = (all: readonly WaitingRun[]) => {
    const asked = all.find((w) => w.runId === runId)?.asked;
    if (input?.step !== asked?.step || ((asked?.inside || input?.at !== undefined) && input?.at !== asked?.at)) throw fail("conflict", "That question was answered already.");
  };
  let all = await togetherWith(d, runId);
  check(all);
  const asks = all[0] as WaitingRun; // whose own step is the question
  const stepAt = asks.recipe.steps[asks.asked.step] as Recipe["steps"][number];
  const t0 = Date.now();
  const answer = input?.stop === true ? null : answerOf(stepAt, asks.asked, input as Answer, { steps: resultsOf(asks) });
  if (typeof answer === "string") throw fail("invalid_input", answer);

  if (!(await d.claim(LOCK + asks.runId, now, LOCK_MS))) throw fail("conflict", "That question was answered already.");
  /** What started each of them, which only its record says. */
  const from = new Map<string, Pick<RunRecord, "event" | "after" | "why" | "inside">>();
  const place = (w: WaitingRun) => keyOf({ recipeId: w.recipe.id, ...w.opts });
  try {
    all = await togetherWith(d, runId); // once more, now that nobody else can be answering it
    check(all);
    const records = new Map<string, RunRecord>();
    for (const w of all) {
      const r = (await d.get<RunRecord[]>(place(w)))?.find((x) => x.id === w.runId) ?? waitingOutput(w, w.recipe.id);
      records.set(w.runId, r);
      from.set(w.runId, { ...(r.event ? { event: r.event } : {}), ...(r.after ? { after: r.after } : {}), ...(r.why ? { why: r.why } : {}), ...(r.inside ? { inside: r.inside } : {}) });
    }
    if (answer === null) {
      let out: RunOutput | undefined;
      for (const w of all) {
        const over = endedRecord(records.get(w.runId) as RunRecord, `Stopped at “${stepName(stepAt)}”`, w.recipe.steps.length);
        await letGo(d, w.runId);
        await d.set(place(w), replaceRun(await d.get<RunRecord[]>(place(w)), over));
        await keepInner(d, [over]);
        if (w.runId === runId) out = over;
      }
      return { out: out as RunOutput, went: false };
    }
    for (const w of all) {
      const today = await d.recipe(w.recipe.id);
      if (today && runDigest(today) === w.digest) continue;
      for (const x of all) { await letGo(d, x.runId); await endRecord(d, place(x), x.runId, x === w ? ENDED.changed : ENDED.with); }
      throw fail("conflict", `${w.runId === runId ? "This recipe" : `“${w.recipe.title}”`}${today ? CHANGED : DELETED}`);
    }
    // All of them are let go before the first goes on: what is done is never done again, whatever happens to this call.
    for (const w of all) { await letGo(d, w.runId); await endRecord(d, place(w), w.runId, ENDED.cut); }
  } finally { await d.del(LOCK + asks.runId).catch(() => undefined); }
  let inner: RunOutput | undefined, mine: RunOutput | undefined;
  for (const w of all) {
    const next: WaitingRun = w === all[0] ? { ...w, steps: [...w.steps, answeredStep(w.asked, answer, Math.max(0, Date.now() - t0))] } : { ...w, ...(inner ? { inner } : {}) };
    inner = await d.keep({ ...(await d.goOn(next)), ...from.get(w.runId) }, w);
    if (w.runId === runId) mine = inner;
  }
  return { out: mine as RunOutput, went: true };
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
