// "Send to…" in the file's More menu: the selected text, else the whole file, to an app the person picks. It is the text in the
// Editor now, saved or not. Prose goes as written; code goes as a block that names its language. The way back opens the file at
// the line it came from; a draft that is no file yet has none. Pure.
import { sendFileText, sendTextRequest, sendTitle } from "@mini/sdk/sendTo";
import { taskLink, type TaskLink } from "@mini/sdk/taskLink";
import { type CodeSelection, lineRange } from "./ask";

export interface SendFile { path: string; name: string; ext: string; draft?: boolean }

/** `hash`: how the line it came from read (sameLine.ts), so the way back finds it again. `s` is the selection, or null for the whole file's `text` (then `line` is where the cursor is). */
export function fileRequest(f: SendFile, text: string, s: CodeSelection | null, line?: number, hash?: string) {
  const said = s ? s.code : text;
  if (!said.trim()) return null;
  const at = s?.startLine ?? line;
  return sendTextRequest({
    text: sendFileText(said, f.ext),
    title: sendTitle(s ? `${f.name}, ${lineRange(s.startLine, s.endLine)}` : f.name),
    back: f.draft ? null : { view: "main", params: { path: f.path, ...(at ? { line: at, ...(hash ? { hash } : {}) } : {}) } },
  });
}

/** "Add to a task…": the file by its place in the workspace and its name, never what is in it. */
export const fileToTask = (path: string, name: string): TaskLink => taskLink(name, { view: "main", params: { path } });
