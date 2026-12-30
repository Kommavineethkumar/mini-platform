// "Try again from step 3": a run that did not finish goes on from the step it stopped at, in a new run. The steps before it are
// not done again; the new run uses what they gave.
//
//   kept       before each step, where the run is (`retry-run:<run>`), so that also one that was cut off by a restart or its time
//              limit can go on. Taken away when the run finishes; else it stays with the run for a week, or a day when a step
//              read something only the person's own runs may read (as a run that waits for an answer keeps it, waitingRuns.ts).
//              The latest MAX_RETRY runs, ROOM each. What a later step uses is never cut: with no room for it there is no retry.
//              An answer that holds a secret is not kept: the person types it again.
//   who        only the person, from Mini or Recipes' own view: never an agent, another app, a step or anything inside a task.
//   once       what is kept is taken away before the run goes on, so a second press does nothing twice.
//   the rules  all of them count again, as they are now: the recipe's mode and actions, the routine's list, a step that asks
//              first, and Mini's own questions. The recipe may have been put right meanwhile: the steps still to do are done as
//              they are now, and only a change to one that is done makes it start over.
//   maybe      a change that failed may have happened all the same (stepFail.ts). The person is told and says yes first.
import type { WorkerCtx } from "@mini/sdk/worker";
import { definitionDigest } from "@mini/sdk/runs";
import { type Recipe, type RecipeInput, type Routine, type RunOutput, type RunRecord, type SideEffect, type StepResult, APP_ID, KEY, resolveInputs, slimOutput } from "./core";
import type { EachOutput } from "./runEach";
import { secretInput, secretValue } from "./lastAnswers";
import { refused } from "./stepFail";
import { pathsIn } from "./stepWords";
import { type KeptOpts, type RunState, type WaitDeps, sizeOf, usedLater } from "./waitingRuns";

/** On a run's record: it can go on, from this step (from 0; the number of steps for the agent part), until then. */
export interface Retry { step: number; until: number; /** The step may have changed something before it failed. */ maybe?: true }

export interface KeptRetry {
  v: 1; runId: string; recipeId: string; at: number; until: number;
  step: number;
  /** The finished steps as they were in the recipe, to tell when one was changed. */
  did: string;
  /** The whole of it, to say that something was changed. */
  whole: string;
  values: Record<string, string>;
  /** The inputs whose answers are not kept. */
  secrets: string[];
  /** Finished steps of which only the start was kept, as nothing after them used it. */
  cut: number[];
  maybe?: true;
  /** What the step had done of its list, when it stopped partway: it goes on with the rest. */
  part?: { output: unknown; times: NonNullable<StepResult["times"]> };
  opts: KeptOpts;
  state: RunState;
}
interface RetryLine { runId: string; until: number; at: number }

export interface RunRetryInput {
  runId: string;
  /** Answers for the inputs asked for again, and new ones for inputs no finished step used. */
  inputs?: Record<string, string>;
  /** The steps that ask first which the person said yes to. */
  confirmed?: number[];
  /** Go on although the step may have changed something before it failed. */
  sure?: boolean;
}

export const RUN_RETRY = "recipes.run.retry.v1";
export const ONLY_YOU_RETRY = "Only you can try a run again from where it stopped, in Recipes.";
export const MAY_HAVE_HAPPENED = "The step that failed may have changed something all the same. Look at it first, then say that it may be done again.";
export const NOT_KEPT = "Mini no longer has what the finished steps gave, so this run can only start over.";
const DAY = 86_400_000;
export const RETRY_DAYS = 7;
export const MAX_RETRY = 20;
const ROOM = 300_000;
const SLIM = 2000;
const LOCK = "retrying-run:";
export const RETRY_LOCK_MS = 60_000;

const fail = (code: string, message: string) => Object.assign(new Error(message), { code });

const doingOf = (steps: Recipe["steps"]) => definitionDigest(JSON.stringify(steps.map((s) => [s.action, s.input ?? null, s.each ?? null, s.when ?? null])));
const wholeOf = (r: Recipe) => definitionDigest(JSON.stringify([r.inputs, r.steps, r.prompt, r.mode, r.actions]));

/** Could a step that failed like this have changed something all the same? Not when it only reads, was refused, or was never begun. */
export const maybeDone = (side: SideEffect | undefined, code: string, detail?: Readonly<Record<string, unknown>>): boolean =>
  side !== undefined && side !== "none" && !refused(code, detail) && code !== "not_found" && code !== "invalid_input";

