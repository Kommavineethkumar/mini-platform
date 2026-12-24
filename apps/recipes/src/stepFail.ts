// What a run does when one of its steps fails, by the step's own `onFail` (core.ts, kept with the recipe). Absent, a run stops
// there. Choosing it in the editor is in Labs ("When a step fails", `labsStepRetry`), and so is trying again. Going on without
// a step is not: ready-made recipes need it, because an app they look at may not be there.
//
//   retry  try again, up to 2 more times. Only with the lab on, and for a step that just reads: a change that failed may have happened all the
//          same, and doing it again would do it twice. The same test a practice uses (`practiceRight`): the host lists the
//          action as reading only, from Mini's own app, and it is on the list of actions somebody read through (`READS`).
//          An app's own word that it only reads is not enough. Looked up when the run gets to it, never in the recipe.
//   carry  go on without it. The run is then never "ok". A later step that uses this one's result is skipped, because it
//          would otherwise run with nothing where the result belongs (delete note ""). One that puts parts together does
//          without it (`takesGaps`, core.ts).
//
// Trying again never goes past a no, from a rule or a person. Going on without a step does only when the step just reads: then
// nothing was read, and the rest does not use it (`goesOn`). A no to anything that would change something stops the run.
// A step no installed app provides is gone past too. In a ready-made recipe that is quiet: it was made to do without the app.
//
// A run is one call with a time limit, and one cut off by it leaves no record at all. So a try starts only while there is
// room for the wait and for a try as slow as the last one (`roomFor`).
// Pure: the clock and the calls stay in worker.ts.
import { type OnFail, type Recipe, type RecipeStep, type SideEffect, type StepResult, noResult } from "./core";
import { type Listed, type ListedAction, listedOf, practiceRight } from "./practice";

/** How long to wait before the second and the third try. */
export const RETRY_WAITS: readonly number[] = [2_000, 10_000];
/** The time a run may take when the host doesn't say (`timeoutMs` of the actions that run one, manifest.json). */
export const RUN_LIMIT_MS = 600_000;
/** A worker action gets this long unless it asks for more, so a try is given at least that. */
const TRY_MS = 30_000;
/** Left over for keeping the run's record and telling the person. */
const CLOSING_MS = 15_000;

/** May this action be tried again? */
export const mayRetry = (action: string, listed: Listed | undefined): boolean => !!listed && practiceRight(action, listed) === "read";

/** What a run does when this step fails. `on`: the lab is on. `host`: the host's list, or what is known of the action. */
export function failRule(step: Pick<RecipeStep, "action" | "onFail">, host: readonly ListedAction[] | Listed, on: boolean): "stop" | OnFail {
  if (step.onFail === "carry") return "carry";
  if (!on || !step.onFail) return "stop";
  return mayRetry(step.action, "side" in host ? host : listedOf(host).get(step.action)) ? "retry" : "stop";
}

/** Someone or a rule said no, or nobody answered. A call that only took too long is not that. */
export function refused(code: string, detail: Readonly<Record<string, unknown>> = {}): boolean {
  return ["request_denied", "denied_by_rule", "request_expired", "forbidden", "capability_not_granted", "capability_not_declared"].includes(code) || (code === "timeout" && detail.request !== undefined);
}

/** May a run go on without a step that failed like this? Past a no only when the step just reads. */
export const goesOn = (side: SideEffect | "unknown" | undefined, code: string, detail?: Readonly<Record<string, unknown>>): boolean => side === "none" || !refused(code, detail);
/** Said of a step whose app is not here, in a recipe that does without it. */
export const NOT_HERE = "its app is not installed";

/** Can the recipe do its work without this app: do all of the app's steps say to go on without them, with no agent part? */
export const doesWithout = (r: Pick<Recipe, "prompt" | "steps">, appId: string): boolean => {
  const its = r.steps.filter((s) => `dev.mini.${s.action.split(".")[0]}` === appId);
  return !r.prompt.trim() && its.length > 0 && its.every((s) => s.onFail === "carry");
};

/** Could another try go differently? Not when the same input would be turned away again. */
export const worthRetry = (code: string, detail?: Readonly<Record<string, unknown>>): boolean => !refused(code, detail) && code !== "invalid_input";

/** Is there room for the wait and one more try before the run's time is up? `took`: how long the last try was. */
export const roomFor = (now: number, deadline: number, wait: number, took: number): boolean => now + wait + Math.max(took, TRY_MS) + CLOSING_MS <= deadline;

/** What a real run would do after this error, for a practice (which calls only steps that just read). `on`: the lab is on. */
export function afterError(onFail: RecipeStep["onFail"], error: unknown, on = true): "stop" | OnFail {
  const e = error as { code?: unknown; detail?: Record<string, unknown> | null } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const detail = e?.detail ?? {};
  if (onFail === "carry") return "carry";
  return on && onFail === "retry" && worthRetry(code, detail) ? "retry" : "stop";
}

const times = (n: number) => `Tried ${n} times`;
/** What to say about a step that was tried more than once, or passed over. */
export function failNote(o: { tries: number; worked?: boolean; carried?: boolean; noTime?: boolean }): string | undefined {
  const bits = [
    ...(o.tries > 1 ? [o.worked ? `${times(o.tries)}, then worked` : times(o.tries)] : []),
    ...(o.noTime ? ["No time was left to try again"] : []),
    ...(o.carried ? ["Failed, carried on"] : []),
  ];
  return bits.length ? bits.join(". ") : undefined;
}

/** What the agent is told about steps with no result, so it doesn't make one up. Nothing when no step was passed over or had nothing to do. */
export function missingNotes(steps: readonly StepResult[]): string[] {
  if (!steps.some((s) => s.passedOver || s.quiet)) return [];
  return steps.flatMap((s) => (s.quiet ? [`- ${s.label ?? s.action}: there was nothing for this step to do (${s.error}).`] : s.passedOver || s.status === "skipped" ? [noResult(s.label ?? s.action, !!s.passedOver)] : []));
}
