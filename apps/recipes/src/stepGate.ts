// Has a step anything to do (stepEach.ts)? The one answer a run (worker.ts) and a practice (practice.ts) both go by, from what the
// steps before it gave. Pure.
import { type RecipeInput, type RecipeStep, lookup, render, takesGaps } from "./core";
import { notNeeded, needOf, onlyFrom, whenFits, whenFound, wholePath } from "./stepEach";

export interface StepsSoFar {
  /** Left out because there was nothing to do. */
  quiet: ReadonlySet<number>;
  /** Skipped for another reason (a mode, a question nobody answered): they gave nothing to go by. */
  unrun: ReadonlySet<number>;
  /** Failed and passed over: a step that needs one is told so where it always was. */
  passed: ReadonlySet<number>;
  /** In a practice, not run, so what they would give is not known. */
  unknown?: ReadonlySet<number>;
}

export type Gate =
  /** It runs. `list`: what it goes through. `found`: why its condition holds. `waits`: the step (1-based) that decides it, not known yet. */
  | { does: "run"; list?: unknown; found?: string; waits?: number }
  /** Nothing to do. `empty`: it had a list to go through, with nothing in it. `after`: a step (1-based) it needs had nothing to do either. */
  | { does: "nothing"; why: string; empty: boolean; after?: number }
  /** What it goes through, looks at or is filled in with comes from this step (1-based), which was skipped. */
  | { does: "skip"; needs: number };

/** What a step's `each` or `when` names: the value itself when it is one template, else the text. */
function namedValue(template: string, vars: Record<string, unknown>): unknown {
  const path = wholePath(template);
  return path === undefined ? render(template, vars) : lookup(vars, path);
}

export function gateStep(step: Pick<RecipeStep, "action" | "each" | "when" | "input">, vars: Record<string, unknown>, s: StepsSoFar, inputs: readonly RecipeInput[]): Gate {
  const { each, when } = step;
  const looks = [each, when?.value];
  const gone = needOf([...looks, takesGaps(step.action) ? undefined : step.input], s.quiet);
  if (gone !== undefined) return { does: "nothing", why: notNeeded(gone), empty: false, after: gone };
  // So does a field that is only that result: it would run with nothing there (add to the note ""). Among other words it is left empty.
  const unrun = needOf(looks, s.unrun) ?? (takesGaps(step.action) ? undefined : onlyFrom(step.input, s.unrun));
  if (unrun !== undefined) return { does: "skip", needs: unrun };
  if (!each && !when) return { does: "run" };
  if (needOf(looks, s.passed) !== undefined) return { does: "run" };
  const unknown = s.unknown ?? new Set<number>();
  let found: string | undefined;
  let waits = when ? needOf(when.value, unknown) : undefined;
  if (when && waits === undefined) {
    const value = namedValue(when.value, vars);
    found = whenFound(when, value, inputs);
    if (!whenFits(when, value)) return { does: "nothing", why: found, empty: false };
  }
  if (!each) return { does: "run", ...(found ? { found } : {}), ...(waits !== undefined ? { waits } : {}) };
  waits ??= needOf(each, unknown);
  const list = needOf(each, unknown) === undefined ? namedValue(each, vars) : undefined;
  if (Array.isArray(list) && !list.length) return { does: "nothing", why: whenFound({ value: each, is: "some" }, list), empty: true };
  return { does: "run", list, ...(found ? { found } : {}), ...(waits !== undefined ? { waits } : {}) };
}