/** Where a finished run would go on (from 0; the number of steps for the agent part), or undefined when there is nothing to try again. `stopWords`: what a step says that was left out by the person's Stop. */
export function stoppedAt(run: Pick<RunRecord, "steps" | "error" | "stopped" | "status">, stopWords: string, agentPart: boolean): number | undefined {
  const bad = run.steps.findIndex((s) => (s.status === "error" || s.status === "denied") && !s.passedOver);
  if (bad >= 0) return bad;
  if (run.stopped) { const left = run.steps.findIndex((s) => (s.status === "skipped" && s.error === stopWords) || (s.times && !s.times.left && s.times.done + (s.times.failed ?? 0) < s.times.of)); return left >= 0 ? left : agentPart ? run.steps.length : undefined; }
  return run.error && agentPart ? run.steps.length : undefined;
}

/** The marks of a list's things that are done, for the rest of it: the one it failed at is tried again. */
export function partOf(s: StepResult | undefined): KeptRetry["part"] {
  if (!s?.times?.done || !s.times.seen) return undefined;
  const failedLast = (s.times.failed ?? 0) > 0 && s.status !== "ok" && !/no time left/i.test(s.error ?? "");
  return { output: s.output, times: { ...s.times, seen: failedLast ? s.times.seen.slice(0, -1) : s.times.seen } };
}

/** What a step that went on with the rest of its list gave, together with what it had done before. */
export function joined(part: KeptRetry["part"], s: StepResult): StepResult {
  const was = part?.output as Partial<EachOutput> | undefined, now = s.output as Partial<EachOutput> | undefined;
  if (!part || !s.times) return s;
  const done = part.times.done + s.times.done, of = Math.max(part.times.of, done);
  return {
    ...s, times: { ...s.times, done, of }, ...(done < of ? {} : { note: `Did the ${s.times.done === 1 ? "one" : s.times.done} that ${s.times.done === 1 ? "was" : "were"} left. ${part.times.done} of ${of} ${part.times.done === 1 ? "was" : "were"} done in the earlier run` }),
    output: { ...now, count: of, done, items: [...(Array.isArray(was?.items) ? was.items : []), ...(Array.isArray(now?.items) ? now.items : [])] },
  };
}

// ---------------------------------------------------------------- keeping it

/** `step`: the one that is about to begin, or that it stopped at. */
export interface Here { runId: string; recipe: Recipe; values: Record<string, string>; step: number; opts: KeptOpts; state: RunState; maybe?: boolean; part?: KeptRetry["part"]; /** Something in it is only for the person's own runs. */ closed: boolean }

export function toKeep(h: Here, now: number): KeptRetry | null {
  const secrets = h.recipe.inputs.filter((i) => h.values[i.name] && (secretInput(i) || secretValue(h.values[i.name] ?? ""))).map((i) => i.name);
  const before = <T,>(list: readonly T[], at: (x: T) => number) => list.filter((x) => at(x) < h.step);
  const kept: KeptRetry = {
    v: 1, runId: h.runId, recipeId: h.recipe.id, at: now, until: now + (h.closed ? 1 : RETRY_DAYS) * DAY, step: h.step,
    did: doingOf(h.recipe.steps.slice(0, h.step)), whole: wholeOf(h.recipe),
    values: Object.fromEntries(Object.entries(h.values).filter(([k]) => !secrets.includes(k))), secrets, cut: [], opts: h.opts,
    ...(h.maybe ? { maybe: true as const } : {}), ...(h.part ? { part: h.part } : {}),
    state: {
      ...h.state, steps: h.state.steps.slice(0, h.step),
      passed: before(h.state.passed, (x) => x), quiet: before(h.state.quiet, (x) => x), reasons: before(h.state.reasons, (x) => x[0]),
      gave: Object.fromEntries(Object.entries(h.state.gave).filter(([k]) => Number(k) < h.step)),
    },
  };
  if (sizeOf(kept) <= ROOM) return kept;
  const used = usedLater(h.recipe, h.step);
  const cut = kept.state.steps.flatMap((s, i) => (s.output === undefined || used.has(i) || sizeOf(s.output) <= SLIM ? [] : [i]));
  const small: KeptRetry = {
    ...kept, cut, state: {
      ...kept.state, steps: kept.state.steps.map((s, i) => (cut.includes(i) ? { ...s, output: slimOutput(s.output, SLIM) } : s)),
      gave: Object.fromEntries(Object.entries(kept.state.gave).filter(([k]) => !cut.includes(Number(k)))),
    },
  };
  return sizeOf(small) <= ROOM ? small : null;
}

const linesOf = (v: unknown): RetryLine[] => (Array.isArray(v) ? v : []).filter((l): l is RetryLine => typeof l?.runId === "string" && typeof l.until === "number" && typeof l.at === "number");

