// What Tables says when something does not work, in one place and in plain words (docs/dev/CONVENTIONS.md, Copy). Pure.
import { TableError } from "@mini/tables";
import { MAX_BYTES, refusalOf, TooBig, type Written } from "./disk";

export const count = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
export const bytes = (n: number): string => (n < 1000 ? count(n, "byte") : n < 999_500 ? `${Math.round(n / 1000)} KB` : n < 999_500_000 ? `${(n / 1e6).toFixed(n < 9_950_000 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(1)} GB`);

const noFolder = (e: unknown): boolean => {
  const d = (e as { detail?: { reason?: unknown; detail?: { reason?: unknown } } } | null)?.detail;
  return d?.reason === "no_workspace_folder" || d?.detail?.reason === "no_workspace_folder" || /workspace has no folder/i.test(String((e as { message?: unknown } | null)?.message ?? ""));
};
export const isNoFolder = noFolder;

/** Why a file did not open. */
export function openFailure(name: string, e: unknown): string {
  if (e instanceof TableError) return e.message;
  if (e instanceof TooBig) return `${name} is ${bytes(e.size)}. Tables opens files up to ${bytes(MAX_BYTES)}.`;
  if (noFolder(e)) return "This workspace has no folder yet. Set one in Settings › Workspaces, or open a file from this computer.";
  switch (refusalOf(e)) {
    case "gone": return `${name} is not in the workspace any more. It may have been moved, renamed or deleted.`;
    case "taken": return "Tables may not read this workspace's folder. You can allow it on Tables' page in the Library.";
    case "readOnly": return `This computer did not let Mini open ${name}.`;
    case "host": return `Tables could not reach Mini to open ${name}. Try again in a moment.`;
    default: return String((e as { message?: unknown } | null)?.message ?? e);
  }
}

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
export function copyFailure(name: string, r: Extract<Written, { ok: false }>): string {
  switch (r.why) {
    case "exists": return `There is already a file called ${name} there. Choose another name.`;
    case "notAllowed": case "taken": return "Tables may not add files to this workspace. You can allow it on Tables' page in the Library.";
    case "gone": return "That folder is not there any more.";
    case "readOnly": return "This computer did not let Mini write in that folder.";
    case "full": return "The disk is full. Make some room, then try again.";
    case "host": return "Tables could not reach Mini. Try again in a moment.";
    default: return isNoFolder(r.error) ? "This workspace has no folder yet. Set one in Settings › Workspaces." : `The copy could not be saved. ${r.error instanceof Error ? r.error.message : ""}`.trim();
  }
}
