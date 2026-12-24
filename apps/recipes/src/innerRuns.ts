// A recipe whose step runs another recipe is one thing for the person: the run inside it (an "inner run") is a run of its own
// with its own steps and record, and this is what ties the two together.
//
//   ran      the outer step keeps which runs it asked for (`StepResult.ran`). What they changed, and what was taken back, is said
//            from their own record alone (runDid.ts, runUndo.ts), so an undo from either side sees what the other one did.
//   kept     that record is kept under `inner-run:<run>` too, for as long as a run can be undone: the 20 latest runs would let go
//            of it long before the outer one's history does.
//   went     an inner run that failed or was stopped is a step that failed, and one that left something out says so. The outer
//            run never says it is done over that.
//   asks     one that stops at a question stops the outer run at that step too (waitingRuns.ts).
// Pure.
import type { Asked } from "./asking";
import { type RunOutput, type RunRecord, type StepResult, KEY, runFailed, runFailure } from "./core";
import { UNDO_DAYS } from "./runHints";

export const RUNS_RECIPE = "recipes.run.v1";
export const RUNS_ROUTINE = "recipes.routine.run.v1";
/** Recipes inside recipes are followed this far down. */
export const DEEP = 5;

/** A run that a step asked for, and where it is kept: among the runs by hand, or in its routine's history. */
export interface InnerRun { runId: string; recipeId: string; routineId?: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= 200;

/** The run that a step's answer is, or undefined: a step that runs a recipe, or one that runs a routine and waits for it. */
export function innerOf(action: string, output: unknown): RunOutput | undefined {
  const o = action === RUNS_RECIPE ? output : action === RUNS_ROUTINE && isObj(output) ? output.record : undefined;
  return isObj(o) && text(o.id) && typeof o.recipeId === "string" && typeof o.status === "string" ? (o as unknown as RunOutput) : undefined;
}
export const refOf = (r: Pick<RunRecord, "id" | "recipeId" | "routineId">): InnerRun => ({ runId: r.id, recipeId: r.recipeId, ...(r.routineId ? { routineId: r.routineId } : {}) });
/** The runs a kept step asked for. A run kept before this was written down says it in its answer. */
export function ranBy(s: Pick<StepResult, "action" | "output" | "ran">): readonly InnerRun[] {
  if (s.ran) return s.ran;
  const inner = innerOf(s.action, s.output);
  return inner ? [refOf(inner)] : [];
}
export const keysOf = (r: InnerRun): string[] => (r.routineId ? [KEY.history + r.routineId] : [KEY.innerRun + r.runId, KEY.recent]);

/** How an inner run went, for the step that asked for it: why that step failed, or what is said beside it. */
export function innerWent(inner: RunOutput, title: string): { error?: string; note?: string; missed?: number } {
  const name = `“${title}”`, said = inner.summary.replace(/^(Failed|Stopped)[:.] /, "");
  if (inner.stopped) return { error: `${name} was stopped before it was done.` };
  if (runFailed(inner)) { const f = runFailure(inner); return { error: `${name} did not finish${f?.label ? ` at “${f.label}”` : ""}: ${f?.reason ?? said}` }; }
  if (inner.status === "skipped") return { error: `${name} did not run: ${said}` };
  const out = inner.steps?.filter((s) => (s.status === "skipped" && !s.quiet) || s.missed || (s.times && s.times.done < s.times.of)).length ?? 0;
  if (out) return { missed: out, note: `did not do all of it: ${said.replace(/[.\s]+$/, "")}.` };
  return inner.status === "partial" ? { note: said } : {};
}

/** The question of an inner run, as the outer one asks it at its own step `at`. */
export function askedInside(inner: RunOutput, title: string, at: number, name: string): Asked | undefined {
  if (inner.status !== "waiting" || !inner.waiting) return undefined;
  const { from: _from, ...asked } = inner.waiting; // `from` is a step of the inner run
  return { ...asked, step: at, inside: { ...refOf(inner), title, step: inner.waiting.step, name } };
}
/** The step that was to run it, when the outer run ends at its question: what the inner run did before that is still to undo. */
export function endedInside(asked: Asked | undefined): StepResult[] {
  const i = asked?.inside;
  return i ? [{ action: i.routineId ? RUNS_ROUTINE : RUNS_RECIPE, label: i.name, status: "skipped", error: "it stopped at its question", ran: [{ runId: i.runId, recipeId: i.recipeId, ...(i.routineId ? { routineId: i.routineId } : {}) }], ms: 0 }] : [];
}

/** The most inner runs kept. */
const MOST = 300;
/** Which of the kept inner runs to let go, by their keys: past the time a run can be undone, or past the most. An id holds when it began. */
export function innerToDrop(keys: readonly string[], now: number): string[] {
  const at = (key: string) => { const id = key.slice(KEY.innerRun.length).replace(/^run_/, ""); const n = Number.parseInt(id.slice(0, -4), 36); return Number.isFinite(n) ? n : 0; };
  const newest = [...keys].sort((a, b) => at(b) - at(a));
  return newest.filter((k, i) => i >= MOST || now - at(k) > UNDO_DAYS * 86_400_000);
}

/** The inner runs of these runs that are kept, and theirs in turn, by their id. `read`: a kept list of runs. */
export async function innerRunsOf(runs: readonly RunRecord[], read: (key: string) => Promise<unknown>): Promise<Map<string, RunRecord>> {
  const out = new Map<string, RunRecord>(), seen = new Set<string>();
  let refs = runs.flatMap((r) => r.steps.flatMap(ranBy));
  for (let deep = 0; refs.length && deep < DEEP; deep++) {
    const found = await Promise.all(refs.filter((r) => !seen.has(r.runId) && !!seen.add(r.runId)).map(async (ref) => {
      for (const key of keysOf(ref)) {
        const list = await read(key).catch(() => null), run = (Array.isArray(list) ? list as RunRecord[] : []).find((r) => r?.id === ref.runId);
        if (run) return run;
      }
      return undefined;
    }));
    const kept = found.filter((r): r is RunRecord => !!r && Array.isArray(r.steps));
    for (const r of kept) out.set(r.id, r);
    refs = kept.flatMap((r) => r.steps.flatMap(ranBy));
  }
  return out;
}
/** Does a step of this run ask for another one? */
export const hasInner = (run: Pick<RunRecord, "steps">): boolean => run.steps.some((s) => ranBy(s).length > 0);
