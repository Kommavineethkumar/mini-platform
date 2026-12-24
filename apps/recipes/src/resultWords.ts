// A run's own line in the recipe's sheet, for the person who has just pressed Run. The kept summary counts steps and names them
// by number, which reads well in a log; beside the steps' names and "What this run did" it would only say it again. Pure.
import { type RunRecord, type StepResult, stepName } from "./core";
import { NOTHING_TO_DO } from "./stepEach";

const EVERY = /^(\d+)\/\1 steps done$/;

/** "Every step worked", or the summary with the steps by name: "Nothing to do: “Look at your bills” found nothing". */
export function resultLine(run: Pick<RunRecord, "summary" | "steps">): string {
  if (EVERY.test(run.summary)) return "Every step worked";
  return run.summary.startsWith(NOTHING_TO_DO) || run.steps.some((s) => s.ended) ? run.summary.replace(/\bstep (\d+)\b/g, (said, n) => { const s = run.steps[Number(n) - 1]; return s ? `“${stepName(s)}”` : said; }) : run.summary;
}

/** The steps still worth a line of their own under it: not one that was left out for the very reason the line gives. */
export const stepsToSay = (run: Pick<RunRecord, "summary" | "steps">): StepResult[] =>
  run.steps.filter((s) => !(s.status === "skipped" && (run.summary === `${NOTHING_TO_DO}: ${s.note ?? s.error}` || (s.ended && run.summary === `Ended at ${stepName(s)}: ${s.error}`))));
