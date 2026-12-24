// Why a routine's last run did not finish, in plain words, and the one step that puts it right (its row in Routines, ui/App.tsx).
// The host and the apps say why in sentences of their own; two of those name an action or ask about a view. Pure.
import { type Recipe, type RunFailure, type StepResult, appInfo } from "./core";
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

/** The same sentence without an action's id in it, or a question about a view. */
export const plainWhy = (text: string): string => text
  .replace(NOBODY, (_, action: string) => `${notHere(action)}.`)
  .replace(NOT_OPEN, (_, app: string) => `${app} was not open, so it could not do this.`);

export type FixStep =
  /** Open the app, so it can answer the next run. */
  | { kind: "open"; app: string; label: string }
  /** Find the app in Library: turn it on, or get it. */
  | { kind: "library"; q: string; label: string }
  /** Open the routine's sheet, to choose again what is gone. */
  | { kind: "edit"; label: string }
  /** Open the app's settings, at the switch that lets recipes read there (privateReads.ts). */
  | { kind: "switch"; app: string; row: string; label: string };

const GONE = /\b(?:does not exist|not found|no longer exists|no such (?:file|folder)|is gone|was deleted|is in Trash)\b/i;
const CHOICES: Partial<Record<Recipe["inputs"][number]["type"], string>> = { folder: "Choose the folder again", note: "Choose the note again", path: "Choose the file again" };

/** The one step that puts it right, or null when running it again is all there is to try. */
export function fixStep(failed: Pick<RunFailure, "reason" | "action">, recipe?: Pick<Recipe, "inputs">): FixStep | null {
  const { reason, action = "" } = failed;
  const missing = [...reason.matchAll(NOBODY)][0]?.[1];
  if (missing) return { kind: "library", q: nameOf(missing), label: `Find ${nameOf(missing)} in Library` };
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
