// The line that says which Board task a commit was for: "Task: Fix the price table", a git trailer at the end of the message
// (Labs, `labsTask` with `labsCommit`). Written by the Changes view, read back by the task's list, the story of a line and, in the
// worker, for the Board. Pure.
import { tidyMessage } from "./model";

const KEY = "Task";
/** As long as a task's title may be on the Board (../tasks/model.ts). */
const MAX = 200;
/** The host takes this many bytes to search for. */
const MAX_SEARCH = 200;
const TRAILER = /^[A-Za-z0-9][A-Za-z0-9-]*[ \t]*:\s+\S/, CARRIED = /^(?:\s+\S|\(cherry picked from commit )/, TASK = /^Task[ \t]*:\s*(.*)$/i;
/** Who else had a hand in it: true, and nothing a story needs. */
const NAMES = /^(?:Signed-off-by|Co-authored-by)[ \t]*:/i;

/** A title as it stands in the message: one line, nothing that can't be seen. */
export const oneLine = (title: string): string => title.replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ").trim().slice(0, MAX).replace(/[\uD800-\uDBFF]$/, "").trimEnd();
/** The very line a commit gets. */
export const taskLine = (title: string): string => `${KEY}: ${oneLine(title)}`;
/** Two titles that are the same to a person. */
export const sameTitle = (a: string, b: string): boolean => plain(a) === plain(b);
const plain = (t: string): string => oneLine(t).toLocaleLowerCase();

/** The lines of a message, and where its trailers begin: its last part, when every line of that is one. `lines.length` for none. */
function parts(message: string, subject: boolean): { lines: string[]; at: number } {
  const lines = tidyMessage(message).split("\n");
  let at = lines.length;
  while (at > 0 && lines[at - 1]?.trim()) at--;
  const block = lines.slice(at);
  // The first part is the subject, whatever it looks like ("fix: the price").
  const ok = (at > 0 || !subject) && block.length > 0 && TRAILER.test(block[0] ?? "") && block.every((l) => TRAILER.test(l) || CARRIED.test(l) || TASK.test(l));
  return { lines, at: ok ? at : lines.length };
}
const titleIn = (line: string): string | undefined => { const t = TASK.exec(line)?.[1]?.trim(); return t || undefined; };

/** The message with the task's line in its trailers; as it is (but tidy) when it is there already, or there is no message. */
export function withTask(message: string, title: string): string {
  const { lines, at } = parts(message, true), text = lines.join("\n"), name = oneLine(title);
  if (!text || !name) return text;
  const own = lines.slice(at);
  if (own.some((l) => { const t = titleIn(l); return t !== undefined && sameTitle(t, name); })) return text;
  return `${text}${own.length ? "\n" : "\n\n"}${taskLine(name)}`;
}

/** The tasks a commit names, from its message after the subject (`GitCommitInfo.body`). */
export function tasksIn(body: string): string[] {
  const { lines, at } = parts(body, false);
  return lines.slice(at).flatMap((l) => { const t = titleIn(l); return t ? [oneLine(t)] : []; });
}

/** What is left to read of it without the task's line and the names under it. */
export function bodyWords(body: string): string {
  const { lines, at } = parts(body, false);
  return tidyMessage([...lines.slice(0, at), ...lines.slice(at).filter((l) => !TASK.test(l) && !NAMES.test(l))].join("\n"));
}

/** What to ask git's log for: the start of the line, as far as the host takes it. What comes back is looked at line by line. */
export function searchFor(title: string): string {
  const bytes = new TextEncoder();
  let text = taskLine(title);
  while (bytes.encode(text).length > MAX_SEARCH) text = text.slice(0, Math.min(text.length - 1, Math.max(8, Math.floor((text.length * MAX_SEARCH) / bytes.encode(text).length)))).replace(/[\uD800-\uDBFF]$/, "");
  return text.trimEnd();
}