/** The run did not finish: keep where it stopped, and let the oldest and the ones past their time go. What its record says of it, or undefined when it can't go on. */
export async function keepRetry(d: WaitDeps, kept: KeptRetry | null, runId: string, now: number): Promise<Retry | undefined> {
  if (!kept) { await d.del(KEY.retryRun + runId); return undefined; }
  await d.set(KEY.retryRun + runId, kept);
  let gone: RetryLine[] = [];
  await d.change<unknown>(KEY.retryRuns, (was) => {
    const all = [{ runId, until: kept.until, at: now }, ...linesOf(was).filter((l) => l.runId !== runId)];
    const stay = all.filter((l) => l.until > now).slice(0, MAX_RETRY);
    gone = all.filter((l) => !stay.includes(l));
    return stay;
  });
  for (const l of gone) await d.del(KEY.retryRun + l.runId);
  return { step: kept.step, until: kept.until, ...(kept.maybe ? { maybe: true } : {}) };
}

export function readRetry(raw: unknown): KeptRetry | null {
  const k = raw as Partial<KeptRetry> | null | undefined;
  return k?.v === 1 && typeof k.runId === "string" && typeof k.recipeId === "string" && Number.isInteger(k.step) && k.values && k.opts && Array.isArray(k.state?.steps) ? (k as KeptRetry) : null;
}

/** The run ids that can still go on, as `KEY.retryRuns` was read: the oldest are let go when there are many. */
export const retryable = (raw: unknown, now: number): ReadonlySet<string> => new Set(linesOf(raw).filter((l) => l.until > now).map((l) => l.runId));

// ---------------------------------------------------------------- what trying again would do

export interface RetryPlan {
  /** Why it can't go on, in a sentence. */
  refuse?: string;
  /** From 0; the number of steps for the agent part. */
  step: number;
  /** The recipe was changed since, though not in a finished step. */
  changed: boolean;
  maybe: boolean;
  /** The steps still to do that ask first. */
  asks: number[];
  /** The inputs to answer again: what they held was not kept, or the recipe asks for more now. */
  needs: RecipeInput[];
  /** Other inputs only the steps still to do use: another answer changes nothing that is done. */
  open: RecipeInput[];
}

const uses = (name: string, paths: readonly string[]): boolean => paths.some((p) => p === "inputs" || p === name || p.startsWith(`${name}.`) || p === `inputs.${name}` || p.startsWith(`inputs.${name}.`));

/** The inputs only the steps still to do use, or that one of them uses at all. */
export function usedFrom(recipe: Pick<Recipe, "inputs" | "steps" | "prompt">, step: number): { after: RecipeInput[]; only: RecipeInput[] } {
  const words = (steps: Recipe["steps"]) => steps.map((s) => [s.each, s.when?.value, s.input]);
  const before = pathsIn(words(recipe.steps.slice(0, step))), later = pathsIn([words(recipe.steps.slice(step)), recipe.prompt]);
  const after = recipe.inputs.filter((i) => uses(i.name, later));
  return { after, only: after.filter((i) => !uses(i.name, before)) };
}

export function planRetry(kept: KeptRetry | null, recipe: Recipe | undefined, routine: Pick<Routine, "recipeId"> | null | undefined, now: number): RetryPlan {
  const step = kept?.step ?? 0;
  const no = (refuse: string): RetryPlan => ({ refuse, step, changed: false, maybe: false, asks: [], needs: [], open: [] });
  if (!kept || kept.until <= now) return no(NOT_KEPT);
  if (!recipe) return no("This recipe was deleted, so the run can’t go on.");
  if (kept.opts.routineId && !routine) return no("Its routine was deleted, so the run can’t go on.");
  const changed = wholeOf(recipe) !== kept.whole;
  if (changed && (recipe.steps.length < step || doingOf(recipe.steps.slice(0, step)) !== kept.did)) return no("You changed a step this run had already done, so it can only start over.");
  if (recipe.steps.length <= step && !recipe.prompt.trim()) return no("The recipe no longer has the step this run stopped at, so there is nothing left to do.");
  if (changed) { const used = usedLater(recipe, step); if (kept.cut.some((i) => used.has(i))) return no("The recipe now uses more of a finished step than Mini kept, so it can only start over."); }
  const { after, only } = usedFrom(recipe, step);
  const needs = after.filter((i) => (kept.secrets.includes(i.name) || (i.required && !kept.values[i.name] && !i.default)));
  // What teammates or an event answered is theirs: it is not typed over here.
  const theirs = new Set([...(kept.opts.fromTeam ?? []), ...(kept.opts.event ? recipe.inputs.map((i) => i.name) : [])]);
  const open = only.filter((i) => !needs.includes(i) && !theirs.has(i.name));
  return { step, changed, maybe: kept.maybe === true, needs, open, asks: recipe.steps.flatMap((s, i) => (i >= step && s.ask && !kept.opts.event ? [i] : [])) };
}

