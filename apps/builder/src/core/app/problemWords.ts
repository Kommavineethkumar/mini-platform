import { CAPABILITY_IDS } from "@mini/types";
import type { RepairProblem } from "./prompt";

/**
 * What a check found, for the person. The checks (check.ts, smoke.ts, records.ts, uses.ts, crossApp.ts) write for the model that repairs
 * the app, so they name `mini.table()`, the script and capability ids. The model still gets that text word for word; this is only what
 * is shown. Screens that keep nothing but the message pass it without a code.
 */

type Kind = readonly [codes: readonly string[], text: RegExp, words: string];

const NOT_KEPT = "What people add would not be kept";

/** The first kind that matches by code, else by text, names the problem. */
const KINDS: readonly Kind[] = [
  [[], /mini\.(?:keepFile|fileUrl|viewFile)\b/, "Files people add would not be kept"],
  [["html.storage"], /nothing is kept in them|declares no tables|block does not declare|reaches past localStorage/, NOT_KEPT],
  [["app.tables"], /\btable\b.*(?:fields?\b|declared twice|in it\b)|cannot be a table name|at most \d+ tables|is not a table of this app/, "The lists it keeps are not set up right"],
  [["js.syntax"], /^The script has a mistake/, "A mistake in its code stops the app from starting"],
  [["js.error"], /^The app hit an error|does not catch a failed mini call/, "The app ran into an error when it was tried"],
  [["html.no-script", "html.inline-handler"], /has no script|onclick-style/, "Some buttons do nothing when pressed"],
  [["html.navigate"], /tries to open another page/, "The app leaves its own screen for another page"],
  [["html.network", "html.fetch-url"], /mini\.fetch\("|\bnet\.fetch\b|XMLHttpRequest/, "The app can't reach a website it needs"],
  [["html.mini-call"], /^Call Mini plainly/, "A part of the app is not connected to Mini"],
  [["app.job"], /^The job |more than \d+ jobs/, "Something it does on a schedule is not set up right"],
  [["app.tool"], /^The tool |more than \d+ tools/, "What the Agent can do with the app is not set up right"],
  [["app.setup"], /^The Agent setup/, "The setup it brings for the Agent is not right"],
  [["app.sample"], /^The sample answer/, "An example in the app is not set up right"],
  [["send.off", "show.off"], /mini\.(?:send|show)\b/, "The app tries to hand something to another app, which it can't do"],
  [["use.dynamic", "use.unknown", "use.many"], /mini\.(?:use|watch)\b|actions of other apps/, "The app asks another app for something it can't have"],
  [["change.dynamic", "change.unknown", "change.many"], /mini\.change\b/, "The app wants to change something in another app that it can't"],
  [["web.dynamic", "web.unknown", "web.many", "web.around"], /mini\.web(?:Read)?\b/, "The app asks for data from a website that it can't have"],
  [["site.dynamic", "site.unknown", "site.many", "site.job"], /mini\.webCall\b/, "The app asks a website for something it can't have"],
  [["everyday.add"], /^Adding something does not work/, "Something new you add does not show up"],
  [["everyday.keep"], /^What a person adds is lost/, "What you add is gone when the app is opened again"],
  [["everyday.edit"], /^Changing an item does not work/, "A change to something you added is not kept"],
  [["everyday.search"], /^The search box does not work/, "Searching does not find what it should"],
  [["everyday.remove"], /^Removing an item does not work/, "Removing something does not work"],
  [["everyday.own"], /^With records of the person's own/, "The app has trouble with something you left empty"],
  [["everyday.undo"], /^Removing can't be taken back/, "Something removed can't be brought back"],
  [["app.uses"], /"uses"|does not declare/, "What the app asks to use does not match what it does"],
];

/** Code names, ids, markup and the like: text no person should have to read. */
const CODE_RE = /\bmini\.\w|<\/?[a-z!]|[{}`]|=>|\w\(\)|\.v\d+\b|\b(?:manifest|script|JSON|html|undefined|null|NaN|capabilit(?:y|ies)|localStorage|TypeError|ReferenceError|SyntaxError)\b/;
const IDS = CAPABILITY_IDS.filter((id) => id.includes("."));
const isTechnical = (text: string) => CODE_RE.test(text) || IDS.some((id) => text.includes(id));

/** The problem in everyday words, without a full stop. Undefined for technical text of a kind not known here. */
function known(problem: Pick<RepairProblem, "message"> & { code?: string }): string | undefined {
  const test = /^The app's own test "(.+?)" fails:/.exec(problem.message)?.[1];
  if (test) return `“${test}” doesn't work`;
  // The text first: one code can hold several kinds (`app.tables` is a list that is not kept, or one that is not set up right).
  const kind = KINDS.find(([, text]) => text.test(problem.message)) ?? KINDS.find(([codes]) => problem.code !== undefined && codes.includes(problem.code));
  if (kind) return kind[2];
  return isTechnical(problem.message) ? undefined : problem.message.trim().replace(/\.$/, "");
}

/** The problem as a sentence of its own, for a list of problems. */
export const problemWords = (problem: Pick<RepairProblem, "message"> & { code?: string }): string => `${known(problem) ?? "Something in the app does not work yet"}.`;

/** The line shown while the problem is being fixed. */
export const fixingWords = (problem: Pick<RepairProblem, "code" | "message">): string => {
  const words = known(problem);
  return words ? `Fixing a problem: ${words}` : "Fixing a problem in the app";
};

/** Several problems as a person reads them: each thing once, with the exact text of the first one that says it. */
export function problemLines(messages: readonly string[]): { words: string; exact: string }[] {
  const lines = new Map<string, string>();
  for (const message of messages) {
    const words = problemWords({ message });
    if (!lines.has(words)) lines.set(words, message);
  }
  return [...lines].map(([words, exact]) => ({ words, exact }));
}
