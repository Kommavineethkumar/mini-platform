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
export function stoppedWords(job: StepJob, at: number, name: string, why: string, waits = false): string {
  const of = job.steps.length;
  const done = at ? ` ${numbers(1, at)} ${at > 1 ? "are" : "is"} done.` : "";
  const rest = at + 1 < of ? ` ${numbers(at + 2, of)} ${of - at - 1 > 1 ? "were" : "was"} not started.` : "";
  return `“${job.title}” ${waits ? "waits" : "stopped"} at step ${at + 1} of ${of}, ${name}: ${why.trim().replace(/\.$/, "")}.${done}${rest}`;
}
