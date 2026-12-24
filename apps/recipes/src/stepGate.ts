// Has a step anything to do (stepEach.ts)? The one answer a run (worker.ts) and a practice (practice.ts) both go by, from what the
// steps before it gave. Pure.
import { type RecipeInput, type RecipeStep, lookup, render, takesGaps } from "./core";
import { isPart } from "./compare";
import { needsRun, notNeeded, needOf, stepOfPath, whenAsks, whenFits, whenFound, wholePath } from "./stepEach";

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
  /**
   * Nothing to do. `empty`: it had a list to go through, with nothing in it. `after`: a step (1-based) it needs had nothing to do
   * either. `ends`: its condition does not hold, and says that the run ends here.
   */
  | { does: "nothing"; why: string; empty: boolean; after?: number; ends?: true }
  /** What it goes through or looks at comes from this step (1-based), which was skipped. */
  | { does: "skip"; needs: number };

/** What a step's `each` or `when` names: the value itself when it is one template, else the text. */
function namedValue(template: string, vars: Record<string, unknown>): unknown {
  const path = wholePath(template);
  return path === undefined ? render(template, vars) : lookup(vars, path);
}

/** Does the step's condition hold? `found`: what was there. Nothing when the steps before it (`unknown`) can't tell yet. */
function asked(when: NonNullable<RecipeStep["when"]>, vars: Record<string, unknown>, inputs: readonly RecipeInput[]): { fits: boolean; found: string } {
  const value = namedValue(when.value, vars);
  const than = typeof when.than === "string" ? render(when.than, vars) : when.than;
  const from = stepOfPath(wholePath(when.value) ?? "");
  const part = from !== undefined && isPart(value, lookup(vars, `steps.${from}.output`));
  return { fits: whenFits(when, value, than, part), found: whenFound(when, value, inputs, than, part) };
}

export function gateStep(step: Pick<RecipeStep, "action" | "each" | "when" | "input">, vars: Record<string, unknown>, s: StepsSoFar, inputs: readonly RecipeInput[]): Gate {
  const { each, when } = step;
  const asks = whenAsks(when), looks = [each, ...asks];
  const unknown = s.unknown ?? new Set<number>();
  let waits = needOf(asks, unknown);
  // "Otherwise stop here" is answered before all else, and a question that can't be answered stops too: what comes after
  // was only to be done if it is so.
  if (when?.otherwise === "stop") {
    const after = needOf(asks, s.quiet);
    if (after !== undefined) return { does: "nothing", why: notNeeded(after), empty: false, after, ends: true };
    const lost = needOf(asks, s.unrun) ?? needOf(asks, s.passed);
    if (lost !== undefined) return { does: "nothing", why: needsRun(lost), empty: false, ends: true };
    const { fits, found } = waits === undefined ? asked(when, vars, inputs) : { fits: true, found: "" };
    if (!fits) return { does: "nothing", why: found, empty: false, ends: true };
  }
  const gone = needOf([...looks, takesGaps(step.action) ? undefined : step.input], s.quiet);
  if (gone !== undefined) return { does: "nothing", why: notNeeded(gone), empty: false, after: gone };
  if (!each && !when) return { does: "run" };
  const unrun = needOf(looks, s.unrun);
  if (unrun !== undefined) return { does: "skip", needs: unrun };
  if (needOf(looks, s.passed) !== undefined) return { does: "run" };
  let found: string | undefined;
  if (when && waits === undefined) {
    const answer = asked(when, vars, inputs);
    found = answer.found;
    if (!answer.fits) return { does: "nothing", why: found, empty: false };
  }
  if (!each) return { does: "run", ...(found ? { found } : {}), ...(waits !== undefined ? { waits } : {}) };
  waits ??= needOf(each, unknown);
  const list = needOf(each, unknown) === undefined ? namedValue(each, vars) : undefined;
  if (Array.isArray(list) && !list.length) return { does: "nothing", why: whenFound({ value: each, is: "some" }, list), empty: true };
  return { does: "run", list, ...(found ? { found } : {}), ...(waits !== undefined ? { waits } : {}) };
}

// ---------------------------------------------------------------- before a run

/** What will become of a step, as far as its condition can be told before anything runs: `after` is not reached, `maybe` depends on the run. */
export type Foretold = "runs" | "skipped" | "after" | "maybe";

/** Each step's `Foretold`, going only by the steps' conditions. `vars`: the inputs and dates the run will have (`templateVars`). */
export function foretell(recipe: { inputs: readonly RecipeInput[]; steps: readonly RecipeStep[] }, vars: Record<string, unknown>): Foretold[] {
  const quiet = new Set<number>(), unknown = new Set<number>(), maybe = new Set<number>(), none = new Set<number>();
  let ends: "no" | "maybe" | "yes" = "no";
  return recipe.steps.map((step, i) => {
    if (ends === "yes") return "after";
    const gate = gateStep(step, { ...vars, steps: [] }, { quiet, unknown, unrun: none, passed: none }, recipe.inputs);
    if (gate.does === "nothing") {
      quiet.add(i);
      if (gate.ends) ends = "yes";
      return "skipped";
    }
    unknown.add(i);
    const depends = needOf(whenAsks(step.when), unknown) !== undefined;
    if (!depends && ends === "no" && needOf([step.each, takesGaps(step.action) ? undefined : step.input], maybe) === undefined) return "runs";
    maybe.add(i);
    if (depends && step.when?.otherwise === "stop") ends = "maybe";
    return "maybe";
  });
}
