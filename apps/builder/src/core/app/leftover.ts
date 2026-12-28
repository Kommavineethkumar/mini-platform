import { isTestCode, TESTS_ATTR } from "./jobTests";
import type { RepairProblem } from "./prompt";

// What still does not work in an app that runs. Builder uses each app it made the way a person does (flows.ts) and has the faults
// fixed; one that stays is kept with the version it is in, so the person is told, can ask for it again, and the model is told what
// was seen. Pure.

/** One fault: the check's code, and its words for the model that repairs the app (problemWords.ts has them for the person). */
export interface Leftover { code: string; message: string }

/** The most faults kept with a version, and of the words of each. */
const MOST = 6, WORDS = 700;

export const leftovers = (problems: readonly Pick<RepairProblem, "code" | "message">[]): Leftover[] =>
  problems.slice(0, MOST).map(({ code, message }) => ({ code, message: message.slice(0, WORDS) }));

/** From storage, which may be old or damaged. */
export function readLeftovers(raw: unknown): Leftover[] {
  if (!Array.isArray(raw)) return [];
  return leftovers(raw.filter((x): x is Leftover => typeof x?.code === "string" && typeof x?.message === "string"));
}

const FAULT_LINES = (faults: readonly Leftover[]) => faults.map((f, i) => `${i + 1}. ${f.message}`).join("\n");

/** The change asked for right after the app was made or changed: what was tried, and what came of it. `failed`: the last fix did not do it. */
export function fixText(faults: readonly Leftover[], failed: boolean): string {
  return `${failed ? "The last fix did not put this right, so look for the cause somewhere else. " : ""}${faults.some((f) => !isTestCode(f.code)) ? "The finished app was used the way a person uses it: something was added, the app was opened again, the item was found, changed and removed." : "The finished app's own tests were run."} This does not work:
${FAULT_LINES(faults)}
Find the cause of each in the file and fix only that. Where a dialog, form or list of the app's own is at fault, put editor(...) or finder(...) in its place. Leave everything that works as it is.${faults.some((f) => isTestCode(f.code)) ? ` A test names what a person can do, so mend the app. Only where the app is right and a test you wrote with this change asks for words or a number it was never meant to show, correct that test in the ${TESTS_ATTR} block.` : ""}`;
}

/** What a later change is told of faults that are still in the app. */
export const knownFaultsText = (faults: readonly Leftover[] | undefined): string =>
  faults?.length ? `KNOWN FAULTS (found by using this version of the app; fix them when the change asks for that or touches the same part)\n${FAULT_LINES(faults)}` : "";
