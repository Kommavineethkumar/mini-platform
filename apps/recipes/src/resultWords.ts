// A run's own line in the recipe's sheet, for the person who has just pressed Run. The kept summary counts steps and names them
// by number, which reads well in a log; beside the steps' names and "What this run did" it would only say it again. Pure.
import { type RunRecord, type StepResult, TEXT_JOIN, TEXT_LIST, stepName } from "./core";
import { NOTHING_TO_DO } from "./stepEach";

const EVERY = /^(\d+)\/\1 steps? done(?=$|, without )/;
/** They only put together what the steps before them found: that one of them "found nothing" says less than that there was nothing. */
const PUTS_TOGETHER: ReadonlySet<string> = new Set([TEXT_LIST, TEXT_JOIN]);

/** Why nothing was done, with the step by its name in place of its number: "“Look at your bills” found nothing". */
export const namedSteps = (text: string, steps: readonly Pick<StepResult, "action" | "label">[]): string =>
  text.replace(/\bstep (\d+) (found|had) (.*)$/, (said, n: string, verb: string, rest: string) => {
    const s = steps[Number(n) - 1];
    return !s?.label ? said : rest === "nothing" && PUTS_TOGETHER.has(s.action) ? "nothing was found" : `“${s.label}” ${verb} ${rest}`;
  });

/** "Every step worked", or the summary with the steps by name: "Nothing to do: “Look at your bills” found nothing". */
export function resultLine(run: Pick<RunRecord, "summary" | "steps">): string {
  if (EVERY.test(run.summary)) return run.summary.replace(EVERY, "Every step worked");
  if (!run.summary.startsWith(NOTHING_TO_DO)) return run.summary;
  return namedSteps(run.summary, run.steps).replace(/\bstep (\d+)\b/g, (said, n) => { const s = run.steps[Number(n) - 1]; return s ? `“${stepName(s)}”` : said; });
}

/** The steps still worth a line of their own under it: not one that was left out for the very reason the line gives. */
export const stepsToSay = (run: Pick<RunRecord, "summary" | "steps">): StepResult[] =>
  run.steps.filter((s) => { const why = `${NOTHING_TO_DO}: ${s.note ?? s.error}`; return !(s.status === "skipped" && (run.summary === why || run.summary === namedSteps(why, run.steps))); });
