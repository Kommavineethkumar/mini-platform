// Why a routine's last run did not finish, in plain words, and the one step that puts it right (its row in Routines, ui/App.tsx).
// The host and the apps say why in sentences of their own; two of those name an action or ask about a view. Pure.
import { type Recipe, type RunFailure, type StepResult, appInfo } from "./core";
import type { RunFail } from "./whyStopped";
import { switchFor } from "./privateReads";

const NOBODY = /No installed app provides ([a-z][\w-]*(?:\.[\w-]+)+?)(?: here)?\.(?=\s|$)/g;
const NOT_OPEN = /(\S[^.:;“”]*?) did not answer within \d+ s\. Is its view open\?/g;
const appOf = (action: string): string => `dev.mini.${action.split(".")[0] ?? ""}`;
const nameOf = (action: string): string => appInfo(appOf(action)).name;

const NOT_HERE = " is turned off or not installed";
/** Said of a step whose app is not here, in a recipe that does without it: "Schedule is turned off or not installed". */
export const notHere = (action: string): string => `${nameOf(action)}${NOT_HERE}`;
/** The apps a run did without, each once, by name: what they hold is not in what it made. */
export const didWithout = (steps: readonly Pick<StepResult, "quiet" | "error">[]): string[] =>
  [...new Set(steps.flatMap((s) => (s.quiet && s.error?.endsWith(NOT_HERE) ? [s.error.slice(0, -NOT_HERE.length)] : [])))];

/** What the computer says of a full disk or a folder it may not change, in words. */
export const diskWhy = (text: string): string => text
  .replace(/(?:\b(?:file|folder|path): )?(?:No space left on device|There is not enough space on the disk)\.?(?: \(os error \d+\))?\.?/g, "There is no space left on the disk.")
  .replace(/(?:\b(?:file|folder|path): )?(?:Read-only file system(?: \(os error \d+\))?|permission denied by the operating system)\.?/g, "This folder can’t be changed.");

/** An app names a field as its action does: '"id" must be a note id like "n_abc123"', '"dueDate" must be a date like 2026-12-01.'. */
const BAD_ID = /(^|[.:] )"(?:id|\w+Id)" must be [^.]*\b(note|task|event|card|board|recipe|routine|list|file)(?:['’]s)? id\b.*$/s;
const FIELD = /(^|[.:] )"([a-z][A-Za-z]*)" (?=must be |is required|is too long|needs )/g;
const fieldWhy = (text: string): string => text
  .replace(BAD_ID, (_, before: string, thing: string) => `${before}Mini can’t find the ${thing} this step was given. Choose it again.`)
  .replace(FIELD, (_, before: string, name: string) => `${before}The ${name.replace(/([A-Z])/g, " $1").toLowerCase()} `);

/** The same sentence without an action's id in it, a field's name, or a question about a view. */
export const plainWhy = (text: string): string => fieldWhy(text)
  .replace(NOBODY, (_, action: string) => `${notHere(action)}.`)
  .replace(NOT_OPEN, (_, app: string) => `${app} was not open, so it could not do this.`);

export type FixStep =
  /** Open the app, so it can answer the next run. */
  | { kind: "open"; app: string; label: string }
  /** The app in Library: its own page, to turn it on, or to get it when it is not here. */
  | { kind: "library"; app: string; label: string }
  /** What an app may use, on its page in Library. */
  | { kind: "access"; app: string; label: string }
  /** The person's own rules, in Settings. */
  | { kind: "rules"; label: string }
  /** What was deleted and can be put back. */
  | { kind: "deleted"; label: string }
  /** Nothing here helps, and running it again would stop at the same thing. */
  | { kind: "none" }
  /** Open the routine's sheet, to choose again what is gone. */
  | { kind: "edit"; label: string; input?: string }
  /** Open the app's settings, at the switch that lets recipes read there (privateReads.ts). */
  | { kind: "switch"; app: string; row: string; label: string };

const GONE = /\b(?:does not exist|not found|no longer exists|no such (?:file|folder)|is gone|was deleted|is in Trash)\b/i;
const CHOICES: Partial<Record<Recipe["inputs"][number]["type"], string>> = { folder: "Choose the folder again", note: "Choose the note again", path: "Choose the file again" };

/** What is so now, to tell when the fix is made: then what is left is to run it again. */
export interface Now { /** The routine's answers. */ inputs?: Readonly<Record<string, string>>; /** The apps with an action here; empty while it is not known. */ installed?: ReadonlySet<string> }

const CHOOSE: Partial<Record<Recipe["inputs"][number]["type"], string>> = { folder: "Choose another folder", note: "Choose another note", path: "Choose another file", task: "Choose another task", event: "Choose another event" };

function fixOf(f: RunFail, recipe: Pick<Recipe, "inputs"> | undefined, now: Now): FixStep | null {
  const input = f.input === undefined ? undefined : recipe?.inputs.find((i) => i.name === f.input);
  const name = f.app ? appInfo(f.app).name : "";
  switch (f.cause) {
    case "gone": case "trash": case "locked": case "column": case "empty": case "answer": {
      if (!input) return { kind: "none" }; // what started it named the thing, or the recipe did
      if ((now.inputs?.[input.name] ?? f.value ?? "") !== (f.value ?? "")) return null;
      const several = input.multiline && input.type === "path" ? "Choose other files" : undefined;
      return { kind: "edit", input: input.name, label: f.cause === "empty" ? "Fill it in" : f.cause === "column" ? "Choose another column" : f.cause === "answer" ? "Change the answer" : several ?? CHOOSE[input.type] ?? "Change the answer" };
    }
    case "app": return f.app && now.installed?.has(f.app) ? null : { kind: "library", app: f.app ?? "", label: `Find ${name} in Library` };
    case "closed": return { kind: "open", app: f.app ?? "", label: `Open ${name}` };
    case "access": return { kind: "access", app: f.app ?? "", label: `Open ${name}’${/s$/i.test(name) ? "" : "s"} access` };
    case "rule": return f.org ? { kind: "none" } : { kind: "rules", label: "Open your rules" };
    case "recipe": return { kind: "deleted", label: "Look in Recently deleted" };
    case "action": return { kind: "none" };
    default: return null; // no internet, a full disk, a no, nobody there, too slow: another try is the step
  }
}

/** The one step that puts it right, or null when running it again is all there is to try. */
export function fixStep(failed: Pick<RunFailure, "reason" | "action" | "fail">, recipe?: Pick<Recipe, "inputs">, now: Now = {}): FixStep | null {
  if (failed.fail) return fixOf(failed.fail, recipe, now);
  const { reason, action = "" } = failed;
  const missing = [...reason.matchAll(NOBODY)][0]?.[1];
  if (missing) return { kind: "library", app: appOf(missing), label: `Find ${nameOf(missing)} in Library` };
  if (action && reason.search(NOT_OPEN) >= 0) return { kind: "open", app: appOf(action), label: `Open ${nameOf(action)}` };
  const off = switchFor(action, reason);
  if (off) return { kind: "switch", app: off.app, row: off.row, label: off.button };
  const root = action.split(".")[0];
  if (GONE.test(reason) && (root === "files" || root === "notes")) {
    const input = recipe?.inputs.find((i) => (root === "notes" ? i.type === "note" : i.type === "folder" || i.type === "path"));
    const label = input && CHOICES[input.type];
    if (label) return { kind: "edit", label };
  }
  return null;
}
