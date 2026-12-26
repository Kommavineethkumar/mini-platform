// What Tables says when something does not work, in one place and in plain words (docs/dev/CONVENTIONS.md, Copy). Pure.
import { TableError } from "@mini/tables";
import { isNoFolder, MAX_BYTES, NO_FOLDER, refusalOf, TooBig, type Written } from "./disk";

export { isNoFolder, NO_FOLDER };

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const bytes = (n: number): string => (n < 1000 ? count(n, "byte") : n < 999_500 ? `${Math.round(n / 1000)} KB` : n < 999_500_000 ? `${(n / 1e6).toFixed(n < 9_950_000 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);

/** Why a file did not open. */
export function openFailure(name: string, e: unknown): string {
  if (e instanceof TableError) return e.message;
  if (e instanceof TooBig) return `${name} is ${bytes(e.size)}. Tables opens files up to ${bytes(MAX_BYTES)}.`;
  if (isNoFolder(e)) return "This workspace has no folder yet. Set one up in Files, or open a file from this computer.";
  switch (refusalOf(e)) {
    case "gone": return `${name} is not in the workspace any more. It may have been moved, renamed or deleted.`;
    case "taken": return "Tables may not read this workspace's folder. You can allow it on Tables' page in the Library.";
    case "readOnly": return `This computer did not let Mini open ${name}.`;
    case "host": return `Tables could not reach Mini to open ${name}. Try again in a moment.`;
    default: return String((e as { message?: unknown } | null)?.message ?? e);
  }
}

/** The file is gone, but changes typed into it are not: where they are, and how they come back. */
export const goneButKept = (name: string, changes: number): string => `${name} is not in the workspace any more. Your ${count(changes, "unsaved change")} to it ${changes === 1 ? "is" : "are"} kept. If it was moved or renamed, open it where it is now and ${changes === 1 ? "it comes" : "they come"} back.`;

/** The one thing a save that failed offers. */
export type Way = "again" | "copy" | "look" | "library";
export interface Failure { title: string; body: string; ways: Way[] }

/** Why a save did not happen, what is safe, and what to do. `changes` are still in the view, whatever happened. */
export function saveFailure(name: string, r: Extract<Written, { ok: false }>, changes: number): Failure {
  const kept = `Your ${count(changes, "change")} ${changes === 1 ? "is" : "are"} still here.`;
  const say = (title: string, body: string, ...ways: Way[]): Failure => ({ title, body: `${body} ${kept}`, ways });
  switch (r.why) {
    case "changed": return say(`${name} changed since you opened it.`, "It was changed outside this view, so nothing was saved over it.", "copy", "look");
    case "gone": return say(`${name} is not where it was.`, "It was moved, renamed or deleted, so there was nothing to save into.", "copy");
    case "link": return say(`${name} is a link to a file kept somewhere else.`, "Tables does not save through a link.", "copy");
    case "locked": return say(`${name} is locked.`, "This computer has it marked as read only.", "copy");
    case "readOnly": return say(`${name} could not be saved.`, "This computer did not let Mini write in its folder.", "copy", "again");
    case "notAllowed": return say(`Tables may not change files in this workspace.`, "You can allow it on Tables' page in the Library.", "library");
    case "taken": return say(`Tables can no longer reach this workspace's folder.`, "You can allow it on Tables' page in the Library.", "library");
    case "full": return say("The disk is full.", `${name} is as it was before. Make some room, then save again.`, "again");
    case "exists": return say("There is already a file with that name.", "Choose another name.", "copy");
    case "host": return say(`Tables could not reach Mini to save ${name}.`, r.untouched ? "The file is as it was before." : "It is not certain whether the file was saved.", "again");
    default: {
      const why = r.error instanceof Error && r.error.message ? ` ${r.error.message}` : "";
      return say(`${name} could not be saved.`, `${r.untouched ? "The file is as it was before." : "It is not certain whether the file was saved."}${why}`, "again", "copy");
    }
  }
}

