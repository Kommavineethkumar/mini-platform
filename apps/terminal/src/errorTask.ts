// "Make a task of this error…" on selected output that names one line of a file: Board opens its form with what went wrong, the place
// and the lines that were selected, and the person adds it (`task.draft`, CONTRACT § 3.8). What looks like a secret is covered, as
// for "Send to…". The way back is this app's own (`openAt`): Terminal passes the place on to the Editor, which finds the line again
// by its mark when the file changed since. Pure but for the one read of the file for that mark.
import { sendBlock, sendTitle } from "@mini/sdk/sendTo";
import { taskLinkTitle } from "@mini/sdk/taskLink";
import { lineHash, markIn } from "@mini/kit/src/lineHash";
import { type Around, coverText, endOf } from "./sendTo";

export interface ErrorPlace { path: string; line: number; column?: number; /** What the output says of it. */ words: string }

/** Files whose lines are left alone, also as a mark. */
const SECRET = /(?:^|[\\/])(?:\.env[^\\/]*|[^\\/]*\.(?:pem|key)|\.(?:ssh|aws|gnupg|kube|docker)[\\/].*)$/i;
const READ_MAX = 2_000_000;
/** How the line reads now, or undefined when the file is not in the workspace folder, is large or may hold a secret. */
export async function markAt(at: ErrorPlace, read: (path: string) => Promise<string>): Promise<string | undefined> {
  if (SECRET.test(at.path)) return undefined;
  const text = await read(at.path).catch(() => "");
  return text && text.length <= READ_MAX ? lineHash(text.split("\n", at.line)[at.line - 1] ?? "") : undefined;
}

export function errorTask(at: ErrorPlace, output: string, hash?: string, around?: Around) {
  const name = at.path.split(/[\\/]/).pop() ?? at.path, where = `${name}, line ${at.line}`;
  const said = endOf(coverText(output, around).text).text;
  return { intent: "task.draft", data: {
    title: taskLinkTitle(coverText(at.words).text) || `Error in ${name}`,
    notes: [where, said.trim() ? sendBlock(said) : ""].filter(Boolean).join("\n\n"),
    where: sendTitle(where),
    back: { view: "main", params: { openAt: { path: at.path, line: at.line, ...(at.column ? { column: at.column } : {}), ...(hash ? { hash } : {}) } } },
  } };
}

const place = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : undefined);
/** View params that lead back to such a place, as what the Editor is asked to open. Null for any others. */
export function openAtOf(params: unknown): { intent: "open.file"; data: { path: string; mime: string; page: Record<string, unknown> } } | null {
  const at = (params as { openAt?: { path?: unknown; line?: unknown; column?: unknown; hash?: unknown } } | null | undefined)?.openAt;
  const line = place(at?.line), column = place(at?.column), hash = markIn(at?.hash);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: a path with one is not a path
  if (typeof at?.path !== "string" || !at.path || at.path.length > 4096 || /[\u0000-\u001f]/.test(at.path) || !line) return null;
  return { intent: "open.file", data: { path: at.path, mime: "text/plain", page: { line, ...(column ? { column } : {}), ...(hash ? { hash } : {}) } } };
}
