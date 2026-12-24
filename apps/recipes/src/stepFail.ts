// "When a step fails" (Labs, `labsStepRetry`): what a run does when one of its steps fails, by the step's own `onFail`
// (core.ts, kept with the recipe). Absent, or with the lab off, a run stops there, as it always has.
//
//   retry  try again, up to 2 more times. Only for a step that just reads: a change that failed may have happened all the
//          same, and doing it again would do it twice. The same test a practice uses (`practiceRight`): the host lists the
//          action as reading only, from Mini's own app, and it is on the list of actions somebody read through (`READS`).
//          An app's own word that it only reads is not enough. Looked up when the run gets to it, never in the recipe.
//   carry  go on without it. The run is then never "ok". A later step that uses this one's result is skipped, because it
//          would otherwise run with nothing where the result belongs (delete note "").
//
// Neither goes past a no: a step a rule or a person refused stops the run, whatever it says here. So does a step no
// installed app provides, which is not a failure but a recipe that can't work here.
//
// A run is one call with a time limit, and one cut off by it leaves no record at all. So a try starts only while there is
// room for the wait and for a try as slow as the last one (`roomFor`).
// Pure: the clock and the calls stay in worker.ts.
import { type OnFail, type RecipeStep, type StepResult, noResult } from "./core";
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

/** What a run does when this step fails. `host`: the host's list, or what is known of the action. */
export function failRule(step: Pick<RecipeStep, "action" | "onFail">, host: readonly ListedAction[] | Listed, on: boolean): "stop" | OnFail {
  if (!on || !step.onFail) return "stop";
  if (step.onFail === "carry") return "carry";
  return mayRetry(step.action, "side" in host ? host : listedOf(host).get(step.action)) ? "retry" : "stop";
}

/** Someone or a rule said no, or nobody answered. A call that only took too long is not that. */
export function refused(code: string, detail: Readonly<Record<string, unknown>> = {}): boolean {
  return ["request_denied", "denied_by_rule", "request_expired", "forbidden", "capability_not_granted", "capability_not_declared"].includes(code) || (code === "timeout" && detail.request !== undefined);
}

/** Could another try go differently? Not when the same input would be turned away again. */
export const worthRetry = (code: string, detail?: Readonly<Record<string, unknown>>): boolean => !refused(code, detail) && code !== "invalid_input";

/** Is there room for the wait and one more try before the run's time is up? `took`: how long the last try was. */
export const roomFor = (now: number, deadline: number, wait: number, took: number): boolean => now + wait + Math.max(took, TRY_MS) + CLOSING_MS <= deadline;

/** What a real run would do after this error, for a practice (which calls only steps that may be tried again). */
export function afterError(onFail: RecipeStep["onFail"], error: unknown): "stop" | OnFail {
  const e = error as { code?: unknown; detail?: Record<string, unknown> | null } | null;
  const code = typeof e?.code === "string" ? e.code : "";
  const detail = e?.detail ?? {};
  if (onFail === "carry") return refused(code, detail) ? "stop" : "carry";
  return onFail === "retry" && worthRetry(code, detail) ? "retry" : "stop";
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