/** "Try again from step 3", "Ask the Agent again". */
export const retryLabel = (step: number, of: number, stopped = false): string => (step >= of && of > 0 ? "Ask the Agent again" : step === 0 ? "Try again" : stopped ? `Go on from step ${step + 1}` : `Try again from step ${step + 1}`);

// ---------------------------------------------------------------- doing it

export interface RetryDeps extends WaitDeps {
  recipe(id: string): Promise<Recipe | undefined>;
  routine(id: string): Promise<Routine | null>;
  claim(key: string, now: number, forMs: number): Promise<boolean>;
  newId(): string;
  go(recipe: Recipe, values: Record<string, string>, opts: KeptOpts, from: RunState, more: { confirmed: Set<number>; part?: KeptRetry["part"] }): Promise<RunOutput>;
}

export async function retryRun(ctx: Pick<WorkerCtx, "actor" | "task">, input: Partial<RunRetryInput> | undefined, d: RetryDeps): Promise<{ out: RunOutput; was: KeptRetry; recipe: Recipe; values: Record<string, string> }> {
  const a = ctx.actor as { kind?: unknown; appId?: unknown } | null;
  if (ctx.task || !(a?.kind === "user" || (a?.kind === "app" && a.appId === APP_ID))) throw fail("forbidden", ONLY_YOU_RETRY);
  const runId = typeof input?.runId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(input.runId) ? input.runId : "";
  if (!runId) throw fail("invalid_input", '"runId" is required.');
  const now = Date.now();
  if (!(await d.claim(LOCK + runId, now, RETRY_LOCK_MS))) throw fail("conflict", "It is being tried again already.");
  let kept: KeptRetry, recipe: Recipe, values: Record<string, string>, opts: KeptOpts;
  let confirmed: Set<number>;
  try {
    const found = readRetry(await d.get(KEY.retryRun + runId));
    if (!found) throw fail("not_found", NOT_KEPT);
    const { routineId } = found.opts;
    const [today, routine] = await Promise.all([d.recipe(found.recipeId), routineId ? d.routine(routineId) : null]);
    const plan = planRetry(found, today, routine, now);
    if (plan.refuse || !today) throw fail("conflict", plan.refuse ?? NOT_KEPT);
    if (plan.maybe && input?.sure !== true) throw fail("conflict", MAY_HAVE_HAPPENED);
    const may = new Set([...plan.needs, ...plan.open].map((i) => i.name));
    const given = Object.fromEntries(Object.entries(input?.inputs ?? {}).filter(([k, v]) => may.has(k) && typeof v === "string"));
    const missing = plan.needs.find((i) => i.required && !given[i.name]?.trim());
    if (missing) throw fail("invalid_input", `${missing.label} was not kept, so it has to be answered again.`);
    // An input that only a finished step used, and that was not kept, is not asked for: nothing reads it any more.
    const idle = new Set(found.secrets.filter((n) => !may.has(n)));
    values = resolveInputs({ ...today, inputs: today.inputs.map((i) => (idle.has(i.name) ? { ...i, required: false } : i)) }, { ...found.values, ...given });
    kept = found; recipe = today;
    confirmed = new Set((Array.isArray(input?.confirmed) ? input.confirmed : []).filter((n) => plan.asks.includes(n)));
    opts = { ...found.opts, via: "manual", ...(routine ? { allow: routine.allow ?? [] } : {}) };
    delete opts.slot;
    await d.del(KEY.retryRun + runId);
  } finally { await d.del(LOCK + runId).catch(() => undefined); }
  const steps = kept.state.steps.map((s): StepResult => { const { undo: _u, undos: _us, made: _m, takenBack: _t, ...rest } = s; return { ...rest, reused: true }; });
  const out = await d.go(recipe, values, opts, { ...kept.state, steps, runId: d.newId(), began: now, worked: 0 }, { confirmed, ...(kept.part ? { part: kept.part } : {}) });
  return { out: { ...out, retryOf: { id: runId, step: kept.step } }, was: kept, recipe, values };
}

// ---------------------------------------------------------------- one that was cut off

/** The steps of a run that was cut off, as far as it had come, and the one it was at. */
export function cutSteps(kept: KeptRetry, recipe: Recipe | undefined, why: string): StepResult[] {
  const at = recipe?.steps[kept.step];
  return [...kept.state.steps, ...(at ? [{ action: at.action, ...(at.label ? { label: at.label } : {}), status: "error" as const, error: why, ms: 0 }] : [])];
}
