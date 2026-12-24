// Make something from a file (Labs, `labsMakeFrom`): a note, a task or an event about a file or a folder, and what is handed over for
// each. Pure.
//
// What crosses is the file's name and its handle (handle/ref.ts), as the intents every app sends (CONTRACT § 3.8). The folder it is
// in and what is in it never do.
import { taskLink } from "@mini/sdk/taskLink";
import type { IntentRequest } from "@mini/sdk";
import { handleBack } from "../handle/ref";
import { dayInName, ISO, writeDay, type Day } from "../inside/dates";
import { pathSafety } from "../policy";

export type MakeKind = "note" | "task" | "event";
export interface Making { kind: MakeKind; label: string; icon: string; /** What the press does, since the three differ. */ says: string }
export const MAKINGS: readonly Making[] = [
  { kind: "note", label: "Note", icon: "note", says: "Starts one in Notes" },
  { kind: "task", label: "Task", icon: "check", says: "Pick one on Board, or add one" },
  { kind: "event", label: "Event", icon: "cal", says: "Fill in the rest in Schedule" },
];

/** Files keeps keys and other credentials closed, so nothing is made from one; and the workspace folder is no one thing. */
export const canMakeFrom = (path: string): boolean => !!path && !pathSafety(path).blocked;

export const nameOf = (path: string): string => path.slice(path.lastIndexOf("/") + 1);
/** The most a name may be long for all three to take it whole. */
export const NAME_MAX = 120;
/** A name as a title: one line, its middle cut when it is long, since its end says what it is. */
export function titleOf(path: string): string {
  const chars = [...nameOf(path).replace(/[\s\p{Cc}\u2028\u2029]+/gu, " ").trim()];
  let head = NAME_MAX - 21, name = chars.join("");
  while (name.length > NAME_MAX) name = `${chars.slice(0, head--).join("")}…${chars.slice(-20).join("")}`;
  return name || "A file";
}

/** Papers, tables and texts: a day in their name says what they are for. In a photo's it says when it was taken. */
const DATED = /\.(?:pdf|csv|tsv|txt|md|markdown|docx?|odt|xlsx?|ods|rtf)$/i;
/** The day plainly written in a file's name ("2026-12-31 invoice.pdf"), else undefined. */
export function dayFor(path: string, kind: string): Day | undefined {
  const name = nameOf(path);
  if (kind === "dir" || !DATED.test(name)) return undefined;
  const found = dayInName(name.replace(DATED, ""));
  return found && !found.packed ? found.day : undefined;
}

/**
 * What goes to the app. A note has the name as its first line, which is its title. A task goes as a link (`task.link`), so Board asks
 * which task first: `create.task` would put the file's name on a team's board at once. An event has the day in its name, if any.
 */
export function sendOf(kind: MakeKind, path: string, itemKind: string, ref: string): IntentRequest {
  const title = titleOf(path), back = handleBack(ref);
  if (kind === "note") return { intent: "create.note", data: { text: title, back } };
  if (kind === "task") return taskLink(title, back);
  const day = dayFor(path, itemKind);
  return { intent: "create.event", data: { title, ...(day ? { start: writeDay(day, ISO) } : {}), back } };
}
