// "Copy a note" (`notes.copy.v1`): a new note with the text of one that is there, for a list that is used again and again.
// Pure: bundled into worker.js. The note copied from never changes.
import { TASK_LINE, scanLines, wrongInput } from "./core";

/** What becomes of the to-dos: left as they are, all unticked, or only the open ones taken along. */
export type CopyTodos = "asTheyAre" | "unticked" | "openOnly";
export interface CopyInput { id: string; addToTitle?: string; todos?: CopyTodos; expectedWorkspace?: string }
export interface CopyAsk { add: string; todos: CopyTodos }

const ADD_MAX = 80;

export function copyAsk(input: Partial<CopyInput> | undefined): CopyAsk {
  const add = input?.addToTitle ?? "";
  if (typeof add !== "string") throw wrongInput('"addToTitle" must be a string');
  if (/[\r\n]/.test(add.trim()) || add.length > ADD_MAX) throw wrongInput(`"addToTitle" must be one line of at most ${ADD_MAX} characters`);
  const todos = input?.todos ?? "asTheyAre";
  if (todos !== "asTheyAre" && todos !== "unticked" && todos !== "openOnly") throw wrongInput('"todos" must be asTheyAre, unticked or openOnly');
  return { add: add.trim(), todos };
}

/** A day as a file name or a recipe has it: "2026-12-24" or "24 December 2026". */
const A_DAY = String.raw`(?:\d{4}-\d{2}-\d{2}|\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) \d{4})`;
const DAY = new RegExp(`^${A_DAY}$`);
const DAY_AT_END = new RegExp(`\\s+${A_DAY}$`);

/** The first line with words added after its own. A date takes the place of the date a copy before it was given. */
function titled(text: string, add: string): string {
  if (!add) return text;
  const lines = text.split("\n");
  const at = lines.findIndex((l) => l.trim());
  if (at < 0) return add;
  const raw = lines[at] ?? "", line = raw.trimEnd(), end = raw.endsWith("\r") ? "\r" : "";
  lines[at] = `${DAY.test(add) ? line.replace(DAY_AT_END, "") : line} ${add}${end}`;
  return lines.join("\n");
}

const indent = (l: string): number => l.length - l.trimStart().length;

/** Without the ticked to-dos, and what is written under each of them, but for an open to-do there. */
function openOnly(text: string): string {
  const code = scanLines(text), out: string[] = [];
  let under = -1; // how far in the ticked to-do stands whose own lines are left out
  text.split("\n").forEach((line, i) => {
    const m = code[i]?.code ? null : TASK_LINE.exec(line.replace(/\r$/, ""));
    if (m) {
      under = m[2] === " " ? -1 : indent(line);
      if (under < 0) out.push(line);
      return;
    }
    if (under >= 0 && line.trim() && indent(line) > under) return;
    if (line.trim()) under = -1;
    out.push(line);
  });
  return out.join("\n");
}

function unticked(text: string): string {
  const code = scanLines(text);
  return text.split("\n").map((line, i) => {
    const m = code[i]?.code ? null : TASK_LINE.exec(line.replace(/\r$/, ""));
    return m ? `${m[1]} ${m[3]}${line.endsWith("\r") ? "\r" : ""}` : line;
  }).join("\n");
}

export function copiedText(text: string, ask: CopyAsk): string {
  return titled(ask.todos === "openOnly" ? openOnly(text) : ask.todos === "unticked" ? unticked(text) : text, ask.add);
}