/** Why a copy could not be written, under its name box. */
export function copyFailure(name: string, r: Extract<Written, { ok: false }>, what = "copy"): string {
  // The host says "forbidden" for this too, which would read as a folder this computer keeps closed.
  if (isNoFolder(r.error)) return NO_FOLDER;
  switch (r.why) {
    case "exists": return `There is already a file called ${name} there. Choose another name.`;
    case "notAllowed": case "taken": return "Tables may not add files to this workspace. You can allow it on Tables' page in the Library.";
    case "gone": return "That folder is not there any more.";
    case "readOnly": return "This computer did not let Mini write in that folder.";
    case "full": return "The disk is full. Make some room, then try again.";
    case "host": return "Tables could not reach Mini. Try again in a moment.";
    default: return `The ${what} could not be saved. ${r.error instanceof Error ? r.error.message : ""}`.trim();
  }
}

// ---------------------------------------------------------------------------------------------- a question in plain words

const quoted = (words: readonly string[]): string => { const q = words.slice(0, 3).map((w) => `“${w.length > 30 ? `${w.slice(0, 29)}…` : w}”`); return q.length < 2 ? q.join("") : `${q.slice(0, -1).join(", ")} or ${q.at(-1)}`; };
/** How it went with the person's model: not asked, stopped by the person, too slow, not reached, or its reply was no question of this table. */
export type ModelWent = "unasked" | "stopped" | "slow" | "failed" | "unsure";

/** What could not be placed in the words, and what to do. `second`: a column that the answer could not go by as well. `reading`: a closest reading is on screen to be corrected. */
export function unsure(missed: readonly string[], went: ModelWent, reading: boolean, headings: readonly string[], second?: string): string {
  const why = went === "slow" ? "Your model took too long. " : went === "failed" ? "Your model could not be reached. " : "";
  const what = second ? `An answer goes by one column at a time, so “${second}” was left out.` : missed.length ? `Not sure what ${quoted(missed)} ${missed.length > 1 ? "mean" : "means"} here.` : reading ? "This is the closest reading of your words." : "Not sure what you mean.";
  const next = reading ? "Press a word to change it." : headings.length ? `Try words from the headings, such as ${quoted(headings)}.` : "Try other words.";
  // With a reading on screen the line beside its figure says this (modelLine).
  const told = reading || went === "unasked" ? "" : " Your model was asked too. It saw the column names and a few of their values, not your rows.";
  return `${why}${what} ${next}${told}`;
}
const SAW = "It saw the column names and a few of their values, not your rows. The figures are counted from the table.";
/** Always said once a model was asked, whatever came of it. */
export const modelLine = (used: boolean): string => (used ? `Worked out from your words by your model. ${SAW}` : `Your model was asked too, but this is Mini's own reading. ${SAW}`);
export const WORKING = "Your model is working out what you mean…";

/** What the rows gathered behind a figure are: "12 rows make up $1,240.00". */
export function gathered(of: string, dated: boolean, rows: number, shown: string, empty: number, column: string): { before: string; figure: string; after: string } {
  const n = count(rows, "row"), one = rows === 1;
const what = `${dated ? "date" : "figure"} in ${column}`;
  const none = !empty ? "" : empty < rows ? ` ${empty.toLocaleString("en-US")} of them ${empty === 1 ? "has" : "have"} no ${what}.` : one ? ` It has no ${what}.` : ` None of them has a ${what}.`;
  switch (of) {
    case "rows": return { before: n, figure: "", after: "" };
    case "sum": return { before: `${n} ${one ? "makes" : "make"} up`, figure: shown, after: none };
    case "average": return { before: one ? `${n} of` : `${n}, on average`, figure: shown, after: none };
    case "middle": return { before: `${n} with a middle value of`, figure: shown, after: none };
    case "different": return { before: `${n} with`, figure: shown, after: ` different ${shown === "1" ? "value" : "values"} of ${column}` };
    default: { const word = of === "highest" ? (dated ? "latest" : "highest") : dated ? "earliest" : "lowest"; return { before: `The ${word} of ${n} is`, figure: shown, after: none }; }
  }
}
