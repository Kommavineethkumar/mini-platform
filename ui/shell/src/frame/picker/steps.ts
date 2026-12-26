// The steps of a command that does several things (CONTRACT § 3.17), once the launcher has everything they need: what is handed
// to the window that does them (stepsRun.ts), and the one line that says how it went. Pure.
import { launcherBodyProblem, type LauncherStep } from "@mini/types/launcherSettings";

/** `asked`: the person said yes to this action, which sends or deletes. */
export type ReadyStep = Exclude<LauncherStep, { do: "run" }> | { do: "run"; action: string; appId: string; input: Record<string, unknown>; asked: boolean };
export interface StepJob { title: string; steps: readonly ReadyStep[] }

/** A job as the floating launcher's window hands it over, or null. */
export function readStepJob(v: Record<string, unknown>): StepJob | null {
  if (typeof v.title !== "string" || launcherBodyProblem({ do: "steps", steps: v.steps })) return null;
  const steps = v.steps as ReadyStep[];
  return steps.every((s) => s.do !== "run" || (typeof s.appId === "string" && !!s.input)) ? { title: v.title, steps: steps.map((s) => (s.do === "run" ? { ...s, asked: s.asked === true } : s)) } : null;
}

/** "Step 1", "Steps 1 and 2", "Steps 1 to 4". */
const numbers = (from: number, to: number): string => (from === to ? `Step ${from}` : `Steps ${from} ${to - from > 1 ? "to" : "and"} ${to}`);

/** Where it stopped: what was done, which step was not and why, and what was not started. `at` counts from 0. */
export function stoppedWords(job: StepJob, at: number, name: string, why: string, waits = false, unsure = false): string {
  const of = job.steps.length;
  const done = at ? ` ${numbers(1, at)} ${at > 1 ? "are" : "is"} done.` : "";
  const rest = at + 1 < of ? ` ${numbers(at + 2, of)} ${of - at - 1 > 1 ? "were" : "was"} not started.` : "";
  return `“${job.title}” ${waits ? "waits" : "stopped"} at step ${at + 1} of ${of}, ${name}: ${why.trim().replace(/\.$/, "")}.${unsure ? " It may have happened all the same." : ""}${done}${rest}`;
}
export const allDoneWords = (job: StepJob): string => `“${job.title}”: ${job.steps.length === 2 ? "both" : `all ${job.steps.length}`} steps are done.`;
/** What a notice says, under the command's own name: without the name, which stands over it. */
export function underName(job: StepJob, said: string): string {
  const rest = said.replace(`“${job.title}”`, "").replace(/^:?\s*/, "");
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

/** Refused before the action began. Anything else, a time-out or a lost connection too, does not say that nothing happened. */
const NOT_BEGUN = new Set(["unauthenticated", "forbidden", "not_found", "invalid_input", "capability_not_declared", "capability_not_granted", "denied_by_rule", "request_expired", "request_denied", "conflict", "unsupported_role", "rate_limited"]);
export const mayHaveHappened = (code: string | undefined): boolean => !code || !NOT_BEGUN.has(code);

/** How a step is called while it runs. `app`: whose icon stands beside it. */
export interface StepLabel { text: string; icon: string; app?: string | undefined }
export type StepMark = "ok" | "going" | "waits" | "bad" | "asks" | "out" | null;
/** Each step's mark: they are done in order, so where the run is says it all. */
export const marksOf = (count: number, v: { state: "going" | "waits" | "done" | "stopped"; at: number; request?: string }): StepMark[] =>
  Array.from({ length: count }, (_, i) => (i < v.at ? "ok" : i > v.at ? (v.state === "stopped" ? "out" : null) : v.state === "stopped" ? (v.request ? "asks" : "bad") : v.state === "done" ? "ok" : v.state));
