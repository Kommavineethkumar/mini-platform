// A task out of a line of code: the TODO somebody left there, or what the last command said is wrong with it. Board opens its form
// filled in (`task.draft`, CONTRACT § 3.8) and the person adds it. The way back holds the file, the line and a mark of how the line
// read (sameLine.ts), never its words, so the task opens that very line also after lines were added above it. Pure.
import type { Text } from "@codemirror/state";
import { sendTitle } from "@mini/sdk/sendTo";
import { taskLinkTitle } from "@mini/sdk/taskLink";
import { fenced } from "./ask";
import { maySecret } from "./gitchanges/secrets";
import { lineHash, spotNow } from "./sameLine";

export const TASK_DRAFT = "task.draft";
/** The lines of code that go into the task's notes: the line, and what stands right under it. */
const LINES = 3, LINE_MAX = 200;

/** The mark in capitals, as people and tools write it, after something that is no letter: `// TODO(ada): …`, `# FIXME - …`. */
const MARK = /(?:^|[^\w"'`])(TODO|FIXME|HACK|XXX|BUG)\b(?:\([^)]{0,80}\))?(?:\s*[:\-–—]+\s*|\s+|$)(.*)$/;
const CLOSING = /\s*(?:\*+\/|-->|#\}|%>|\}\}|"""|''')\s*$/;

/** What a line's TODO says, "" when it says nothing more, or null when there is none. */
export function todoIn(line: string): string | null {
  const m = MARK.exec(line.slice(0, 2000));
  return m && (m[2] ?? "").replace(CLOSING, "").trim();
}

export interface LineTask { /** The row's name. */ label: string; send: { intent: typeof TASK_DRAFT; data: Record<string, unknown> } }

/** The task for `line` of `doc`, or null when there is neither a TODO nor an error on it. `error`: what the last run said of the line. */
export function lineTask(f: { path: string; name: string; ext: string }, doc: Text, line: number, error?: string): LineTask | null {
  if (line < 1 || line > doc.lines) return null;
  const at = doc.line(line).text, todo = todoIn(at);
  if (todo === null && !error) return null;
  const secret = maySecret(f.path), hash = secret ? undefined : lineHash(at), where = `${f.path}, line ${line}`;
  const code = Array.from({ length: Math.min(LINES, doc.lines - line + 1) }, (_, i) => doc.line(line + i).text.slice(0, LINE_MAX)).join("\n").trimEnd();
  return {
    label: todo !== null ? "Make a task of this TODO…" : "Make a task of this error…",
    send: { intent: TASK_DRAFT, data: {
      title: taskLinkTitle(todo !== null ? todo : error) || `${todo !== null ? "TODO" : "Error"} in ${f.name}`,
      // The path from the workspace folder, which means the same to a teammate who has the project.
      notes: [where, ...(todo !== null && error ? [error] : []), ...(secret || !code ? [] : [fenced(code, f.ext)])].join("\n\n"),
      where: sendTitle(`${f.name}, line ${line}`),
      back: { view: "main", params: { path: f.path, line, ...(hash ? { hash } : {}) } },
    } },
  };
}

/** Where that line is in the file now, and whether it still reads as it did. */
export function lineAgain(doc: Text, line: number, hash: string): { line: number; found: boolean } {
  const now = spotNow({ line, column: 1, hash }, doc).line;
  return { line: now, found: lineHash(doc.line(now).text) === hash };
}
